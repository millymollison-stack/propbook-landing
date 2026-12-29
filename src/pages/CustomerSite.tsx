/**
 * CustomerSite — renders a customer's property site by slug
 * Loaded at /props/:slug — reads property data from Supabase
 * Uses the same polished components as Home.tsx (ImageGallery, PropertyDetails, etc.)
 * No onboarding popup — this is the public-facing published site
 */

import React, { useEffect, useState, useRef, useCallback } from 'react';
import { X } from 'lucide-react';
import { useParams } from 'react-router-dom';
import { Login } from './Login';
import { Signup } from './Signup';
import { supabase } from '../lib/supabase';
import { useAuth } from '../store/auth';
import { useProperty } from '../store/property';
import { applyFontAccentFromServer } from '../lib/fontAccent';
import { applyBrandColorFromServer } from '../lib/brandColor';
import { resetAppearanceEdited } from '../lib/appearanceGuard';
import type { Property, PropertyImage, Booking, BlockedDate } from '../types';
import { ImageGallery } from '../components/ImageGallery';
import { PropertyDetails } from '../components/PropertyDetails';
import { PropertyAmenities } from '../components/PropertyAmenities';
import { BookingCalendar } from '../components/BookingCalendar';
import ReviewsList from '../components/ReviewsList';
import ReviewForm from '../components/ReviewForm';
import SiteDeletionBanner from '../components/SiteDeletionBanner';
import { inferMediaType } from '../lib/mediaType';

// ── Stripe success modal helpers ──────────────────────────────────

async function verifyStripeSession(sessionId) {
  const res = await fetch('https://jtzagpbdrqfifdisxipr.supabase.co/functions/v1/stripe-subscription', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action: 'get_session', session_id: sessionId })
  });
  if (!res.ok) throw new Error(`Verification failed: ${res.status}`);
  return res.json();
}

async function pollForSiteUrl(slug, maxAttempts = 20, intervalMs = 2000) {
  for (let i = 0; i < maxAttempts; i++) {
    try {
      const res = await fetch(`https://jtzagpbdrqfifdisxipr.supabase.co/rest/v1/properties?slug=eq.${encodeURIComponent(slug)}&select=site_url&limit=1`, {
        headers: { 'apikey': 'sb_publishable_iRloVWfWXpACJSYNIhNz0Q_vRbFdCRJ' }
      });
      if (res.ok) {
        const data = await res.json();
        if (data?.[0]?.site_url) return data[0].site_url;
      }
    } catch { /* keep polling */ }
    await new Promise(r => setTimeout(r, intervalMs));
  }
  return null;
}

function showStripeSuccessModal(siteUrl, planName) {
  const existing = document.getElementById('stripe-success-modal');
  if (existing) existing.remove();

  const overlay = document.createElement('div');
  overlay.id = 'stripe-success-modal';
  overlay.style.cssText = 'position:fixed;inset:0;background:rgba(0,0,0,0.6);z-index:99999;display:flex;align-items:center;justify-content:center;font-family:Inter,sans-serif;';

  const planText = planName ? " You're on the <strong>" + planName + "</strong> plan." : '';
  const siteUrlBlock = siteUrl
    ? '<p style="margin:0 0 8px;color:#999;font-size:13px;">Your live site:</p><a href="' + siteUrl + '" target="_blank" style="display:block;color:#c355c0;font-size:15px;word-break:break-all;margin-bottom:24px;text-decoration:underline;">' + siteUrl + '</a>'
    : '<div style="margin-bottom:24px"></div>';

  overlay.innerHTML =
    '<div style="background:#fff;border-radius:16px;padding:40px;max-width:480px;width:90%;text-align:center;box-shadow:0 20px 60px rgba(0,0,0,0.3);">' +
    '<div style="width:64px;height:64px;background:#22c55e;border-radius:50%;display:flex;align-items:center;justify-content:center;margin:0 auto 24px;font-size:32px;color:#fff;">&#10003;</div>' +
    '<h2 style="margin:0 0 12px;font-size:24px;color:#111;">Well done!</h2>' +
    '<p style="margin:0 0 24px;color:#666;font-size:15px;">Your subscription is active. You can now publish your site!' + planText + '</p>' +
    siteUrlBlock +
    '<button id="stripe-modal-close" style="background:#111;color:#fff;border:none;padding:12px 32px;border-radius:8px;font-size:15px;cursor:pointer;">Close</button>' +
    '</div>';
  document.body.appendChild(overlay);
  document.getElementById('stripe-modal-close').addEventListener('click', () => {
    overlay.remove();
    window.history.replaceState({}, '', window.location.pathname);
  });
  overlay.addEventListener('click', (e) => {
    if (e.target === overlay) { overlay.remove(); window.history.replaceState({}, '', window.location.pathname); }
  });
}

function handleStripeRedirect() {
  // ── Step 1: Check sessionStorage first (set by OnboardingPopup before redirect) ──
  // Set stripe_banner_pending SYNCHRONOUSLY so banner useEffect (fires same cycle) can read it.
  // For logged-in users: banner shows green subscription confirmation.
  // For logged-out users: banner won't show (no session), but they're redirected to auth anyway.
  const storedRaw = sessionStorage.getItem('stripe_paid_session');
  if (storedRaw) {
    sessionStorage.removeItem('stripe_paid_session');
    try {
      const { sessionId, planName, siteUrl } = JSON.parse(storedRaw);
      if (sessionId) {
        console.log('[Stripe redirect] Found paid session in sessionStorage:', sessionId, planName);
        // Set signal for banner SYNCHRONOUSLY — banner fires in same render cycle
        sessionStorage.setItem('stripe_banner_pending', JSON.stringify({ planName, siteUrl }));
        console.log('[Stripe redirect] Set stripe_banner_pending — banner will confirm');
        return;
      }
    } catch { /* ignore parse errors */ }
  }

  // ── Step 2: Fall back to URL params (for direct links) ──
  const params = new URLSearchParams(window.location.search);
  const paid = params.get('paid');
  const sessionId = params.get('session_id');
  if (paid !== 'true' || !sessionId) return;

  window.history.replaceState({}, '', window.location.pathname);

  verifyStripeSession(sessionId).then(result => {
    if (result.subscription?.status === 'active' || result.subscription?.status === 'complete') {
      const match = window.location.pathname.match(/\/props\/([^\/]+)/);
      const slug = match?.[1];
      if (slug) {
        pollForSiteUrl(slug, 20, 2000).then(siteUrl => {
          showStripeSuccessModal(siteUrl);
        }).catch(() => {
          showStripeSuccessModal(null);
        });
      } else {
        showStripeSuccessModal(null);
      }
    }
  }).catch(err => {
    console.error('[Stripe verify] Error:', err.message);
  });
}

export function CustomerSite({ onSiteNameChange, isEditing: externalIsEditing, registerSaveAll, onPropertyLoaded, onHasChanges, scrapedProperty, scrapedImages, urlSlug: urlSlugProp }: {
  onSiteNameChange?: (name: string) => void;
  isEditing?: boolean;
  registerSaveAll?: (fn: () => Promise<void>) => boolean;
  onPropertyLoaded?: (ownerId: string | null, propertyId: string | null) => void;
  // Reports dirty-field edits up to App.tsx's hasChanges state, same as
  // Home.tsx -- this is what makes the nav's pulsing "Save Now" button (the
  // only thing that actually flushes dirtyFieldsRef via registerSaveAll)
  // appear at all. CustomerSite never received this prop before, so even
  // after trackDirty started accumulating edits, nothing ever triggered the
  // flush: clicking plain "Save" just closed edit mode via onToggleEdit,
  // which never calls handleSaveAll/saveAllRef.current().
  onHasChanges?: (hasChanges: boolean) => void;
  scrapedProperty?: Partial<Property> | null;
  scrapedImages?: { id: string; url: string; position: number }[];
  urlSlug?: string;
}) {
  const { slug } = useParams<{ slug: string }>();
  const [property, setProperty] = useState<Property | null>(null);
  // Live preview from the sidebar (admin edits typed there show on the page immediately).
  useEffect(() => {
    const h = (e: Event) => {
      const d = (e as CustomEvent).detail || {};
      const clean = Object.fromEntries(Object.entries(d).filter(([, v]) => v !== undefined));
      setProperty(p => (p ? { ...p, ...clean } as Property : p));
    };
    window.addEventListener('property-updated', h);
    return () => window.removeEventListener('property-updated', h);
  }, []);
  const [images, setImages] = useState<PropertyImage[]>([]);
  const [backgroundImages, setBackgroundImages] = useState<PropertyImage[]>([]);
  const [bookings, setBookings] = useState<Booking[]>([]);
  const [blockedDates, setBlockedDates] = useState<BlockedDate[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [showReviewModal, setShowReviewModal] = useState(false);
  const [showAuthLogin, setShowAuthLogin] = useState(false);
  const [showAuthSignup, setShowAuthSignup] = useState(false);
  // ── Subscription confirmation banner ─────────────────────────────────────────
  const [showSubscriptionBanner, setShowSubscriptionBanner] = useState(false);
  const [reviewsRefreshKey, setReviewsRefreshKey] = useState(0);
  const [subscriptionPlan, setSubscriptionPlan] = useState<string | null>(null);

  // Share/QR popup — Round 6 follow-up: moved into Layout.tsx so it works
  // everywhere Layout mounts (it used to live only here, so the nav Share
  // button silently did nothing on Home.tsx, which doesn't render
  // CustomerSite). Layout also now owns the ?published=1 auto-open effect
  // that used to live here.

  // ── Handle ?auth=login / ?auth=signup params ─────────────────────────────────
  // Clear the param AFTER reading it so that a page reload doesn't re-open the modal
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const auth = params.get('auth');
    if (auth === 'login') {
      setShowAuthLogin(true);
      window.history.replaceState({}, '', window.location.pathname);
    } else if (auth === 'signup') {
      setShowAuthSignup(true);
      window.history.replaceState({}, '', window.location.pathname);
    }
  }, []);

  // ── Override with scraped data when GetSite scrape completes ───────────────────
  // When the user scrapes a new Airbnb listing in the GetSite popup, the scrape
  // data is passed here from App.tsx state. Use it to override the cached
  // property so the live site behind the popup updates immediately.
  useEffect(() => {
    if (!scrapedProperty) return;
    const sp = scrapedProperty as Property;
    setProperty(sp);
    if (sp.images && Array.isArray(sp.images)) {
      const imgList = sp.images.map((url: string, i: number) => ({ id: `scraped-${i}`, url, position: i + 1 }));
      setImages(imgList);
      // Set first image as background
      if (imgList.length > 0) {
        setBackgroundImages(imgList.slice(0, 3));
      }
    }
    if (scrapedImages && scrapedImages.length > 0) {
      setImages(scrapedImages);
    }
    document.title = sp.name || sp.property_headline || sp.property_title || '@' + slug;
    onSiteNameChange?.(document.title);
    if (sp.brand_color) applyBrandColorFromServer(sp.brand_color);
    if (sp.font_accent) applyFontAccentFromServer(sp.font_accent);
  }, [scrapedProperty, scrapedImages]);

  // ── No hiding CSS needed — published page uses minimal HTML shell ──

  // ── Auth subscription — re-render when user signs in ─────────────────────
  const auth = useAuth();
  // isAdmin = true ONLY if the logged-in user owns THIS specific property (by owner_id match)
  const isAdmin = !!(auth.user && property && auth.user.id === property.owner_id);
  // David 2026-10-27: deletion countdown banner -- set by the webhook (30
  // days after subscription cancellation) or process-site-deletions (stale
  // drafts). Computed from the live `property` state so it reacts to the
  // background revalidation fetch the same way price/amenities already do.
  const scheduledDeletionAt = property?.scheduled_deletion_at ? new Date(property.scheduled_deletion_at) : null;
  const daysUntilDeletion = scheduledDeletionAt
    ? Math.max(0, Math.ceil((scheduledDeletionAt.getTime() - Date.now()) / (1000 * 60 * 60 * 24)))
    : null;
  const deletionPending = !!scheduledDeletionAt && scheduledDeletionAt.getTime() > Date.now();
  const isEditing = externalIsEditing ?? false;
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  const [_authTrigger, setAuthTrigger] = useState(0);
  useEffect(() => {
    const unsubscribe = supabase.auth.onAuthStateChange((_event, _session) => {
      setAuthTrigger(t => t + 1);
    });
    return () => { unsubscribe.data?.subscription?.unsubscribe(); };
  }, []);

  // ── Listen for open-auth events (dispatched by BookingCalendar) ──────────────
  useEffect(() => {
    const handler = (e: Event) => {
      const mode = (e as CustomEvent<{ mode: string }>).detail?.mode;
      if (mode === 'signup') setShowAuthSignup(true);
      else setShowAuthLogin(true);
    };
    window.addEventListener('open-auth', handler);
    return () => window.removeEventListener('open-auth', handler);
  }, []);

  // ── Handle Stripe ?paid=true redirect ──────────────────────
  useEffect(() => {
    handleStripeRedirect();
  }, []);

  // Mark onboarding as closed so the editor doesn't auto-open popup on next visit
  useEffect(() => {
    localStorage.setItem('onboarding_popup_closed', '1');
  }, []);

  // ── Check for Stripe paid session and show subscription banner ────────────────
  // Reads stripe_banner_pending (set synchronously by handleStripeRedirect)
  // Shows confirmation immediately — popup already validated payment, no async verification needed
  useEffect(() => {
    const storedRaw = sessionStorage.getItem('stripe_banner_pending');
    if (!storedRaw) return;
    sessionStorage.removeItem('stripe_banner_pending');

    let planName = 'Starter';
    try {
      const parsed = JSON.parse(storedRaw);
      planName = parsed.planName || 'Starter';
    } catch { /* ignore */ }

    setSubscriptionPlan(planName);
    setShowSubscriptionBanner(true);
    setTimeout(() => setShowSubscriptionBanner(false), 15000);
  }, []);

  // ═══════════════════════════════════════════════════════════════════════════════
  // DEBUG: To force a slug in the browser console, run:
  //   window.__FORCE_SLUG__ = 'rioa16'
  //   then press Publish in the app to re-render CustomerSite with that slug
  //
  // IMPORTANT — React Router basename + useParams() gotcha:
  // When App.tsx sets basename=/props/<slug> for published property pages,
  // React Router strips the slug before matching routes. This means useParams().slug
  // is ALWAYS undefined on published property pages, even though window.location.pathname
  // still contains /props/<slug>. The fix: extract slug from window.location.pathname
  // via urlSlugProp (set by App.tsx's inline route function).
  //
  // SLUG CHAIN (tried in order):
  //   1. window.__FORCE_SLUG__  — debug override, set in browser console
  //   2. urlSlugProp           — extracted from window.location.pathname in App.tsx
  //   3. slug (useParams)      — ALWAYS undefined when basename=/props/<slug> is active
  //   4. cached?.slug          — window.__PROPERTY_DATA__'s own slug. David/Claude
  //      2026-12-12: added for custom domains -- a connected custom domain (e.g.
  //      surfhousebaja.com) serves this exact page at the bare "/" path, not
  //      "/props/<slug>/", so urlSlugProp is undefined there and effectiveSlug
  //      used to come up empty, hitting the "No property slug provided" error
  //      below despite window.__PROPERTY_DATA__ already holding the right
  //      property. The fast-path check further down already verifies
  //      cached.slug === effectiveSlug before trusting it, so this fallback
  //      can't make it use the wrong property -- it only lets the fast path
  //      fire at all when nothing path-based is available.
  // ═══════════════════════════════════════════════════════════════════════════════
  useEffect(() => {
    // David 2026-10-22: reset the "user has made a manual appearance pick"
    // guard every time this effect (re)runs for a (possibly new) slug --
    // without this, a font/color picked while editing a DIFFERENT property
    // earlier in this same browser tab stayed flagged "edited" forever,
    // silently blocking THIS property's own saved brand_color/font_accent
    // from ever applying below. Each property's page load now starts fresh.
    resetAppearanceEdited();
    async function loadProperty() {
      try {
        // ── Fast-path: use window.__PROPERTY_DATA__ if available (set by published HTML) ──
        const cached = (window as any).__PROPERTY_DATA__;
        // __FORCE_SLUG__ is a debug aid — set window.__FORCE_SLUG__ = 'yourslug' in console
        const forceSlug = (window as any).__FORCE_SLUG__;
        // urlSlugProp comes from App.tsx — it extracts /props/<slug> from window.location.pathname
        // BEFORE React Router's basename stripping makes useParams().slug undefined.
        const effectiveSlug = forceSlug || urlSlugProp || slug || cached?.slug;
        console.log('[CustomerSite loadProperty]', {
          useParams_slug: slug,           // ← ALWAYS undefined when basename=/props/<slug>
          urlSlugProp,                     // ← extracted from window.location.pathname (WORKING)
          forceSlug,                      // ← debug override from console
          effectiveSlug,                  // ← the one that actually gets used
          cached_slug: cached?.slug,       // ← slug stored in window.__PROPERTY_DATA__
          slugMatch: cached && cached.slug === effectiveSlug, // ← fast-path success condition
        });
        if (!effectiveSlug) {
          console.error('[CustomerSite] No slug available. If useParams_slug is undefined, check App.tsx urlSlugProp logic — window.location.pathname may not contain /props/<slug>');
          setError('No property slug provided');
          setLoading(false);
          return;
        }
        if (cached && cached.slug === effectiveSlug) {
          setProperty(cached as Property);
          useProperty.getState().setActiveProperty(cached as Property);
          const imgList: PropertyImage[] = (cached.images || []).map((url: string, i: number) => ({ id: `img-${i}`, url, position: i, media_type: inferMediaType(url) }));
          setImages(imgList);
          // David: background images labeled via the gallery's "Use as
          // background" icon never showed up behind the calendar/amenities
          // sections. Root cause: this fast path (the common case -- real
          // property pages boot from the server-injected
          // window.__PROPERTY_DATA__ cache for instant paint) hardcoded
          // backgroundImages to [] and never looked at property_images at
          // all, so no matter what was labeled in the DB, the background
          // layers had nothing to show. `cached.images` is just plain URL
          // strings with no is_background flag to read here. Fetch the
          // real flagged rows in the background (same pattern as the
          // bookings/blocked_dates/owner_id fetches below) and apply them
          // once they arrive.
          setBackgroundImages([]);
          supabase.from('property_images').select('*').eq('property_id', cached.id).order('position')
            .then(({ data: imgRows, error: imgErr }) => {
              if (imgErr || !imgRows) return;
              const bg = imgRows.filter((img: PropertyImage) => (img as any).is_background).slice(0, 2);
              if (bg.length > 0) setBackgroundImages(bg);
              // David 2026-10-17: this fetch only ever used its result to populate
              // backgroundImages, never the main gallery list -- so `images` stayed
              // on the synthetic img-${i} ids derived from the baked, publish-time
              // properties.images array FOREVER, even once real property_images rows
              // existed from an earlier edit. That's what made handleImageUpdate's
              // "promote the whole array into property_images" branch re-fire on
              // every fresh page load an admin clicked a tag on -- it only checks
              // whether the CLICKED image's id starts with "img-", not whether real
              // rows already exist -- producing duplicate/triplicate rows per image
              // across sessions ("I just re-clicked image placement assignments...
              // every image I edited now has a new duplicate or triplicate"). Once
              // real rows exist, switch the gallery over to them so later clicks use
              // their real ids and go through the plain single-row UPDATE path
              // instead. Skipped while actively editing so it can't clobber
              // in-progress selections.
              if (imgRows.length > 0 && !isEditing) {
                setImages(imgRows as PropertyImage[]);
              }
            }).catch(() => {});
          document.title = cached.name || cached.property_headline || cached.property_title || '@' + slug;
          onSiteNameChange?.(document.title);
          if (cached.brand_color) applyBrandColorFromServer(cached.brand_color);
          if (cached.font_accent) applyFontAccentFromServer(cached.font_accent);
          setLoading(false);
          console.log('[CustomerSite loadProperty] Fast-path SUCCESS, property set');
          // Fetch bookings/blocked dates in background — don't block render
          supabase.from('booking_dates_public').select('*').eq('property_id', cached.id).in('status', ['approved', 'pending'])
            .then(bkgRes => { if (!bkgRes.error) setBookings(bkgRes.data || []); })
            .catch(() => {});
          supabase.from('blocked_dates').select('*').eq('property_id', cached.id)
            .then(blkRes => { if (!blkRes.error) setBlockedDates(blkRes.data || []); })
            .catch(() => {});
          // David 2026-09-22: window.__PROPERTY_DATA__ is baked into this property's
          // HTML at PUBLISH time and never touched again -- every edit saved via
          // handlePropertyUpdate writes straight to the `properties` row, but this
          // cached object -- what the fast path above renders from on every single
          // page load -- keeps showing whatever was true when the page was last
          // published. Confirmed live: DB had "West London House" while the baked
          // headline still said "Welcome to your next Perfect" from an earlier
          // publish. This is the actual root cause behind "I changed the headline
          // and it didn't save" -- the save worked every time, the page just never
          // re-checked. Fetch the live row in the background and correct the content
          // fields once it lands (skipped if the admin is already editing, so an
          // in-progress edit can't be clobbered by a slightly-stale correction
          // landing mid-type).
          //
          // David 2026-10-17: the select() below originally listed only
          // headline/title/description/price/bed/bath/guest counts, so the
          // PropertyAmenities dropdowns (property_details, activities, local_area,
          // getting_there) and amenities kept rendering the stale baked snapshot
          // even after a successful save+republish -- this is what was reported as
          // "updated the dropdown text and it did not stick" on ravenswortha14.
          // Added those fields (plus property_intro) to the revalidation select so
          // they get corrected the same way headline/description already were.
          supabase.from('properties')
            // David/Claude 2026-12-09: latitude/longitude/location_type/address added --
            // same bug as headline/description/amenities above (see comment block), just
            // never caught for location: the fast path's cached snapshot never carries
            // geo fields at all (publish-time template doesn't serialize them), so without
            // this they stayed permanently stuck on LocationMap.tsx's Cabo-fallback
            // default for the entire page session, no matter how correct the database was.
            .select('property_headline, property_title, title, name, description, price_per_night, weekend_price, cleaning_fee, bedrooms, beds, bathrooms, max_guests, amenities, property_details, activities, local_area, getting_there, property_intro, scheduled_deletion_at, latitude, longitude, location_type, address, video_url')
            .eq('id', cached.id)
            .single()
            .then(({ data: freshProp, error: freshErr }) => {
              if (freshErr || !freshProp || isEditing) return;
              setProperty(prev => {
                if (!prev) return prev;
                const merged = { ...prev, ...freshProp };
                useProperty.getState().setActiveProperty(merged);
                return merged;
              });
            }).catch(() => {});
          // Fetch owner_id in background so isAdmin re-evaluates correctly
          //
          // David 2026-10-17: this was the actual reason the amenities (and
          // property_details/activities/local_area/getting_there) correction
          // fetch right above never visibly took effect, even once it was
          // deployed. This callback rebuilt `property` straight from the
          // ORIGINAL stale `cached` snapshot via setProperty(updated) --
          // not a functional update merged onto the latest state -- so
          // whichever of these two background fetches resolved LAST simply
          // overwrote whatever the other one had just corrected. Since this
          // one is a single-column query, it usually finishes after the
          // bigger multi-field correction and silently reverted the page
          // back to the stale baked content. Fixed to merge onto the
          // current state the same way the correction fetch does, instead
          // of discarding it.
          if (!cached.owner_id) {
            supabase.from('properties').select('owner_id').eq('id', cached.id).limit(1).single()
              .then(({ data: ownerData }) => {
                if (ownerData?.owner_id) {
                  setProperty(prev => {
                    const updated = { ...(prev || cached), owner_id: ownerData.owner_id } as Property;
                    useProperty.getState().setActiveProperty(updated);
                    return updated;
                  });
                  onPropertyLoaded?.(ownerData.owner_id, cached.id);
                }
              }).catch(() => {});
          } else {
            onPropertyLoaded?.(cached.owner_id, cached.id);
          }
          return;
        }

        console.log('[CustomerSite loadProperty] Slow path: querying Supabase for slug:', slug);
        const { data: propData, error: propError } = await supabase
          .from('properties')
          .select('*')
          .eq('slug', slug)
          .order('updated_at', { ascending: false })
          .limit(1)
          .maybeSingle();

        if (propError || !propData) {
          console.log('[CustomerSite loadProperty] Supabase error:', propError, 'or no data:', !propData);
          setError('Property not found');
          setLoading(false);
          return;
        }

        console.log('[CustomerSite loadProperty] Slow-path SUCCESS, property:', propData.title);
        setProperty(propData);
        // Share this property with AdminSidebar so it can verify ownership
        useProperty.getState().setActiveProperty(propData);

        // Load property images: property_images table is the source of
        // truth (real row ids + is_featured/is_background/is_main flags),
        // fall back to the plain properties.images URL array only when a
        // property has no property_images rows yet. Previously
        // properties.images was tried first — populated on every publish —
        // so real per-image flags were silently ignored for every scraped
        // site (Round 5, David: "works for surfhousebaja but not all
        // created property sites").
        const { data: imgData } = await supabase
          .from('property_images')
          .select('*')
          .eq('property_id', propData.id)
          .order('position');
        let imgList: PropertyImage[] = [];
        if (imgData && imgData.length > 0) {
          imgList = imgData;
        } else if (propData.images && propData.images.length > 0) {
          imgList = propData.images.map((url: string, i: number) => ({ id: `img-${i}`, url, position: i, media_type: inferMediaType(url) }));
        }
        setImages(imgList);

        // Background images (first 2 with is_background flag)
        let bgImages: PropertyImage[] = [];
        try {
          bgImages = imgList.filter((img: PropertyImage) => (img as any).is_background).slice(0, 2);
        } catch (e) { bgImages = []; }
        setBackgroundImages(bgImages);

        // Load bookings (public view: only date-range fields needed for calendar
        // coloring — see David 2026-09-22 RLS lockdown, the full `bookings` table is
        // no longer publicly readable)
        const { data: bkgData } = await supabase
          .from('booking_dates_public')
          .select('*')
          .eq('property_id', propData.id)
          .in('status', ['approved', 'pending']);
        setBookings(bkgData || []);

        // Load blocked dates
        const { data: blkData } = await supabase
          .from('blocked_dates')
          .select('*')
          .eq('property_id', propData.id);
        setBlockedDates(blkData || []);

        // Apply brand color / font if saved (guarded helpers -- no-op once
        // the user has already picked one this session, so this fetch
        // resolving late can't revert a fresh choice)
        if (propData.brand_color) {
          applyBrandColorFromServer(propData.brand_color);
        }
        if (propData.font_accent) {
          applyFontAccentFromServer(propData.font_accent);
        }

        // Update parent Layout nav with property name
        const displayName = propData.name || propData.property_headline || propData.property_title || propData.title || '@' + slug;
        onSiteNameChange?.(displayName);
        // Also set the browser tab title
        document.title = displayName;

      } catch (err) {
        console.error('CustomerSite load error:', err);
        setError('Failed to load property');
      } finally {
        setLoading(false);
      }
    }

    loadProperty();
  }, [slug]);

  // Tell App.tsx who owns this property so it can decide AdminSidebar vs GuestSidebar
  useEffect(() => {
    onPropertyLoaded?.(property?.owner_id ?? null, property?.id ?? null);
  }, [property?.id, property?.owner_id]); // eslint-disable-line

  const handleBookingSubmit = async (bookingData: {
    start_date: string;
    end_date: string;
    guest_count: number;
    total_price: number;
    special_requests?: string;
  }) => {
    if (!property) return;
    const { error } = await supabase
      .from('bookings')
      .insert({ property_id: property.id, ...bookingData });
    if (error) throw error;
    const { data: updatedBookings } = await supabase
      .from('bookings')
      .select('*')
      .eq('property_id', property.id)
      .in('status', ['approved', 'pending']);
    setBookings(updatedBookings || []);
  };

  // ── Edit-mode handlers ────────────────────────────────────────────────────────
  // David/Claude 2026-10-29: this used to silently `return` with zero error
  // when `property` was momentarily unset -- callers like LocationMap's
  // handleSave treat "no exception thrown" as success (setIsEditing(false),
  // no error banner shown), so a caller could believe a save went through
  // when nothing was ever sent to the server. Root cause of "location map
  // save looked fine, no error, but coordinates reverted." Now throws so the
  // caller's own catch block surfaces it instead of failing silently.
  const handlePropertyUpdate = async (updates: Partial<Property>, _onUpdated?: (updated: Property) => void) => {
    if (!property) {
      console.error('[handlePropertyUpdate] No property loaded yet -- refusing to silently no-op. updates:', updates);
      throw new Error('Property not loaded yet -- please wait for the page to finish loading and try again.');
    }
    try {
      const supabaseUrl = import.meta.env.VITE_SUPABASE_URL;
      const accessToken = (await supabase.auth.getSession()).data.session?.access_token;
      if (!accessToken) {
        throw new Error('Your session has expired -- please refresh the page and sign in again before saving.');
      }
      console.log('[handlePropertyUpdate] Sending updates for property', property.id, ':', updates);
      const response = await fetch(`${supabaseUrl}/functions/v1/update-property`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${accessToken}`,
        },
        body: JSON.stringify({ id: property.id, ...updates }),
      });
      const result = await response.json();
      console.log('[handlePropertyUpdate] Server response:', response.status, result);
      if (!response.ok || result.error) throw new Error(result.error || `HTTP ${response.status}`);
      const updated = { ...property, ...updates };
      setProperty(updated);
      useProperty.getState().setActiveProperty(updated);
      _onUpdated?.(updated);
    } catch (err) {
      console.error('Failed to update property:', err);
      throw err;
    }
  };

  const handleImageUpload = async (file: File) => {
    if (!property) return;
    try {
      const fileExt = file.name.split('.').pop();
      const fileName = `${property.id}/${Date.now()}.${fileExt}`;
      const { error: uploadError } = await supabase.storage
        .from('property-images')
        .upload(fileName, file, { cacheControl: "31536000", upsert: false });
      if (uploadError) throw uploadError;
      const { data: { publicUrl } } = supabase.storage
        .from('property-images')
        .getPublicUrl(fileName);
      const { data: image, error: insertError } = await supabase
        .from('property_images')
        .insert({ property_id: property.id, url: publicUrl, position: images.length + 1, is_featured: images.length < 3 })
        .select()
        .single();
      if (insertError) throw insertError;
      setImages(prev => [...prev, image]);
    } catch (err) {
      console.error('Failed to upload image:', err);
      throw err;
    }
  };

  const handleImageDelete = async (imageId: string) => {
    if (!property) return;
    const imageToDelete = images.find(img => img.id === imageId);
    if (!imageToDelete) return;
    // Airbnb URLs (synthetic IDs) — update properties.images array
    if (imageId.startsWith('img-')) {
      const idx = parseInt(imageId.replace('img-', ''), 10);
      const currentImages = property.images || [];
      if (idx >= 0 && idx < currentImages.length) {
        const updatedImages = currentImages.filter((_: string, i: number) => i !== idx);
        await supabase.from('properties').update({ images: updatedImages }).eq('id', property.id);
        setProperty(prev => prev ? { ...prev, images: updatedImages } : prev);
      }
    } else {
      // Real uploaded image/video — right bucket for the media type.
      const bucket = imageToDelete.media_type === 'video' ? 'property-videos' : 'property-images';
      const urlParts = imageToDelete.url.split('/');
      const filePath = urlParts.slice(-2).join('/');
      await supabase.storage.from(bucket).remove([filePath]);
      await supabase.from('property_images').delete().eq('id', imageId);
    }
    setImages(prev => prev.filter(img => img.id !== imageId));
  };

  const handleImageUpdate = async (imageId: string, updates: Partial<PropertyImage>) => {
    if (!property) return;
    // David (console): PATCH .../property_images?id=eq.img-5 was 400ing, and
    // labels like "Use as background" never actually saved. Root cause: this
    // property (surfhousebaja) has zero rows in property_images -- confirmed
    // via direct DB query -- so its gallery is built from the synthetic
    // `img-${index}` ids over the plain properties.images URL array (see the
    // loader above). Those ids aren't real property_images rows, so PATCHing
    // one by "id=eq.img-5" fails (not a valid uuid). handleImageDelete already
    // branches on this; handleImageUpdate didn't.
    //
    // Fix: promote the WHOLE array into real property_images rows in one
    // insert (not just the image being edited) -- the loader only falls back
    // to properties.images when property_images has zero rows for this
    // property, so promoting a single image would make every other image
    // vanish on the next load. Apply the requested update to the one being
    // edited as part of the same insert, then switch this property over to
    // the table (the source of truth) from here on.
    if (imageId.startsWith('img-')) {
      // David 2026-10-17: this branch used to promote unconditionally on
      // every click whose id still had the synthetic "img-N" shape -- but
      // that shape comes back on every fresh page load (the fast path
      // always derives it from the baked properties.images array), with no
      // check for whether property_images had ALREADY been promoted in an
      // earlier session. Result: every edit session after the first
      // re-inserted the entire image array as brand-new rows -- duplicate,
      // sometimes triplicate+ copies per image -- and silently reset every
      // OTHER image's tags back to the i===0 default pattern, wiping out
      // whatever featured/background/main choices had been made earlier.
      // Fix: check for real rows first. If they already exist, update the
      // one matching row directly (exactly like the non-"img-" path below)
      // instead of re-promoting the whole array.
      const { data: existingRows } = await supabase
        .from('property_images')
        .select('*')
        .eq('property_id', property.id)
        .order('position');
      if (existingRows && existingRows.length > 0) {
        const idx = parseInt(imageId.replace('img-', ''), 10);
        const currentImages: string[] = property.images || [];
        const targetUrl = currentImages[idx];
        const target = existingRows.find((r: any) => r.url === targetUrl) || existingRows[idx];
        if (!target) {
          console.error('[handleImageUpdate] Could not match synthetic id to an existing property_images row; skipping rather than risk a duplicate insert.');
          setImages(existingRows as PropertyImage[]);
          return;
        }
        await supabase.from('property_images').update(updates).eq('id', target.id);
        const next = existingRows.map((r: any) => r.id === target.id ? { ...r, ...updates } : r);
        setImages(next as PropertyImage[]);
        setBackgroundImages((next as PropertyImage[]).filter(img => (img as any).is_background).slice(0, 2));
        return;
      }

      const idx = parseInt(imageId.replace('img-', ''), 10);
      const currentImages: string[] = property.images || [];
      if (idx < 0 || idx >= currentImages.length) return;
      const rows = currentImages.map((url, i) => ({
        property_id: property.id,
        url,
        position: i,
        is_featured: i === 0,
        is_main: i === 0,
        is_background: false,
        ...(i === idx ? updates : {}),
      }));
      const { data: inserted, error } = await supabase
        .from('property_images')
        .insert(rows)
        .select();
      if (error) {
        console.error('Failed to promote scraped images to property_images:', error);
        return;
      }
      setImages(inserted as PropertyImage[]);
      setBackgroundImages((inserted as PropertyImage[]).filter(img => (img as any).is_background).slice(0, 2));
      return;
    }
    await supabase.from('property_images').update(updates).eq('id', imageId);
    setImages(prev => {
      const next = prev.map(img => img.id === imageId ? { ...img, ...updates } : img);
      // Keep the rendered background layers in sync with the label the
      // admin just toggled -- previously only `images` (the gallery list)
      // was updated here, so "Use as background" saved to the DB and
      // updated the gallery badge, but the actual amenities/calendar
      // background layer (driven by `backgroundImages`) never refreshed.
      setBackgroundImages(next.filter(img => (img as any).is_background).slice(0, 2));
      return next;
    });
  };

  // David/Claude 2026-12-11: video now lives in the gallery itself
  // (property_images) as a row with media_type: 'video' -- same
  // select/feature/delete controls as a photo. "Top spot" = is_main, same
  // mechanism a photo uses to become the hero image.
  const handleVideoUpload = async (file: File) => {
    if (!property) return;
    try {
      const fileExt = file.name.split('.').pop();
      const fileName = `${property.id}/${Date.now()}.${fileExt}`;
      const { error: uploadError } = await supabase.storage
        .from('property-videos')
        .upload(fileName, file, { cacheControl: "31536000", upsert: false });
      if (uploadError) throw uploadError;
      const { data: { publicUrl } } = supabase.storage
        .from('property-videos')
        .getPublicUrl(fileName);
      const currentMain = images.find(img => img.is_main);
      if (currentMain) {
        await supabase.from('property_images').update({ is_main: false }).eq('id', currentMain.id);
      }
      const minPosition = images.length > 0 ? Math.min(...images.map(img => img.position)) : 0;
      const { data: video, error: insertError } = await supabase
        .from('property_images')
        .insert({
          property_id: property.id,
          url: publicUrl,
          position: minPosition - 1,
          is_featured: false,
          is_main: true,
          is_background: false,
          media_type: 'video',
        })
        .select()
        .single();
      if (insertError) throw insertError;
      setImages(prev => [...prev.map(img => img.is_main ? { ...img, is_main: false } : img), video]);
    } catch (err) {
      console.error('Failed to upload video:', err);
      throw err;
    }
  };


  // David (2026-09-22): this was a plain object literal, not useRef() -- CustomerSite
  // re-renders constantly (any image/property state change), and a plain object gets
  // re-created fresh on every render. The "Layout Save button flushes image gallery
  // changes" effect below only runs once (deps: [registerSaveAll]) and captures
  // whichever imageGallerySaveRef object existed at THAT render in its closure --
  // permanently. Meanwhile ImageGallery keeps calling registerSaveHandler against
  // whatever NEW object exists on each later render, so the save function it registers
  // is never the one the Save button's closure actually points at: .current there
  // stays stuck at null (or a stale, outdated closure), and Save silently no-ops.
  // This is the actual reason photo labels and text edits weren't sticking -- useRef()
  // is the same object across every render, so both sides agree on which one to write
  // to and read from.
  const imageGallerySaveRef = useRef<(() => Promise<void>) | null>(null);
  const handleRegisterSaveHandler = (fn: () => Promise<void>) => { imageGallerySaveRef.current = fn; return true; };

  // Accumulate dropdown-section text edits (Property Details/Activities/Local
  // Area/Getting There) here; cleared after each Save All. Same pattern as
  // Home.tsx's dirtyFieldsRef/trackDirty -- CustomerSite never had this wired
  // up, so PropertyAmenities' CollapsibleSections had nowhere to send their
  // trackDirty() calls and those edits silently never reached the database.
  const dirtyFieldsRef = useRef<Partial<Property>>({});
  const trackDirty = useCallback((updates: Partial<Property>) => {
    Object.assign(dirtyFieldsRef.current, updates);
    onHasChanges?.(true);
  }, [onHasChanges]);

  // Register saveAll so Layout Save button flushes image gallery changes
  // and any accumulated dropdown-section text edits.
  useEffect(() => {
    if (!registerSaveAll) return;
    registerSaveAll(async () => {
      if (imageGallerySaveRef.current) await imageGallerySaveRef.current();
      const dirty = dirtyFieldsRef.current;
      if (Object.keys(dirty).length > 0) {
        await handlePropertyUpdate(dirty);
        dirtyFieldsRef.current = {};
      }
    });
  }, [registerSaveAll]);

  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-black">
        <div className="spinner-ring" />
      </div>
    );
  }

  if (error || !property) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-black cs-notfound-screen">
        <div className="text-center">
          <h1 className="cs-notfound-title">Site not found</h1>
          <p className="cs-notfound-message">{error || 'This site does not exist.'}</p>
          <a href="https://sidebooker.com" className="cs-notfound-link">Go to sidebooker.com</a>
        </div>
      </div>
    );
  }

  return (
    <div className="w-full">
      {deletionPending && daysUntilDeletion !== null && (
        <SiteDeletionBanner daysRemaining={daysUntilDeletion} isAdmin={isAdmin} />
      )}
      {/* ── Subscription confirmation banner ─────────────────────────────────── */}
      {showSubscriptionBanner && (
        <div className="cs-sub-banner">
          <div className="cs-sub-banner-left">
            <div className="cs-sub-banner-icon">✓</div>
            <div className="cs-sub-banner-text">
              <p className="cs-sub-banner-title">Subscription active!</p>
              <p className="cs-sub-banner-sub">You're on the {subscriptionPlan || 'Starter'} plan.</p>
            </div>
          </div>
          <button onClick={() => setShowSubscriptionBanner(false)} className="cs-sub-banner-dismiss" aria-label="Dismiss">×</button>
        </div>
      )}



      {/* Share popup now lives in Layout.tsx (Round 6 follow-up) — see there. */}

      {/* ── Auth modals (inline, stay on property site) ───────────────────────────── */}
      {showAuthLogin && (
        <Login
          onSuccess={() => { setShowAuthLogin(false); window.location.reload(); }}
          onClose={() => setShowAuthLogin(false)}
          onSwitchToSignup={() => { setShowAuthLogin(false); setShowAuthSignup(true); }}
        />
      )}
      {showAuthSignup && (
        <Signup
          onSuccess={() => { setShowAuthSignup(false); window.location.reload(); }}
          onClose={() => setShowAuthSignup(false)}
          onSwitchToLogin={() => { setShowAuthSignup(false); setShowAuthLogin(true); }}
        />
      )}

      {/* Hero gallery — same as Home.tsx */}
      <ImageGallery
        images={images}
        property={property}
        isEditing={isEditing}
        isAdmin={isAdmin}
        onImageUpload={isAdmin ? handleImageUpload : undefined}
        onVideoUpload={isAdmin ? handleVideoUpload : undefined}
        onImageDelete={isAdmin ? handleImageDelete : undefined}
        onImageUpdate={isAdmin ? handleImageUpdate : undefined}
        onPropertyUpdate={isAdmin ? handlePropertyUpdate : undefined}
        registerSaveHandler={isAdmin ? handleRegisterSaveHandler : () => false}
      />

      {/* Property details + amenities + booking — same sections as Home.tsx */}
      <div className="section-mt-neg bg-black section-padding">
        <PropertyDetails
          property={property}
          isEditing={isEditing}
          onEditingChange={() => {}}
          onSave={isAdmin ? handlePropertyUpdate : undefined}
          onBeforeSave={undefined}
          onHasChanges={undefined}
        />

        <div className="amenities-bg">
          <div
            className={`absolute inset-0 bg-cover bg-center amenities-bg-layer ${backgroundImages[0] ? 'bg-layer-visible' : 'bg-layer-hidden'}`}
            style={backgroundImages[0] ? ({ '--bg-image': `url('${backgroundImages[0].url}')` } as React.CSSProperties) : undefined}
          ></div>
          <div className="relative">
            <PropertyAmenities
              property={property}
              isEditing={isEditing}
              onHasChanges={isAdmin ? onHasChanges : undefined}
              onUpdate={isAdmin ? handlePropertyUpdate : async () => {}}
              trackDirty={isAdmin ? trackDirty : undefined}
            />
            <div id="calendar-section" className="amenities-content pb-5">
              <BookingCalendar
                bookings={bookings}
                blockedDates={blockedDates}
                propertyId={property.id}
                property={property}
                pricePerNight={property.price_per_night || 150}
                maxGuests={property.max_guests || 8}
                isEditing={isEditing}
                onBookingSubmit={handleBookingSubmit}
                bookingsBlocked={deletionPending && !isAdmin}
              />
            </div>
          </div>
        </div>
      </div>

      {/* Reviews section */}
      <div className="reviews-section relative reviews-bg">
        <div
          className={`absolute inset-0 bg-cover bg-center reviews-bg-layer ${backgroundImages[1] ? 'bg-layer-visible' : 'bg-layer-hidden'}`}
          style={backgroundImages[1] ? ({ '--bg-image': `url('${backgroundImages[1].url}')` } as React.CSSProperties) : undefined}
        ></div>
        <div className="content-container relative">
          <div>
            <h1 className="reviews-section-heading">What our guests say</h1>
          </div>
          <ReviewsList key={reviewsRefreshKey} showStars={isEditing} isEditing={isEditing} propertyId={property.id} />
          {!(deletionPending && !isAdmin) && (
            <div className="review-btn-wrap">
              <button
                onClick={() => setShowReviewModal(true)}
                className="review-btn"
              >
                Leave a review
              </button>
            </div>
          )}
        </div>
      </div>

      {showReviewModal && (
        <div className="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center z-50 p-4" onClick={(e) => { if (e.target === e.currentTarget) setShowReviewModal(false); }}>
          {/* Round 7: dropped the separate white sticky header bar -- the
              close X now floats over the panel via the shared .popup-close
              class (same system as the auth modal / booking modal) instead
              of a bordered header strip, and the panel uses the same
              .modal-panel-light padding as the booking modal. */}
          {/* David 2026-10-18: dropped max-h-[90vh] overflow-y-auto here -- same fix as the Booking Confirmed modal. This panel scrolling internally stranded the floating .popup-close X above the fold once review text pushed the form past the viewport; the surrounding fixed overlay already scrolls the whole modal, so the inner scroll was redundant and the actual cause. */}
          <div className="sb-panel-bg rounded-xl shadow-2xl max-w-[400px] w-full modal-panel-light">
            <button
              onClick={() => setShowReviewModal(false)}
              aria-label="Close"
              className="popup-close"
            >
              <X className="h-5 w-5" />
            </button>
            <h2 className="hero-title-edit review-modal-title">Leave a Review</h2>
            <ReviewForm propertyId={property.id} onSuccess={() => { setShowReviewModal(false); setReviewsRefreshKey(k => k + 1); }} />
          </div>
        </div>
      )}
    </div>
  );
}