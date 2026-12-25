<?php
// Sitemap of every published property site under propbook.pro, read live so
// new sites appear without a deploy. Sites on their own domain have their own
// sitemap there and are left out (a sitemap can't list another domain).
$url = 'https://jtzagpbdrqfifdisxipr.supabase.co/rest/v1/properties'
     . '?select=slug,custom_domain,custom_domain_status,robots_noindex'
     . '&status=eq.active&site_url=not.is.null&order=slug';
$key = 'sb_publishable_iRloVWfWXpACJSYNIhNz0Q_vRbFdCRJ'; // public, read-only

$ch = curl_init($url);
curl_setopt_array($ch, [
    CURLOPT_RETURNTRANSFER => true,
    CURLOPT_TIMEOUT => 8,
    CURLOPT_HTTPHEADER => ["apikey: $key", "Authorization: Bearer $key"],
]);
$body = curl_exec($ch);
$ok = curl_getinfo($ch, CURLINFO_HTTP_CODE) === 200;
curl_close($ch);
$rows = $ok ? json_decode($body, true) : null;
if (!is_array($rows)) { http_response_code(503); exit; } // try again later, don't publish an empty map

header('Content-Type: application/xml; charset=UTF-8');
echo '<?xml version="1.0" encoding="UTF-8"?>' . "\n";
echo '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">' . "\n";
echo "  <url><loc>https://www.propbook.pro/</loc></url>\n";
foreach ($rows as $r) {
    $slug = $r['slug'] ?? '';
    if (!preg_match('/^[a-z0-9-]+$/i', $slug)) continue;
    if (!empty($r['robots_noindex'])) continue;
    if (!empty($r['custom_domain']) && ($r['custom_domain_status'] ?? '') === 'active') continue;
    if ($slug === 'surfhousebaja-admin-copy') continue; // template copy, would duplicate
    if (!is_file(__DIR__ . "/props/$slug/index.html")) continue;
    echo "  <url><loc>https://www.propbook.pro/props/$slug/</loc></url>\n";
}
echo "</urlset>\n";
