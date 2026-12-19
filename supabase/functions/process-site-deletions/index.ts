import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2";

// David/Claude 2026-10-27: daily cron job (same cron.schedule + net.http_post
// pattern as expire-pending-bookings-hourly) handling the whole lifecycle of
// properties.scheduled_deletion_at:
//
// 1. A cancelled PAID subscription's 30-day clock is started by
//    stripe-webhook's customer.subscription.deleted -- this function doesn't
//    touch that case at all except to act on it once it's due.
// 2. An unpublished DRAFT that's gone stale (David: "30 days since last
//    edit") gets its own clock started here, since there's no subscription
//    event to hang it off -- and gets CLEARED here too if the owner edits it
//    again before the deadline (David's chosen behaviour: the clock resets
//    on every touch, not a fixed one-shot).
// 3. 5 days before any property's scheduled_deletion_at, send one warning
//    email (deletion_warning_sent_at dedupes it).
// 4. Once scheduled_deletion_at has passed, hard-delete the property.
//    blocked_dates/bookings/property_images/guest_profiles cascade via FK;
//    reviews and user_sites do NOT (NO ACTION), so those are deleted
//    explicitly first, and storage objects need their own cleanup --
//    deleting the row never touches the bucket.

const DRAFT_STALE_DAYS = 30;
const DRAFT_STALE_REFRESH_DAYS = 25; // owner edited within this window -> not stale, clear any schedule
const WARNING_WINDOW_DAYS = 5;
const BUCKET = "property-images";

Deno.serve(async (_req: Request) => {
  try {
    const supabase = createClient(
      Deno.env.get("SUPABASE_URL")!,
      Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
    );
    const now = Date.now();
    const DAY_MS = 24 * 60 * 60 * 1000;
    const summary = { draftsScheduled: 0, draftsUnscheduled: 0, warningsSent: 0, deleted: [] as string[] };

    // ── 1a. Clear stale-draft schedules for drafts edited recently ─────────
    const { data: scheduledDrafts } = await supabase
      .from("properties")
      .select("id, updated_at")
      .eq("status", "draft")
      .not("scheduled_deletion_at", "is", null);
    for (const p of scheduledDrafts || []) {
      const editedAgoDays = (now - new Date(p.updated_at).getTime()) / DAY_MS;
      if (editedAgoDays < DRAFT_STALE_REFRESH_DAYS) {
        await supabase.from("properties")
          .update({ scheduled_deletion_at: null, deletion_warning_sent_at: null })
          .eq("id", p.id);
        summary.draftsUnscheduled++;
      }
    }

    // ── 1b. Start the clock for newly-stale drafts ──────────────────────────
    const { data: staleDrafts } = await supabase
      .from("properties")
      .select("id, updated_at")
      .eq("status", "draft")
      .is("scheduled_deletion_at", null);
    for (const p of staleDrafts || []) {
      const editedAgoDays = (now - new Date(p.updated_at).getTime()) / DAY_MS;
      if (editedAgoDays >= DRAFT_STALE_REFRESH_DAYS) {
        const deletionAt = new Date(new Date(p.updated_at).getTime() + DRAFT_STALE_DAYS * DAY_MS).toISOString();
        await supabase.from("properties").update({ scheduled_deletion_at: deletionAt }).eq("id", p.id);
        summary.draftsScheduled++;
      }
    }

    // ── 2. 5-day warning emails ──────────────────────────────────────────────
    const warningCutoff = new Date(now + WARNING_WINDOW_DAYS * DAY_MS).toISOString();
    const { data: dueForWarning } = await supabase
      .from("properties")
      .select("id, title, slug, owner_id, scheduled_deletion_at")
      .not("scheduled_deletion_at", "is", null)
      .lte("scheduled_deletion_at", warningCutoff)
      .gt("scheduled_deletion_at", new Date(now).toISOString())
      .is("deletion_warning_sent_at", null);
    for (const p of dueForWarning || []) {
      const { data: owner } = await supabase.from("profiles").select("email, full_name").eq("id", p.owner_id).maybeSingle();
      if (owner?.email) {
        const daysRemaining = Math.max(1, Math.ceil((new Date(p.scheduled_deletion_at).getTime() - now) / DAY_MS));
        try {
          await fetch(`${Deno.env.get("SUPABASE_URL")}/functions/v1/send-booking-email`, {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              Authorization: `Bearer ${Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")}`,
            },
            body: JSON.stringify({
              type: "site_deletion_warning",
              daysRemaining,
              adminEmail: owner.email,
              booking: { start_date: "", end_date: "", guest_count: 0, total_price: 0 },
              user: { id: p.owner_id, email: owner.email, full_name: owner.full_name, phone_number: null },
              property: { id: p.id, title: p.title },
            }),
          });
        } catch (e) {
          console.error(`[process-site-deletions] warning email failed for property ${p.id}:`, e);
        }
      }
      await supabase.from("properties").update({ deletion_warning_sent_at: new Date().toISOString() }).eq("id", p.id);
      summary.warningsSent++;
    }

    // ── 3. Hard-delete properties past their deletion date ──────────────────
    const { data: dueForDeletion } = await supabase
      .from("properties")
      .select("id, title")
      .not("scheduled_deletion_at", "is", null)
      .lte("scheduled_deletion_at", new Date(now).toISOString());
    for (const p of dueForDeletion || []) {
      try {
        // Tables with ON DELETE NO ACTION on property_id -- must go first or
        // the property delete below fails with a foreign key violation.
        await supabase.from("reviews").delete().eq("property_id", p.id);
        await supabase.from("user_sites").delete().eq("property_id", p.id);

        // Storage cleanup -- deleting the row never touches the bucket.
        const { data: files } = await supabase.storage.from(BUCKET).list(p.id);
        if (files && files.length > 0) {
          await supabase.storage.from(BUCKET).remove(files.map((f) => `${p.id}/${f.name}`));
        }

        const { error: deleteError } = await supabase.from("properties").delete().eq("id", p.id);
        if (deleteError) {
          console.error(`[process-site-deletions] delete failed for property ${p.id} (${p.title}):`, deleteError);
          continue;
        }
        summary.deleted.push(p.id);
        console.log(`[process-site-deletions] Deleted property ${p.id} (${p.title})`);
      } catch (e) {
        console.error(`[process-site-deletions] error deleting property ${p.id}:`, e);
      }
    }

    return new Response(JSON.stringify({ success: true, ...summary }), {
      headers: { "Content-Type": "application/json" },
    });
  } catch (err: any) {
    console.error("[process-site-deletions] Error:", err);
    return new Response(JSON.stringify({ error: err.message }), {
      status: 500,
      headers: { "Content-Type": "application/json" },
    });
  }
});
