// generate-walkthrough: builds ONE 30s silent-intent walkthrough video from a
// property's photos with Meta Muse Video 2 (single call, up to 8 reference
// images). Standalone: touches only walkthrough_settings / walkthrough_jobs,
// the property-images + property-videos buckets, and one property_images row
// when a video is saved.
//
// actions (POST JSON):
//   start  {propertyId, kind:'manual'|'auto'}   -> {job}
//   status {jobId}                              -> {job}  (polls provider)
//   save   {jobId}                              -> {job}  (copies to property-videos + gallery row)
//   request {propertyId}                        -> {ok}   (emails the PropBook team to make the video by hand;
//                                                          works even while the provider/kill switch is off)
//
// ABUSE CONTROLS
//  - kind 'auto' only accepted from another edge function (service-role bearer),
//    never from browsers; only for status='draft' properties with >=4 photos;
//    one auto job per property (unique index).
//  - kind 'manual' needs a signed-in owner with Tier 2 (or a comped slug).
//  - walkthrough_settings: enabled (master kill switch), auto_build_enabled,
//    daily_cap (all jobs/day), per_owner_daily.
//
// PROVIDER ADAPTER: endpoint paths and field names below came from Muse's own
// chat answer and are UNVERIFIED against Meta's docs. If the first real call
// fails, the raw provider response is stored in walkthrough_jobs.error --
// adjust submitToProvider / readProviderStatus only.
import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2";
import { sendWalkthroughReadyEmail, sendWalkthroughRequestEmail } from "./email.ts";

declare const EdgeRuntime: { waitUntil(p: Promise<unknown>): void } | undefined;

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization, X-Client-Info, Apikey",
};
const json = (b: unknown, s = 200) =>
  new Response(JSON.stringify(b), { status: s, headers: { ...cors, "Content-Type": "application/json" } });

// Keep in sync with src/features/walkthrough/config.ts
const COMPED_SLUGS = ["surfhousebaja", "ravenswortha14"];
const MAX_REFS = 8;
const DURATION = 30;
const MODEL = "muse-video-2.0";
const SRC_BUCKET = "property-images";
const VIDEO_BUCKET = "property-videos";

export function buildPrompt(n: number): string {
  const refs = Array.from({ length: n }, (_, i) => `@Image${i + 1}`).join(", ");
  return [
    `One continuous ${DURATION}-second walkthrough of this vacation rental, filmed as a single smooth steadicam shot at eye level.`,
    `The reference images (${refs}) all show the same property.`,
    `Begin outside using whichever images show the exterior, garden, pool, patio or view, then enter through the main door and move through the living areas, kitchen, bedrooms and bathrooms, ending on the best view.`,
    `Slow, smooth dolly forward as if walking through the house; the perspective shifts naturally as the camera passes furniture and through doorways.`,
    `Keep the architecture, furniture, colors and lighting exactly as in the photos. No people, no text, no new objects.`,
    `Silent: no dialogue, no music, no sound effects.`,
  ].join(" ");
}

// ---- provider adapter (UNVERIFIED shapes) ---------------------------------
function providerBase() { return Deno.env.get("MODEL_API_BASE") ?? "https://api.meta.ai/v1"; }
function providerHeaders() {
  return { Authorization: `Bearer ${Deno.env.get("MODEL_API_KEY")}`, "Content-Type": "application/json" };
}
async function submitToProvider(prompt: string, imageUrls: string[]): Promise<string> {
  if (Deno.env.get("POYO_API_KEY")) {
    // PoYo (reseller of Muse Video 2). Documented shape: poyo.ai/hub/muse-video-2-api-guide
    const r = await fetch("https://api.poyo.ai/api/generate/submit", {
      method: "POST",
      headers: { Authorization: `Bearer ${Deno.env.get("POYO_API_KEY")}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        model: "muse-video-2",
        input: { prompt, reference_image_urls: imageUrls, duration: DURATION, resolution: "720p", aspect_ratio: "16:9" },
      }),
    });
    const text = await r.text();
    if (!r.ok) throw new Error(`poyo submit ${r.status}: ${text.slice(0, 500)}`);
    const j = JSON.parse(text);
    const id = j.data?.task_id;
    if (!id) throw new Error(`poyo submit: no task_id in ${text.slice(0, 300)}`);
    return String(id);
  }
  const r = await fetch(`${providerBase()}/videos`, {
    method: "POST",
    headers: providerHeaders(),
    body: JSON.stringify({
      model: MODEL,
      prompt,
      reference_images: imageUrls.map((u) => ({ image_url: u })),
      duration: DURATION,
      ratio: "16:9",
    }),
  });
  const text = await r.text();
  if (!r.ok) throw new Error(`provider submit ${r.status}: ${text.slice(0, 500)}`);
  const j = JSON.parse(text);
  const id = j.id ?? j.job_id ?? j.data?.id;
  if (!id) throw new Error(`provider submit: no job id in ${text.slice(0, 300)}`);
  return String(id);
}
async function readProviderStatus(providerJobId: string): Promise<{ state: "pending" | "completed" | "failed"; url?: string; raw?: string }> {
  if (Deno.env.get("POYO_API_KEY")) {
    const r = await fetch(`https://api.poyo.ai/api/generate/status/${providerJobId}`, {
      headers: { Authorization: `Bearer ${Deno.env.get("POYO_API_KEY")}` },
    });
    const text = await r.text();
    if (!r.ok) throw new Error(`poyo status ${r.status}: ${text.slice(0, 500)}`);
    const j = JSON.parse(text);
    const st = String(j.data?.status ?? "").toLowerCase();
    if (st === "finished") {
      const url = j.data?.files?.[0]?.file_url;
      return url ? { state: "completed", url } : { state: "failed", raw: `finished but no file_url: ${text.slice(0, 400)}` };
    }
    if (st === "failed") return { state: "failed", raw: String(j.data?.error_message ?? text).slice(0, 500) };
    return { state: "pending" };
  }
  const r = await fetch(`${providerBase()}/videos/${providerJobId}`, { headers: providerHeaders() });
  const text = await r.text();
  if (!r.ok) throw new Error(`provider status ${r.status}: ${text.slice(0, 500)}`);
  const j = JSON.parse(text);
  const s = String(j.status ?? j.data?.status ?? "").toLowerCase();
  if (["completed", "succeeded", "success", "done"].includes(s)) {
    const url = j.video_url ?? j.output?.url ?? j.output?.[0]?.url ?? j.data?.[0]?.url ?? j.data?.video_url ?? j.result?.url ?? j.url;
    if (!url) return { state: "failed", raw: `completed but no video url found: ${text.slice(0, 400)}` };
    return { state: "completed", url };
  }
  if (["failed", "error", "canceled", "cancelled"].includes(s)) return { state: "failed", raw: text.slice(0, 500) };
  return { state: "pending" };
}
// ---------------------------------------------------------------------------

function sample<T>(arr: T[], n: number): T[] {
  if (arr.length <= n) return arr;
  return Array.from({ length: n }, (_, i) => arr[Math.round((i * (arr.length - 1)) / (n - 1))]);
}

async function rehostSources(sb: any, propertyId: string, urls: string[], supaHost: string): Promise<string[]> {
  const out: string[] = [];
  for (let i = 0; i < urls.length; i++) {
    const u = urls[i];
    try {
      if (new URL(u).host === supaHost) { out.push(u); continue; }
      const resp = await fetch(u, { headers: { "User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/120.0.0.0 Safari/537.36", Accept: "image/*,*/*;q=0.8" } });
      if (!resp.ok) continue;
      const ct = resp.headers.get("content-type") || "image/jpeg";
      const ext = ct.includes("png") ? "png" : ct.includes("webp") ? "webp" : "jpg";
      const path = `walkthrough-src/${propertyId}/${i}.${ext}`;
      const { error } = await sb.storage.from(SRC_BUCKET).upload(path, new Uint8Array(await resp.arrayBuffer()), { contentType: ct, upsert: true });
      if (error) continue;
      out.push(sb.storage.from(SRC_BUCKET).getPublicUrl(path).data.publicUrl);
    } catch { /* skip bad image */ }
  }
  return out;
}

async function saveJob(sb: any, job: any) {
  if (!job.result_url) throw new Error("No video to save yet");
  const resp = await fetch(job.result_url);
  if (!resp.ok) throw new Error(`Could not fetch video (${resp.status})`);
  const bytes = new Uint8Array(await resp.arrayBuffer());
  const path = `${job.property_id}/walkthrough-${Date.now()}.mp4`;
  const { error: upErr } = await sb.storage.from(VIDEO_BUCKET).upload(path, bytes, { contentType: "video/mp4", upsert: true });
  if (upErr) throw upErr;
  const publicUrl = sb.storage.from(VIDEO_BUCKET).getPublicUrl(path).data.publicUrl;

  // Replace any earlier saved walkthrough for this property.
  const { data: prev } = await sb.from("walkthrough_jobs").select("id,saved_row_id,saved_path")
    .eq("property_id", job.property_id).eq("status", "saved").neq("id", job.id);
  for (const p of prev ?? []) {
    if (p.saved_row_id) await sb.from("property_images").delete().eq("id", p.saved_row_id);
    if (p.saved_path) await sb.storage.from(VIDEO_BUCKET).remove([p.saved_path]);
    await sb.from("walkthrough_jobs").update({ status: "completed", saved_row_id: null, saved_path: null }).eq("id", p.id);
  }

  // Same row shape Home.tsx handleVideoUpload inserts.
  const { data: imgs } = await sb.from("property_images").select("position").eq("property_id", job.property_id).order("position", { ascending: true }).limit(1);
  const minPos = imgs?.length ? imgs[0].position : 0;
  await sb.from("property_images").update({ is_main: false }).eq("property_id", job.property_id).eq("is_main", true);
  const { data: row, error: insErr } = await sb.from("property_images").insert({
    property_id: job.property_id, url: publicUrl, position: minPos - 1,
    is_featured: false, is_main: true, is_background: false, media_type: "video",
  }).select().single();
  if (insErr) throw insErr;
  const { data: updated } = await sb.from("walkthrough_jobs")
    .update({ status: "saved", saved_row_id: row.id, saved_path: path, result_url: publicUrl, updated_at: new Date().toISOString() })
    .eq("id", job.id).select().single();
  return updated;
}

async function notifyReady(sb: any, job: any) {
  const { data: settings } = await sb.from("walkthrough_settings").select("ready_email_enabled").eq("id", 1).single();
  if (!settings?.ready_email_enabled || job.kind !== "auto" || !job.owner_id) return;
  // Claim the send first so concurrent polls can't email twice.
  const { data: claimed } = await sb.from("walkthrough_jobs").update({ email_sent_at: new Date().toISOString() })
    .eq("id", job.id).is("email_sent_at", null).select("id");
  if (!claimed?.length) return;
  const { data: prop } = await sb.from("properties").select("*").eq("id", job.property_id).single();
  const { data: prof } = await sb.from("profiles").select("*").eq("id", job.owner_id).single();
  if (!prop?.slug || !prof?.email) return;
  await sendWalkthroughReadyEmail({
    to: prof.email,
    firstName: (prof.full_name ?? "").split(" ")[0] || null,
    propertyName: prop.property_headline || prop.property_title || prop.title || prop.name || "your property",
    siteUrl: `https://www.propbook.pro/props/${prop.slug}/`,
    videoUrl: job.result_url,
    heroUrl: (prop.images ?? []).find((x: unknown) => typeof x === "string" && !/\.(mp4|mov|webm)(\?|$)/i.test(x as string)) ?? null,
  });
}

async function refreshJob(sb: any, job: any) {
  if (job.status !== "pending" || !job.provider_job_id) return job;
  try {
    const st = await readProviderStatus(job.provider_job_id);
    if (st.state === "pending") return job;
    if (st.state === "failed") {
      const { data } = await sb.from("walkthrough_jobs").update({ status: "failed", error: st.raw ?? "failed", updated_at: new Date().toISOString() }).eq("id", job.id).select().single();
      return data;
    }
    const { data } = await sb.from("walkthrough_jobs").update({ status: "completed", result_url: st.url, updated_at: new Date().toISOString() }).eq("id", job.id).select().single();
    // Auto previews save themselves so prospects see the video on their draft site.
    if (data.kind !== "auto") return data;
    const saved = await saveJob(sb, data);
    await notifyReady(sb, saved).catch((e) => console.error("[generate-walkthrough] notify error", e));
    return saved;
  } catch (e) {
    console.error("[generate-walkthrough] refresh error", e);
    return job; // transient; try again next poll
  }
}

async function backgroundPoll(sb: any, jobId: string) {
  for (let i = 0; i < 16; i++) {
    await new Promise((r) => setTimeout(r, 15000));
    const { data: job } = await sb.from("walkthrough_jobs").select("*").eq("id", jobId).single();
    if (!job || job.status !== "pending") return;
    const next = await refreshJob(sb, job);
    if (next.status !== "pending") return;
  }
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response(null, { status: 200, headers: cors });
  try {
    const url = Deno.env.get("SUPABASE_URL")!;
    const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
    const sb = createClient(url, serviceKey);
    const body = await req.json().catch(() => ({}));
    const bearer = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "");
    const internal = bearer === serviceKey;

    // Manual request: email the team to make the video by hand. Needs no video
    // provider, so it is handled before the kill-switch check below.
    if (body.action === "request") {
      if (internal) return json({ error: "Not allowed" }, 403);
      const { data: ru } = await sb.auth.getUser(bearer);
      const reqUserId = ru?.user?.id ?? null;
      if (!reqUserId) return json({ error: "Please sign in." }, 401);
      const { data: rp } = await sb.from("properties").select("*").eq("id", body.propertyId).single();
      if (!rp) return json({ error: "Property not found" }, 404);
      if (rp.owner_id !== reqUserId) return json({ error: "Not allowed" }, 403);
      if (!COMPED_SLUGS.includes(rp.slug)) {
        const { data: prof } = await sb.from("profiles").select("stripe_subscription_plan,stripe_subscription_status").eq("id", reqUserId).single();
        const okPlan = ["growth", "spotlight"].includes(prof?.stripe_subscription_plan ?? "");
        const okStatus = ["active", "trialing"].includes(prof?.stripe_subscription_status ?? "");
        if (!okPlan || !okStatus) return json({ error: "Walkthrough videos need a Tier 2 subscription." }, 402);
      }
      // Bot protection: one request per property per 24 hours.
      const dayAgo = new Date(Date.now() - 24 * 3600_000).toISOString();
      const { data: recent } = await sb.from("walkthrough_requests").select("id,created_at")
        .eq("property_id", rp.id).gte("created_at", dayAgo).limit(1);
      if (recent?.length) return json({ ok: true, already: true, requestedAt: recent[0].created_at });
      const { data: reqRow, error: reqErr } = await sb.from("walkthrough_requests")
        .insert({ property_id: rp.id, owner_id: reqUserId }).select().single();
      if (reqErr) return json({ error: "Could not save your request. Please try again." }, 500);
      const { data: oprof } = await sb.from("profiles").select("*").eq("id", reqUserId).single();
      const ownerEmail = oprof?.email || ru?.user?.email || "";
      const sent = await sendWalkthroughRequestEmail({
        ownerEmail,
        ownerName: oprof?.full_name ?? null,
        propertyName: rp.property_headline || rp.property_title || rp.title || rp.name || rp.slug,
        slug: rp.slug,
        siteUrl: `https://www.propbook.pro/props/${rp.slug}/`,
        photoCount: (rp.images ?? []).filter((x: unknown) => typeof x === "string").length,
      });
      if (sent) await sb.from("walkthrough_requests").update({ emailed_at: new Date().toISOString() }).eq("id", reqRow.id);
      else console.error("[generate-walkthrough] request email failed for", rp.slug);
      return json({ ok: true, requestedAt: reqRow.created_at });
    }

    const { data: settings } = await sb.from("walkthrough_settings").select("*").eq("id", 1).single();
    if (!settings?.enabled) return json({ error: "Walkthrough videos are currently turned off." }, 503);

    // Resolve caller
    let userId: string | null = null;
    if (!internal) {
      const { data: u } = await sb.auth.getUser(bearer);
      userId = u?.user?.id ?? null;
      if (!userId) return json({ error: "Please sign in." }, 401);
    }

    async function loadOwnedJob(jobId: string) {
      const { data: job } = await sb.from("walkthrough_jobs").select("*").eq("id", jobId).single();
      if (!job) return { error: json({ error: "Job not found" }, 404) };
      if (!internal) {
        const { data: p } = await sb.from("properties").select("owner_id").eq("id", job.property_id).single();
        if (p?.owner_id !== userId) return { error: json({ error: "Not allowed" }, 403) };
      }
      return { job };
    }

    if (body.action === "status") {
      const r = await loadOwnedJob(body.jobId);
      if (r.error) return r.error;
      return json({ job: await refreshJob(sb, r.job) });
    }

    if (body.action === "save") {
      const r = await loadOwnedJob(body.jobId);
      if (r.error) return r.error;
      if (r.job.status !== "completed") return json({ error: "Video isn't ready to save." }, 400);
      return json({ job: await saveJob(sb, r.job) });
    }

    if (body.action !== "start") return json({ error: "Unknown action" }, 400);

    const kind = body.kind === "auto" ? "auto" : "manual";
    if (kind === "auto" && !internal) return json({ error: "Not allowed" }, 403);
    if (kind === "auto" && !settings.auto_build_enabled) return json({ skipped: "auto build off" });

    const { data: prop } = await sb.from("properties")
      .select("id,slug,owner_id,status,images").eq("id", body.propertyId).single();
    if (!prop) return json({ error: "Property not found" }, 404);

    if (kind === "manual") {
      if (prop.owner_id !== userId) return json({ error: "Not allowed" }, 403);
      if (!COMPED_SLUGS.includes(prop.slug)) {
        const { data: prof } = await sb.from("profiles").select("stripe_subscription_plan,stripe_subscription_status").eq("id", userId).single();
        const okPlan = ["growth", "spotlight"].includes(prof?.stripe_subscription_plan ?? "");
        const okStatus = ["active", "trialing"].includes(prof?.stripe_subscription_status ?? "");
        if (!okPlan || !okStatus) return json({ error: "Walkthrough videos need a Tier 2 subscription." }, 402);
      }
    } else if (prop.status !== "draft") {
      return json({ skipped: "not a draft" });
    }

    const photos: string[] = (prop.images ?? []).filter((x: unknown) => typeof x === "string" && !/\.(mp4|mov|webm)(\?|$)/i.test(x as string));
    if (photos.length < 4) return json({ error: "Need at least 4 photos to build a walkthrough." }, 400);

    // Already building? Return it instead of starting (and paying for) another.
    const fifteenAgo = new Date(Date.now() - 15 * 60_000).toISOString();
    const { data: inflight } = await sb.from("walkthrough_jobs").select("*")
      .eq("property_id", prop.id).eq("status", "pending").gt("created_at", fifteenAgo).limit(1);
    if (inflight?.length) return json({ job: inflight[0] });

    // Spend caps
    const dayStart = new Date(); dayStart.setUTCHours(0, 0, 0, 0);
    const { count: todayAll } = await sb.from("walkthrough_jobs").select("id", { count: "exact", head: true }).neq("status", "failed").gte("created_at", dayStart.toISOString());
    if ((todayAll ?? 0) >= settings.daily_cap) return kind === "auto" ? json({ skipped: "daily cap" }) : json({ error: "Daily walkthrough limit reached. Please try again tomorrow." }, 429);
    const { count: todayOwner } = await sb.from("walkthrough_jobs").select("id", { count: "exact", head: true }).eq("owner_id", prop.owner_id).neq("status", "failed").gte("created_at", dayStart.toISOString());
    if ((todayOwner ?? 0) >= settings.per_owner_daily) return kind === "auto" ? json({ skipped: "owner cap" }) : json({ error: "You've reached today's walkthrough limit. Please try again tomorrow." }, 429);

    // Claim the slot first (the unique index stops duplicate auto jobs).
    const { data: job, error: jobErr } = await sb.from("walkthrough_jobs")
      .insert({ property_id: prop.id, owner_id: prop.owner_id, kind, status: "pending" }).select().single();
    if (jobErr) return kind === "auto" ? json({ skipped: "already built" }) : json({ error: jobErr.message }, 500);

    try {
      const refs = await rehostSources(sb, prop.id, sample(photos, MAX_REFS), new URL(url).host);
      if (refs.length < 4) throw new Error(`Only ${refs.length} photos were reachable`);
      const prompt = buildPrompt(refs.length);
      const providerJobId = await submitToProvider(prompt, refs);
      const { data: started } = await sb.from("walkthrough_jobs").update({ provider_job_id: providerJobId, prompt, updated_at: new Date().toISOString() }).eq("id", job.id).select().single();
      if (kind === "auto") EdgeRuntime?.waitUntil(backgroundPoll(sb, job.id));
      return json({ job: started });
    } catch (e) {
      const { data: failed } = await sb.from("walkthrough_jobs").update({ status: "failed", error: String((e as Error).message).slice(0, 800), updated_at: new Date().toISOString() }).eq("id", job.id).select().single();
      console.error("[generate-walkthrough] start failed", e);
      return json({ job: failed });
    }
  } catch (err) {
    console.error("[generate-walkthrough] error", err);
    return json({ error: "Internal server error" }, 500);
  }
});
