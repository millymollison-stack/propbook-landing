# Session handover — Marketing research, Guest WiFi, Instagram plan
*Written 2026-12-20, for picking this work up in a new session. This session ran 2026-10-26 to 2026-10-28.*

For the full PropBook system map, read the project doc `claude/project-overview-2026-12-21.md`. It's newer than this session and supersedes anything technical below where they disagree.

---

## 1. What we set out to do

1. **Competitor and marketing research for PropBook.pro:**
   - Off-Airbnb booking competitors: pricing, positioning, founders, viral content.
   - Creators and influencers, and prospect lists.
   - A $400/mo marketing plan with a $1-in / $3-out funnel.
   - A 6-month "looking back" scenario.
   - Markets: US, UK and Brazil.
2. **A phone-friendly presentation** of that report, plus a QR code.
3. **A Guest WiFi sign-up page for Surf House Baja.** Guests scan a QR code, enter their name and email, and see the WiFi password. Each property gets its own guest list, and the feature should work for every PropBook property.
4. **Planning a separate Instagram session** for @surfhousebaja.

---

## 2. How far we got

### Marketing research — done
- **Spreadsheet:** `PropBook-competitors-creators.xlsx` is in the Project files. Tabs: competitors (with a Brazil column), indie builders, creators, viral content, communities, prospect sources, and a working funnel model.
- **Claude Doc report:** "PropBook Marketing Strategy", https://claude.ai/artifact/ShuKWmu6rgK98ESkfDiH1n
- **Portrait web presentation:** "PropBook Off-Airbnb Playbook", https://claude.ai/artifact/PLpEr3cYfT6XSHLXnHEeEe
  - It links all 29 videos.
  - It's rewritten to lead on **independence / own your audience**, with the 15.5% fee as the proof.
  - It's private. Share it from its Share menu. It contains internal numbers, so review before posting publicly.
- **QR code** for the presentation: `propbook-playbook-qr.png` / `.svg`. These were sent in chat; regenerate if lost.
- **Leftover to delete if you like:** an unfinished 16:9 Slides deck, https://claude.ai/artifact/MuDU4AbWzx77iQXywPxDuB
- **Key conclusions:**
  - Ads alone don't pay back at $14.99.
  - Founder content, affiliates (Rewardful) and the guest-to-host loop must bring about 75% of sign-ups.
  - Consider dropping the 2% fee, a $99/yr founding offer and $99 done-for-you setup.
  - DirectBookingHost ($9, free build, running ads) is the main indie rival.

### Guest WiFi page — live for Surf House Baja
- **Live page:** https://www.propbook.pro/props/surfhousebaja/wifi/ (tested end to end).
- **How it works:**
  - One generic `index.html` serves every property. It reads the slug from the URL.
  - It reads branding (photo, colour, title) from the property's own live page (`window.__PROPERTY_DATA__`).
  - It gets the WiFi name and password from the `wifi-signup` edge function. The password is never in the page.
- **Supabase (project `jtzagpbdrqfifdisxipr`):**
  - Tables `property_wifi` (SSID and password per property) and `guest_leads` (sign-ups).
  - Row-level security: only owners and admins can read them.
  - Edge function `wifi-signup`, public, with a honeypot and rate limiting.
- **Surf House Baja WiFi settings:**
  - They're on the **live** property `2211bb53-c5fc-421f-890e-2ae39703093f` (the `+a17` account).
  - Network and password are both `@surfhousebaja`. A harder password was recommended; change it monthly with `setup.sql`.
- **Design choices David made:**
  - Full-screen house photo, with the glass card sitting low.
  - Playfair Display headline, centred.
  - Buttons use the site's own `.btn`, `.field-dark` and val-col classes.
  - The Elfsight translator sits top-left on the card.
  - No opt-in checkbox and no privacy notice (David's choice).
  - Steps are one sentence.
- **Admin panel:** `WifiGuestsPanel.tsx` adds a **WiFi** tab in `/property-admin`. It covers the WiFi settings, the guest list, CSV export and a QR code.
- **Since this session (per the overview doc):**
  - The page is now auto-deployed to **every** property on publish (`generateWifiPageHtml()` in `siteDuplicationService.ts`, commit `ab13a23`).
  - A video-as-background bug and the card position were fixed on 2026-12-20.
  - Still to confirm: `deploy_dev.py` has been run so this is live.

### Fixes made along the way — all deployed
- **Blank pages on www.propbook.pro:** a CORS header was added in `dev-assets.htaccess`.
- **Endless image-retry loop** in `ImageGallery.tsx`.
- **Duplicate `surfhousebaja` slug:**
  - The old `+admin` copy was renamed to `surfhousebaja-admin-copy`.
  - The database now **refuses duplicate slugs** (unique constraint `properties_slug_unique`).
  - Not done: a friendly "name taken" message in `GetSite.tsx` for new sign-ups.
- **Default val-col:** now **#C355C0** everywhere. The leftover orange tints in `index.css` now follow `--brand`.
- **Colour picker:** the hex box was white text on white. It now shows dark text.
- **Surf House Baja's colour:** the live site currently uses **#7B2D8E**, which David chose when he republished, with Playfair Display.

### Instagram session — planned, not built here
- **Model:** Sonnet for the day-to-day work, Opus for setup and strategy.
- **Connectors:** Metricool (scheduler), vidIQ (finds winning posts), Canva. Plus the built-in browser signed into Instagram.
- **Workflow:** research, then 10 draft posts on an approval board, then David approves, then Metricool. A weekly scheduled task builds the next 10.
- **Rule:** copy the *format* of winning posts, not other people's photos or videos.
- **Still to do:** write a `surfhousebaja-instagram` skill. Later decisions are in the project docs `claude/social-media-engine-plan-2026-11-07.md` and `claude/social-engine-handover-2026-12-20.md`.

---

## 3. Open items from this session

- [ ] Confirm the WiFi auto-deploy is live: `npm run build`, then `python3 deploy_dev.py` from the repo root.
- [ ] Friendly "that name is taken" message in `GetSite.tsx`, now that duplicate slugs are refused.
- [ ] Property pages are served without a cache rule, so browsers can keep old copies for days. Add a `.htaccess` cache rule for `/props/*/index.html`.
- [ ] `guest_profiles` table is readable by anyone: guest names, emails and phones. Lock down its row-level security.
- [ ] `scripts/redeploy-all-properties.mjs` is stale (old IDs and bundle version). Don't run it as is.
- [ ] If marketing emails are wanted later, re-add a separate, unticked opt-in on the WiFi page. Only email guests who opted in.
- [ ] Delete the unfinished 16:9 Slides deck if not needed.

---

## 4. Where the files are

### On David's Mac(s)
The repo is on the Mac mini at `~/.openclaw/workspace/projects/propbook.dev`, and on the MacBook Air at `~/projects/propbook.dev` since 2026-12-20. GitHub: `millymollison-stack/propbook-landing`.

| What | Path |
|---|---|
| WiFi project folder (Mac mini) | `~/.openclaw/workspace/projects/wifi/` |
| WiFi guest page (source) | `wifi/index.html` |
| Upload script (FTP, uses `propbook.dev/src/.env`) | `wifi/upload_wifi.py`, run as `python3 upload_wifi.py <slug>` |
| WiFi settings SQL | `wifi/setup.sql` |
| WiFi install guide | `wifi/README.md` |
| Fridge card (4×6) | `wifi/fridge-card.pdf` / `.png` / `.html`, `wifi/qr.svg` |
| Edge function copy | `wifi/wifi-signup.index.ts` and `propbook.dev/supabase/functions/wifi-signup/index.ts` |
| Admin WiFi tab | `propbook.dev/src/components/WifiGuestsPanel.tsx` (wired into `src/pages/PropertyAdmin.tsx`) |
| Auto-deploy of WiFi page | `propbook.dev/src/services/siteDuplicationService.ts` (`generateWifiPageHtml`) |
| CORS fix | `propbook.dev/dev-assets.htaccess` |
| Colour defaults | `propbook.dev/src/lib/brandColor.ts`, `src/index.css` |
| Image-loop fix | `propbook.dev/src/components/ImageGallery.tsx` |

### Live / cloud
| What | Where |
|---|---|
| Guest WiFi page | https://www.propbook.pro/props/surfhousebaja/wifi/ |
| Supabase tables | `property_wifi`, `guest_leads` (project `jtzagpbdrqfifdisxipr`) |
| Supabase function | `wifi-signup` |
| Marketing report (Doc) | https://claude.ai/artifact/ShuKWmu6rgK98ESkfDiH1n |
| Portrait playbook | https://claude.ai/artifact/PLpEr3cYfT6XSHLXnHEeEe |
| Research spreadsheet | Project file `PropBook-competitors-creators.xlsx` |

### Accounts
- `davidmollison1+a17@gmail.com` owns the **live** Surf House Baja property (`2211bb53-…`).
- `davidmollison1+admin@gmail.com` is the super-admin. It owns the old reference copy (`efa8d280-…`, now slug `surfhousebaja-admin-copy`). This ID is still used as the template and fallback content source.

### Deploy commands (run on the Mac, from `propbook.dev`)
```
npm run build && python3 deploy_dev.py   # shared bundle every property page loads
python3 deploy_app.py                    # /app admin app
cd ../wifi && python3 upload_wifi.py surfhousebaja   # hand-upload the WiFi page
```
