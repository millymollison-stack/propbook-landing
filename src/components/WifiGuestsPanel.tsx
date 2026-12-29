// David/Claude 2026-10-27: Guest WiFi capture.
// Host sets WiFi name + password here; guests sign up at /props/<slug>/wifi/
// (static page, see projects/wifi/) and their name/email land in
// guest_leads (RLS: owner-only). Inserts come from the wifi-signup edge
// function.
//
// David/Claude 2026-12-13 (rework): back to its own sidebar tab (labeled
// "Guestlist" -- was briefly folded into Promotion) and rebuilt to use the
// sidebar's own design system instead of the Tailwind card/shadow look
// this component was originally written with for the separate
// /property-admin page. David: "no design info so what you build is
// horrible to look at... only build elements using existing css classes
// so things are consistent... not bolding text where text has not been
// bolded in the past and not putting white text on white backgrounds."
// Same rule WebsiteSection's domain-connect flow already follows: flat
// field-label/field-value rhythm via .sb-h4-grey/.sb-field-row, .sb-input
// for every text box, .seo-toggle-* for the one toggle, and outline (not
// filled) buttons in var(--brand) -- no card background, no shadow, no
// bold, no color beyond that.
//
// David/Claude 2026-12-13 (round 2): "make it very to the point" --
// dropped the manual Save button for autosave (debounced on SSID/
// password/toggle changes), dropped the welcome-line field and the QR
// preview image entirely, and collapsed the fridge-card section to just
// the one print button. Export CSV kept, restyled as a plain text link.
//
// David/Claude 2026-12-13 (round 3): "Remove the guest list. Only offer
// that info when the Export Guestlist as CSV button is pressed" -- the
// always-visible sign-up table (and its "X total, Y opted in" count,
// per-row Delete, "Opted in only" filter) is gone. Guest leads are no
// longer fetched at all until Export is actually clicked, at which point
// they're queried fresh and turned straight into a CSV download -- nothing
// about guests is held in state or rendered on screen otherwise.
import { useEffect, useRef, useState } from 'react';
import { supabase } from '../lib/supabase';
import type { Property } from '../types';

export function WifiGuestsPanel({ property }: { property: Property }) {
  const [ssid, setSsid] = useState('');
  const [password, setPassword] = useState('');
  const [welcome, setWelcome] = useState(''); // no UI; round-tripped only, see header comment
  const [enabled, setEnabled] = useState(true);
  const [hasSettings, setHasSettings] = useState(false);
  const [msg, setMsg] = useState('');
  const [exporting, setExporting] = useState(false);
  const [exportMsg, setExportMsg] = useState('');

  const wifiUrl = `https://sidebooker.com/props/${property.slug}/wifi/`;

  // David/Claude 2026-12-13: "Print fridge WiFi QR code" -- generates the
  // same fridge-card layout David approved (brand-colored top/bottom
  // bands, property name in the property's own font_accent, a big
  // unbolded "Scan for WiFi" CTA in Inter, QR + URL beneath it). Built as
  // a print-styled popup window rather than a PDF library: no new
  // dependency to install, it loads the exact same Google Font the
  // property's own site uses (this runs in the admin's real browser, not
  // a sandboxed one, so fonts.googleapis.com is reachable same as always),
  // and "Print" -> "Save as PDF" in the browser's own print dialog gives
  // an equally good PDF without shipping a PDF renderer. This popup is its
  // own standalone printed page, not part of the sidebar, so it keeps its
  // own (already-approved) brand-colored look rather than the sidebar's
  // flat field-row style.
  const handlePrintCard = () => {
    const brand = property.brand_color || '#111827';
    const accentFont = property.font_accent || 'Playfair Display';
    const propertyName = property.property_headline || property.property_title || property.name || 'Your property';
    const qrSrc = `https://api.qrserver.com/v1/create-qr-code/?size=600x600&margin=12&data=${encodeURIComponent(wifiUrl)}`;
    const fontParam = encodeURIComponent(accentFont).replace(/%20/g, '+');
    const win = window.open('', '_blank', 'width=480,height=700');
    if (!win) {
      alert('Please allow pop-ups for this site to print the card.');
      return;
    }
    win.document.write(`<!doctype html>
<html>
<head>
<meta charset="utf-8" />
<title>WiFi card -- ${propertyName}</title>
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=${fontParam}:wght@700&family=Inter:wght@400;500&display=swap" rel="stylesheet">
<style>
  @page { size: 4in 5.5in; margin: 0; }
  * { box-sizing: border-box; }
  html, body { margin: 0; padding: 0; background: #e5e7eb; }
  .card { width: 4in; height: 5.5in; margin: 0.3in auto; background: white; display: flex; flex-direction: column; font-family: 'Inter', sans-serif; box-shadow: 0 4px 24px rgba(0,0,0,0.15); }
  .band { height: 0.12in; background: ${brand}; flex: none; }
  .content { flex: 1; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 0.4in; padding: 0 0.3in; text-align: center; }
  h1 { font-family: '${accentFont}', serif; color: ${brand}; font-size: 30px; font-weight: 700; margin: 0; }
  img.qr { width: 2.3in; height: 2.3in; }
  .cta-block { display: flex; flex-direction: column; gap: 10px; align-items: center; }
  .cta { font-size: 30px; font-weight: 500; color: ${brand}; margin: 0; }
  .url { font-size: 11px; color: #6b7280; margin: 0; }
  .print-bar { text-align: center; margin: 0.15in auto 0.3in; }
  .print-bar button { font-size: 15px; font-weight: 600; color: white; background: ${brand}; border: none; border-radius: 8px; padding: 10px 20px; cursor: pointer; }
  @media print {
    html, body { background: white; }
    .card { margin: 0; box-shadow: none; }
    .print-bar { display: none; }
  }
</style>
</head>
<body>
  <div class="card">
    <div class="band"></div>
    <div class="content">
      <h1>${propertyName}</h1>
      <img class="qr" src="${qrSrc}" />
      <div class="cta-block">
        <p class="cta">Scan for WiFi</p>
        <p class="url">${wifiUrl.replace('https://', '')}</p>
      </div>
    </div>
    <div class="band"></div>
  </div>
  <div class="print-bar"><button onclick="window.print()">Print / Save as PDF</button></div>
</body>
</html>`);
    win.document.close();
  };

  // David/Claude 2026-12-13 (round 3): only the WiFi settings load up
  // front now -- guest_leads is fetched on demand inside exportCsv()
  // instead, since nothing on screen needs it until Export is pressed.
  useEffect(() => {
    let cancelled = false;
    (async () => {
      const { data: w } = await supabase.from('property_wifi').select('*').eq('property_id', property.id).maybeSingle();
      if (cancelled) return;
      // Loading real values into these fields would otherwise immediately
      // trigger the autosave effect below (it watches the same state) --
      // arm the skip flag first so this initial load doesn't re-save data
      // it just read back to itself.
      skipNextAutosave.current = true;
      if (w) {
        setSsid(w.ssid ?? ''); setPassword(w.password ?? ''); setWelcome(w.welcome_message ?? '');
        setEnabled(!!w.enabled); setHasSettings(true);
      }
    })();
    return () => { cancelled = true; };
  }, [property.id]);

  // David/Claude 2026-12-13: autosave, debounced, replacing the old manual
  // "Save WiFi details" button. skipNextAutosave starts true so the very
  // first render (empty fields, before anything has loaded) doesn't save
  // either; the load effect above re-arms it so its own setSsid/
  // setPassword/setEnabled calls don't trigger a save of the data they
  // just fetched.
  const skipNextAutosave = useRef(true);
  const autosaveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    if (skipNextAutosave.current) { skipNextAutosave.current = false; return; }
    if (!ssid.trim()) return; // nothing worth saving yet
    if (autosaveTimer.current) clearTimeout(autosaveTimer.current);
    autosaveTimer.current = setTimeout(async () => {
      setMsg('Saving…');
      const { error } = await supabase.from('property_wifi').upsert({
        property_id: property.id,
        ssid: ssid.trim(),
        password,
        enabled,
        welcome_message: welcome.trim() || null,
        updated_at: new Date().toISOString(),
      });
      if (error) { setMsg(`Couldn't save: ${error.message}`); return; }
      setHasSettings(true);
      setMsg('Saved');
    }, 700);
    return () => { if (autosaveTimer.current) clearTimeout(autosaveTimer.current); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ssid, password, enabled]);

  // David/Claude 2026-12-13 (round 3): fetches guest_leads fresh at click
  // time -- this is the only place that data is read now.
  async function exportCsv() {
    setExporting(true);
    setExportMsg('');
    const { data: l, error } = await supabase
      .from('guest_leads')
      .select('name,email,marketing_opt_in,lang,created_at')
      .eq('property_id', property.id)
      .order('created_at', { ascending: false })
      .limit(1000);
    setExporting(false);
    if (error) { setExportMsg(`Couldn't export: ${error.message}`); return; }
    const leads = l ?? [];
    if (!leads.length) { setExportMsg('No guest sign-ups yet.'); return; }
    const rows = [['Name', 'Email', 'Marketing opt-in', 'Language', 'Signed up'],
      ...leads.map(x => [x.name, x.email, x.marketing_opt_in ? 'yes' : 'no', x.lang ?? '', new Date(x.created_at).toISOString()])];
    const csv = rows.map(r => r.map(c => `"${String(c).replace(/"/g, '""')}"`).join(',')).join('\n');
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv' }));
    a.download = `${property.slug}-wifi-guests.csv`;
    a.click();
    URL.revokeObjectURL(a.href);
  }

  // Shared outline-button look used for the one real action button here --
  // matches WebsiteSection's "Connect"/"Check status"/"Disconnect"
  // buttons: transparent background, 1px border, no fill, var(--brand).
  const brandBtnStyle: React.CSSProperties = {
    fontSize: '0.85rem', color: 'var(--brand)', background: 'transparent',
    border: '1px solid var(--brand)', borderRadius: 6, padding: '8px 14px', cursor: 'pointer',
  };
  // Plain text-link look -- no border, no background -- for the lighter
  // secondary action (Export Guestlist as CSV).
  const plainLinkStyle: React.CSSProperties = {
    fontSize: '0.78rem', color: 'var(--brand)', background: 'transparent',
    border: 'none', padding: 0, cursor: 'pointer',
  };

  return (
    <div style={{ paddingTop: 4 }}>
      <p style={{ fontSize: '0.8rem', color: '#6b7280', lineHeight: 1.5, margin: '0 0 16px' }}>
        Email capture via WiFi login: guests who scan your WiFi QR code are asked for their name and email before the WiFi password is shown. Every guest who connects is added to your guest list below, ready to export for your own marketing.
      </p>

      <div className="sb-field-row">
        <h4 className="sb-h4-grey">WiFi network name</h4>
        <input id="wifi-ssid" className="sb-input" value={ssid} onChange={e => setSsid(e.target.value)} placeholder="SurfHouseBaja" style={{ margin: '2px 0' }} />
      </div>

      <div className="sb-field-row">
        <h4 className="sb-h4-grey">WiFi password</h4>
        <input id="wifi-pw" className="sb-input" value={password} onChange={e => setPassword(e.target.value)} autoComplete="off" style={{ margin: '2px 0' }} />
      </div>

      <div className="sb-toggle-row">
        <a href={wifiUrl} target="_blank" rel="noopener noreferrer" style={plainLinkStyle}>
          WiFi page
        </a>
      </div>

      {msg && <p style={{ fontSize: '0.75rem', color: '#6b7280', margin: '8px 0 0' }}>{msg}</p>}

      {hasSettings && (
        <div style={{ marginTop: 16, display: 'flex', alignItems: 'center', gap: 16, flexWrap: 'wrap' }}>
          <button type="button" onClick={handlePrintCard} style={brandBtnStyle}>
            Print fridge WiFi QR code
          </button>
          <button type="button" onClick={exportCsv} disabled={exporting} style={{ ...plainLinkStyle, opacity: exporting ? 0.6 : 1, cursor: exporting ? 'not-allowed' : 'pointer' }}>
            {exporting ? 'Exporting…' : 'Export captured email list.'}
          </button>
        </div>
      )}
      {exportMsg && <p style={{ fontSize: '0.75rem', color: '#6b7280', margin: '8px 0 0' }}>{exportMsg}</p>}
    </div>
  );
}
