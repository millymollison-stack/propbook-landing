// Fills gaps in an Airbnb scrape by reading the listing description (bedrooms, beds, baths,
// guests, price per night, more precise location). Fills only empty fields, except the location,
// which is replaced when the text names the same place more precisely.
// A plain-JS copy lives in public/landing/index.html -- keep both in sync.

// Fills gaps in an Airbnb scrape by reading the listing description.
// The scraper rarely returns bedrooms, beds, baths, guests, price or a precise location,
// but hosts usually mention them in the text ("2-bedroom villa", "$180 per night",
// "steps from Playa Cerritos, Baja California Sur").
// Only fills fields that are empty; never overwrites a value the scraper found,
// except the location, which is replaced when the text names the same place more precisely.
// A plain-JS copy of this function lives in public/landing/index.html (keep both in sync).

const NUM_WORDS: Record<string, number> = {
  one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8,
  nine: 9, ten: 10, eleven: 11, twelve: 12, fourteen: 14, sixteen: 16,
};

function toNum(raw: any): number | null {
  if (raw == null) return null;
  const s = String(raw).toLowerCase().trim();
  if (NUM_WORDS[s] != null) return NUM_WORDS[s];
  const n = parseFloat(s);
  return isNaN(n) ? null : n;
}

const NUM = '(\\d+(?:\\.\\d+)?|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|fourteen|sixteen)';

export function enrichScrapedListing(data: any): any {
  if (!data) return data;
  const text = String(data.description || '').replace(/\s+/g, ' ');
  if (!text) return data;
  const out = { ...data };

  // Bedrooms: "3 bedrooms", "3-bedroom", "three BR", "3 br". Studio => 1.
  if (!out.bedrooms) {
    const m = text.match(new RegExp('\\b' + NUM + '[\\s-]*(?:bed ?rooms?|br|bdrms?)\\b', 'i'));
    if (m) out.bedrooms = toNum(m[1]);
    else if (/\bstudio\b/i.test(text)) out.bedrooms = 1;
  }

  // Beds: "4 beds" (not "bedrooms").
  if (!out.beds) {
    const m = text.match(new RegExp('\\b' + NUM + '[\\s-]*beds?\\b(?!room)', 'i'));
    if (m) out.beds = toNum(m[1]);
  }

  // Baths: "2 baths", "2.5 bathrooms".
  if (!out.baths) {
    const m = text.match(new RegExp('\\b' + NUM + '[\\s-]*(?:bath(?:room)?s?)\\b', 'i'));
    if (m) out.baths = toNum(m[1]);
  }

  // Guests: "sleeps 6", "accommodates up to 8", "up to 8 guests", "8 guests".
  if (!out.guests) {
    const m =
      text.match(new RegExp('\\b(?:sleeps|accommodates|fits|hosts)\\s+(?:up\\s+to\\s+)?' + NUM + '\\b', 'i')) ||
      text.match(new RegExp('\\b(?:up\\s+to\\s+)?' + NUM + '\\s+(?:guests?|people|persons|adults)\\b', 'i'));
    if (m) out.guests = toNum(m[1]);
  }

  // Price per night: "$180 per night", "$180/night", "from €120 a night", "nightly rate of $200".
  if (!out.price) {
    const sym = '([$€£])\\s?(\\d{2,5}(?:[.,]\\d{1,2})?)';
    const m =
      text.match(new RegExp(sym + '\\s*(?:usd|eur|gbp)?\\s*(?:per|a|\\/|each)\\s*night', 'i')) ||
      text.match(new RegExp('(?:nightly\\s+rate|rates?|from|starting\\s+(?:at|from))\\s+(?:of\\s+)?' + sym, 'i'));
    if (m) {
      out.price = String(Math.round(parseFloat(m[2].replace(',', '.'))));
      out.currency = m[1] === '€' ? 'EUR' : m[1] === '£' ? 'GBP' : 'USD';
    }
  }

  // Location: look for "City, Region" style place names and street addresses in the text.
  const CAP = "[A-Z][\\p{L}'-]+(?:\\s+(?:de|del|la|las|los|of|the|y|[A-Z][\\p{L}'-]+)){0,3}";
  const candidates: string[] = [];
  // Case-insensitive lead-in words (the place name itself must stay Capitalised).
  const ci = (w: string) => w.replace(/[a-z]/gi, (c: string) => '[' + c.toLowerCase() + c.toUpperCase() + ']');
  const lead = '(?:' + ['located\\s+in', 'located\\s+at', 'situated\\s+in', 'set\\s+in', 'nestled\\s+in', 'in\\s+the\\s+heart\\s+of', 'in\\s+the\\s+town\\s+of', 'in\\s+the\\s+city\\s+of', 'just\\s+outside', 'outside', 'minutes\\s+(?:from|to)', 'steps\\s+(?:from|to)', 'walk\\s+to', 'close\\s+to', 'near', 'in'].map((w: string) => w.split(/(\\s\+|\(\?:from\|to\))/).map((x: string) => (/^\\s\+$|^\(\?:/.test(x) ? x : ci(x))).join('')).join('|') + ')';
  const withRegion = new RegExp('\\b' + lead + '\\s+(' + CAP + ',\\s+' + CAP + ')', 'gu');
  const single = new RegExp('\\b' + lead + '\\s+(' + CAP + ')', 'gu');
  let m: RegExpExecArray | null;
  while ((m = withRegion.exec(text))) candidates.push(m[1].trim());
  const singles: string[] = [];
  while ((m = single.exec(text))) singles.push(m[1].trim());

  const street =
    text.match(/\b(\d{1,5}\s+[A-Z][\p{L}'-]+(?:\s+[A-Z][\p{L}'-]+){0,2}\s+(?:Street|St|Avenue|Ave|Road|Rd|Boulevard|Blvd|Lane|Ln|Drive|Dr|Way)\b)/u) ||
    text.match(/\b(\d{1,5}\s+(?:Calle|Camino|Carretera|Avenida|Av)\s+[A-Z][\p{L}'-]+(?:\s+[A-Z][\p{L}'-]+){0,2})/u);

  const cur = String(out.location || '').trim();
  const curKey = cur.split(',')[0].trim().toLowerCase();
  let best = null;
  if (candidates.length) {
    // Prefer a candidate that expands the scraper's own locality; otherwise the first one when nothing is known.
    best = candidates.find(c => curKey && c.toLowerCase().includes(curKey)) || (!cur ? candidates[0] : null);
  }
  if (!best && !cur && singles.length) best = singles[0];
  if (best && (!cur || best.length > cur.length)) out.location = best;
  if (street && !String(out.location || '').toLowerCase().includes(street[1].toLowerCase())) {
    out.location = out.location ? street[1] + ', ' + out.location : street[1];
  }

  return out;
}
