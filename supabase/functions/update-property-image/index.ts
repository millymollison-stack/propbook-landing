// supabase/functions/update-property-image/index.ts
// Browser calls this to update property_images fields (is_main/is_featured/is_background) --
// bypasses RLS using the service role key server-side. Same pattern as update-property.
// Added to replace a direct client-side supabaseAdmin.from('property_images').update() call
// in Home.tsx that required shipping the Supabase service_role key into the browser bundle.
import { serve } from 'https://deno.land/std@0.177.0/http/server.ts';
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
};

interface PropertyImageUpdate {
  id: string;
  is_main?: boolean | null;
  is_featured?: boolean | null;
  is_background?: boolean | null;
  position?: number | null;
}

serve(async (req: Request) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders });
  }

  try {
    const supabaseUrl = Deno.env.get('SUPABASE_URL')!;
    const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;

    // Service role client -- bypasses RLS
    const supabaseAdmin = createClient(supabaseUrl, serviceRoleKey);

    const { id, ...updates }: PropertyImageUpdate = await req.json();

    if (!id) {
      return new Response(JSON.stringify({ error: 'Image id is required' }), {
        status: 400,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }


    // Security 2026-12-25: previously NO caller check -- any request carrying the public anon
    // key could edit any property via the service role. Now: valid user session AND (owner of
    // the property OR platform super admin).
    const authHeader = req.headers.get('Authorization') || '';
    const { data: { user }, error: authError } = await supabaseAdmin.auth.getUser(authHeader.replace('Bearer ', ''));
    if (authError || !user) {
      return new Response(JSON.stringify({ error: 'Unauthorized' }), {
        status: 401,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }
    const { data: superAdminRow } = await supabaseAdmin
      .from('platform_admins').select('user_id').eq('user_id', user.id).maybeSingle();

    const { data: img } = await supabaseAdmin.from('property_images').select('property_id').eq('id', id).maybeSingle();
    const { data: ownedProp } = img
      ? await supabaseAdmin.from('properties').select('owner_id').eq('id', img.property_id).maybeSingle()
      : { data: null };
    if (!ownedProp || (ownedProp.owner_id !== user.id && !superAdminRow)) {
      return new Response(JSON.stringify({ error: 'Forbidden' }), {
        status: 403,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    // Only these image fields may change from the browser.
    const ALLOWED = new Set(['is_main', 'is_featured', 'is_background', 'position']);
    const cleanUpdates: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(updates)) {
      if (value !== undefined && ALLOWED.has(key)) cleanUpdates[key] = value;
    }

    const { data, error } = await supabaseAdmin
      .from('property_images')
      .update(cleanUpdates)
      .eq('id', id)
      .select()
      .single();

    if (error) {
      console.error('update-property-image error:', error);
      return new Response(JSON.stringify({ error: error.message }), {
        status: 500,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    return new Response(JSON.stringify({ data }), {
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });
  } catch (err) {
    console.error('update-property-image unhandled error:', err);
    return new Response(JSON.stringify({ error: 'Internal server error' }), {
      status: 500,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });
  }
});
