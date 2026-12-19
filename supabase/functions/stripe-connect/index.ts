import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import Stripe from "npm:stripe@14.11.0";
import { createClient } from "npm:@supabase/supabase-js@2.39.7";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization, X-Client-Info, Apikey",
};

// David/Claude 2026-10-24: every connected account used to be hardcoded to
// country: "US" -- meaning no host outside the US could ever get paid out in
// their own currency, and the 2 places below that read/pay out a balance
// assumed "usd" too, which would've silently shown $0 for a GBP account. Both
// fixed together: the host now picks their country at onboarding (client
// sends it on create_account_link), and everywhere we touch a balance we look
// up its real settlement currency from the account's own country instead of
// assuming USD. Stripe's cross-border payouts feature (platform in US, UK,
// EEA, Canada or Switzerland paying out to a connected account in any of
// those same regions) is what makes a GB-country account work at all under a
// US-country platform -- see docs.stripe.com/connect/cross-border-payouts-to-recipients.
// Extend this map as more regions are supported.
const SUPPORTED_ACCOUNT_COUNTRIES: Record<string, string> = {
  US: "usd",
  GB: "gbp",
};
const DEFAULT_ACCOUNT_COUNTRY = "US";

function currencyForCountry(country: string | null | undefined): string {
  return SUPPORTED_ACCOUNT_COUNTRIES[country || ""] || "usd";
}


Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") {
    return new Response(null, { status: 200, headers: corsHeaders });
  }

  try {
    const stripeKey = Deno.env.get("STRIPE_SECRET_KEY");
    if (!stripeKey) throw new Error("STRIPE_SECRET_KEY not configured");

    const supabase = createClient(
      Deno.env.get("SUPABASE_URL")!,
      Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!
    );

    const authHeader = req.headers.get("Authorization");
    if (!authHeader) throw new Error("No authorization header");

    const token = authHeader.replace("Bearer ", "");
    const { data: { user }, error: authError } = await supabase.auth.getUser(token);
    if (authError || !user) {
      // User not authenticated or token expired/invalid — return empty account rather than crashing
      return new Response(JSON.stringify({ account: null }), {
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const stripe = new Stripe(stripeKey, { apiVersion: "2023-10-16" });

    // GET — return connect account data + balance for the user's property
    if (req.method === "GET") {
      // Find the property owned by this user
      // First try property owned by user
      const { data: property } = await supabase
        .from("properties")
        .select("id, stripe_account_id, stripe_account_status")
        .eq("owner_id", user.id)
        .maybeSingle();


      let accountId = property?.stripe_account_id;

      // Fallback: check profile
      if (!accountId) {
        const { data: profile } = await supabase
          .from("profiles")
          .select("stripe_account_id")
          .eq("id", user.id)
          .maybeSingle();
        accountId = profile?.stripe_account_id || null;
      }


      // NOTE: The old "orphaned property" fallback was removed — it could pick up
      // any user's Stripe account from properties with null owner_id, causing the wrong
      // account to show in the Banking section. Stripe account must now be tied to
      // either the user's property (owner_id = user.id) or their profile.

      if (!accountId) {
        return new Response(JSON.stringify({ account: null }), {
          headers: { ...corsHeaders, "Content-Type": "application/json" },
        });
      }

      const [account, balance] = await Promise.all([
        stripe.accounts.retrieve(accountId),
        stripe.balance.retrieve({ stripeAccount: accountId }),
      ]);

      // Fetch bank account details
      let bankAccount: { bank_name: string; last4: string; account_holder_name: string } | null = null;
      try {
        const externalAccounts = await stripe.accounts.listExternalAccounts(accountId, { object: 'bank_account', limit: 1 });
        if (externalAccounts.data.length > 0) {
          const bank = externalAccounts.data[0] as any;
          bankAccount = {
            bank_name: bank.bank_name,
            last4: bank.last4,
            account_holder_name: bank.account_holder_name,
          };
        }
      } catch {
        // Non-fatal — bank account info is optional
      }

      const currency = currencyForCountry(account.country);
      const available = balance.available.find(b => b.currency === currency)?.amount ?? 0;
      const pending = balance.pending.find(b => b.currency === currency)?.amount ?? 0;

      return new Response(
        JSON.stringify({
          account_id: account.id,
          charges_enabled: account.charges_enabled,
          payouts_enabled: account.payouts_enabled,
          details_submitted: account.details_submitted,
          business_name: (account as any).business_profile?.name || account.email || "",
          email: account.email || "",
          available_balance: available,
          pending_balance: pending,
          currency,
          country: account.country,
          bank_account: bankAccount,
          // David 2026-10-20: raw Stripe requirement codes -- StripeConnectSetup.tsx
          // maps these to plain English so the host can see exactly what's still
          // needed without leaving PropBook or digging through the Stripe Dashboard.
          requirements_past_due: account.requirements?.past_due || [],
          requirements_currently_due: account.requirements?.currently_due || [],
        }),
        { headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    // POST
    const body = await req.json();
    const { action, return_url } = body;
    // Host-selected country for a brand-new account, e.g. "US" or "GB" --
    // ignored once an account already exists, since Stripe fixes an
    // account's country permanently at creation. Falls back to US for any
    // older client that doesn't send one yet.
    const requestedCountry = SUPPORTED_ACCOUNT_COUNTRIES[body.country] ? body.country : DEFAULT_ACCOUNT_COUNTRY;

    if (action === "create_account_link") {
      // Find or validate property ownership
      const { data: property } = await supabase
        .from("properties")
        .select("id, stripe_account_id, title")
        .eq("owner_id", user.id)
        .maybeSingle();

      let accountId = property?.stripe_account_id;

      if (!accountId) {
        // Create a new Express account scoped to this property/user
        const account = await stripe.accounts.create({
          type: "express",
          country: requestedCountry,
          email: user.email,
          business_profile: {
            name: property?.title || undefined,
            url: undefined,
          },
          capabilities: {
            card_payments: { requested: true },
            transfers: { requested: true },
          },
          metadata: {
            user_id: user.id,
            property_id: property?.id || "",
          },
        });
        accountId = account.id;

        // Store on the property row so it is property-scoped
        if (property?.id) {
          await supabase
            .from("properties")
            .update({ stripe_account_id: accountId, stripe_account_status: "pending" })
            .eq("id", property.id);
        }

        // Also keep a copy on the profile for backwards-compat lookup
        await supabase
          .from("profiles")
          .update({ stripe_account_id: accountId, stripe_account_status: "pending" })
          .eq("id", user.id);
      }

      const accountLink = await stripe.accountLinks.create({
        account: accountId,
        refresh_url: return_url || `${Deno.env.get("SUPABASE_URL")}/`,
        return_url: return_url || `${Deno.env.get("SUPABASE_URL")}/`,
        type: "account_onboarding",
      });

      return new Response(
        JSON.stringify({ url: accountLink.url }),
        { headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    if (action === "payout") {
      // Resolve account from property
      const { data: property } = await supabase
        .from("properties")
        .select("id, stripe_account_id")
        .eq("owner_id", user.id)
        .maybeSingle();

      const accountId = property?.stripe_account_id;
      if (!accountId) throw new Error("No connected Stripe account found");

      const [account, balance] = await Promise.all([
        stripe.accounts.retrieve(accountId),
        stripe.balance.retrieve({ stripeAccount: accountId }),
      ]);
      const payoutCurrency = currencyForCountry(account.country);
      const available = balance.available.find(b => b.currency === payoutCurrency)?.amount ?? 0;
      if (available <= 0) throw new Error("No available balance to pay out");

      // The platform's 2% fee is already collected at booking time via
      // application_fee_amount on the destination charge (see create-payment-intent) —
      // by the time it lands here, `available` is the connected account's own balance,
      // already net of that fee. This handler used to deduct a SECOND 2% and try to
      // sweep it out with `stripe.transfers.create({ destination: "self" })`, which is
      // not a valid Stripe destination and always failed — silently, since the call was
      // wrapped in .catch(() => {}). Net effect: hosts were shorted 2% of every manual
      // payout, and that withheld amount never went anywhere (not to the platform, since
      // the transfer failed; not to the host, since it was excluded from the payout) — it
      // just sat stuck in the connected account's balance. Fixed: pay out the full
      // available balance, no second deduction.
      const payout = await stripe.payouts.create(
        { amount: available, currency: payoutCurrency },
        { stripeAccount: accountId }
      );

      return new Response(
        JSON.stringify({ payout_id: payout.id, amount: available, currency: payoutCurrency, fee: 0 }),
        { headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    if (action === "get_dashboard_link") {
      const { data: property } = await supabase
        .from("properties")
        .select("stripe_account_id")
        .eq("owner_id", user.id)
        .maybeSingle();

      const accountId = property?.stripe_account_id;
      if (!accountId) throw new Error("No connected Stripe account");

      const loginLink = await stripe.accounts.createLoginLink(accountId);
      return new Response(
        JSON.stringify({ url: loginLink.url }),
        { headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    if (action === "create_onboarding_session") {
      // Find or create the Stripe Connect Express account for this user
      const { data: property } = await supabase
        .from("properties")
        .select("id, stripe_account_id, title")
        .eq("owner_id", user.id)
        .maybeSingle();


      let accountId = property?.stripe_account_id;

      if (!accountId) {
        // Create a new Express account scoped to this property/user
        const account = await stripe.accounts.create({
          type: "express",
          country: requestedCountry,
          email: user.email,
          business_profile: {
            name: property?.title || undefined,
          },
          capabilities: {
            card_payments: { requested: true },
            transfers: { requested: true },
          },
          metadata: {
            user_id: user.id,
            property_id: property?.id || "",
          },
        });
        accountId = account.id;

        if (property?.id) {
          await supabase
            .from("properties")
            .update({ stripe_account_id: accountId, stripe_account_status: "pending" })
            .eq("id", property.id);
        }
        await supabase
          .from("profiles")
          .update({ stripe_account_id: accountId, stripe_account_status: "pending" })
          .eq("id", user.id);
      }

      // Create an AccountLink for embedded onboarding
      const supabaseUrl = Deno.env.get("SUPABASE_URL") || "";
      const accountLink = await stripe.accountLinks.create({
        account: accountId,
        refresh_url: body.return_url || `${supabaseUrl}/`,
        return_url: body.return_url || `${supabaseUrl}/`,
        type: "account_onboarding",
      });

      // Return the AccountLink URL for Stripe's hosted Connect onboarding redirect
      return new Response(
        JSON.stringify({ url: accountLink.url, account_id: accountId }),
        { headers: { ...corsHeaders, "Content-Type": "application/json" } }
      );
    }

    throw new Error("Unknown action");
  } catch (error) {
    return new Response(
      JSON.stringify({ error: error.message }),
      { status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" } }
    );
  }
});
