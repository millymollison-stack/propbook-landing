import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2";

// David/Claude 2026-10-27: "I used to get the actual images and resave
// them in a bucket but that stopped. Can we use the photo links to build
// the site previews and once someone pays for a subscription then we pull
// the photo files and resave them to the bucket." The scraper has always
// linked straight to Airbnb's own CDN (scraper.py's download_image/
// upload_to_supabase exist but are never called) -- that's fine, even
// desirable, for a free preview nobody's paid for yet, but it's fragile
// long-term (Airbnb can rate-limit or break those links any time) and
// isn't something we should be relying on once someone's actually paying.
// This mirrors scraper.py's own upload pattern, just triggered by
// stripe-webhook's checkout.session.completed instead of at scrape time,
// and in TypeScript since it needs to run server-side here, not inside
// the Python scraper service.
//
// Idempotent via properties.images_rehosted -- the webhook only queues
// properties where that's still false, and safe to call again manually
// (every image is checked individually; an already-rehosted one is a
// no-op based on its own URL already pointing at this project's storage).

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization, apikey",
};

const BUCKET = "property-images";

function alreadyHosted(url: string, supabaseHost: string): boolean {
  try {
    return new URL(url).host === supabaseHost;
  } catch {
    return false;
  }
}

async function rehostOne(
  supabase: ReturnType<typeof createClient>,
  url: string,
  propertyId: string,
): Promise<string | null> {
  try {
    const resp = await fetch(url, {
      headers: {
        "User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
        Accept: "image/*,*/*;q=0.8",
      },
    });
    if (!resp.ok) {
      console.error(`[rehost-property-images] fetch ${resp.status} for ${url}`);
      return null;
    }
    const contentType = resp.headers.get("content-type") || "image/jpeg";
    const ext = contentType.includes("png") ? "png" : contentType.includes("webp") ? "webp" : "jpg";
    const bytes = new Uint8Array(await resp.arrayBuffer());
    const path = `${propertyId}/${crypto.randomUUID()}.${ext}`;
    const { error: uploadError } = await supabase.storage.from(BUCKET).upload(path, bytes, {
      contentType,
      upsert: true,
    });
    if (uploadError) {
      console.error(`[rehost-property-images] upload error for ${url}:`, uploadError);
      return null;
    }
    const { data } = supabase.storage.from(BUCKET).getPublicUrl(path);
    return data.publicUrl;
  } catch (e) {
    console.error(`[rehost-property-images] error rehosting ${url}:`, e);
    return null;
  }
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") {
    return new Response(null, { status: 200, headers: corsHeaders });
  }

  try {
    const supabaseUrl = Deno.env.get("SUPABASE_URL")!;
    const supabase = createClient(supabaseUrl, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
    const supabaseHost = new URL(supabaseUrl).host;

    const { propertyId } = await req.json();
    if (!propertyId) {
      return new Response(JSON.stringify({ error: "Missing propertyId" }), {
        status: 400,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const { data: property, error: propError } = await supabase
      .from("properties")
      .select("id, images, hero_image")
      .eq("id", propertyId)
      .single();
    if (propError || !property) {
      return new Response(JSON.stringify({ error: "Property not found" }), {
        status: 404,
        headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    // Keep a map of original URL -> new URL so hero_image (which is almost
    // always a duplicate of one of the images[] entries) reuses the same
    // upload instead of downloading that file twice.
    const urlMap = new Map<string, string>();
    const originalImages: string[] = property.images || [];
    const newImages: string[] = [...originalImages];
    let changed = false;

    for (let i = 0; i < newImages.length; i++) {
      const url = newImages[i];
      if (!url || alreadyHosted(url, supabaseHost)) continue;
      const cached = urlMap.get(url);
      if (cached) { newImages[i] = cached; changed = true; continue; }
      const rehosted = await rehostOne(supabase, url, propertyId);
      if (rehosted) {
        urlMap.set(url, rehosted);
        newImages[i] = rehosted;
        changed = true;
      }
    }

    let newHero = property.hero_image as string | null;
    if (newHero && !alreadyHosted(newHero, supabaseHost)) {
      const cached = urlMap.get(newHero);
      if (cached) {
        newHero = cached;
        changed = true;
      } else {
        const rehosted = await rehostOne(supabase, newHero, propertyId);
        if (rehosted) { newHero = rehosted; changed = true; }
      }
    }

    if (changed) {
      await supabase.from("properties").update({ images: newImages, hero_image: newHero }).eq("id", propertyId);
    }

    // property_images rows (the gallery's "real rows" source of truth --
    // see CustomerSite.tsx's own comments on why both this and properties.
    // images exist) get the same treatment, independently of the array above.
    const { data: imageRows } = await supabase
      .from("property_images")
      .select("id, url")
      .eq("property_id", propertyId);
    for (const row of imageRows || []) {
      if (!row.url || alreadyHosted(row.url, supabaseHost)) continue;
      const cached = urlMap.get(row.url);
      const rehosted = cached || (await rehostOne(supabase, row.url, propertyId));
      if (rehosted) {
        urlMap.set(row.url, rehosted);
        await supabase.from("property_images").update({ url: rehosted }).eq("id", row.id);
      }
    }

    await supabase.from("properties").update({ images_rehosted: true }).eq("id", propertyId);

    return new Response(JSON.stringify({ success: true, rehosted: urlMap.size }), {
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  } catch (err: any) {
    console.error("[rehost-property-images] Error:", err);
    return new Response(JSON.stringify({ error: err.message }), {
      status: 500,
      headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }
});
