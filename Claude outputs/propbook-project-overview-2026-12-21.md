# PropBook.pro — Project Overview & Architecture (as of 2026-12-21)

This is a from-scratch primer for a new session. It covers what the product is, how the
whole system actually works end to end, where everything lives, and what's currently
true (not just what was originally designed) — several flows here have changed from
how older project docs describe them. Where something is historical/stale, it's marked.

For deep-dive history on specific subsystems, see the other `claude/*.md` docs in this
project (Stripe audits, stability plan, walkthrough-video feature, etc.) — this doc is
the map, not a replacement for them.

## 1. What PropBook is

PropBook.pro is a SaaS platform for vacation rental owners who want their own
direct-booking website off Airbnb. Flow for a new customer: paste their Airbnb listing
URL → PropBook scrapes photos/text → they edit headline/description → subscribe via
Stripe → PropBook instantly generates and publishes a property website at
`propbook.pro/props/{slug}` (and optionally their own custom domain).

- Entry price: $14.99/month, marketed as "no fees" (real processing cut is ~6%: ~4%
  Stripe + 2% platform fee).
- Target customers: single-property owners, initially US/UK (Brazil ruled out — outside
  Stripe Connect's supported payout regions).
- David owns PropBook *and* is a real customer of it: Surf House Baja
  (surfhousebaja.com), his own Mexico vacation rental, runs on PropBook and is the
  primary real-world test property.
- David's own dev/ops system is a separate personal AI assistant ("Clawbot"/OpenClaw)
  that has this PropBook project shared into it for context — that's a different thing
  from PropBook the product.

## 2. Tech stack

- **Frontend:** React + TypeScript + Vite, React Router, Zustand state, Tailwind CSS,
  single consolidated `src/index.css`.
- **Backend:** Supabase (Postgres + Auth), project ref `jtzagpbdrqfifdisxipr`
  (`jtzagpbdrqfifdisxipr.supabase.co`). All privileged logic lives in Supabase Edge
  Functions (Deno) — no service-role key in the client bundle (that was a real leak,
  found and fixed in an earlier session; rotated).
- **Payments:** Stripe (subscriptions + Stripe Connect for host payouts), **live mode**
  as of 2026-10-26. Paddle exists as an abandoned/incomplete stub (`@paddle/paddle-js`
  dependency, one edge function `paddle-verification`) — not reachable from any UI flow,
  not launch-ready, don't treat it as a working alternative.
- **Hosting:** Hostinger shared hosting (`propbook.pro` document root). Static per-property
  sites live at `props/<slug>/` on the server; the shared SPA bundle that every property
  page loads lives at `/dev/assets/`.
- **CDN/cache:** Cloudflare in front of Hostinger (zone `27e6d05a1f8dd1e69ae9ebfdd9872558`).
  A Cloudflare Worker (`propbook-custom-domain-router`) proxies a connected custom domain
  (e.g. surfhousebaja.com) to the matching `/props/<slug>/` page server-side.
- **Scraper:** separate repo (`millymollison-stack/propbook-scraper`), backend on Render
  (`airbnb-scraper-foj1.onrender.com`), with PHP proxy endpoints on Hostinger under
  `/scraper/`.
- **Email:** Resend.
- **Repo:** `millymollison-stack/propbook-landing` on GitHub. Code lives at
  `~/.openclaw/workspace/projects/propbook.dev` on David's Mac mini, and was also cloned
  to `~/projects/propbook.dev` on his MacBook Air (2026-12-20) so he can work from
  either machine — Mac mini copy kept as a backup. Remote-devices tooling in this session
  reaches whichever Mac is linked, mounted at `~/mnt/propbook.dev`.

## 3. How a property site gets created and published

This is the core pipeline. Two separate deploy paths exist historically; the one that
matters for **every current publish** is `duplicateSiteAfterPayment`.

1. **Scrape** — `GetSite.tsx` calls the scraper; photos + text land in `sessionStorage`.
2. **Edit** — owner edits headline/description (description capped at 24 words) and
   picks a website name.
3. **Save site records** — `save-site-records` edge function upserts the `properties`
   row (keyed on `owner_id`, one property per owner via `onConflict: "owner_id"`),
   copies reference content from the master Surf House Baja property
   (`REFERENCE_PROPERTY_ID = efa8d280-afee-4971-9145-d591740f484d`) as fallback content,
   seeds 3 generic starter reviews, auto-flags the last 2 scraped images as background
   images, and flips the owner's `profiles.role` to `admin` (so they get edit access
   immediately, independent of whether they've actually subscribed/paid).
4. **Publish ("Go Live" in the sidebar)** — `AdminSidebarBundle.tsx`'s publish handler
   calls `duplicateSiteAfterPayment(slug, propertyId, seoFileToggles)` in
   `src/services/siteDuplicationService.ts`. This is **the one function responsible for
   building what actually goes live** (its own comment calls it out as such). It:
   - Pulls a fresh snapshot of the property from the DB (`propertySnapshot.ts`).
   - Bakes that snapshot into the SPA template (injects `window.__PROPERTY_DATA__` and
     SEO meta tags) → `spaHtml`.
   - Builds a `seoFiles` map: `robots.txt`, `sitemap.xml`, `llms.txt`, `faq-ai.txt`
     (each behind its own toggle, default on), plus two **unconditional** files every
     property gets regardless of toggles: `.htaccess` (SPA-fallback rewrite rule, so
     nested routes like `/auth/confirm` don't 404) and, as of 2026-12-21,
     `wifi/index.html` (see §5).
   - POSTs `{ propertyId, slug, prebuiltHtml, seoFiles }` (base64-encoded) with the
     user's Supabase access token to the `deploy-site` edge function.
5. **`deploy-site` edge function** — verifies the caller owns the property, then POSTs
   the files to `upload.php` on Hostinger using the user's own access token (not a
   shared secret — see §7), purges the Cloudflare cache for the shared CSS/JS, and
   updates `properties.status = 'active'`.
6. **`upload.php`** (Hostinger, rewritten 2026-12-14 for security) — asks Supabase who
   the access token belongs to, confirms that user owns the `slug` being written, then
   writes every file into `props/<slug>/` (creating subdirectories as needed — this is
   how `wifi/index.html` lands in a subfolder). Whitelists file extensions, blocks any
   server-executable extension, and only allows `.htaccess` with a short allow-list of
   safe directives.

There's a second, older/parallel deploy path in `GetSite.tsx` (`handleSaveSiteInPopup`,
used for the very first draft save in "migration mode") that calls `deploy-site`
directly with just `prebuiltHtml` — no `seoFiles`, so a brand-new draft doesn't get
`wifi/index.html` etc. until the owner actually hits Publish/Go Live, which runs
`duplicateSiteAfterPayment` and backfills all of it. Not considered a bug — publish is
the point where a site is meant to go fully live.

**The shared bundle** at `/dev/assets/index.js` + `index.css` is loaded by literally
every `/props/<slug>/` page and is deployed completely separately from the
per-property files above — via `deploy_dev.py` (FTP) — see §7.

## 4. Booking & payment flow

- Guest booking submission (`BookingCalendar.tsx` → booking form) has **no admin
  check** — any signed-in user can book. Admin-only actions (block/unblock calendar
  dates) are gated by `isAdmin = !!(user && property?.owner_id && user.id ===
  property.owner_id)` — **ownership-scoped**, not `user.role === 'admin'`. This was
  fixed 2026-12-19/20 because `profiles.role` is a 2-value enum where every property
  owner is `'admin'` (see step 3 above), so a global role check let any owner block
  dates on *any* property, not just their own.
- Payments use a **PaymentIntent created directly** (`create-payment-intent`, not a
  Stripe Checkout Session), with `capture_method: "manual"` — every booking is an
  **auth-hold**, not an immediate charge. Nothing is captured until the host approves
  it via `capture-booking-payment`.
  - `payment_intent.amount_capturable_updated` (the initial auth-hold) → webhook sets
    `payment_status: "authorized"`.
  - Host approves → `capture-booking-payment` captures the charge → Stripe fires
    `payment_intent.succeeded` → `stripe-webhook` sets `status: "approved",
    payment_status: "paid", amount_paid: pi.amount_received,
    payment_completed_at: ...`.
  - `payment_status: "pending"` = guest started checkout but never got to/through card
    entry (PaymentIntent exists, nothing else has happened).
- **Bug fixed 2026-12-20: `amount_paid` was being written at PaymentIntent *creation*
  time** (`create-payment-intent`, before the guest ever entered a card), showing the
  full booking total as "Amount Paid" on bookings that were never actually paid — in
  both the guest's own "My Bookings" view and the admin view (not an admin-only
  display bug; both views just render raw `booking.amount_paid` with no
  `payment_status` gating). Fixed by removing that premature write and instead setting
  `amount_paid` only in the webhook's `payment_intent.succeeded` handler, from
  `pi.amount_received` (the real captured amount). David applied this fix directly in
  the Supabase dashboard (my own deploy of `stripe-webhook` was blocked by the auto-mode
  classifier — see §7); repo synced to match afterward, commit `c824dee`.
- **Known gap, not yet fixed:** a booking stuck at `payment_status: "pending"` (guest
  abandoned before even reaching card entry) has no Stripe-driven expiry — unlike
  `authorized` holds, which Stripe auto-releases after ~7 days. In principle an
  abandoned pending booking could block calendar dates indefinitely. Flagged, not
  built.
- `process-refund` does a plain `stripe.refunds.create()` — does **not** pass
  `reverse_transfer`/`refund_application_fee` for Connect-routed bookings (per the
  2026-10-17 Stripe audit). Money-losing bug once a refund is issued on a
  Connect-routed booking; not yet fixed as of that audit.
- Connect uses the **destination charge** pattern (`transfer_data.destination` +
  `application_fee_amount`, ~2% platform fee). A documented "separate charges and
  transfers" redesign to defer Connect onboarding friction exists as a parked plan
  (`claude/stripe-connect-deferred-onboarding-plan.md`) — intentionally not started
  until PropBook has real volume.

## 5. Guest WiFi page

Per-property static page at `propbook.pro/props/<slug>/wifi/`, linked from the
Guestlist panel in the admin sidebar (`WifiGuestsPanel.tsx`). One generic file serves
every property:

- It reads its own slug from `location.pathname` at runtime — no per-property
  templating needed.
- It fetches the property's **own live page** (`/props/<slug>/`) to read
  `window.__PROPERTY_DATA__` for branding (hero image, brand color, title) — so the
  WiFi page's background is always that property's own main listing photo
  automatically.
- WiFi credentials (SSID/password) come live from the `wifi-signup` edge function,
  which reads whatever the owner saved in that property's own Guestlist/WifiGuestsPanel
  settings — so it's automatically linked per property, no extra wiring needed.
- If a property hasn't set up WiFi capture, the page just shows "WiFi sign-up isn't set
  up for this property yet" instead of erroring.

**Fixed 2026-12-20** (two bugs David reported on the live surfhousebaja page, found by
reading the actual deployed file — it isn't tracked in git at all, only hand-deployed
on the server): (1) the background was blank because the property's "main" image was
actually a **video** (`media_type: 'video'`), and CSS `background-image` can't render
video — fixed by skipping video entries and falling back to the first real image; (2)
the card was pinned to the bottom of the screen (`justify-content: flex-end`) instead
of centered — changed to `center`.

**Auto-deploy, built 2026-12-21** (David: "I want this active for all sites that are
created going forward"): `generateWifiPageHtml()` was added to
`siteDuplicationService.ts`, returning that same fixed HTML as a constant, and wired
into `duplicateSiteAfterPayment()`'s `seoFiles` map as `wifi/index.html`,
**unconditional** like `.htaccess` (not behind an SEO toggle). Previously this page
only existed for surfhousebaja because it had been hand-deployed directly on the
server; every other property had no WiFi page at all. Now every publish deploys it
automatically for every property. Code is committed (`ab13a23`) but **getting it live
requires a rebuild + redeploy of the shared `/dev/assets/` bundle, which is blocked for
me by the auto-mode classifier — David needs to run `deploy_dev.py` himself** (see §7).
As of 2026-12-21 this has not yet been confirmed done.

## 6. Admin roles & ownership

- `profiles.role` is a 2-value Postgres enum: `admin` / `user`. Every property owner is
  flipped to `role: 'admin'` at draft-creation time (step 3 in §3) — **this is not a
  platform-staff flag**, it just means "can edit a property." A separate, unrelated
  concept (not a third enum value) exists for actual SaaS-staff/admin dashboards.
- Because of the above, **any check that gates an action on `role === 'admin'` alone is
  almost certainly a bug** if the action should be owner-specific — it'll pass for
  every property owner on every property, not just their own. Always prefer an
  ownership check (`user.id === property.owner_id`) for per-property admin actions.
  This exact class of bug was found and fixed in `BookingCalendar.tsx` (§4); worth
  checking other admin-gated components (`AdminSidebarBundle.tsx`,
  `PropertyAmenities.tsx`, `LocationMap.tsx`, `ReviewsList.tsx`, `ImageGallery.tsx`
  edit handlers, `App.tsx`'s `isViewingOwnProperty`) for the same pattern if similar
  bugs are reported.

## 7. Deploy mechanics — what I can and can't do myself

Two different things called "deploy" exist, and they're independent:

- **Per-property publish** (§3, step 4-6): triggered from the app itself (owner clicks
  Publish/Go Live), goes through `deploy-site` edge function → `upload.php`. This
  happens automatically when an owner uses the product — nothing for David to run
  manually for a normal publish.
- **Code changes to the repo** (anything in `src/`, including services like
  `siteDuplicationService.ts`) need, in order: `npm run build` (local), then
  `python3 deploy_dev.py` (FTP-uploads the rebuilt shared bundle to `/dev/assets/` —
  this is what every property page loads) — run from the repo root on David's Mac.
- **Edge function changes** (`supabase/functions/*`) deploy via
  `supabase functions deploy <name>` or the Supabase MCP `deploy_edge_function` tool —
  separate from the frontend build entirely.

**Important recurring gotcha:** my own auto-mode safety classifier blocks me from
directly running `deploy_dev.py` or deploying edge functions that touch production
payments/webhooks (reason given: "Destructive or Unwanted Actions"). This has happened
twice now — the `stripe-webhook` amount_paid fix, and the WiFi auto-deploy bundle
rebuild. When this happens, I don't work around it (no raw FTP/curl calls) — I give
David the exact command to run himself. **If a new session hits this, the pattern is:
make the code change, commit it, build it, verify the build locally, then hand David
the one-line command rather than trying creative workarounds.**

Credentials (Hostinger SSH, Supabase keys, Stripe keys, upload secrets) are **not**
duplicated in this doc — they live in `src/.env` on David's Mac (not in git) and in
`USER.md` / `MEMORY.md` in this project. `upload.php` was rewritten 2026-12-14 to stop
using a shared secret entirely — it now authenticates via the calling user's own
Supabase access token and checks property ownership server-side, so there's no
`upload.php` secret to rotate going forward for that endpoint specifically.

## 8. Known open items (not exhaustive — see individual project docs for full detail)

- `c824dee` (amount_paid repo sync) and `ab13a23` (WiFi auto-deploy) — confirm both
  pushed to GitHub (`git push origin main`) and `deploy_dev.py` run, so the WiFi
  auto-deploy is actually live.
- Pending-booking no-expiry gap (§4) — not fixed.
- `process-refund` doesn't reverse Connect transfers/fees (§4) — not fixed.
- Paddle is a dead stub — either finish it or rip it out.
- Walkthrough video feature (AI-generated property walkthroughs from scraped photos)
  is built but switched off (`walkthrough_settings.enabled = false`) — video provider
  billing failed (Meta, then PoYo). Full detail in
  `claude/handover-walkthrough-and-laptop-move-2026-12-20.md`.
- The single hardcoded "reference/template" property ID
  (`efa8d280-afee-4971-9145-d591740f484d`, Surf House Baja) is reused both as the "no
  property yet" demo template and as `save-site-records`'s fallback content source —
  worth splitting into a dedicated dummy property eventually.
- Mac mini scraper repo has an unpushed commit (`ae21d63`, CORS preflight fixes) as of
  2026-12-20 — needs `git push` on the mini, then `git pull` on whichever machine is
  active.
- Old GitHub personal access token saved in plaintext in the Mac mini scraper repo's
  git remote URL — should be revoked/replaced with `gh auth login`.

## 9. Where to look for more

- `MEMORY.md`, `USER.md` — condensed current-state reference + David's working
  preferences (both already in this project).
- `claude/stripe-audit-2026-10-17.md` — most current Stripe edge-function status
  (supersedes the September audit for anything it explicitly says is fixed).
- `claude/stripe-live-mode-audit.md` — original go-live audit, now partially
  superseded; still useful for the full Connect/webhook architecture explanation.
- `claude/handover-walkthrough-and-laptop-move-2026-12-20.md` — walkthrough-video
  feature detail + the Mac mini → MacBook Air move.
- `claude/stability-plan-2026-09-22.md`, `claude/custom-domain-reliability-fix-2026-12-14.md`
  — hosting/uptime work (Hostinger 503s, Cloudflare Worker custom-domain routing).
- `claude/services-tiering-proposal-2026-10-22.md`, `claude/social-media-engine-plan-2026-11-07.md`
  — business/product planning docs, not engineering.
