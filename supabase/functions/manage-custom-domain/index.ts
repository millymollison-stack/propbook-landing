// supabase/functions/manage-custom-domain/index.ts
// Round 11: see prior comments in file history. This deploy adds a debug
// action (diag_attach_custom_domain) to surface the raw Cloudflare error
// from the Workers Custom Domains PUT, which failed silently via heal_all.
import { serve } from 'https://deno.land/std@0.177.0/http/server.ts';
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
};

const ORIGIN_IP = '82.29.86.252';
const CF_API = 'https://api.cloudflare.com/client/v4';

const WORKER_SCRIPT_NAME = 'propbook-custom-domain-router';
const WORKER_SCRIPT_SOURCE = `const SUPABASE_URL = 'https://jtzagpbdrqfifdisxipr.supabase.co';
const SUPABASE_KEY = 'sb_publishable_iRloVWfWXpACJSYNIhNz0Q_vRbFdCRJ';
const PROPBOOK_ORIGIN = 'https://propbook.pro';
const CACHE_TTL_SECONDS = 300;
const SEO_FILES = {
  'robots.txt': 'text/plain; charset=UTF-8',
  'sitemap.xml': 'application/xml; charset=UTF-8',
  'llms.txt': 'text/plain; charset=UTF-8',
  'faq-ai.txt': 'text/plain; charset=UTF-8',
};

addEventListener('fetch', function (event) {
  event.respondWith(handle(event.request));
});

async function handle(request) {
  var url = new URL(request.url);
  var hostRaw = url.hostname.toLowerCase();

  if (hostRaw.indexOf('www.') === 0) {
    var apex = hostRaw.slice(4);
    var dest = new URL(url.toString());
    dest.hostname = apex;
    return Response.redirect(dest.toString(), 301);
  }

  var slug = await lookupSlug(hostRaw);

  // Crawler files live next to the property's index.html. Without this every
  // path returned the page itself, so these came back as HTML.
  var name = url.pathname.slice(1);
  if (SEO_FILES.hasOwnProperty(name)) {
    if (!slug) return new Response('Not found', { status: 404 });
    return proxyFile(PROPBOOK_ORIGIN + '/props/' + slug + '/' + name, SEO_FILES[name]);
  }

  if (!slug) {
    return proxyHtml(PROPBOOK_ORIGIN + '/index.html');
  }
  return proxyHtml(PROPBOOK_ORIGIN + '/props/' + slug + '/index.html');
}

// Crawler files: retry a failed origin hop, and never cache a failure.
async function proxyFile(originUrl, type) {
  var res = null;
  for (var attempt = 0; attempt < 3; attempt++) {
    try {
      res = await fetch(originUrl, {
        cf: { cacheEverything: true, cacheTtlByStatus: { '200-299': 300, '300-599': -1 }, resolveOverride: '82.29.86.252' },
      });
      if (res.ok) return new Response(await res.text(), { headers: { 'Content-Type': type } });
    } catch (e) {
      res = null;
    }
  }
  if (res && res.status === 404) return new Response('Not found', { status: 404 });
  return new Response('Temporarily unavailable', { status: 503, headers: { 'Retry-After': '60' } });
}

async function proxyHtml(originUrl) {
  // The Worker's fetch() to propbook.pro was going through propbook.pro's
  // OWN Cloudflare proxy (orange-to-orange: one Cloudflare zone fetching
  // another). That internal Cloudflare-to-Cloudflare hop is what was
  // intermittently 525'ing -- NOT the inbound routing to this Worker.
  // (Evidence: www never hit this fetch at all, since it just 301-redirects
  // before ever calling proxyHtml -- which is why only the apex kept
  // failing even after Workers Custom Domains fixed inbound routing.)
  // resolveOverride sends the request straight to Hostinger's real origin
  // IP (bypassing propbook.pro's Cloudflare zone entirely) while keeping
  // the Host header / TLS SNI as propbook.pro, so the right vhost still
  // gets served and the cert still validates.
  var ORIGIN_SERVER_IP = '82.29.86.252';
  for (var attempt = 0; attempt < 2; attempt++) {
    try {
      var res = await fetch(originUrl, {
        cf: { cacheTtl: 1800, cacheEverything: true, resolveOverride: ORIGIN_SERVER_IP },
      });
      if (res.status >= 520 && res.status <= 530 && attempt === 0) {
        // Treat an edge SSL/origin error status the same as a thrown
        // fetch error: worth one retry before giving up, since fetch()
        // resolves (doesn't throw) even when the upstream hop itself failed.
        continue;
      }
      var body = await res.text();
      return new Response(body, {
        status: res.status,
        headers: { 'Content-Type': 'text/html; charset=UTF-8' },
      });
    } catch (e) {
      if (attempt === 1) {
        return new Response(
          '<!doctype html><title>Please try again</title><p>This page is temporarily unavailable. Please refresh in a moment.</p>',
          { status: 200, headers: { 'Content-Type': 'text/html; charset=UTF-8' } }
        );
      }
    }
  }
  return new Response(
    '<!doctype html><title>Please try again</title><p>This page is temporarily unavailable. Please refresh in a moment.</p>',
    { status: 200, headers: { 'Content-Type': 'text/html; charset=UTF-8' } }
  );
}

async function lookupSlug(host) {
  var cache = caches.default;
  var cacheKey = new Request('https://pb-domain-cache.internal/' + encodeURIComponent(host));
  var cached = await cache.match(cacheKey);
  if (cached) {
    var cachedData = await cached.json();
    return cachedData.slug;
  }

  var slug = null;
  try {
    var res = await fetch(
      SUPABASE_URL + '/rest/v1/properties?select=slug&custom_domain=eq.' + encodeURIComponent(host) + '&limit=1',
      { headers: { apikey: SUPABASE_KEY, Authorization: 'Bearer ' + SUPABASE_KEY } }
    );
    if (res.ok) {
      var rows = await res.json();
      slug = (Array.isArray(rows) && rows.length > 0) ? rows[0].slug : null;
    }
  } catch (e) {
  }

  var cacheResponse = new Response(JSON.stringify({ slug: slug }), {
    headers: { 'Cache-Control': 'max-age=' + CACHE_TTL_SECONDS },
  });
  try {
    await caches.default.put(cacheKey, cacheResponse.clone());
  } catch (e) {
  }

  return slug;
}
`;

function cfHeaders() {
  return {
    'Authorization': `Bearer ${Deno.env.get('CLOUDFLARE_API_TOKEN')}`,
    'Content-Type': 'application/json',
  };
}

function json(obj: unknown, status = 200) {
  return new Response(JSON.stringify(obj), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  });
}

function normalizeDomain(input: string): string {
  return input
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//, '')
    .replace(/\/.*$/, '')
    .replace(/^www\./, '');
}

function isValidDomain(d: string): boolean {
  return /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?(\.[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)+$/.test(d);
}

async function ensureDnsRecords(zoneId: string, domain: string) {
  for (const name of [domain, `www.${domain}`]) {
    try {
      await fetch(`${CF_API}/zones/${zoneId}/dns_records`, {
        method: 'POST',
        headers: cfHeaders(),
        body: JSON.stringify({ type: 'A', name, content: ORIGIN_IP, proxied: true, ttl: 1 }),
      });
    } catch (_e) {
    }
  }
}

async function removeDnsRecords(zoneId: string, domain: string): Promise<Record<string, boolean>> {
  // Cloudflare Workers Custom Domains refuse to attach to a hostname that
  // already has an "externally managed" DNS record (our own A records from
  // ensureDnsRecords, created for the old Workers-Route architecture).
  // Custom Domains manage their own DNS once attached, so those records
  // have to be removed first. This only removes records on domains we
  // ourselves connected (this zone was created by connect() for exactly
  // this purpose), never a zone the user manages independently.
  const removed: Record<string, boolean> = {};
  for (const name of [domain, `www.${domain}`]) {
    removed[name] = false;
    try {
      const listRes = await fetch(`${CF_API}/zones/${zoneId}/dns_records?name=${encodeURIComponent(name)}`, { headers: cfHeaders() });
      const listJson = await listRes.json();
      if (!listJson.success) continue;
      let allOk = true;
      for (const rec of listJson.result || []) {
        try {
          const delRes = await fetch(`${CF_API}/zones/${zoneId}/dns_records/${rec.id}`, { method: 'DELETE', headers: cfHeaders() });
          const delJson = await delRes.json();
          if (!delJson.success) allOk = false;
        } catch (_e) {
          allOk = false;
        }
      }
      removed[name] = allOk;
    } catch (_e) {
    }
  }
  return removed;
}

async function ensureFlexibleSSL(zoneId: string) {
  try {
    await fetch(`${CF_API}/zones/${zoneId}/settings/ssl`, {
      method: 'PATCH',
      headers: cfHeaders(),
      body: JSON.stringify({ value: 'flexible' }),
    });
  } catch (_e) {
  }
}

async function ensureFlexibleSSLVerified(zoneId: string): Promise<{ ok: boolean; mode: string | null }> {
  let mode: string | null = null;
  try {
    const getRes = await fetch(`${CF_API}/zones/${zoneId}/settings/ssl`, { headers: cfHeaders() });
    const getJson = await getRes.json();
    if (getJson.success) mode = getJson.result?.value ?? null;
  } catch (_e) {
  }

  if (mode === 'flexible') {
    return { ok: true, mode };
  }

  try {
    const patchRes = await fetch(`${CF_API}/zones/${zoneId}/settings/ssl`, {
      method: 'PATCH',
      headers: cfHeaders(),
      body: JSON.stringify({ value: 'flexible' }),
    });
    const patchJson = await patchRes.json();
    if (patchJson.success) {
      return { ok: true, mode: patchJson.result?.value ?? 'flexible' };
    }
    return { ok: false, mode };
  } catch (_e) {
    return { ok: false, mode };
  }
}

async function ensureCustomDomains(accountId: string, zoneId: string, domain: string): Promise<{ ok: boolean; hostnames: Record<string, boolean>; errors: Record<string, string> }> {
  const required = [domain, `www.${domain}`];
  const hostnames: Record<string, boolean> = {};
  const errors: Record<string, string> = {};

  let existing: Record<string, boolean> = {};
  try {
    const listRes = await fetch(`${CF_API}/accounts/${accountId}/workers/domains?zone_id=${zoneId}`, { headers: cfHeaders() });
    const listJson = await listRes.json();
    if (listJson.success) {
      for (const d of listJson.result || []) {
        if (d.service === WORKER_SCRIPT_NAME) existing[d.hostname] = !!d.enabled;
      }
    }
  } catch (_e) {
  }

  for (const hostname of required) {
    if (existing[hostname]) {
      hostnames[hostname] = true;
      continue;
    }
    try {
      const res = await fetch(`${CF_API}/accounts/${accountId}/workers/domains`, {
        method: 'PUT',
        headers: cfHeaders(),
        body: JSON.stringify({
          hostname,
          service: WORKER_SCRIPT_NAME,
          zone_id: zoneId,
          zone_name: domain,
          enabled: true,
        }),
      });
      const resJson = await res.json();
      hostnames[hostname] = !!resJson.success;
      if (!resJson.success) {
        errors[hostname] = resJson.errors?.[0]?.message || 'unknown error';
      }
    } catch (_e) {
      hostnames[hostname] = false;
      errors[hostname] = String(_e);
    }
  }

  return { ok: Object.values(hostnames).every(Boolean), hostnames, errors };
}

async function removeOldWorkerRoutes(zoneId: string): Promise<void> {
  try {
    const listRes = await fetch(`${CF_API}/zones/${zoneId}/workers/routes`, { headers: cfHeaders() });
    const listJson = await listRes.json();
    if (!listJson.success) return;
    for (const r of listJson.result || []) {
      if (r.script === WORKER_SCRIPT_NAME) {
        try {
          await fetch(`${CF_API}/zones/${zoneId}/workers/routes/${r.id}`, { method: 'DELETE', headers: cfHeaders() });
        } catch (_e) {
        }
      }
    }
  } catch (_e) {
  }
}

// Only these three are called from the app (by the property's owner).
// Everything else is maintenance and needs the project's secret key.
const OWNER_ACTIONS = ['connect', 'status', 'disconnect'];

// The admin API only answers to the secret / service_role key.
async function isServiceKey(token: string): Promise<boolean> {
  if (!token) return false;
  const client = createClient(Deno.env.get('SUPABASE_URL')!, token, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { error } = await client.auth.admin.listUsers({ page: 1, perPage: 1 });
  return !error;
}

serve(async (req: Request) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders });
  }

  try {
    const body = await req.json();
    const { action } = body;

    // profiles.role is deliberately not used: every property owner is 'admin'.
    const token = (req.headers.get('Authorization') || '').replace(/^Bearer\s+/i, '');
    const isService = await isServiceKey(token);
    let userId: string | null = null;
    if (!isService) {
      if (!OWNER_ACTIONS.includes(action)) return json({ error: 'Not allowed' }, 401);
      const authClient = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);
      const { data: userData } = await authClient.auth.getUser(token);
      userId = userData?.user?.id ?? null;
      if (!userId) return json({ error: 'Please sign in again' }, 401);
    }

    if (action === 'deploy_worker') {
      const accountId = Deno.env.get('CLOUDFLARE_ACCOUNT_ID');
      if (!Deno.env.get('CLOUDFLARE_API_TOKEN') || !accountId) {
        return json({ error: 'Custom domains are not configured on this server yet.' }, 500);
      }
      const res = await fetch(`${CF_API}/accounts/${accountId}/workers/scripts/${WORKER_SCRIPT_NAME}`, {
        method: 'PUT',
        headers: {
          'Authorization': `Bearer ${Deno.env.get('CLOUDFLARE_API_TOKEN')}`,
          'Content-Type': 'application/javascript',
        },
        body: WORKER_SCRIPT_SOURCE,
      });
      const resultJson = await res.json();
      return json(resultJson, res.status);
    }

    if (action === 'heal_all') {
      if (!Deno.env.get('CLOUDFLARE_API_TOKEN') || !Deno.env.get('CLOUDFLARE_ACCOUNT_ID')) {
        return json({ error: 'Custom domains are not configured on this server yet.' }, 500);
      }
      const supabaseUrl = Deno.env.get('SUPABASE_URL')!;
      const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
      const supabaseAdmin = createClient(supabaseUrl, serviceRoleKey);

      const { data: properties, error: listErr } = await supabaseAdmin
        .from('properties')
        .select('id, custom_domain, custom_domain_zone_id')
        .not('custom_domain_zone_id', 'is', null)
        .not('custom_domain', 'is', null);

      if (listErr) return json({ error: listErr.message }, 500);

      const healAccountId = Deno.env.get('CLOUDFLARE_ACCOUNT_ID')!;
      const results = [];
      for (const p of properties || []) {
        let health = await ensureCustomDomains(healAccountId, p.custom_domain_zone_id as string, p.custom_domain as string);
        let dnsCleanup: Record<string, boolean> | null = null;
        // If the attach failed because of externally-managed DNS (our own
        // old A records from the Workers-Route era), remove them and retry
        // once before giving up, instead of silently leaving the domain
        // with neither a Workers Route nor a Custom Domain.
        const blockedByDns = Object.values(health.errors || {}).some((m) => /externally managed DNS/i.test(m));
        if (!health.ok && blockedByDns) {
          dnsCleanup = await removeDnsRecords(p.custom_domain_zone_id as string, p.custom_domain as string);
          health = await ensureCustomDomains(healAccountId, p.custom_domain_zone_id as string, p.custom_domain as string);
        }
        // Only remove the old Workers Routes once the Custom Domain is
        // actually attached — never unconditionally, so a failed attach
        // never leaves the zone with no routing mechanism at all.
        if (health.ok) {
          await removeOldWorkerRoutes(p.custom_domain_zone_id as string);
        }
        const ssl = await ensureFlexibleSSLVerified(p.custom_domain_zone_id as string);
        results.push({
          property_id: p.id,
          domain: p.custom_domain,
          ok: health.ok && ssl.ok,
          hostnames: health.hostnames,
          errors: health.errors,
          dns_cleanup: dnsCleanup,
          ssl_ok: ssl.ok,
          ssl_mode: ssl.mode,
        });
      }
      const allOk = results.every((r) => r.ok);
      return json({ checked: results.length, all_ok: allOk, results });
    }

    if (action === 'fix_propbook_www_proxy') {
      if (!Deno.env.get('CLOUDFLARE_API_TOKEN')) {
        return json({ error: 'Custom domains are not configured on this server yet.' }, 500);
      }
      const zoneListRes = await fetch(`${CF_API}/zones?name=propbook.pro`, { headers: cfHeaders() });
      const zoneListJson = await zoneListRes.json();
      const zone = zoneListJson.result?.[0];
      if (!zone) {
        return json({ error: 'Could not find a Cloudflare zone for propbook.pro', detail: zoneListJson }, 404);
      }

      const recRes = await fetch(
        `${CF_API}/zones/${zone.id}/dns_records?name=www.propbook.pro`,
        { headers: cfHeaders() }
      );
      const recJson = await recRes.json();
      const records = recJson.result || [];
      if (records.length === 0) {
        return json({ error: 'No DNS record found for www.propbook.pro', detail: recJson }, 404);
      }

      const results = [];
      for (const rec of records) {
        const patchRes = await fetch(`${CF_API}/zones/${zone.id}/dns_records/${rec.id}`, {
          method: 'PATCH',
          headers: cfHeaders(),
          body: JSON.stringify({ proxied: true }),
        });
        const patchJson = await patchRes.json();
        results.push({ record_id: rec.id, type: rec.type, content: rec.content, was_proxied: rec.proxied, ok: !!patchJson.success, detail: patchJson.success ? undefined : patchJson });
      }

      return json({ zone_id: zone.id, updated: results });
    }

    if (action === 'diag_propbook_zone') {
      if (!Deno.env.get('CLOUDFLARE_API_TOKEN')) {
        return json({ error: 'Custom domains are not configured on this server yet.' }, 500);
      }
      const zoneListRes = await fetch(`${CF_API}/zones?name=propbook.pro`, { headers: cfHeaders() });
      const zoneListJson = await zoneListRes.json();
      const zone = zoneListJson.result?.[0];
      if (!zone) {
        return json({ error: 'Could not find a Cloudflare zone for propbook.pro', detail: zoneListJson }, 404);
      }

      const [sslRes, httpsRes, routesRes, rulesRes] = await Promise.all([
        fetch(`${CF_API}/zones/${zone.id}/settings/ssl`, { headers: cfHeaders() }),
        fetch(`${CF_API}/zones/${zone.id}/settings/always_use_https`, { headers: cfHeaders() }),
        fetch(`${CF_API}/zones/${zone.id}/workers/routes`, { headers: cfHeaders() }),
        fetch(`${CF_API}/zones/${zone.id}/pagerules`, { headers: cfHeaders() }),
      ]);
      const [sslJson, httpsJson, routesJson, rulesJson] = await Promise.all([
        sslRes.json(), httpsRes.json(), routesRes.json(), rulesRes.json(),
      ]);

      return json({
        zone_id: zone.id,
        zone_status: zone.status,
        ssl_mode: sslJson.result?.value,
        always_use_https: httpsJson.result?.value,
        worker_routes: (routesJson.result || []).map((r: { pattern: string; script: string }) => ({ pattern: r.pattern, script: r.script })),
        page_rules: (rulesJson.result || []).map((r: { targets: unknown; actions: unknown; status: string }) => ({ targets: r.targets, actions: r.actions, status: r.status })),
      });
    }

    if (action === 'set_propbook_ssl_flexible') {
      if (!Deno.env.get('CLOUDFLARE_API_TOKEN')) {
        return json({ error: 'Custom domains are not configured on this server yet.' }, 500);
      }
      const zoneListRes = await fetch(`${CF_API}/zones?name=propbook.pro`, { headers: cfHeaders() });
      const zoneListJson = await zoneListRes.json();
      const zone = zoneListJson.result?.[0];
      if (!zone) {
        return json({ error: 'Could not find a Cloudflare zone for propbook.pro', detail: zoneListJson }, 404);
      }
      const patchRes = await fetch(`${CF_API}/zones/${zone.id}/settings/ssl`, {
        method: 'PATCH',
        headers: cfHeaders(),
        body: JSON.stringify({ value: 'flexible' }),
      });
      const patchJson = await patchRes.json();
      return json({ zone_id: zone.id, ok: !!patchJson.success, result: patchJson.result, detail: patchJson.success ? undefined : patchJson });
    }

    if (action === 'set_propbook_ssl_mode') {
      if (!Deno.env.get('CLOUDFLARE_API_TOKEN')) {
        return json({ error: 'Custom domains are not configured on this server yet.' }, 500);
      }
      const mode = body.mode;
      if (!['off', 'flexible', 'full', 'strict'].includes(mode)) {
        return json({ error: 'mode must be one of off, flexible, full, strict' }, 400);
      }
      const zoneListRes = await fetch(`${CF_API}/zones?name=propbook.pro`, { headers: cfHeaders() });
      const zoneListJson = await zoneListRes.json();
      const zone = zoneListJson.result?.[0];
      if (!zone) {
        return json({ error: 'Could not find a Cloudflare zone for propbook.pro', detail: zoneListJson }, 404);
      }
      const patchRes = await fetch(`${CF_API}/zones/${zone.id}/settings/ssl`, {
        method: 'PATCH',
        headers: cfHeaders(),
        body: JSON.stringify({ value: mode }),
      });
      const patchJson = await patchRes.json();
      return json({ zone_id: zone.id, mode, ok: !!patchJson.success, result: patchJson.result, detail: patchJson.success ? undefined : patchJson });
    }

    if (action === 'set_propbook_dns_proxied') {
      if (!Deno.env.get('CLOUDFLARE_API_TOKEN')) {
        return json({ error: 'Custom domains are not configured on this server yet.' }, 500);
      }
      const recordName = body.record_name;
      const proxied = body.proxied;
      if (typeof recordName !== 'string' || typeof proxied !== 'boolean') {
        return json({ error: 'record_name (string) and proxied (boolean) are required' }, 400);
      }
      const zoneListRes = await fetch(`${CF_API}/zones?name=propbook.pro`, { headers: cfHeaders() });
      const zoneListJson = await zoneListRes.json();
      const zone = zoneListJson.result?.[0];
      if (!zone) {
        return json({ error: 'Could not find a Cloudflare zone for propbook.pro', detail: zoneListJson }, 404);
      }

      const recRes = await fetch(
        `${CF_API}/zones/${zone.id}/dns_records?name=${encodeURIComponent(recordName)}`,
        { headers: cfHeaders() }
      );
      const recJson = await recRes.json();
      const records = recJson.result || [];
      if (records.length === 0) {
        return json({ error: `No DNS record found for ${recordName}`, detail: recJson }, 404);
      }

      const results = [];
      for (const rec of records) {
        const patchRes = await fetch(`${CF_API}/zones/${zone.id}/dns_records/${rec.id}`, {
          method: 'PATCH',
          headers: cfHeaders(),
          body: JSON.stringify({ proxied }),
        });
        const patchJson = await patchRes.json();
        results.push({ record_id: rec.id, type: rec.type, content: rec.content, was_proxied: rec.proxied, now_proxied: proxied, ok: !!patchJson.success, detail: patchJson.success ? undefined : patchJson });
      }

      return json({ zone_id: zone.id, record_name: recordName, updated: results });
    }

    if (action === 'diag_attach_custom_domain') {
      if (!Deno.env.get('CLOUDFLARE_API_TOKEN') || !Deno.env.get('CLOUDFLARE_ACCOUNT_ID')) {
        return json({ error: 'Custom domains are not configured on this server yet.' }, 500);
      }
      const diagHostname = body.hostname;
      const diagPropertyId2 = body.property_id;
      if (!diagHostname || !diagPropertyId2) return json({ error: 'hostname and property_id are required' }, 400);
      const supabaseUrlE = Deno.env.get('SUPABASE_URL')!;
      const serviceRoleKeyE = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
      const supabaseAdminE = createClient(supabaseUrlE, serviceRoleKeyE);
      const { data: p2 } = await supabaseAdminE
        .from('properties')
        .select('id, custom_domain, custom_domain_zone_id')
        .eq('id', diagPropertyId2)
        .single();
      if (!p2 || !p2.custom_domain_zone_id) return json({ error: 'Property not found or has no connected zone' }, 404);
      const accountId2 = Deno.env.get('CLOUDFLARE_ACCOUNT_ID')!;
      const res = await fetch(`${CF_API}/accounts/${accountId2}/workers/domains`, {
        method: 'PUT',
        headers: cfHeaders(),
        body: JSON.stringify({
          hostname: diagHostname,
          service: WORKER_SCRIPT_NAME,
          zone_id: p2.custom_domain_zone_id,
          zone_name: p2.custom_domain,
          enabled: true,
        }),
      });
      const resJson = await res.json();
      return json({ http_status: res.status, response: resJson });
    }

    if (action === 'diag_remove_dns_records') {
      if (!Deno.env.get('CLOUDFLARE_API_TOKEN')) {
        return json({ error: 'Custom domains are not configured on this server yet.' }, 500);
      }
      const diagPropertyId3 = body.property_id;
      if (!diagPropertyId3) return json({ error: 'property_id is required' }, 400);
      const supabaseUrlF = Deno.env.get('SUPABASE_URL')!;
      const serviceRoleKeyF = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
      const supabaseAdminF = createClient(supabaseUrlF, serviceRoleKeyF);
      const { data: p3 } = await supabaseAdminF
        .from('properties')
        .select('id, custom_domain, custom_domain_zone_id')
        .eq('id', diagPropertyId3)
        .single();
      if (!p3 || !p3.custom_domain_zone_id) return json({ error: 'Property not found or has no connected zone' }, 404);
      const removed = await removeDnsRecords(p3.custom_domain_zone_id as string, p3.custom_domain as string);
      return json({ domain: p3.custom_domain, removed });
    }

    if (action === 'diag_cert_status') {
      if (!Deno.env.get('CLOUDFLARE_API_TOKEN')) {
        return json({ error: 'Custom domains are not configured on this server yet.' }, 500);
      }
      const diagPropertyId4 = body.property_id;
      if (!diagPropertyId4) return json({ error: 'property_id is required' }, 400);
      const supabaseUrlG = Deno.env.get('SUPABASE_URL')!;
      const serviceRoleKeyG = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
      const supabaseAdminG = createClient(supabaseUrlG, serviceRoleKeyG);
      const { data: p4 } = await supabaseAdminG
        .from('properties')
        .select('id, custom_domain, custom_domain_zone_id')
        .eq('id', diagPropertyId4)
        .single();
      if (!p4 || !p4.custom_domain_zone_id) return json({ error: 'Property not found or has no connected zone' }, 404);
      const zoneId4 = p4.custom_domain_zone_id as string;
      const [certPacksRes, universalRes] = await Promise.all([
        fetch(`${CF_API}/zones/${zoneId4}/ssl/certificate_packs?status=all`, { headers: cfHeaders() }),
        fetch(`${CF_API}/zones/${zoneId4}/ssl/universal/settings`, { headers: cfHeaders() }),
      ]);
      const [certPacksJson, universalJson] = await Promise.all([certPacksRes.json(), universalRes.json()]);
      return json({
        domain: p4.custom_domain,
        zone_id: zoneId4,
        certificate_packs: certPacksJson.result,
        certificate_packs_raw_ok: !!certPacksJson.success,
        universal_ssl: universalJson.result,
      });
    }

    if (action === 'diag_domain_zone') {
      if (!Deno.env.get('CLOUDFLARE_API_TOKEN')) {
        return json({ error: 'Custom domains are not configured on this server yet.' }, 500);
      }
      const diagPropertyId = body.property_id;
      if (!diagPropertyId) return json({ error: 'property_id is required' }, 400);
      const supabaseUrlD = Deno.env.get('SUPABASE_URL')!;
      const serviceRoleKeyD = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
      const supabaseAdminD = createClient(supabaseUrlD, serviceRoleKeyD);
      const { data: p, error: pErr } = await supabaseAdminD
        .from('properties')
        .select('id, custom_domain, custom_domain_zone_id')
        .eq('id', diagPropertyId)
        .single();
      if (pErr || !p || !p.custom_domain_zone_id) {
        return json({ error: 'Property not found or has no connected domain zone' }, 404);
      }
      const zoneId = p.custom_domain_zone_id as string;
      const accountId = Deno.env.get('CLOUDFLARE_ACCOUNT_ID')!;
      const [sslRes, routesRes, domainsRes, dnsRes] = await Promise.all([
        fetch(`${CF_API}/zones/${zoneId}/settings/ssl`, { headers: cfHeaders() }),
        fetch(`${CF_API}/zones/${zoneId}/workers/routes`, { headers: cfHeaders() }),
        fetch(`${CF_API}/accounts/${accountId}/workers/domains?zone_id=${zoneId}`, { headers: cfHeaders() }),
        fetch(`${CF_API}/zones/${zoneId}/dns_records`, { headers: cfHeaders() }),
      ]);
      const [sslJson, routesJson, domainsJson, dnsJson] = await Promise.all([sslRes.json(), routesRes.json(), domainsRes.json(), dnsRes.json()]);
      return json({
        property_id: p.id,
        domain: p.custom_domain,
        zone_id: zoneId,
        ssl_mode: sslJson.result?.value,
        ssl_raw_ok: !!sslJson.success,
        worker_routes_legacy: (routesJson.result || []).map((r: { pattern: string; script: string }) => ({ pattern: r.pattern, script: r.script })),
        custom_domains: (domainsJson.result || []).map((d: { hostname: string; service: string; enabled: boolean; cert_id?: string }) => ({ hostname: d.hostname, service: d.service, enabled: d.enabled, cert_id: d.cert_id })),
        dns_records: (dnsJson.result || []).map((d: { type: string; name: string; content: string; proxied?: boolean }) => ({ type: d.type, name: d.name, content: d.content, proxied: d.proxied })),
      });
    }

    const supabaseUrl = Deno.env.get('SUPABASE_URL')!;
    const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
    const supabaseAdmin = createClient(supabaseUrl, serviceRoleKey);

    const { property_id } = body;

    if (!property_id) {
      return json({ error: 'property_id is required' }, 400);
    }
    if (!Deno.env.get('CLOUDFLARE_API_TOKEN') || !Deno.env.get('CLOUDFLARE_ACCOUNT_ID')) {
      return json({ error: 'Custom domains are not configured on this server yet.' }, 500);
    }

    const { data: property, error: propErr } = await supabaseAdmin
      .from('properties')
      .select('id, slug, owner_id, custom_domain, custom_domain_status, custom_domain_zone_id, custom_domain_error')
      .eq('id', property_id)
      .single();

    if (propErr || !property) {
      return json({ error: 'Property not found' }, 404);
    }
    if (!isService && property.owner_id !== userId) {
      return json({ error: 'Not allowed' }, 403);
    }

    if (action === 'connect') {
      const rawDomain = body.domain;
      if (!rawDomain) return json({ error: 'Please enter a domain' }, 400);
      const domain = normalizeDomain(rawDomain);
      if (!isValidDomain(domain)) {
        return json({ error: "That doesn't look like a valid domain, e.g. example.com" }, 400);
      }

      const zoneRes = await fetch(`${CF_API}/zones`, {
        method: 'POST',
        headers: cfHeaders(),
        body: JSON.stringify({
          name: domain,
          account: { id: Deno.env.get('CLOUDFLARE_ACCOUNT_ID') },
          type: 'full',
        }),
      });
      const zoneJson = await zoneRes.json();

      let zone = zoneJson.result;

      if (!zoneJson.success) {
        const already = zoneJson.errors?.some((e: { code?: number }) => e.code === 1061);
        if (already) {
          const listRes = await fetch(`${CF_API}/zones?name=${encodeURIComponent(domain)}`, { headers: cfHeaders() });
          const listJson = await listRes.json();
          zone = listJson.result?.[0];
        }
        if (!zone) {
          const message = zoneJson.errors?.[0]?.message || 'Could not connect that domain';
          await supabaseAdmin
            .from('properties')
            .update({ custom_domain: domain, custom_domain_status: 'error', custom_domain_error: message })
            .eq('id', property_id);
          return json({ error: message }, 400);
        }
      }

      await ensureFlexibleSSL(zone.id);
      // Attach the Custom Domain FIRST (before any A record exists for it) —
      // Custom Domains manage their own DNS and refuse to attach once an
      // externally-managed record (like our old A record) already exists.
      const workerHealth = await ensureCustomDomains(Deno.env.get('CLOUDFLARE_ACCOUNT_ID')!, zone.id, domain);
      if (!workerHealth.ok) {
        // Fall back to the legacy A-record + Workers-Route path only if
        // Custom Domains genuinely can't be used for this zone, so a new
        // connection never silently ends up with no routing at all.
        await ensureDnsRecords(zone.id, domain);
      }

      const finalStatus = zone.status === 'active' ? 'active' : 'pending_dns';

      await supabaseAdmin
        .from('properties')
        .update({
          custom_domain: domain,
          custom_domain_status: finalStatus,
          custom_domain_zone_id: zone.id,
          custom_domain_error: null,
        })
        .eq('id', property_id);

      return json({
        status: finalStatus,
        name_servers: zone.name_servers || [],
        ip: ORIGIN_IP,
        domain,
        worker_routes_ok: workerHealth.ok,
      });
    }

    if (action === 'status') {
      if (!property.custom_domain_zone_id) {
        return json({
          status: property.custom_domain_status || null,
          error: property.custom_domain_error || null,
          domain: property.custom_domain,
        });
      }
      const zoneRes = await fetch(`${CF_API}/zones/${property.custom_domain_zone_id}`, { headers: cfHeaders() });
      const zoneJson = await zoneRes.json();
      if (!zoneJson.success) {
        return json({ status: property.custom_domain_status, domain: property.custom_domain });
      }
      const zone = zoneJson.result;
      const newStatus = zone.status === 'active' ? 'active' : 'pending_dns';
      // See the round-11 note above ensureCustomDomains/heal_all for why
      // old routes are only removed once the Custom Domain actually attaches.
      let workerHealth = await ensureCustomDomains(Deno.env.get('CLOUDFLARE_ACCOUNT_ID')!, property.custom_domain_zone_id, property.custom_domain);
      const blockedByDns = Object.values(workerHealth.errors || {}).some((m) => /externally managed DNS/i.test(m));
      if (!workerHealth.ok && blockedByDns) {
        await removeDnsRecords(property.custom_domain_zone_id, property.custom_domain);
        workerHealth = await ensureCustomDomains(Deno.env.get('CLOUDFLARE_ACCOUNT_ID')!, property.custom_domain_zone_id, property.custom_domain);
      }
      if (workerHealth.ok) {
        await removeOldWorkerRoutes(property.custom_domain_zone_id);
      }
      const sslHealth = await ensureFlexibleSSLVerified(property.custom_domain_zone_id);
      if (newStatus !== property.custom_domain_status) {
        await supabaseAdmin.from('properties').update({ custom_domain_status: newStatus }).eq('id', property_id);
      }
      return json({
        status: newStatus,
        name_servers: zone.name_servers || [],
        domain: property.custom_domain,
        ip: ORIGIN_IP,
        worker_routes_ok: workerHealth.ok,
        ssl_ok: sslHealth.ok,
        ssl_mode: sslHealth.mode,
      });
    }

    if (action === 'disconnect') {
      if (property.custom_domain_zone_id) {
        try {
          await fetch(`${CF_API}/zones/${property.custom_domain_zone_id}`, { method: 'DELETE', headers: cfHeaders() });
        } catch (_e) {
        }
      }
      await supabaseAdmin
        .from('properties')
        .update({ custom_domain: null, custom_domain_status: null, custom_domain_zone_id: null, custom_domain_error: null })
        .eq('id', property_id);
      return json({ status: null });
    }

    return json({ error: 'Unknown action' }, 400);
  } catch (err) {
    console.error('manage-custom-domain unhandled error:', err);
    return json({ error: 'Internal server error' }, 500);
  }
});


