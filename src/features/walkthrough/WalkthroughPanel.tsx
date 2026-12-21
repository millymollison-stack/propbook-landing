// Sidebar section "Walkthrough". Standalone: only needs the property and the
// effective plan. Built from existing sidebar classes (sb-field-row,
// sb-h4-grey) and the same outline-button style WifiGuestsPanel uses.
import { useEffect, useRef, useState } from 'react';
import type { Property } from '../../types';
import { WALKTHROUGH_ENABLED, hasWalkthroughAccess } from './config';
import {
  getLatestJob, pollWalkthrough, saveWalkthrough, startWalkthrough,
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
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  const timer = useRef<ReturnType<typeof setInterval> | null>(null);
  const allowed = hasWalkthroughAccess(property?.slug, effectivePlan);

  useEffect(() => {
    if (!WALKTHROUGH_ENABLED || !allowed || !property?.id) return;
    let cancelled = false;
    getLatestJob(property.id).then(j => { if (!cancelled) setJob(j); });
    return () => { cancelled = true; };
  }, [property?.id, allowed]);

  // Poll while a job is pending.
  useEffect(() => {
    if (timer.current) { clearInterval(timer.current); timer.current = null; }
    if (job?.status !== 'pending') return;
    timer.current = setInterval(async () => {
      try {
        const r = await pollWalkthrough(job.id);
        if (r?.job) setJob(r.job);
      } catch (e: any) { setMsg(e.message); }
    }, 10000);
    return () => { if (timer.current) clearInterval(timer.current); };
  }, [job?.id, job?.status]);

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

  const run = async (fn: () => Promise<any>, after?: (r: any) => void) => {
    setBusy(true); setMsg('');
    try { const r = await fn(); if (r?.job) setJob(r.job); after?.(r); }
    catch (e: any) { setMsg(e.message || 'Something went wrong'); }
    finally { setBusy(false); }
  };

  const create = () => run(() => startWalkthrough(property.id));
  const save = () => job && run(() => saveWalkthrough(job.id), () => setMsg('Saved to your gallery'));

  return (
    <div style={{ paddingTop: 4 }}>
      <p style={noteStyle}>
        We build a 30 second silent walkthrough from your photos, starting outside and moving through the house.
      </p>

      {!job && (
        <button type="button" onClick={create} disabled={busy} style={{ ...brandBtnStyle, opacity: busy ? 0.6 : 1 }}>
          {busy ? 'Starting…' : 'Request Video'}
        </button>
      )}

      {job?.status === 'pending' && (
        <div className="sb-field-row">
          <h4 className="sb-h4-grey">Building your walkthrough</h4>
          <p className="sb-field-value-muted">This usually takes a few minutes. You can leave this open.</p>
        </div>
      )}

      {(job?.status === 'completed' || job?.status === 'saved') && job.result_url && (
        <div>
          <video src={job.result_url} controls muted loop playsInline style={{ width: '100%', borderRadius: 6, background: '#000' }} />
          <div style={{ marginTop: 12, display: 'flex', alignItems: 'center', gap: 16, flexWrap: 'wrap' }}>
            {job.status === 'completed' && (
              <button type="button" onClick={save} disabled={busy} style={{ ...brandBtnStyle, opacity: busy ? 0.6 : 1 }}>
                {busy ? 'Saving…' : 'Save to my videos'}
              </button>
            )}
            <button type="button" onClick={create} disabled={busy} style={plainLinkStyle}>Build a new one</button>
          </div>
        </div>
      )}

      {job?.status === 'failed' && (
        <div>
          <p style={{ ...noteStyle, color: '#dc2626' }}>The walkthrough couldn't be built. Please try again.</p>
          <button type="button" onClick={create} disabled={busy} style={brandBtnStyle}>Try again</button>
        </div>
      )}

      {msg && <p style={{ fontSize: '0.75rem', color: '#6b7280', margin: '8px 0 0' }}>{msg}</p>}
    </div>
  );
}
