// wifi-signup: public endpoint for the guest WiFi page at /props/<slug>/wifi/
// GET  ?slug=<slug>                -> property branding (only if WiFi capture is set up)
// POST {slug,name,email,marketing_opt_in,lang,website} -> saves guest lead, returns WiFi name + password
// verify_jwt is off on purpose: guests are anonymous. The function does its own validation.
import { createClient } from "jsr:@supabase/supabase-js@2";

const ALLOWED = ["https://sidebooker.com", "https://www.sidebooker.com", "https://propbook.pro", "https://www.propbook.pro", "https://propbook.dev", "https://www.propbook.dev"];

function cors(req: Request) {
  const origin = req.headers.get("origin") ?? "";
  const ok = ALLOWED.includes(origin) || /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin);
  return {
    "Access-Control-Allow-Origin": ok ? origin : ALLOWED[1],
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Access-Control-Allow-Headers": "content-type, authorization, apikey, x-client-info",
    "Vary": "Origin",
  };
}

function json(req: Request, body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...cors(req), "Content-Type": "application/json", "Cache-Control": "no-store" },
  });
}

const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
  auth: { persistSession: false },
});

// Several properties can share a slug (test accounts). Use the one that has WiFi capture enabled,
// most recently updated first.
async function findProperty(slug: string) {
  const { data: props, error } = await db
    .from("properties")
    .select("id, property_title, name, hero_image, brand_color, font_accent, site_url, property_wifi!inner(ssid, password, enabled, welcome_message, updated_at)")
    .eq("slug", slug)
    .eq("property_wifi.enabled", true);
  if (error) throw error;
  if (!props || props.length === 0) return null;
  // deno-lint-ignore no-explicit-any
  props.sort((a: any, b: any) => String(b.property_wifi?.updated_at ?? "").localeCompare(String(a.property_wifi?.updated_at ?? "")));
  // deno-lint-ignore no-explicit-any
  return props[0] as any;
}

const EMAIL_RE = /^[^\s@]{1,64}@[^\s@]{1,190}\.[^\s@]{2,}$/;

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: cors(req) });

  try {
    if (req.method === "GET") {
      const slug = new URL(req.url).searchParams.get("slug")?.trim().toLowerCase() ?? "";
      if (!/^[a-z0-9-_]{1,80}$/.test(slug)) return json(req, { error: "bad_slug" }, 400);
      const p = await findProperty(slug);
      if (!p) return json(req, { error: "not_set_up" }, 404);
      const w = Array.isArray(p.property_wifi) ? p.property_wifi[0] : p.property_wifi;
      return json(req, {
        title: p.property_title || p.name,
        hero_image: p.hero_image,
        brand_color: p.brand_color,
        font_accent: p.font_accent,
        site_url: p.site_url,
        welcome_message: w?.welcome_message ?? null,
      });
    }

    if (req.method === "POST") {
      const body = await req.json().catch(() => ({}));
      // Honeypot: real guests never fill the hidden "website" field.
      if (body.website) return json(req, { error: "rejected" }, 400);
      const slug = String(body.slug ?? "").trim().toLowerCase();
      const name = String(body.name ?? "").trim().slice(0, 120);
      const email = String(body.email ?? "").trim().toLowerCase().slice(0, 254);
      const optIn = body.marketing_opt_in === true;
      const lang = body.lang === "es" ? "es" : "en";
      if (!/^[a-z0-9-_]{1,80}$/.test(slug)) return json(req, { error: "bad_slug" }, 400);
      if (name.length < 1) return json(req, { error: "name_required" }, 400);
      if (!EMAIL_RE.test(email)) return json(req, { error: "bad_email" }, 400);

      const p = await findProperty(slug);
      if (!p) return json(req, { error: "not_set_up" }, 404);
      const w = Array.isArray(p.property_wifi) ? p.property_wifi[0] : p.property_wifi;

      // Light abuse guard: max 5 signups per email per property per hour.
      const since = new Date(Date.now() - 3600_000).toISOString();
      const { count } = await db
        .from("guest_leads").select("id", { count: "exact", head: true })
        .eq("property_id", p.id).eq("email", email).gte("created_at", since);
      if ((count ?? 0) < 5) {
        const { error } = await db.from("guest_leads").insert({
          property_id: p.id,
          name,
          email,
          marketing_opt_in: optIn,
          consent_text: optIn ? String(body.consent_text ?? "").slice(0, 500) : null,
          lang,
          source: "wifi",
          user_agent: (req.headers.get("user-agent") ?? "").slice(0, 300),
        });
        if (error) throw error;
      }
      return json(req, { ssid: w.ssid, password: w.password });
    }

    return json(req, { error: "method_not_allowed" }, 405);
  } catch (e) {
    console.error("wifi-signup error", e);
    return json(req, { error: "server_error" }, 500);
  }
});
