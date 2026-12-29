// supabase/functions/update-property/index.ts
// Browser calls this to update property fields — bypasses RLS using service role key
import { serve } from 'https://deno.land/std@0.177.0/http/server.ts';
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
};

interface PropertyUpdate {
  id: string;
  name?: string | null;
  slug?: string | null;
  title?: string | null;
  property_headline?: string | null;
  description?: string | null;
  property_intro?: string | null;
  property_details?: string | null;
  section_titles?: Record<string, string> | null;
  activities?: string | null;
  local_area?: string | null;
  getting_there?: string | null;
  address?: string | null;
  latitude?: string | number | null;
  longitude?: string | number | null;
  location_type?: string | null;
  bedrooms?: number | null;
  beds?: number | null;
  bathrooms?: number | null;
  max_guests?: number | null;
  price_per_night?: number | null;
  // David/Claude 2026-10-25: "Management" sidebar section fields -- weekend_price
  // overrides price_per_night for Fri/Sat nights (see BookingCalendar.tsx),
  // cleaning_fee is added once per booking (not per night), cleaner_email +
  // cleaner_auto_notify drive the new cleaner-notification email in
  // send-booking-email. This function already passes through any key present
  // in the request body regardless of this interface (see `...updates` below)
  // -- these are listed for documentation/type-safety on the client side.
  weekend_price?: number | null;
  cleaning_fee?: number | null;
  cleaner_email?: string | null;
  cleaner_auto_notify?: boolean | null;
  hero_image?: string | null;
  images?: string[] | null;
  site_url?: string | null;
  status?: string | null;
  meta_description?: string | null;
  og_image_url?: string | null;
  google_business_url?: string | null;
  robots_noindex?: boolean | null;
  custom_page_title?: string | null;
}

serve(async (req: Request) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders });
  }

  try {
    const supabaseUrl = Deno.env.get('SUPABASE_URL')!;
    const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;

    // Service role client — bypasses RLS
    const supabaseAdmin = createClient(supabaseUrl, serviceRoleKey);

    const { id, ...updates }: PropertyUpdate = await req.json();

    if (!id) {
      return new Response(JSON.stringify({ error: 'Property id is required' }), {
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

    const { data: ownedProp } = await supabaseAdmin.from('properties').select('owner_id').eq('id', id).maybeSingle();
    if (!ownedProp || (ownedProp.owner_id !== user.id && !superAdminRow)) {
      return new Response(JSON.stringify({ error: 'Forbidden' }), {
        status: 403,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    // Never let the browser set ownership/billing/domain-plumbing columns.
    const PROTECTED = new Set(['id', 'owner_id', 'created_at', 'stripe_account_id', 'stripe_account_status',
      'stripe_customer_id', 'stripe_requirements_notified', 'unverified_booking_notice_sent',
      'custom_domain', 'custom_domain_error', 'custom_domain_status', 'custom_domain_zone_id']);

    // Remove undefined values
    const cleanUpdates: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(updates)) {
      if (value !== undefined && !PROTECTED.has(key)) cleanUpdates[key] = value;
    }

    const { data, error } = await supabaseAdmin
      .from('properties')
      .update(cleanUpdates)
      .eq('id', id)
      .select()
      .single();

    if (error) {
      console.error('update-property error:', error);
      return new Response(JSON.stringify({ error: error.message }), {
        status: 500,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      });
    }

    return new Response(JSON.stringify({ data }), {
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });
  } catch (err) {
    console.error('update-property unhandled error:', err);
    return new Response(JSON.stringify({ error: 'Internal server error' }), {
      status: 500,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });
  }
});
