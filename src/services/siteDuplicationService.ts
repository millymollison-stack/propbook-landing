/**
 * SiteDuplicationService — creates a new customer site after Stripe payment
 *
 * PUBLISH FLOW:
 *
 *  Button 1 — "Save Site"
 *    → createNewSiteRecords() — creates property + profile + onboarding records
 *    → status: 'draft', site_url: null — NOT live yet
 *
 *  Button 2 — "Go Live"
 *    → duplicateSiteAfterPayment() — copies clean React SPA to /props/{slug}/
 *    → marks property status: 'active', site_url set — site is now live
 *
 * Deploy mechanism: calls deploy-site edge function → upload.php server-side (no CORS).
 * The SPA HTML is built in-browser, sent to the edge function, which uploads
 * it via upload.php. SEO files are included in the same request.
 */

import { supabase } from '../lib/supabase';
import { createSlug } from './slugService';
import { fetchPropertyDataSnapshot, injectPropertyDataIntoHtml } from './propertySnapshot';

// ─────────────────────────────────────────────
// PUBLISH ATTEMPT CORRELATION ID
// ─────────────────────────────────────────────
// David 2026-09-22: diagnosing the ravenswortha14 "delayed placeholder overwrite"
// bug meant reading raw timestamped edge-function logs and inferring what must
// have run, minutes of archaeology for a single incident. One ID per publish
// attempt, threaded through every client call and every edge function log line
// it touches (save-site-records, deploy-site, migrate-property), turns the next
// "it didn't save" report into a log grep instead. See
// claude/stability-plan-2026-09-22.md, item 4.
const PUBLISH_ATTEMPT_ID_KEY = 'publish_attempt_id';

export function getOrCreatePublishAttemptId(): string {
  try {
    let id = sessionStorage.getItem(PUBLISH_ATTEMPT_ID_KEY);
    if (!id) {
      id = crypto.randomUUID();
      sessionStorage.setItem(PUBLISH_ATTEMPT_ID_KEY, id);
    }
    return id;
  } catch {
    // sessionStorage unavailable (private mode, etc.) — fall back to a
    // per-call id rather than failing the publish over a tracing nicety.
    return crypto.randomUUID();
  }
}

// Call this once a publish attempt fully completes (success or failure) so the
// *next* attempt gets a fresh ID instead of being lumped into the same trace.
export function clearPublishAttemptId(): void {
  try {
    sessionStorage.removeItem(PUBLISH_ATTEMPT_ID_KEY);
  } catch {
    // ignore
  }
}

// Embedded SPA template — avoids CORS issues when deploying from the browser
const SPA_TEMPLATE = `<!DOCTYPE html>
<html lang="en">
  <head>
    <link rel="preconnect" href="https://fonts.googleapis.com">
    <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
    <link href="https://fonts.googleapis.com/css2?family=Playfair+Display:wght@400;700&family=Libre+Baskerville:wght@400;700&family=Oswald:wght@400;500;600;700&family=Sintony:wght@400;700&family=Raleway:wght@400;500;600;700&family=Nixie+One&family=Oleo+Script:wght@400;700&family=Unbounded:wght@400;500;600;700;800;900&family=Urbanist:wght@400;500;600;700&family=Barrio&family=Advent+Pro:wght@400;500;600;700&family=DM+Serif+Display&family=Fraunces:wght@400;700&family=Archivo+Black&display=swap" rel="stylesheet">
    <script>
(function() {
  var saved = localStorage.getItem("site-brand-color");
  if (saved) {
    try {
      var c = JSON.parse(saved);
      document.documentElement.style.setProperty("--brand", c.brand);
      document.documentElement.style.setProperty("--brand-hover", c.brandHover);
      document.documentElement.style.setProperty("--brand-disabled", c.brandDisabled);
    } catch(e) {}
  }
  var savedFont = localStorage.getItem("site-font-accent");
  if (savedFont) {
    document.documentElement.style.setProperty("--font-accent", "'" + savedFont + "', serif");
  }
})();
</script>
    <script>
// If ?paid=true (Stripe return), redirect to main propbook.pro to handle the migration
(function() {
  var params = new URLSearchParams(window.location.search);
  if (params.get('paid') === 'true') {
    var sessionId = params.get('session_id');
    var returnUrl = window.location.href; // Remember where we came from
    sessionStorage.setItem('migration_return_url', returnUrl);
    var redirectUrl = 'https://www.propbook.pro/?paid=true';
    if (sessionId) redirectUrl += '&session_id=' + encodeURIComponent(sessionId);
    window.location.replace(redirectUrl);
    return;
  }
})();
</script>
    <style>:root{--brand:#c355c0;--brand-hover:#b13eae;--brand-disabled:#d392d1;--font-accent:'Playfair Display',serif}</style>
    <meta charset="UTF-8" />
    <link rel="icon" type="image/svg+xml" href="/vite.svg" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>{{PAGE_TITLE}}</title>
    <meta name="description" content="{{META_DESCRIPTION}}" />
    <meta property="og:title" content="{{OG_TITLE}}" />
    <meta property="og:description" content="{{OG_DESCRIPTION}}" />
    <meta property="og:image" content="{{OG_IMAGE}}" />
    <meta property="og:url" content="{{CANONICAL_URL}}" />
    <meta property="og:type" content="website" />
    <meta name="twitter:card" content="summary_large_image" />
    <meta name="twitter:title" content="{{OG_TITLE}}" />
    <meta name="twitter:description" content="{{OG_DESCRIPTION}}" />
    <meta name="twitter:image" content="{{OG_IMAGE}}" />
    <link rel="canonical" href="{{CANONICAL_URL}}" />
{{NOINDEX}}{{GOOGLE_VERIFY}}
    <link rel="stylesheet" href="//propbook.pro/dev/assets/index.css?v=1797738806193" />
    <script>
    // Expose sidebar openers on window so static HTML buttons can call them
    window.__openGuestSidebar = function() {
      var evt = new CustomEvent('open-guest-sidebar');
      document.dispatchEvent(evt);
    };
    window.__openAdminSidebar = function() {
      var evt = new CustomEvent('open-admin-sidebar');
      document.dispatchEvent(evt);
    };
    window.__openLoginModal = function() {
      var evt = new CustomEvent('open-login-modal');
      document.dispatchEvent(evt);
    };
    </script>
  </head>
  <body>
    <div id="root"></div>
    <script type="module" src="//propbook.pro/dev/assets/index.js?v=1797738806193"></script>
  </body>
</html>`;

// ─────────────────────────────────────────────
// SEO FILE GENERATORS
// ─────────────────────────────────────────────

export interface PropertySeoData {
  title: string;
  description: string;
  address: string;
  location: string;
  bedrooms: number | null;
  beds: number | null;
  bathrooms: number | null;
  max_guests: number | null;
  price_per_night: number | null;
  images: string[];
  slug: string;
  site_url: string;
}

export interface SeoFileToggles {
  generate_robots_txt: boolean;
  generate_sitemap_xml: boolean;
  generate_llms_txt: boolean;
  generate_faq_ai_txt: boolean;
}

/** Generate robots.txt for a property site */
export function generateRobotsTxt(slug: string, siteUrl: string): string {
  return `User-agent: *
Allow: /
Disallow: /api/

# AI / LLM crawlers
User-agent: ChatGPT-User
Allow: /
User-agent: OAI-SearchBot
Allow: /
User-agent: Google-Extended
Allow: /
User-agent: PerplexityBot
Allow: /

Sitemap: ${siteUrl}/sitemap.xml
`;
}

/** Generate sitemap.xml for a property site */
export function generateSitemapXml(prop: PropertySeoData): string {
  const now = new Date().toISOString().split('T')[0];
  const loc = prop.site_url || `https://www.propbook.pro/props/${prop.slug}`;
  const price = prop.price_per_night ? ` from $${prop.price_per_night}/night` : '';
  const descSnippet = prop.description ? prop.description.slice(0, 120).replace(/<[^>]+>/g, '') : '';
  return `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
  <url>
    <loc>${loc}/</loc>
    <lastmod>${now}</lastmod>
    <changefreq>weekly</changefreq>
    <priority>1.0</priority>
  </url>
</urlset>
`;
}

/** Generate llms.txt — plain-text description for LLMs */
export function generateLlmsTxt(prop: PropertySeoData): string {
  const title = prop.title || 'Vacation Rental Property';
  const location = prop.address || prop.location || 'Location TBD';
  const desc = prop.description || '';
  const bedrooms = prop.bedrooms ?? '?';
  const beds = prop.beds ?? '?';
  const baths = prop.bathrooms ?? '?';
  const maxGuests = prop.max_guests ?? '?';
  const price = prop.price_per_night ? `$${prop.price_per_night}` : 'TBD';
  const images = prop.images && prop.images.length > 0 ? prop.images.slice(0, 3) : [];

  const lines = [
    `# ${title}`,
    ``,
    `## About This Property`,
    desc || 'A vacation rental property listed on PropBook.',
    ``,
    `## Location`,
    location,
    ``,
    `## Property Details`,
    `- Bedrooms: ${bedrooms}`,
    `- Beds: ${beds}`,
    `- Bathrooms: ${baths}`,
    `- Maximum Guests: ${maxGuests}`,
    ``,
    `## Pricing`,
    `From ${price} per night`,
    ``,
    `## How to Book`,
    `Visit the property website to check availability and make a booking directly.`,
    ``,
    `## Contact`,
    `Book through the property listing page or contact the host via the website.`,
  ];

  if (images.length > 0) {
    lines.push(``);
    lines.push(`## Images`);
    images.forEach((img, i) => {
      lines.push(`[Property Image ${i + 1}] ${img}`);
    });
  }

  return lines.join('\n');
}

/** Generate faq-ai.txt — FAQ Q&A pairs for AI crawlers */
export function generateFaqAiTxt(prop: PropertySeoData): string {
  const title = prop.title || 'this property';
  const bedrooms = prop.bedrooms ?? '?';
  const beds = prop.beds ?? '?';
  const baths = prop.bathrooms ?? '?';
  const maxGuests = prop.max_guests ?? '?';
  const location = prop.address || prop.location || 'the property location';
  const price = prop.price_per_night ? `$${prop.price_per_night}` : 'TBD';

  return `FAQ — ${title}

Q: What type of property is this?
A: This is a vacation rental property located in ${location}. It is listed on PropBook, a direct booking platform for vacation rentals.

Q: How many bedrooms and guests does ${title} accommodate?
A: The property has ${bedrooms} bedroom(s), ${beds} bed(s), ${baths} bathroom(ies), and can accommodate up to ${maxGuests} guest(s).

Q: What is the price per night?
A: Nightly rates start from ${price}. Final pricing depends on the season and length of stay.

Q: What amenities are available?
A: The property includes amenities such as a kitchen, WiFi, air conditioning, and more. Check the property listing for the full amenities list.

Q: What are the check-in and check-out times?
A: Standard check-in is at 3:00 PM and check-out is at 11:00 AM. These times may vary — contact the host for specific arrangements.

Q: Is there a cancellation policy?
A: Yes. The cancellation policy is set by the host and is displayed on the property booking page. Please review it before confirming your reservation.

Q: How do I book ${title}?
A: You can book directly through the property website. Select your dates, review the house rules and cancellation policy, and complete the booking with secure payment.

Q: Are pets allowed?
A: Pet policies vary by property. Please check the property listing or contact the host directly to confirm whether pets are permitted.
`;
}


/** Generate the generic guest WiFi sign-up page (props/<slug>/wifi/index.html).
 *  One file serves every property -- it reads its own slug from
 *  location.pathname at runtime, reads look/branding from the property's own
 *  published page, and reads WiFi credentials live from the wifi-signup edge
 *  function, which is driven directly by whatever SSID/password the owner
 *  saved in the Guestlist panel's WiFi section for that property. So no
 *  per-property templating is needed here -- the same static file works for
 *  every slug, and it auto-links to each property's own Guestlist WiFi info.
 *  If a property hasn't set up WiFi capture yet, the page just shows
 *  "WiFi sign-up isn't set up for this property yet" instead of erroring.
 *
 *  David 2026-12-20: "I want this function to be active for all sites that
 *  are created going forward. I want this to be auto linked to the info
 *  plugged into the guestlist section of the sidebar." Previously this page
 *  only existed because it had been hand-deployed directly on the server for
 *  surfhousebaja; every other property had no WiFi page at all. Shipping it
 *  from here means every publish (new site or republish) now deploys it
 *  automatically to props/<slug>/wifi/index.html.
 *
 *  Includes the 2026-12-20 fix for the missing-background-image bug (a
 *  property's main/hero media can be a video, which CSS background-image
 *  can't render -- siteLook() now skips video entries) and the WiFi card
 *  not being vertically centered (main{justify-content:center}). */
export function generateWifiPageHtml(): string {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta name="robots" content="noindex, nofollow">
<title>Guest WiFi</title>
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700&family=Playfair+Display:wght@400;700&display=swap">
<!-- Shared PropBook design system: .hero-title, .field-dark, .btn, val-color (--brand) -->
<link rel="stylesheet" href="https://propbook.pro/dev/assets/index.css">
<style>
/*
  PropBook guest WiFi page. One file serves every property:
  /props/<slug>/wifi/index.html reads <slug> from the URL.
  Look (photo, name, brand colour) is read from the property's own published
  page (/props/<slug>/ window.__PROPERTY_DATA__), so it always matches the live
  site. WiFi details come from the wifi-signup edge function; the password is
  never in this file.
  Uses the site's own classes: .hero-title (headline), .field-dark (inputs),
  .btn (buttons, val-color = the live site's --brand).
  Translation: the site's Elfsight translator (same widget as the site nav).
*/
:root{
  --brand:#c355c0; --ink:#fff; --muted:rgba(255,255,255,.82); --err:#FFD2CC;
  --font-accent:'Playfair Display'; --body:"Inter",system-ui,-apple-system,"Segoe UI",sans-serif;
}
*{box-sizing:border-box}
html,body{margin:0;min-height:100%;color:var(--ink);font-family:var(--body);font-size:16px;line-height:1.5;-webkit-text-size-adjust:100%}
body{background:#0b2230}
.bg{position:fixed;inset:0;background:#0b2230 center/cover no-repeat;z-index:0}
.bg::after{content:"";position:absolute;inset:0;background:linear-gradient(180deg,rgba(0,0,0,.25) 0%,rgba(0,0,0,.45) 100%)}
main{position:relative;z-index:1;min-height:100vh;min-height:100dvh;display:flex;flex-direction:column;justify-content:center;align-items:center;
  padding:calc(24px + env(safe-area-inset-top)) max(16px,env(safe-area-inset-right)) calc(24px + env(safe-area-inset-bottom)) max(16px,env(safe-area-inset-left))}
.card{width:100%;max-width:440px;background:rgba(255,255,255,.2);backdrop-filter:blur(10px);-webkit-backdrop-filter:blur(10px);
  border:1px solid rgba(255,255,255,.15);border-radius:.5rem;padding:18px 20px 20px;display:flex;flex-direction:column;gap:12px}
.top{display:flex;justify-content:space-between;align-items:center;gap:10px;min-height:32px}
.badge{display:inline-flex;align-items:center;gap:6px;font-weight:600;font-size:12.5px;letter-spacing:.1em;text-transform:uppercase;
  background:rgba(255,255,255,.2);border:1px solid rgba(255,255,255,.3);padding:5px 11px;border-radius:999px}
.card h1.hero-title{text-align:center;width:100%;margin:0 !important;text-wrap:balance;color:#fff !important;text-shadow:0 2px 12px rgba(0,0,0,.25)}
.translate{min-height:28px;display:flex;justify-content:flex-start}
/* tighten the shared stylesheet's global p/label spacing inside the card */
.card p,.card label{margin:0 !important;padding:0 !important}
.card form > div{gap:10px !important}
.card label.f{gap:4px}
p{margin:0}
.muted{color:var(--muted);font-size:15px}
label.f{display:flex;flex-direction:column;gap:6px;font-weight:600;font-size:14px}
.card .field-dark.field-dark{max-width:none;margin:0;font-size:16px}
.card .btn{width:100%;max-width:none;margin:0}
.card .btn:disabled{opacity:.6}
.btn:focus-visible,.direct:focus-visible{outline:3px solid #fff;outline-offset:2px}
.err{color:var(--err);font-size:14px;font-weight:600}
.hp{position:absolute;left:-9999px;width:1px;height:1px;overflow:hidden}
.done{display:flex;flex-direction:column;gap:12px}
.ok{display:flex;justify-content:center;align-items:center;gap:8px;font-family:var(--font-accent),serif;font-weight:400;font-size:24px;transform:scaleY(1.2)}
.cred{background:#ffffff1a;border:1px solid rgba(255,255,255,.3);color:#fff;border-radius:6px;padding:12px 14px;display:flex;flex-direction:column;gap:2px}
.cred span{font-size:12px;font-weight:600;letter-spacing:.06em;text-transform:uppercase;color:rgba(255,255,255,.7)}
.cred .row{display:flex;justify-content:space-between;align-items:center;gap:10px}
.cred b{font-size:20px;word-break:break-all;font-family:ui-monospace,SFMono-Regular,Menlo,monospace}
.card .btn.copy{width:auto;padding:8px 14px;font-size:14px;white-space:nowrap;flex:none}
.steps{font-size:15px;line-height:1.45;text-align:center;color:var(--muted)}
.card .btn.direct{display:block;text-decoration:none;font-size:1rem}
.foot{text-align:center;font-size:12px;color:rgba(255,255,255,.75);margin-top:16px}
.foot a{color:inherit}
[hidden]{display:none!important}
@media (prefers-reduced-motion:no-preference){.card{animation:up .35s ease-out both}@keyframes up{from{transform:translateY(8px);opacity:.6}to{transform:none;opacity:1}}}
</style>
</head>
<body>
<div class="bg" id="bg" aria-hidden="true"></div>
<main>
  <div class="card">
    <div class="top">
      <div class="translate"><div class="elfsight-app-723b3461-972c-4953-af10-a9662ce4a71b" data-elfsight-app-lazy></div></div>
      <span class="badge"><svg width="14" height="14" viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M12 18.5a1.75 1.75 0 1 1 0 3.5 1.75 1.75 0 0 1 0-3.5Zm0-5a6.5 6.5 0 0 1 4.6 1.9l-1.4 1.4a4.5 4.5 0 0 0-6.4 0l-1.4-1.4A6.5 6.5 0 0 1 12 13.5Zm0-5a11.5 11.5 0 0 1 8.1 3.4l-1.4 1.4a9.5 9.5 0 0 0-13.4 0l-1.4-1.4A11.5 11.5 0 0 1 12 8.5Zm0-5c4.4 0 8.4 1.8 11.3 4.7l-1.4 1.4A14 14 0 0 0 12 5.5a14 14 0 0 0-9.9 4.1L.7 8.2A16 16 0 0 1 12 3.5Z"/></svg><span data-t="badge">Guest WiFi</span></span>
    </div>
    <h1 id="title" class="hero-title">Welcome!</h1>

    <!-- Step 1: sign up -->
    <form id="form" novalidate>
      <div style="display:flex;flex-direction:column;gap:16px">
        <p class="muted" id="welcome" data-t="sub">Tell us who's staying and we'll show you the WiFi password.</p>
        <label class="f"><span data-t="name">Guest's name</span>
          <input id="name" name="name" type="text" class="field-dark" autocomplete="name" required maxlength="120">
        </label>
        <label class="f"><span data-t="email">Guest's email</span>
          <input id="email" name="email" type="email" class="field-dark" autocomplete="email" inputmode="email" required maxlength="254">
        </label>
        <label class="hp" aria-hidden="true">Website<input id="website" name="website" type="text" tabindex="-1" autocomplete="off"></label>
        <p class="err" id="err" role="alert" hidden></p>
        <button class="btn" id="go" type="submit" data-t="cta">Show WiFi password</button>
      </div>
    </form>

    <!-- Step 2: WiFi details -->
    <section class="done" id="done" hidden aria-live="polite">
      <p class="ok"><svg width="20" height="20" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="11" fill="var(--brand)"/><path d="M7 12.5l3.2 3.2L17 9" fill="none" stroke="#fff" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/></svg><span data-t="okT">You're all set</span></p>
      <div class="cred"><span data-t="net">Network</span><div class="row"><b id="ssid"></b><button class="btn copy" type="button" data-copy="ssid" data-t="copy">Copy</button></div></div>
      <div class="cred"><span data-t="pw">Password</span><div class="row"><b id="pw"></b><button class="btn copy" type="button" data-copy="pw" data-t="copy">Copy</button></div></div>
      <p class="steps" data-t="steps">Copy the password, then open Settings → WiFi, pick the network above and paste.</p>
      <a class="btn direct" id="direct" href="#" hidden><span data-t="direct">Loved it here? Book direct next time</span></a>
    </section>
  </div>
  <p class="foot"><a href="https://propbook.pro">Powered by PropBook</a></p>
</main>

<script>
(function () {
  // ---- Settings -----------------------------------------------------------
  var FN = "https://jtzagpbdrqfifdisxipr.supabase.co/functions/v1/wifi-signup";
  // -------------------------------------------------------------------------

  var m = location.pathname.match(/\/props\/([^\/]+)\/wifi/i);
  var slug = ((m && m[1]) || new URLSearchParams(location.search).get("slug") || "").toLowerCase();
  var lang = "en"; // other languages: the Elfsight translator in the top-right
  var info = null;

  var T = {
    en: {
      badge: "Guest WiFi", welcomeTo: "Welcome to ", sub: "Tell us who's staying and we'll show you the WiFi password.",
      name: "Guest's name", email: "Guest's email",
      optin: "Send me occasional offers to book direct next time (better rates, no Airbnb fees). Unsubscribe any time.",
      cta: "Show WiFi password", wait: "One moment…",
      okT: "You're all set", net: "Network", pw: "Password", copy: "Copy", copied: "Copied",
      steps: "Copy the password, then open Settings → WiFi, pick the network above and paste.",
      direct: "Loved it here? Book direct next time",
      eName: "Please add your name.", eEmail: "Please check your email address.", eNet: "Couldn't connect. Check your signal and try again.",
      eSetup: "WiFi sign-up isn't set up for this property yet. Please ask your host."
    },
    es: {
      badge: "WiFi para huéspedes", welcomeTo: "¡Bienvenido a ", sub: "Dinos quién se hospeda y te mostramos la contraseña del WiFi.",
      name: "Nombre del huésped", email: "Correo del huésped",
      optin: "Envíenme ofertas ocasionales para reservar directo la próxima vez (mejores tarifas, sin comisiones de Airbnb). Puedo darme de baja cuando quiera.",
      cta: "Ver contraseña del WiFi", wait: "Un momento…",
      okT: "¡Listo!", net: "Red", pw: "Contraseña", copy: "Copiar", copied: "Copiado",
      s1: "Copia la contraseña.", s2: "Abre Ajustes → WiFi.", s3: "Elige la red de arriba y pega.",
      direct: "¿Te encantó? Reserva directo la próxima vez",
      eName: "Por favor escribe tu nombre.", eEmail: "Revisa tu correo electrónico.", eNet: "No se pudo conectar. Revisa la señal e inténtalo de nuevo.",
      eSetup: "El registro de WiFi aún no está activo para esta propiedad. Pregunta a tu anfitrión."
    }
  };

  function $(id) { return document.getElementById(id); }
  function esc(s) { return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) { return {"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]; }); }

  function render() {
    var t = T[lang];
    document.documentElement.lang = lang;
    document.querySelectorAll("[data-t]").forEach(function (el) {
      var k = el.getAttribute("data-t");
      if (t[k] && typeof t[k] === "string") el.textContent = t[k];
    });
    document.querySelectorAll("[data-lang]").forEach(function (b) { b.setAttribute("aria-pressed", String(b.dataset.lang === lang)); });
    var name = (info && info.title) || "";
    $("title").textContent = name ? (lang === "es" ? t.welcomeTo + name + "!" : t.welcomeTo + name + "!") : (lang === "es" ? "¡Bienvenido!" : "Welcome!");
  }

  function showErr(msg) { var e = $("err"); e.textContent = msg; e.hidden = !msg; }

  document.querySelectorAll("[data-lang]").forEach(function (b) {
    b.addEventListener("click", function () { lang = b.dataset.lang; render(); });
  });

  // Load branding
  function brand(d) {
    info = d;
    var r = document.documentElement.style;
    if (d.brand_color && /^#[0-9a-f]{3,8}$/i.test(d.brand_color)) r.setProperty("--brand", d.brand_color);
    if (d.hero_image) $("bg").style.backgroundImage = 'url("' + d.hero_image.replace(/"/g, "%22") + '")';
    if (d.title) document.title = d.title + " · WiFi";
    if (d.site_url) { $("direct").href = d.site_url.replace(/\/?$/, "/"); $("direct").hidden = false; }
    render();
  }

  // Match the live site exactly: read its published look (same origin).
  function siteLook() {
    return fetch("/props/" + encodeURIComponent(slug) + "/", { cache: "no-store" })
      .then(function (r) { return r.ok ? r.text() : ""; })
      .then(function (html) {
        var m2 = html.match(/window\.__PROPERTY_DATA__\s*=\s*(\{[\s\S]*?\});\s*<\/script>/);
        if (!m2) return null;
        var d = JSON.parse(m2[1]);
        // David/Claude 2026-12-20: "opened a page without a background image."
        // The site's main/hero photo can be a VIDEO (media_type:'video') --
        // CSS background-image can't render that, so picking is_main alone
        // silently produced no background at all whenever the property's
        // main media happened to be a video. Prefer a non-video is_main
        // image, then fall back to the first real image in the gallery,
        // before finally falling back to the wifi-signup response's own
        // hero_image (unchanged).
        var imgs = (d.propertyImages || []).filter(function (i) { return i.media_type !== "video"; });
        var bgImg = imgs.filter(function (i) { return i.is_main; })[0] || imgs[0];
        return { brand_color: d.brand_color, hero_image: (bgImg && bgImg.url) || d.hero_image, title: d.property_title || d.title };
      })
      .catch(function () { return null; });
  }

  render();
  if (!slug) { showErr(T[lang].eSetup); $("go").disabled = true; }
  else fetch(FN + "?slug=" + encodeURIComponent(slug))
    .then(function (r) { return r.json().then(function (j) { return { ok: r.ok, j: j }; }); })
    .then(function (x) {
      if (x.ok) return siteLook().then(function (look) {
        var d = x.j;
        if (look) { if (look.brand_color) d.brand_color = look.brand_color; if (look.hero_image) d.hero_image = look.hero_image; if (look.title) d.title = look.title; }
        brand(d);
      });
      else if (x.j.error === "not_set_up") { showErr(T[lang].eSetup); $("go").disabled = true; } })
    .catch(function () { /* page still works with default look */ });

  // Submit
  $("form").addEventListener("submit", function (ev) {
    ev.preventDefault();
    var t = T[lang];
    var name = $("name").value.trim(), email = $("email").value.trim();
    if (!name) { showErr(t.eName); $("name").focus(); return; }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) { showErr(t.eEmail); $("email").focus(); return; }
    showErr("");
    var go = $("go"); go.disabled = true; go.textContent = t.wait;
    fetch(FN, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ slug: slug, name: name, email: email, marketing_opt_in: false, lang: lang, website: $("website").value })
    })
    .then(function (r) { return r.json().then(function (j) { return { ok: r.ok, j: j }; }); })
    .then(function (x) {
      if (!x.ok) {
        var e = x.j && x.j.error;
        showErr(e === "bad_email" ? t.eEmail : e === "name_required" ? t.eName : e === "not_set_up" ? t.eSetup : t.eNet);
        go.disabled = false; go.textContent = t.cta; return;
      }
      $("ssid").textContent = x.j.ssid; $("pw").textContent = x.j.password;
      $("form").hidden = true; $("done").hidden = false;
      try { localStorage.setItem("pb-wifi-" + slug, "1"); } catch (_) {}
    })
    .catch(function () { showErr(t.eNet); go.disabled = false; go.textContent = t.cta; });
  });

  // Copy buttons
  document.querySelectorAll("[data-copy]").forEach(function (b) {
    b.addEventListener("click", function () {
      var el = $(b.dataset.copy), txt = el.textContent;
      function done() { b.textContent = T[lang].copied; setTimeout(function () { b.textContent = T[lang].copy; }, 1500); }
      if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(txt).then(done, sel); else sel();
      function sel() { var r = document.createRange(); r.selectNodeContents(el); var s = getSelection(); s.removeAllRanges(); s.addRange(r); }
    });
  });
})();
</script>
<script src="https://elfsightcdn.com/platform.js" async></script>
</body>
</html>`;
}

export interface ScrapedData {
  title: string;
  location: string;
  description: string;
  hero_image: string;
  images: string[];
  guests: number | null;
  bedrooms: number | null;
  beds: number | null;
  baths: number | null;
  rating: number | null;
  reviews: number | null;
  host_name: string | null;
  price: string;

  property_headline: string;}

export interface NewSiteData {
  email: string;
  userId: string;
  userStripeAccountId?: string;
  bookingsEmail: string;
  websiteName: string;
  websiteDesc: string;
  // Full, unedited scraped description (the "Full description (unedited)" text box in
  // GetSite.tsx) — was previously never sent to save-site-records, so every brand-new
  // property silently inherited property_intro from the hardcoded reference property
  // instead of the user's own text. 2026-09-11 fix.
  propertyIntroFull?: string;
  propertyHeadline?: string;  // full property headline (no 12-char limit)
  propertyTitle?: string;  // headline for {{PROPERTY_TITLE}} template token
  slug?: string;  // optional explicit slug — if not provided, one is generated from websiteName
  planChoice: 'starter' | 'pro' | 'agency';
  hostingChoice: 'our' | 'own';
  extras: { seo: boolean; ads: boolean; analytics: boolean; social: boolean };
  scrapedData: ScrapedData | null;
  designChoice: string;
  bankChoice: string;
  // SEO fields (from admin sidebar SEO panel)
  customPageTitle?: string;
  metaDescription?: string;
  ogImageUrl?: string;
  googleVerification?: string;
  robotsNoindex?: boolean;
  brand_color?: string | null;
  font_accent?: string | null;
}

// ─────────────────────────────────────────────
// STEP 1 — Read template.html from the src/public template folder
// ─────────────────────────────────────────────
export async function loadTemplateHtml(): Promise<string> {
  const res = await fetch('/template/template.html');
  if (!res.ok) throw new Error(`Failed to load template.html: ${res.status}`);
  return res.text();
}

// ─────────────────────────────────────────────
// STEP 2 — Generate HTML by replacing placeholders
// Template tokens: {{BRAND_HANDLE}} {{TITLE}} {{ADDRESS}} {{PRICE_PER_NIGHT}}
//   {{DESCRIPTION}} {{PROPERTY_INTRO}} {{IMAGE_1}}..{{IMAGE_20}} {{IMAGE_SIDE_A}}
//   {{IMAGE_SIDE_B}} {{IMAGE_6}} {{CONTACT_EMAIL}} {{YEAR}} {{RATING}} {{REVIEW_COUNT}}
//   {{BEDROOMS}} {{BEDS}} {{BATHROOMS}} {{MAX_GUESTS}} {{LOCAL_AREA}}
//   {{ACTIVITIES}} {{GETTING_THERE}} {{BRAND_COLOR}} {{PROPERTY_ID}} {{SLUG}}
// ─────────────────────────────────────────────
export function generateSiteHtml(template: string, data: NewSiteData): string {
  const s = data.scrapedData;
  const slug = data.slug || data.websiteName.toLowerCase().replace(/\s+/g, '');
  const price = s?.price ? s.price.replace(/[^0-9.]/g, '') : '150';
  const heroImage = s?.hero_image || '';
  const images = s?.images || [];

  // PROPERTY_INTRO = short teaser — user's edited description takes priority over raw scrape
  const fullDesc = data.websiteDesc || s?.description || '';
  const firstPeriod = fullDesc.indexOf('.');
  const propertyIntro = firstPeriod > 5 && firstPeriod < 100
    ? fullDesc.slice(0, firstPeriod + 1)
    : (fullDesc.slice(0, 60) + (fullDesc[60] ? '...' : ''));

  let html = template;
  html = html.replace(/\{\{BRAND_HANDLE\}\}/g, `@${slug}`);
  html = html.replace(/\{\{BRAND_NAME\}\}/g, data.websiteName);
  html = html.replace(/\{\{TITLE\}\}/g, data.websiteName || s?.title || '');
  // H1 headline: user's property headline field takes priority over scraped text
  const headline = data.propertyHeadline || s?.property_intro || s?.title || data.websiteName;
  html = html.replace(/\{\{PROPERTY_TITLE\}\}/g, headline);
  html = html.replace(/\{\{ADDRESS\}\}/g, s?.location || '');
  html = html.replace(/\{\{LOCATION\}\}/g, s?.location || '');
  html = html.replace(/\{\{PRICE_PER_NIGHT\}\}/g, price);
  html = html.replace(/\{\{PRICE\}\}/g, price);
  // User's edited description takes priority over raw scraped text
  html = html.replace(/\{\{DESCRIPTION\}\}/g, data.websiteDesc || s?.description || '');
  html = html.replace(/\{\{PROPERTY_INTRO\}\}/g, propertyIntro);
  html = html.replace(/\{\{HERO_IMAGE\}\}/g, heroImage);

  // SEO meta tags
  const siteUrl = `https://www.propbook.pro/props/${slug}`;
  const pageTitle = data.customPageTitle || data.websiteName || '';
  const metaDesc = data.metaDescription || (data.websiteDesc || s?.description || '').slice(0, 160);
  const ogTitle = data.customPageTitle || data.propertyHeadline || data.websiteName || '';
  const ogDesc = data.metaDescription || (data.websiteDesc || s?.description || '').slice(0, 200);
  const ogImage = data.ogImageUrl || heroImage || '';
  html = html.replace(/\{\{PAGE_TITLE\}\}/g, pageTitle);
  html = html.replace(/\{\{META_DESCRIPTION\}\}/g, metaDesc);
  html = html.replace(/\{\{OG_TITLE\}\}/g, ogTitle);
  html = html.replace(/\{\{OG_DESCRIPTION\}\}/g, ogDesc);
  html = html.replace(/\{\{OG_IMAGE\}\}/g, ogImage);
  html = html.replace(/\{\{CANONICAL_URL\}\}/g, siteUrl);
  // Conditional: noindex meta tag
  html = html.replace(/\{\{NOINDEX\}\}/g, data.robotsNoindex ? '<meta name="robots" content="noindex, nofollow" />' : '');
  // Google site verification meta tag
  html = html.replace(/\{\{GOOGLE_VERIFY\}\}/g, data.googleVerification ? `<meta name="google-site-verification" content="${data.googleVerification}" />` : '');
  html = html.replace(/\{\{REVIEW_COUNT\}\}/g, String(s?.reviews ?? 0));
  html = html.replace(/\{\{GUESTS\}\}/g, String(s?.guests ?? 8));
  html = html.replace(/\{\{BEDROOMS\}\}/g, String(s?.bedrooms ?? 2));
  html = html.replace(/\{\{BEDS\}\}/g, String(s?.beds ?? 3));
  html = html.replace(/\{\{BATHS\}\}/g, String(s?.baths ?? 1));
  html = html.replace(/\{\{RATING\}\}/g, String(s?.rating ?? '4.8'));
  html = html.replace(/\{\{HOST_NAME\}\}/g, s?.host_name || 'Property Manager');
  html = html.replace(/\{\{CONTACT_EMAIL\}\}/g, data.email || '');
  html = html.replace(/\{\{YEAR\}\}/g, new Date().getFullYear().toString());
  // Individual image slots
  for (let i = 1; i <= 20; i++) {
    html = html.replace(new RegExp(`\\{\\{IMAGE_${i}\\}\\}`, 'g'), images[i - 1] || '');
  }
  html = html.replace(/\{\{IMAGE_SIDE_A\}\}/g, images[1] || images[0] || '');
  html = html.replace(/\{\{IMAGE_SIDE_B\}\}/g, images[2] || images[0] || '');
  html = html.replace(/\{\{IMAGE_6\}\}/g, images[5] || images[0] || '');
  html = html.replace(/\{\{AMENITIES\}\}/g, '');
  html = html.replace(/\{\{ACTIVITIES\}\}/g, '');
  html = html.replace(/\{\{LOCAL_AREA\}\}/g, '');
  html = html.replace(/\{\{GETTING_THERE\}\}/g, '');
  html = html.replace(/\{\{BRAND_COLOR\}\}/g, '#c355c0');
  html = html.replace(/\{\{PROPERTY_ID\}\}/g, '');
  html = html.replace(/\{\{SLUG\}\}/g, slug);
  return html;
}

// ─────────────────────────────────────────────
// STEP 3a — Create Supabase records via Edge Function (Button 1: Save Site)
// ─────────────────────────────────────────────
export async function createNewSiteRecords(data: NewSiteData): Promise<{
  propertyId: string;
  siteUrl: string;
  slug: string;
}> {
  const slug = data.slug || createSlug(data.websiteName);
  const supabaseUrl = import.meta.env.VITE_SUPABASE_URL;
  const supabaseAnonKey = import.meta.env.VITE_SUPABASE_ANON_KEY;
  const publishAttemptId = getOrCreatePublishAttemptId();
  console.log(`[${publishAttemptId}] [createNewSiteRecords] INPUT slug:`, data.slug, '-> final slug:', slug);
  console.log(`[${publishAttemptId}] [createNewSiteRecords] INPUT websiteName:`, data.websiteName);
  console.log(`[${publishAttemptId}] [createNewSiteRecords] INPUT scrapedData.title:`, data.scrapedData?.title);
  if (!supabaseUrl || !supabaseAnonKey) {
    throw new Error(`Supabase env not configured: VITE_SUPABASE_URL=${supabaseUrl}, VITE_SUPABASE_ANON_KEY=${supabaseAnonKey}`);
  }

  let res;
  // Strip leading @ to avoid double-@ in stored name (e.g. @RavesnworthA1 → @ravesnwortha1)
  const websiteNameClean = (data.websiteName || '').replace(/^@+/, '');
  try {
    res = await fetch(`${supabaseUrl}/functions/v1/save-site-records`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${import.meta.env.VITE_SUPABASE_ANON_KEY}`, // was the service_role key -- save-site-records does its own privileged writes server-side, this header only needs to satisfy Supabase's verify_jwt gate
      },
      body: JSON.stringify({
        // publishAttemptId: correlation id for tracing this publish attempt across
        // save-site-records / deploy-site / migrate-property logs — see the
        // getOrCreatePublishAttemptId() comment above.
        publishAttemptId,
        // title: user's typed Website Name field — NOT scraped raw title
        title: data.websiteName,
        // propertyTitle: user's Property Headline field — the sentence they typed or saw in preview
        propertyTitle: data.propertyHeadline || data.scrapedData?.title || data.websiteName,
        propertyHeadline: data.propertyHeadline || '',
        name: websiteNameClean ? `@${websiteNameClean.toLowerCase().replace(/\s+/g, '')}` : `@${slug}`,
        slug,
        // description: user's edited Property Description field — NOT the raw scrape copy
        description: data.websiteDesc || data.scrapedData?.description,
        // propertyIntro: the "Full description (unedited)" field — falls back to the raw
        // scrape text, but NEVER to the reference-property default (that happens server-side
        // only when this is genuinely empty, see save-site-records).
        propertyIntro: data.propertyIntroFull || data.scrapedData?.description || '',
        location: data.scrapedData?.location || '',
        maxGuests: data.scrapedData?.guests || 8,
        bedrooms: data.scrapedData?.bedrooms || 2,
        beds: data.scrapedData?.beds || 3,
        baths: data.scrapedData?.baths || 1,
        pricePerNight: data.scrapedData?.price
          ? parseFloat(data.scrapedData.price.replace(/[^0-9.]/g, ''))
          : 150,
        heroImage: data.scrapedData?.hero_image || '',
        images: data.scrapedData?.images || [],
        stripeAccountId: data.userStripeAccountId || null,
        stripeAccountStatus: data.userStripeAccountId ? 'active' : null,
        userId: data.userId,
        // brand_color / font_accent were computed by the caller (GetSite.tsx) and put on
        // `data`, but were never actually forwarded here — save-site-records has always
        // accepted and written both, so the new property silently kept whatever the
        // reference/default color was instead of what the user picked during onboarding.
        brand_color: data.brand_color || null,
        font_accent: data.font_accent || null,
      }),
    });
    const result = await res.json();
    if (!res.ok || result.error) {
      throw new Error(`Property insert failed: ${result.error || res.statusText}`);
    }
    const { propertyId } = result;
    return { propertyId, siteUrl: `https://www.propbook.pro/props/${slug}`, slug };
  } catch (err) {
    console.error(`[${publishAttemptId}] [createNewSiteRecords] Error:`, err);
    throw err;
  }
}

// ─────────────────────────────────────────────
// STEP 4 — Deploy to Hostinger via edge function
// Calls deploy-site edge function which triggers deploy-react-upload.php
// on Hostinger (which SSHs to Mac Mini to run deploy-react-property.mjs).
// Falls back to browser-based upload via upload.php + CDN React bundle
// if the edge function signals needsBrowserDeploy.
// ─────────────────────────────────────────────
export async function duplicateSiteAfterPayment(
  slug: string,
  propertyId: string,
  seoFileToggles?: SeoFileToggles
): Promise<{ slug: string; propertyId: string; deployUrl: string }> {
  const supabaseUrl = import.meta.env.VITE_SUPABASE_URL;
  const siteUrl = `https://www.propbook.pro/props/${slug}`;
  // Same correlation id as createNewSiteRecords -- carried in sessionStorage across the
  // "Save Site" -> "Go Live" step (and across the Stripe redirect in between) so both
  // halves of one publish attempt show up under the same id in the logs.
  const publishAttemptId = getOrCreatePublishAttemptId();

  console.log(`[${publishAttemptId}] [duplicateSiteAfterPayment] 🚀 Deploying clean SPA for slug:`, slug);

  // Step 1: Get a complete, fresh snapshot of the property from the
  // database. This is the ONLY function allowed to build the baked publish
  // data -- see src/services/propertySnapshot.ts for exactly why (that file's
  // header documents the property_headline and property_images/background-flag
  // bugs that motivated pulling this logic out of here).
  const snapshot = await fetchPropertyDataSnapshot(propertyId);

  // Step 2: Bake the snapshot into the SPA template -- fills in the SEO meta
  // tag tokens and injects window.__PROPERTY_DATA__ before </head> so
  // CustomerSite.tsx's fast path has instant, fully-fresh data with no
  // Supabase round-trip needed.
  let spaHtml = injectPropertyDataIntoHtml(SPA_TEMPLATE, snapshot, siteUrl);

  // ── Build SEO files ─────────────────────────────────────────────────────
  // Built from the SAME snapshot as the baked page data above -- one fetch,
  // one source of truth. Previously this re-read fields off a separate `prop`
  // object fetched a few lines up; now there is only one read, and the SEO
  // files and the baked page can never disagree about the property's own
  // title/description/images again.
  const encodeBase64 = (str: string) => btoa(unescape(encodeURIComponent(str)));
  const toggles: SeoFileToggles = {
    generate_robots_txt: true,
    generate_sitemap_xml: true,
    generate_llms_txt: true,
    generate_faq_ai_txt: true,
    ...seoFileToggles,
  };
  const seoFiles: Record<string, string> = {};
  const seoData: PropertySeoData = {
    title: snapshot.title || snapshot.name || slug,
    description: snapshot.description || '',
    address: snapshot.address || '',
    location: snapshot.location || snapshot.address || '',
    bedrooms: snapshot.bedrooms,
    beds: snapshot.beds,
    bathrooms: snapshot.bathrooms,
    max_guests: snapshot.max_guests,
    price_per_night: snapshot.price_per_night,
    images: snapshot.images,
    slug,
    site_url: siteUrl,
  };
  if (toggles.generate_robots_txt) { try { seoFiles['robots.txt'] = generateRobotsTxt(slug, siteUrl); } catch {} }
  if (toggles.generate_sitemap_xml) { try { seoFiles['sitemap.xml'] = generateSitemapXml(seoData); } catch {} }
  if (toggles.generate_llms_txt) { try { seoFiles['llms.txt'] = generateLlmsTxt(seoData); } catch {} }
  if (toggles.generate_faq_ai_txt) { try { seoFiles['faq-ai.txt'] = generateFaqAiTxt(seoData); } catch {} }

  // Unconditional (not behind a toggle) -- same reasoning as .htaccess below:
  // every property needs a working WiFi page, it's not an SEO option.
  try { seoFiles['wifi/index.html'] = generateWifiPageHtml(); } catch {}

  // Always (re)write a SPA-fallback .htaccess alongside index.html. Without
  // this, any nested path under the property's own folder -- /auth/confirm
  // (password reset / email confirmation links), a future client-side route,
  // etc. -- is a real 404 from Apache, since only /props/<slug>/ itself
  // resolves directly to index.html. upload.php writes whatever filenames
  // it's given, dotfiles included, so adding it to seoFiles is enough --
  // no edge function change needed. Unconditional (not behind a toggle):
  // every property site needs this to function, it's not an SEO option.
  seoFiles['.htaccess'] = [
    'RewriteEngine On',
    'RewriteBase /',
    'RewriteCond %{REQUEST_FILENAME} !-f',
    'RewriteCond %{REQUEST_FILENAME} !-d',
    `RewriteRule ^ /props/${slug}/index.html [L]`,
  ].join('\n');

  // Step 4: Route through deploy-site edge function (server-side, no CORS)
  // The edge function calls upload.php internally, bypassing the browser CORS restriction
  const { data: sessionData } = await supabase.auth.getSession();
  const token = sessionData?.session?.access_token;
  if (!token) throw new Error('Not authenticated');

  // Bundles are pre-deployed on the server at /dev/assets/index.js and /dev/assets/index.css
  const bundleFiles: Record<string, string> = {};

  const deployRes = await fetch(`${supabaseUrl}/functions/v1/deploy-site`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${token}` },
    body: JSON.stringify({
      publishAttemptId,
      propertyId,
      slug,
      prebuiltHtml: encodeBase64(spaHtml),
      seoFiles: Object.fromEntries(Object.entries(seoFiles).map(([k, v]) => [k, encodeBase64(v)])),
      bundles: bundleFiles,
    }),
  });

  if (!deployRes.ok) {
    const text = await deployRes.text().catch(() => deployRes.statusText);
    throw new Error(`deploy-site HTTP ${deployRes.status}: ${text}`);
  }
  const deployData = await deployRes.json();
  if (!deployData.success) throw new Error(`Deploy failed: ${deployData.error || 'unknown'}`);

  console.log(`[${publishAttemptId}] [duplicateSiteAfterPayment] ✅ Deployed via ${deployData.deployed_via} — ${deployData.siteUrl}`);
  // This publish attempt is done (deploy succeeded) -- clear the id so the *next*
  // publish attempt (e.g. editing this same site again later) starts a fresh trace.
  clearPublishAttemptId();
  return { slug, propertyId, deployUrl: deployData.siteUrl || siteUrl };
}

export async function sendNewSiteEmail(data: NewSiteData, siteUrl: string): Promise<void> {
  try {
    await supabase.functions.invoke('send-booking-email', {
      body: {
        type: 'new_site_created',
        user: { email: data.email, full_name: data.websiteName },
        property: { title: data.scrapedData?.title || data.websiteName },
        booking: null,
        adminEmail: data.bookingsEmail || data.email,
        adminName: data.websiteName,
        siteUrl,
        message: `Your site is live at: ${siteUrl}`,
      },
    });
  } catch (err) {
    console.warn('Confirmation email error:', err);
  }
}
