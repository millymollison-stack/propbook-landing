import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import Stripe from "npm:stripe@14.11.0";

// David/Claude 2026-12-20: one-time setup function (same pattern as
// setup-growth-price) to create a 100%-off-first-month Stripe coupon +
// human-typeable promotion code, so friends can sign up and test the
// platform for free. Checkout already has allow_promotion_codes: true
// (stripe-subscription/index.ts), so no frontend/checkout code change is
// needed -- this just creates the coupon/code server-side where
// STRIPE_SECRET_KEY lives. Not restricted to one plan -- works on
// Starter, Growth, or Scale, whichever the friend picks at checkout.
// Capped at 25 redemptions so a leaked code can't be abused indefinitely.
// Safe to leave deployed; re-running just makes a duplicate code (which
// will fail with 'code already exists' if run with the same code string).
const SETUP_SECRET = "9bQk2mWpXz7NcR4fVtY8gLhDs3JxE6Aq";
const PROMO_CODE = "FRIENDMONTH";

export default Deno.serve({ verifyJwt: false }, async (req: Request) => {
  const corsHeaders = {
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Methods": "GET, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, apikey",
  };
  if (req.method === "OPTIONS") {
    return new Response(null, { status: 200, headers: corsHeaders });
  }
  const url = new URL(req.url);
  if (url.searchParams.get("key") !== SETUP_SECRET) {
    return new Response(JSON.stringify({ error: "Unauthorized" }),
      { status: 401, headers: { ...corsHeaders, "Content-Type": "application/json" } });
  }

  try {
    const stripeKey = Deno.env.get("STRIPE_SECRET_KEY")!;
    const stripe = new Stripe(stripeKey, { apiVersion: "2023-10-16", httpClient: Stripe.createFetchHttpClient() });

    const coupon = await stripe.coupons.create({
      percent_off: 100,
      duration: "once", // 100% off the first invoice only -- normal billing resumes month 2
      name: "Friends & family - 1 month free",
      max_redemptions: 25,
    });

    const promotionCode = await stripe.promotionCodes.create({
      coupon: coupon.id,
      code: PROMO_CODE,
      max_redemptions: 25,
    });

    return new Response(JSON.stringify({
      success: true,
      code: promotionCode.code,
      couponId: coupon.id,
      promotionCodeId: promotionCode.id,
      note: "Give this code to friends -- they enter it at checkout (promo codes already enabled there). 100% off month 1 on any plan, then bills normally, capped at 25 uses.",
    }, null, 2), { status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" } });
  } catch (err: any) {
    return new Response(JSON.stringify({ error: err.message }),
      { status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" } });
  }
});
