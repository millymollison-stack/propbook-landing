// Disabled 2026-12-25 (security audit): one-off setup/migration function. It was reachable
// without proper authentication (or guarded only by a secret committed to git). Re-create it
// from git history only if truly needed, with real auth.
Deno.serve(() =>
  new Response(JSON.stringify({ error: "This endpoint has been disabled." }), {
    status: 410,
    headers: { "Content-Type": "application/json" },
  })
);
