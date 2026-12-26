// Disabled 2026-12-25 (security): this function let any signed-in user promote any
// account to admin via the service role. Nothing calls it; save-site-records sets roles.
Deno.serve(() =>
  new Response(JSON.stringify({ error: "This endpoint has been disabled." }), {
    status: 410,
    headers: { "Content-Type": "application/json" },
  })
);
