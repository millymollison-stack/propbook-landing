<?php
// David/Claude 2026-12-12: generic custom-domain router.
//
// One .htaccess rule (below) sends any request whose Host is NOT
// propbook.pro/propbook.dev here. This script looks that host up against
// properties.custom_domain in Supabase and, if it's an active connected
// domain, serves that property's page -- without a redirect, so the
// visitor's address bar keeps showing their own domain.
//
// Adding a NEW custom domain never needs this file touched again: it's a
// live lookup, not a per-domain rule. Property admins connect domains from
// the sidebar (WebsiteSection in AdminSidebarBundle.tsx / manage-custom-domain
// edge function), which creates the Cloudflare zone + DNS + SSL; this file
// only needs to exist once, here, at the webroot.
//
// David/Claude 2026-12-12 (round 2): surfhousebaja.com's Cloudflare zone
// went active and the DB confirms custom_domain_status=active and a direct
// REST query returns the right slug, but the live domain still fell back to
// the landing page every time, across several minutes and several retries
// -- not what a simple 5-minute-cache delay looks like. Two defensive
// additions below to find out why without another blind guess-and-upload
// round: a ?pb_debug=<key> mode that reports exactly what this script sees
// (curl error, HTTP code, raw response, cache file state) instead of
// silently falling back, and an automatic retry without SSL verification
// if the first lookup fails on an SSL-specific curl error -- some shared
// hosting PHP/curl builds ship a stale or missing CA bundle, which makes
// outbound HTTPS curl calls fail silently long before anything reaches
// Supabase. The debug endpoint is harmless to leave in: without the exact
// key it does nothing differently from before.
//
// David/Claude 2026-12-12 (round 3): proved -- via a raw curl straight to
// the Hostinger origin IP, bypassing Cloudflare and DNS entirely -- that
// "parked domain" requests for surfhousebaja.com never reach PHP at all;
// LiteSpeed serves a static copy of propbook.pro's index.html directly
// (confirmed by a Last-Modified header, which readfile() here never sets).
// Hostinger's own support confirmed there's no customer-facing control
// over this. Fix: stop using "parked domain" for custom domains. Each
// custom domain now gets Hostinger's "Website" (add-on domain) feature
// instead, with its own real document root -- a genuine vhost, not a
// parked-domain alias, so PHP/.htaccess actually run. This file and its
// .htaccess get copied into that new, separate document root (not left in
// propbook.pro's shared root), so every path below that used to assume
// "I live next to the real site's content" now points at propbook.pro's
// docroot explicitly via $PROPBOOK_ROOT instead of __DIR__.

$supabaseUrl = 'https://jtzagpbdrqfifdisxipr.supabase.co';
$supabaseKey = 'sb_publishable_iRloVWfWXpACJSYNIhNz0Q_vRbFdCRJ';

// Absolute path to propbook.pro's own document root on Hostinger -- where
// /index.html (the landing page fallback) and /props/<slug>/index.html
// (actual property pages) really live. This script itself now lives in a
// *different* document root (the custom domain's own, e.g.
// /home/u805830916/domains/surfhousebaja.com/public_html), so __DIR__ no
// longer points at the real content and every content path below must use
// this instead.
$PROPBOOK_ROOT = '/home/u805830916/domains/propbook.pro/public_html';

$host = strtolower(preg_replace('/:\d+$/', '', $_SERVER['HTTP_HOST'] ?? ''));
$host = preg_replace('/^www\./', '', $host);

function serve_default($propbookRoot) {
    // Not a recognized custom domain -- behave exactly as if this router
    // didn't exist, i.e. show the normal propbook.pro landing page.
    readfile($propbookRoot . '/index.html');
    exit;
}

function cache_path($host) {
    return sys_get_temp_dir() . '/pb-domain-' . preg_replace('/[^a-z0-9.-]/', '_', $host) . '.json';
}

// Does the actual Supabase lookup. Returns [slug_or_null, debug_info_array].
//
// David/Claude 2026-12-12 (round 3): this used to also filter
// custom_domain_status=eq.active, on the theory that only a fully-verified
// domain should route. In practice, Cloudflare's own zone-activation status
// for a freshly-delegated domain visibly flaps between 'active' and
// 'pending_dns' across repeated checks seconds apart (confirmed live for
// surfhousebaja.com) -- so gating routing on it made the live site a coin
// flip even once DNS was genuinely correct. Dropped that filter: a request
// reaching this script with a matching Host header is itself proof DNS
// already resolves here correctly (nothing else would have delivered the
// request), which is a stronger signal than Cloudflare's own status API.
// custom_domain_status is still shown to the admin in the sidebar -- it's
// just no longer a gate on whether visitors get routed.
function lookup_slug($supabaseUrl, $supabaseKey, $host, $selectExtra = 'slug') {
    $url = $supabaseUrl . '/rest/v1/properties?select=' . $selectExtra . '&custom_domain=eq.' . urlencode($host) . '&limit=1';
    $attempt = function ($verifySsl) use ($url, $supabaseKey) {
        $ch = curl_init($url);
        curl_setopt_array($ch, [
            CURLOPT_RETURNTRANSFER => true,
            CURLOPT_TIMEOUT => 4,
            CURLOPT_SSL_VERIFYPEER => $verifySsl,
            CURLOPT_SSL_VERIFYHOST => $verifySsl ? 2 : 0,
            CURLOPT_HTTPHEADER => [
                'apikey: ' . $supabaseKey,
                'Authorization: Bearer ' . $supabaseKey,
            ],
        ]);
        $response = curl_exec($ch);
        $info = curl_getinfo($ch);
        $errno = curl_errno($ch);
        $error = curl_error($ch);
        curl_close($ch);
        return [$response, $info, $errno, $error];
    };

    [$response, $info, $errno, $error] = $attempt(true);
    $sslErrorCodes = [35, 51, 53, 54, 58, 59, 60, 64, 66, 77, 80, 83, 90, 91]; // curl's various CURLE_SSL_* codes
    $retried = false;
    if (($response === false || $errno !== 0) && in_array($errno, $sslErrorCodes, true)) {
        // Shared-hosting PHP/curl with a stale or missing CA bundle --
        // retry once without verification so the site still works. This
        // request only ever carries a public, read-only publishable key
        // and asks for a property slug, not anything secret, so the
        // integrity/MITM exposure here is low, and it only kicks in when
        // verified HTTPS has already failed.
        $retried = true;
        error_log('custom-domain-router: SSL verify failed (errno ' . $errno . ': ' . $error . ') for ' . $host . ' -- retrying without verification');
        [$response, $info, $errno, $error] = $attempt(false);
    }

    $ok = $response !== false && ($info['http_code'] ?? 0) === 200;
    $slug = null;
    if ($ok) {
        $rows = json_decode($response, true);
        $slug = (is_array($rows) && count($rows) > 0) ? $rows[0]['slug'] : null;
    }

    return [$slug, [
        'ok' => $ok,
        'retried_without_ssl_verify' => $retried,
        'curl_errno' => $errno,
        'curl_error' => $error,
        'http_code' => $info['http_code'] ?? null,
        'response' => $response,
    ]];
}

// David/Claude 2026-12-12 (round 2): visit https://<domain>/?pb_debug=propbook-debug-9f21
// to see exactly what this script sees, instead of guessing. Add &clear=1
// to also delete that host's cache file first, forcing a fresh lookup.
if (isset($_GET['pb_debug']) && $_GET['pb_debug'] === 'propbook-debug-9f21') {
    header('Content-Type: application/json');
    $cacheFile = cache_path($host ?: 'unknown-host');
    if (isset($_GET['clear']) && is_file($cacheFile)) {
        @unlink($cacheFile);
    }
    [$slug, $debug] = lookup_slug($supabaseUrl, $supabaseKey, $host, 'slug,custom_domain,custom_domain_status');
    echo json_encode([
        'http_host_raw' => $_SERVER['HTTP_HOST'] ?? null,
        'host_normalized' => $host,
        'resolved_slug' => $slug,
        'lookup' => $debug,
        'cache_file' => $cacheFile,
        'cache_file_exists' => is_file($cacheFile),
        'cache_file_age_seconds' => is_file($cacheFile) ? (time() - filemtime($cacheFile)) : null,
        'cache_file_contents' => is_file($cacheFile) ? file_get_contents($cacheFile) : null,
        'property_dir_exists' => $slug ? is_dir($PROPBOOK_ROOT . '/props/' . $slug) : null,
        'php_version' => phpversion(),
        'curl_version' => curl_version()['version'] ?? null,
    ], JSON_PRETTY_PRINT);
    exit;
}

if ($host === '') {
    serve_default($PROPBOOK_ROOT);
}

// Short-lived file cache so a burst of visits to the same domain doesn't
// mean a Supabase request per page load. 5 minutes is plenty -- a newly
// connected domain going live a few minutes late is a non-issue.
$cacheFile = cache_path($host);
$slug = null;
$cacheHit = false;

if (is_file($cacheFile) && (time() - filemtime($cacheFile)) < 300) {
    $cached = json_decode(file_get_contents($cacheFile), true);
    if (is_array($cached) && array_key_exists('slug', $cached)) {
        $slug = $cached['slug'];
        $cacheHit = true;
    }
}

if (!$cacheHit) {
    [$slug, $debug] = lookup_slug($supabaseUrl, $supabaseKey, $host);
    if ($debug['ok']) {
        @file_put_contents($cacheFile, json_encode(['slug' => $slug]));
    }
    // On a lookup failure (including a failed SSL-verified AND
    // SSL-unverified retry), fall through with $slug still null rather
    // than trusting a stale/missing cache -- serve_default() below is safe.
}

if ($slug) {
    $propertyFile = $PROPBOOK_ROOT . '/props/' . $slug . '/index.html';
    if (is_file($propertyFile)) {
        readfile($propertyFile);
        exit;
    }
}

serve_default($PROPBOOK_ROOT);
