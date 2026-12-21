// "Your walkthrough is ready" email. Standalone; used only by generate-walkthrough.
// Reuses the RESEND_API_KEY secret and sender used by send-booking-email.
//
// Video in email: Gmail/Outlook don't play <video>, Apple Mail does. So the
// markup is a <video> with the property photo as poster, and a clickable
// photo as its fallback; every client also gets the buttons below it.
const FROM = "PropBook.Pro <hello@updates.mollisondavid.com>";
const BRAND = "#C355C0";
const SUBJECT = "Your property walkthrough video";

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]!));

export async function sendWalkthroughReadyEmail(a: {
  to: string; firstName?: string | null; propertyName: string;
  videoUrl: string; siteUrl: string; heroUrl?: string | null;
}) {
  const key = Deno.env.get("RESEND_API_KEY");
  if (!key || !a.to) return false;
  const hi = a.firstName ? `Hi ${esc(a.firstName)},` : "Hi,";
  const name = esc(a.propertyName);

  const text = [
    hi, "",
    "Imagine guests walking through your place before they ever book.", "",
    `We took the photos from your listing and turned them into a 30 second walkthrough video of ${a.propertyName}. Watch it here:`,
    a.videoUrl, "",
    "That's what your own PropBook.pro website can do: your own booking site, your own brand, and your own relationship with every guest who stays. No marketplace standing between you and the people who love your place.",
    "", "Walkthrough videos like this are only available on propbook.pro.", "",
    `See your site: ${a.siteUrl}`, "", "The PropBook.pro team",
  ].join("\n");

  const poster = a.heroUrl
    ? `<video controls playsinline poster="${esc(a.heroUrl)}" width="496" style="width:100%;max-width:496px;border-radius:8px;background:#000;display:block;" src="${esc(a.videoUrl)}">
         <a href="${esc(a.videoUrl)}"><img src="${esc(a.heroUrl)}" width="496" alt="Watch your walkthrough video" style="width:100%;max-width:496px;border-radius:8px;display:block;border:0;"></a>
       </video>`
    : `<video controls playsinline width="496" style="width:100%;max-width:496px;border-radius:8px;background:#000;display:block;" src="${esc(a.videoUrl)}"></video>`;

  const html = `<!doctype html><html><body style="margin:0;background:#f6f6f7;font-family:Helvetica,Arial,sans-serif;color:#1f2937;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" style="padding:24px 12px;">
<table role="presentation" width="560" cellpadding="0" cellspacing="0" style="max-width:560px;background:#ffffff;border-radius:10px;">
<tr><td style="height:6px;background:${BRAND};border-radius:10px 10px 0 0;"></td></tr>
<tr><td style="padding:28px 32px 4px;font-family:Georgia,serif;font-size:22px;line-height:1.3;">${hi}</td></tr>
<tr><td style="padding:4px 32px 8px;font-family:Georgia,serif;font-size:26px;line-height:1.25;">Imagine guests walking through your place before they ever book.</td></tr>
<tr><td style="padding:8px 32px 16px;font-size:16px;line-height:1.6;">
We took the photos from your listing and turned them into a 30 second walkthrough video of ${name}. Press play.</td></tr>
<tr><td align="center" style="padding:0 32px 16px;">${poster}</td></tr>
<tr><td align="center" style="padding:0 32px 20px;">
<a href="${esc(a.videoUrl)}" style="display:inline-block;background:${BRAND};color:#ffffff;text-decoration:none;padding:12px 22px;border-radius:6px;font-size:15px;">Open the video</a></td></tr>
<tr><td style="padding:8px 32px;font-size:16px;line-height:1.6;">
That's what your own PropBook.pro website can do. Your own booking site, your own brand, and your own relationship with every guest who stays. No marketplace standing between you and the people who love your place.</td></tr>
<tr><td style="padding:8px 32px;font-size:16px;line-height:1.6;"><strong>Walkthrough videos like this are only available on propbook.pro.</strong></td></tr>
<tr><td style="padding:8px 32px 28px;font-size:15px;line-height:1.6;">
<a href="${esc(a.siteUrl)}" style="color:${BRAND};">See your site</a></td></tr>
</table></td></tr></table></body></html>`;

  const r = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${key}` },
    body: JSON.stringify({ from: FROM, to: [a.to], subject: SUBJECT, html, text }),
  });
  if (!r.ok) console.error("[generate-walkthrough] resend", r.status, (await r.text()).slice(0, 300));
  return r.ok;
}

// ---------------------------------------------------------------------------
// "Someone asked for a walkthrough video" -> email to the PropBook team, who
// make the video by hand. Reply-To is the property owner, so replying to this
// email sends the finished video straight back to them.
const REQUEST_TO = Deno.env.get("WALKTHROUGH_REQUEST_TO") ?? "davidmollison1+admin@gmail.com";

export async function sendWalkthroughRequestEmail(a: {
  ownerEmail: string; ownerName?: string | null; propertyName: string;
  slug: string; siteUrl: string; photoCount: number;
}) {
  const key = Deno.env.get("RESEND_API_KEY");
  if (!key) return false;
  const who = a.ownerName ? `${a.ownerName} <${a.ownerEmail}>` : a.ownerEmail;
  const text = [
    `Walkthrough video requested for: ${a.propertyName}`, "",
    `Property (profile): ${a.slug}`,
    `Site: ${a.siteUrl}`,
    `Owner: ${who}`,
    `Photos on the listing: ${a.photoCount}`, "",
    `Reply to this email to send the finished video back to ${a.ownerEmail || "the owner"}.`,
  ].join("\n");
  const html = `<div style="font-family:-apple-system,Segoe UI,Arial,sans-serif;font-size:15px;line-height:1.6;color:#111">
<p><strong>Walkthrough video requested</strong></p>
<table cellpadding="4" style="font-size:15px">
<tr><td style="color:#6b7280">Property</td><td><strong>${esc(a.propertyName)}</strong> (${esc(a.slug)})</td></tr>
<tr><td style="color:#6b7280">Site</td><td><a href="${esc(a.siteUrl)}">${esc(a.siteUrl)}</a></td></tr>
<tr><td style="color:#6b7280">Owner</td><td>${esc(who)}</td></tr>
<tr><td style="color:#6b7280">Photos</td><td>${a.photoCount}</td></tr>
</table>
<p>Reply to this email to send the finished video back to ${esc(a.ownerEmail || "the owner")}.</p></div>`;
  const r = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      from: FROM,
      to: [REQUEST_TO],
      ...(a.ownerEmail ? { reply_to: a.ownerEmail } : {}),
      subject: `Walkthrough video request: ${a.propertyName} (${a.slug})`,
      text, html,
    }),
  });
  if (!r.ok) console.error("[walkthrough request email]", r.status, await r.text());
  return r.ok;
}
