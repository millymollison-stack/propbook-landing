import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import Stripe from "npm:stripe@14.11.0";
import { createClient } from "npm:@supabase/supabase-js@2.39.7";

// David 2026-10-18: the auth-hold flow's 24-hour half. create-payment-intent
// now authorizes (holds) the guest's card instead of charging it immediately,
// and the host has 24 hours to approve/deny via capture-booking-payment.
// Stripe's OWN authorization expiry isn't a reliable 24 hours -- it's
// card-network dependent and commonly runs up to 7 days -- so a host who
// never responds would otherwise leave a guest's card held indefinitely.
// This function is meant to run on a schedule (see the pg_cron setup David
// was given alongside this file) and sweeps for exactly that case: a
// booking still "pending" whose card was successfully authorized
// (payment_status "authorized", set by stripe-webhook's
// payment_intent.amount_capturable_updated case) more than 24 hours ago.
// For each, it releases the hold (same effect as a host clicking Deny) and
// emails the guest -- no charge, no silent limbo.
//
// Not a cron job in the Claude session sense -- this is Supabase's own
// pg_cron + pg_net calling this function on a schedule, independent of any
// Claude session.
//
// David/Claude 2026-10-29: second sweep added below for a DIFFERENT gap --
// `bookings` rows are created with status:'pending' the instant a guest
// clicks "Book Now", BEFORE the Stripe payment form even renders, let alone
// before a card is authorized. If the guest closes the tab there (or, like
// David's test, stops because the price looked wrong), that row sits at
// payment_status 'unpaid' or 'pending' (a PaymentIntent exists but never
// reached requires_capture) forever -- the sweep above only ever looks at
// payment_status:'authorized', so an abandoned, never-authorized checkout
// was never cleaned up and sat in the host's "needs approval" queue
// indefinitely (AdminSidebarBundle.tsx now also hides the Approve/Deny
// buttons for these until payment_status reaches 'authorized', but that's
// just the UI -- the stale row was still there otherwise). This second pass
// clears those out after a much shorter window since there's no real card
// hold ticking down on Stripe's side to justify waiting 24h.

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization, X-Client-Info, Apikey",
};

const EXPIRY_HOURS = 24;
const ABANDONED_HOURS = 2;

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") {
    return new Response(null, { status: 200, headers: corsHeaders });
  }

  try {
    const stripeKey = Deno.env.get("STRIPE_SECRET_KEY");
    if (!stripeKey) throw new Error("STRIPE_SECRET_KEY not configured");
    const stripe = new Stripe(stripeKey, { apiVersion: "2023-10-16" });

    const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
    const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
    const supabase = createClient(supabaseUrl, serviceRoleKey);

    const authorizedCutoff = new Date(Date.now() - EXPIRY_HOURS * 60 * 60 * 1000).toISOString();

    // ── Sweep 1: real card holds the host never responded to within 24h ──
    // Cheap DB-only query -- payment_status "authorized" is set by
    // stripe-webhook the moment the card hold succeeds, so this never has
    // to call Stripe just to find candidates.
    const { data: candidates, error: queryError } = await supabase
      .from("bookings")
      .select("id, stripe_payment_intent_id, created_at, property:properties(id, title), user:profiles(id, email, full_name, phone_number)")
      .eq("status", "pending")
      .eq("payment_status", "authorized")
      .lt("created_at", authorizedCutoff);

    if (queryError) throw queryError;

    const results: Array<{ bookingId: string; outcome: string }> = [];

    for (const booking of candidates || []) {
      try {
        if (!booking.stripe_payment_intent_id) {
          results.push({ bookingId: booking.id, outcome: "skipped_no_payment_intent" });
          continue;
        }

        const pi = await stripe.paymentIntents.retrieve(booking.stripe_payment_intent_id);
        if (pi.status === "requires_capture") {
          await stripe.paymentIntents.cancel(booking.stripe_payment_intent_id);
        } else if (pi.status !== "canceled") {
          // Already captured/failed/etc by some other path — don't touch it,
          // just skip; whatever already happened to it is the source of truth.
          results.push({ bookingId: booking.id, outcome: `skipped_pi_status_${pi.status}` });
          continue;
        }

        const denialReason = "We didn't hear back from your host within 24 hours, so the hold on your card has been released automatically.";

        await supabase
          .from("bookings")
          .update({
            status: "denied",
            payment_status: "canceled",
            denial_reason: denialReason,
            updated_at: new Date().toISOString(),
          })
          .eq("id", booking.id);

        const property = Array.isArray(booking.property) ? booking.property[0] : booking.property;
        const user = Array.isArray(booking.user) ? booking.user[0] : booking.user;

        if (user?.email && property?.title) {
          try {
            await fetch(`${supabaseUrl}/functions/v1/send-booking-email`, {
              method: "POST",
              headers: {
                "Content-Type": "application/json",
                Authorization: `Bearer ${serviceRoleKey}`,
                apikey: serviceRoleKey,
              },
              body: JSON.stringify({
                type: "booking_denied",
                booking,
                user,
                property,
                adminEmail: "",
                adminName: "",
                denialReason,
              }),
            });
          } catch (emailErr) {
            console.error(`[expire-pending-bookings] email failed for booking ${booking.id}:`, emailErr);
          }
        }

        results.push({ bookingId: booking.id, outcome: "expired" });
      } catch (err) {
        console.error(`[expire-pending-bookings] failed for booking ${booking.id}:`, err);
        results.push({ bookingId: booking.id, outcome: `error: ${err instanceof Error ? err.message : String(err)}` });
      }
    }

    // ── Sweep 2: abandoned checkouts that never reached a card hold ──
    // No Stripe hold is ticking down for these, so a much shorter window is
    // fine -- 2 hours is long enough that someone mid-checkout isn't caught
    // by it, short enough that the host's queue doesn't fill with dead rows.
    const abandonedCutoff = new Date(Date.now() - ABANDONED_HOURS * 60 * 60 * 1000).toISOString();

    const { data: abandoned, error: abandonedQueryError } = await supabase
      .from("bookings")
      .select("id, stripe_payment_intent_id, payment_status, created_at")
      .eq("status", "pending")
      .in("payment_status", ["unpaid", "pending"])
      .lt("created_at", abandonedCutoff);

    if (abandonedQueryError) throw abandonedQueryError;

    const abandonedResults: Array<{ bookingId: string; outcome: string }> = [];

    for (const booking of abandoned || []) {
      try {
        // Best-effort: if a PaymentIntent exists (guest got as far as opening
        // the card form but never submitted it), cancel it too so it doesn't
        // sit around in Stripe's dashboard. Never fatal to the cleanup if
        // this fails or there's nothing to cancel.
        if (booking.stripe_payment_intent_id) {
          try {
            const pi = await stripe.paymentIntents.retrieve(booking.stripe_payment_intent_id);
            if (pi.status !== "succeeded" && pi.status !== "canceled") {
              await stripe.paymentIntents.cancel(booking.stripe_payment_intent_id);
            }
          } catch (piErr) {
            console.error(`[expire-pending-bookings] PI cleanup failed for booking ${booking.id}:`, piErr);
          }
        }

        await supabase
          .from("bookings")
          .update({
            status: "cancelled",
            payment_status: "canceled",
            denial_reason: "Automatically cancelled -- checkout was never completed within 2 hours.",
            updated_at: new Date().toISOString(),
          })
          .eq("id", booking.id);

        abandonedResults.push({ bookingId: booking.id, outcome: "cancelled_abandoned" });
      } catch (err) {
        console.error(`[expire-pending-bookings] abandoned cleanup failed for booking ${booking.id}:`, err);
        abandonedResults.push({ bookingId: booking.id, outcome: `error: ${err instanceof Error ? err.message : String(err)}` });
      }
    }

    console.log(`[expire-pending-bookings] authorized sweep: checked ${candidates?.length || 0}:`, JSON.stringify(results));
    console.log(`[expire-pending-bookings] abandoned sweep: checked ${abandoned?.length || 0}:`, JSON.stringify(abandonedResults));

    return new Response(
      JSON.stringify({
        checked: candidates?.length || 0,
        results,
        abandonedChecked: abandoned?.length || 0,
        abandonedResults,
      }),
      { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } }
    );
  } catch (error) {
    console.error("expire-pending-bookings error:", error);
    return new Response(JSON.stringify({ error: error.message }), {
      status: 400,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }
});
