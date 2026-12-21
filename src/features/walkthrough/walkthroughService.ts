import { supabase } from '../../lib/supabase';

export type WalkthroughJob = {
  id: string;
  status: 'pending' | 'completed' | 'failed' | 'saved';
  kind: 'auto' | 'manual' | 'edit';
  result_url: string | null;
  error: string | null;
  created_at: string;
};

async function call(body: Record<string, unknown>) {
  const { data, error } = await supabase.functions.invoke('generate-walkthrough', { body });
  if (error) {
    let msg = error.message;
    try { const j = await (error as any).context?.json?.(); if (j?.error) msg = j.error; } catch { /* keep default */ }
    throw new Error(msg);
  }
  return data as any;
}

export async function getLatestJob(propertyId: string): Promise<WalkthroughJob | null> {
  const { data } = await supabase
    .from('walkthrough_jobs')
    .select('id,status,kind,result_url,error,created_at')
    .eq('property_id', propertyId)
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle();
  return (data as WalkthroughJob | null) ?? null;
}

export async function getLatestRequest(propertyId: string): Promise<string | null> {
  const { data } = await supabase
    .from('walkthrough_requests')
    .select('created_at')
    .eq('property_id', propertyId)
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle();
  return (data as { created_at: string } | null)?.created_at ?? null;
}

export const requestWalkthrough = (propertyId: string) => call({ action: 'request', propertyId });
export const startWalkthrough = (propertyId: string) => call({ action: 'start', kind: 'manual', propertyId });
export const pollWalkthrough = (jobId: string) => call({ action: 'status', jobId });
export const saveWalkthrough = (jobId: string) => call({ action: 'save', jobId });
