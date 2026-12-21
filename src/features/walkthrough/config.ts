// Walkthrough video feature -- standalone. See WalkthroughPanel.tsx and
// supabase/functions/generate-walkthrough.
//
// OFF SWITCHES
//  1. Client: set VITE_WALKTHROUGH_ENABLED=false at build time to hide the
//     sidebar section entirely.
//  2. Server (no redeploy): in the Supabase table editor, set
//     walkthrough_settings.enabled = false (everything) or
//     auto_build_enabled = false (only the auto-build on new previews).
export const WALKTHROUGH_ENABLED =
  String(import.meta.env.VITE_WALKTHROUGH_ENABLED ?? 'true') !== 'false';

// Treated as Tier 2 for this feature only (no change to their subscription
// rows). Keep in sync with COMPED_SLUGS in the edge function, which is the
// real enforcement.
export const COMPED_SLUGS = ['surfhousebaja', 'ravenswortha14'];

export function hasWalkthroughAccess(slug?: string | null, plan?: string | null): boolean {
  if (slug && COMPED_SLUGS.includes(slug)) return true;
  return plan === 'growth' || plan === 'spotlight';
}
