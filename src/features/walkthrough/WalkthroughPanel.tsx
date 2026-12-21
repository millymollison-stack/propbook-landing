// Sidebar section "Walkthrough". Standalone: only needs the property and the
// effective plan. Built from existing sidebar classes (sb-field-row,
// sb-h4-grey) and the same outline-button style WifiGuestsPanel uses.
import { useEffect, useState } from 'react';
import type { Property } from '../../types';
import { WALKTHROUGH_ENABLED, hasWalkthroughAccess } from './config';
import {
  getLatestJob, getLatestRequest, requestWalkthrough, saveWalkthrough,
  type WalkthroughJob,
} from './walkthroughService';

const brandBtnStyle: React.CSSProperties = {
  fontSize: '0.85rem', color: 'var(--brand)', background: 'transparent',
  border: '1px solid var(--brand)', borderRadius: 6, padding: '8px 14px', cursor: 'pointer',
};
const plainLinkStyle: React.CSSProperties = {
  fontSize: '0.78rem', color: 'var(--brand)', background: 'transparent',
  border: 'none', padding: 0, cursor: 'pointer',
};
const noteStyle: React.CSSProperties = { fontSize: '0.8rem', color: '#6b7280', lineHeight: 1.5, margin: '0 0 12px' };

export function WalkthroughPanel({ property, effectivePlan }: { property: Property; effectivePlan?: string | null }) {
  const [job, setJob] = useState<WalkthroughJob | null>(null);
  const [requested, setRequested] = useState(false);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  const allowed = hasWalkthroughAccess(property?.slug, effectivePlan);

  useEffect(() => {
    if (!WALKTHROUGH_ENABLED || !allowed || !property?.id) return;
    let cancelled = false;
    getLatestJob(property.id).then(j => { if (!cancelled) setJob(j); });
    getLatestRequest(property.id).then(r => {
      // A request made in the last 24 hours still counts as "sent".
      if (!cancelled && r && Date.now() - new Date(r).getTime() < 24 * 3600_000) setRequested(true);
    });
    return () => { cancelled = true; };
  }, [property?.id, allowed]);

  if (!WALKTHROUGH_ENABLED) return null;

  if (!allowed) {
    return (
      <div style={{ paddingTop: 4, paddingBottom: 8 }}>
        <p style={noteStyle}>Turn your property photos into a 30 second walkthrough video for your site.</p>
        <button type="button" disabled style={{ ...brandBtnStyle, color: '#9ca3af', borderColor: '#e5e7eb', cursor: 'not-allowed' }}>
          Unlocks on Tier 2
        </button>
      </div>
    );
  }

  const request = async () => {
    setBusy(true); setMsg('');
    try { await requestWalkthrough(property.id); setRequested(true); }
    catch (e: any) { setMsg(e.message || 'Something went wrong. Please try again.'); }
    finally { setBusy(false); }
  };
  const save = async () => {
    if (!job) return;
    setBusy(true); setMsg('');
    try { const r = await saveWalkthrough(job.id); if (r?.job) setJob(r.job); setMsg('Saved to your gallery'); }
    catch (e: any) { setMsg(e.message || 'Something went wrong'); }
    finally { setBusy(false); }
  };
  const hasVideo = (job?.status === 'completed' || job?.status === 'saved') && !!job.result_url;

  return (
    <div style={{ paddingTop: 4 }}>
      <p style={noteStyle}>
        Build a 30 second video walkthrough of your property.
      </p>

      {hasVideo && (
        <div style={{ marginBottom: 12 }}>
          <video src={job!.result_url!} controls muted loop playsInline style={{ width: '100%', borderRadius: 6, background: '#000' }} />
          {job!.status === 'completed' && (
            <div style={{ marginTop: 12 }}>
              <button type="button" onClick={save} disabled={busy} style={{ ...brandBtnStyle, opacity: busy ? 0.6 : 1 }}>
                {busy ? 'Saving…' : 'Save to my videos'}
              </button>
            </div>
          )}
        </div>
      )}

      {requested ? (
        <div className="sb-field-row">
          <h4 className="sb-h4-grey">Request sent</h4>
          <p className="sb-field-value-muted">We'll email your video when it's ready.</p>
        </div>
      ) : (
        <button type="button" onClick={request} disabled={busy} style={{ ...brandBtnStyle, opacity: busy ? 0.6 : 1 }}>
          {busy ? 'Sending…' : 'Request a video'}
        </button>
      )}

      {msg && <p style={{ fontSize: '0.75rem', color: '#6b7280', margin: '8px 0 0' }}>{msg}</p>}
    </div>
  );
}
