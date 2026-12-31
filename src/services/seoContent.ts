/**
 * Everything crawlers read on a published property site: <head> values, the
 * static content inside #root (React replaces it on load), JSON-LD, and the
 * robots / sitemap / llms / faq files.
 *
 * Rule: publish only what the owner actually has. A missing field is left out,
 * never filled with a default. Starter reviews copied from Surf House Baja are
 * published only on Surf House Baja's own pages.
 */
import { supabase } from '../lib/supabase';
import type { PropertyDataSnapshot } from './propertySnapshot';
import { SITE_FAQS, type Faq } from './siteFaqs';
import { currencySymbol } from '../lib/currency';

// Surf House Baja: the template property and its live copy. New properties are
// seeded with its text, which must not be published as their own.
const TEMPLATE_OWNERS = [
  'efa8d280-afee-4971-9145-d591740f484d',
  '2211bb53-c5fc-421f-890e-2ae39703093f',
];
const SEEDED_FIELDS = ['property_details', 'activities', 'local_area', 'getting_there'] as const;
const TEMPLATE_WORDS = /\b(baja|ensenada|shipwrecks)\b/i;

export async function stripSeededText(s: PropertyDataSnapshot): Promise<PropertyDataSnapshot> {
  const { data: rates } = await supabase.from('properties').select('weekend_price,cleaning_fee').eq('id', s.id).maybeSingle();
  const out = { ...s, ...(rates || {}) };
  if (TEMPLATE_OWNERS.includes(s.id)) return { ...out, publicReviews: await loadReviews(s.id) };
  out.publicReviews = await loadReviews(s.id);
  await Promise.all(SEEDED_FIELDS.map(async f => {
    const value = s[f];
    if (!value) return;
    if (TEMPLATE_WORDS.test(value)) { out[f] = null; return; }
    // Word-for-word the same on another property means it was copied, not written.
    const { data, error } = await supabase.from('properties').select('id').eq(f, value).neq('id', s.id).limit(1);
    if (error || data?.length) out[f] = null;
  }));
  return out;
}

/** On other properties, text also found elsewhere is a starter review, not theirs. */
async function loadReviews(propertyId: string): Promise<NonNullable<PropertyDataSnapshot['publicReviews']>> {
  const { data, error } = await supabase
    .from('reviews').select('guest_name,rating,review_text').eq('property_id', propertyId).order('display_order');
  if (error || !data) return [];
  const unique = [...new Map((data as any[]).filter(r => r.review_text).map(r => [r.review_text, r])).values()];
  const own = await Promise.all(unique.map(async (r: any) => {
    if (TEMPLATE_OWNERS.includes(propertyId)) return r;
    const other = await supabase.from('reviews').select('id')
      .eq('review_text', r.review_text).neq('property_id', propertyId).limit(1);
    return other.error || other.data?.length ? null : r;
  }));
  return own.filter(Boolean).map((r: any) => ({ text: r.review_text, name: r.guest_name || 'Guest', rating: r.rating ?? null }));
}

function reviewsHtml(s: PropertyDataSnapshot): string {
  const items = (s.publicReviews || []).map(r =>
    `<blockquote><p>${esc(r.text)}</p><p>${esc(r.name)}${r.rating ? `, ${esc(r.rating)}/5` : ''}</p></blockquote>`);
  return items.length ? `<h2>Reviews</h2>${items.join('')}` : '';
}

const clean = (v: unknown): string =>
  String(v ?? '').replace(/<[^>]+>/g, ' ').replace(/[ \t]+/g, ' ').trim();
const oneLine = (v: unknown) => clean(v).replace(/\s+/g, ' ');

export const esc = (v: unknown): string =>
  String(v ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

const truncate = (v: string, n: number) =>
  v.length <= n ? v : v.slice(0, n - 1).replace(/\s+\S*$/, '') + '…';

/** The one address a site should be indexed under. */
export function publicUrl(s: PropertyDataSnapshot, siteUrl: string): string {
  return s.custom_domain && s.custom_domain_status === 'active'
    ? `https://${s.custom_domain}/`
    : `${siteUrl.replace(/\/+$/, '')}/`;
}

// "@handle" values are account names, not headlines.
const real = (v: unknown) => { const t = oneLine(v); return t && !t.startsWith('@') ? t : ''; };

export function headline(s: PropertyDataSnapshot): string {
  return real(s.property_headline) || real(s.property_title) || real(s.title)
    || oneLine(s.name).replace(/^@/, '') || s.slug;
}

export function pageTitle(s: PropertyDataSnapshot): string {
  const custom = real(s.custom_page_title);
  if (custom) return custom;
  const where = oneLine(s.address);
  return where ? `${headline(s)} | ${where}` : `${headline(s)} | Book direct`;
}

export function metaDescription(s: PropertyDataSnapshot): string {
  return truncate(oneLine(s.meta_description || s.property_intro || s.description), 160);
}

function photos(s: PropertyDataSnapshot): string[] {
  const rows = s.propertyImages.filter(i => i.media_type !== 'video');
  const list = rows.length
    ? [...rows].sort((a, b) => Number(b.is_main) - Number(a.is_main)).map(i => i.url)
    : s.images;
  return list.filter(u => /^https?:\/\//.test(u) && !/\.(mp4|mov|webm)(\?|$)/i.test(u)).slice(0, 12);
}

export function shareImage(s: PropertyDataSnapshot): string {
  return s.og_image_url || photos(s)[0] || '';
}

function facts(s: PropertyDataSnapshot): string[] {
  const n = (v: number | null, one: string, many = `${one}s`) => (v ? `${v} ${v === 1 ? one : many}` : '');
  return [
    n(s.max_guests, 'guest'), n(s.bedrooms, 'bedroom'), n(s.beds, 'bed'), n(s.bathrooms, 'bathroom'),
    s.price_per_night ? `From ${currencySymbol(s.currency)}${s.price_per_night} per night` : '',
  ].filter(Boolean);
}

function sections(s: PropertyDataSnapshot): [string, string][] {
  const about = clean(s.property_intro || s.description);
  const all: [string, string][] = [
    ['About this place', about],
    ['The property', clean(s.property_details)],
    ['Things to do', clean(s.activities)],
    ['Local area', clean(s.local_area)],
    ['Getting there', clean(s.getting_there)],
  ];
  return all.filter(([, body]) => body);
}

const paragraphs = (body: string) =>
  body.split(/\n+/).map(p => p.trim()).filter(Boolean).map(p => `<p>${esc(p)}</p>`).join('');

/** Placed inside #root, so React swaps it for the live app when it loads. */
export function staticContent(s: PropertyDataSnapshot): string {
  const h = headline(s);
  const imgs = photos(s);
  const img = (u: string, i: number) =>
    `<img src="${esc(u)}" alt="${esc(`${h} photo ${i + 1}`)}" width="1200" height="800" ${i ? 'loading="lazy"' : 'fetchpriority="high"'} decoding="async">`;
  const list = (title: string, items: string[]) =>
    items.length ? `<h2>${title}</h2><ul>${items.map(x => `<li>${esc(x)}</li>`).join('')}</ul>` : '';
  return `<main class="pb-static"><style>.pb-static{max-width:860px;margin:0 auto;padding:16px;font-family:system-ui,sans-serif;line-height:1.6}.pb-static img{display:block;width:100%;height:auto;aspect-ratio:3/2;object-fit:cover;margin:0 0 12px}</style>`
    + (imgs[0] ? img(imgs[0], 0) : '')
    + `<h1>${esc(h)}</h1>`
    + (s.address ? `<p>${esc(s.address)}</p>` : '')
    + list('Details', facts(s))
    + sections(s).map(([t, b]) => `<h2>${t}</h2>${paragraphs(b)}`).join('')
    + list('Amenities', (s.amenities || []).map(oneLine).filter(Boolean))
    + reviewsHtml(s)
    + (imgs.length > 1 ? `<h2>Photos</h2>${imgs.slice(1).map((u, i) => img(u, i + 1)).join('')}` : '')
    + `</main>`;
}

export function jsonLd(s: PropertyDataSnapshot, siteUrl: string): string {
  const data = {
    '@context': 'https://schema.org',
    '@type': 'VacationRental',
    identifier: s.id,
    name: headline(s),
    description: truncate(oneLine(s.property_intro || s.description), 1000) || undefined,
    url: publicUrl(s, siteUrl),
    image: photos(s).length ? photos(s) : undefined,
    address: s.address || undefined,
    priceRange: s.price_per_night ? `From ${currencySymbol(s.currency)}${s.price_per_night} per night` : undefined,
    containsPlace: {
      '@type': 'Accommodation',
      numberOfBedrooms: s.bedrooms || undefined,
      numberOfBathroomsTotal: s.bathrooms || undefined,
      occupancy: s.max_guests ? { '@type': 'QuantitativeValue', maxValue: s.max_guests } : undefined,
      amenityFeature: s.amenities?.length
        ? s.amenities.map(a => ({ '@type': 'LocationFeatureSpecification', name: a, value: true }))
        : undefined,
    },
  };
  return `<script type="application/ld+json">${JSON.stringify(data).replace(/</g, '\\u003c')}</script>`;
}

export function robotsTxt(s: PropertyDataSnapshot, siteUrl: string): string {
  return `User-agent: *\nAllow: /\n\nSitemap: ${publicUrl(s, siteUrl)}sitemap.xml\n`;
}

export function sitemapXml(s: PropertyDataSnapshot, siteUrl: string): string {
  return `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
  <url>
    <loc>${esc(publicUrl(s, siteUrl))}</loc>
    <lastmod>${new Date().toISOString().slice(0, 10)}</lastmod>
  </url>
</urlset>
`;
}

export function llmsTxt(s: PropertyDataSnapshot, siteUrl: string): string {
  const out = [`# ${headline(s)}`, ''];
  if (metaDescription(s)) out.push(`> ${metaDescription(s)}`, '');
  if (s.address) out.push('## Location', oneLine(s.address), '');
  if (facts(s).length) out.push('## Details', ...facts(s).map(f => `- ${f}`), '');
  if (s.amenities?.length) out.push('## Amenities', ...s.amenities.map(a => `- ${oneLine(a)}`), '');
  for (const [title, body] of sections(s)) out.push(`## ${title}`, body, '');
  out.push('## Booking', `- [Check availability and book direct](${publicUrl(s, siteUrl)})`, '');
  return out.join('\n');
}

/** Approved answers where there are some; otherwise built from the listing. */
export function faqs(s: PropertyDataSnapshot, siteUrl: string): Faq[] {
  const extra = s as PropertyDataSnapshot & { weekend_price?: number | string | null; cleaning_fee?: number | string | null };
  const price = s.price_per_night
    ? `From ${currencySymbol(s.currency)}${s.price_per_night}`
      + (extra.weekend_price ? `, or ${currencySymbol(s.currency)}${extra.weekend_price} at weekends` : '')
      + (extra.cleaning_fee ? `, plus a ${currencySymbol(s.currency)}${extra.cleaning_fee} cleaning fee` : '')
      + '.'
    : '';
  const book: Faq = ['How do I book?', `Choose your dates at ${publicUrl(s, siteUrl)}`];
  const approved = SITE_FAQS[s.slug];
  if (approved) {
    const list = approved.map((f): Faq | null => f ?? (price ? ['How much does it cost per night?', price] : null));
    return [...list.filter((f): f is Faq => !!f), book];
  }
  const qa: Faq[] = [];
  if (s.address) qa.push(['Where is it?', oneLine(s.address)]);
  const size = facts(s).filter(f => !f.startsWith('From'));
  if (size.length) qa.push(['What size is it?', size.join(', ')]);
  if (price) qa.push(['How much does it cost per night?', price]);
  if (s.amenities?.length) qa.push(['What amenities are there?', s.amenities.map(oneLine).join(', ')]);
  return [...qa, book];
}

export function faqAiTxt(s: PropertyDataSnapshot, siteUrl: string): string {
  return `FAQ: ${headline(s)}\n\n${faqs(s, siteUrl).map(([q, a]) => `Q: ${q}\nA: ${a}\n`).join('\n')}`;
}

/** Sits after #root so visitors still see it once React has loaded. */
export function faqSection(s: PropertyDataSnapshot, siteUrl: string): string {
  const qa = faqs(s, siteUrl);
  const items = qa.map(([q, a]) => `<details><summary class="hero-subtitle">${esc(q)}</summary><p class="sb-h4-grey">${esc(a)}</p></details>`).join('');
  const data = {
    '@context': 'https://schema.org',
    '@type': 'FAQPage',
    mainEntity: qa.map(([q, a]) => ({ '@type': 'Question', name: q, acceptedAnswer: { '@type': 'Answer', text: a } })),
  };
  return `<section class="pb-faq"><style>.pb-faq{position:relative;background:#000;color:#fff;padding:32px 16px 40px;line-height:1.6}.pb-faq>div{max-width:860px;margin:0 auto}.pb-faq h2{font-size:1.1rem;font-weight:400;margin:0 0 12px;color:rgba(255,255,255,.73)}.pb-faq details{border-bottom:1px solid rgba(255,255,255,.15);padding:10px 0}.pb-faq summary{cursor:pointer;font-size:1rem!important;font-weight:400}.pb-faq p{margin:8px 0 0;font-weight:400}</style><div><h2>Questions and answers</h2>${items}</div></section>`
    // Copyright footer sits under the Q&A section (the app's own footer is hidden when this exists, see index.css).
    + `<footer class="bg-gray-50 border-t"><div class="copyright-footer footer-pad-top"><p class="copyright-text">© ${new Date().getFullYear()} ${esc(s.name || '@sidebooker')}. All rights reserved.</p></div></footer>`
    + `<script type="application/ld+json">${JSON.stringify(data).replace(/</g, '\\u003c')}</script>`;
}
