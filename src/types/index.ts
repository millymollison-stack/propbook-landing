export type UserRole = 'admin' | 'user' | 'saas_admin';
export type BookingStatus = 'pending' | 'approved' | 'denied' | 'cancelled';
export type PaymentStatus = 'unpaid' | 'pending' | 'authorized' | 'paid' | 'refunded' | 'failed' | 'canceled';

export interface Profile {
  id: string;
  email: string;
  full_name: string | null;
  avatar_url: string | null;
  phone_number: string | null;
  role: UserRole;
  stripe_account_id: string | null;
  stripe_account_status: string | null;
  stripe_customer_id: string | null;
  stripe_subscription_id: string | null;
  stripe_subscription_status: string | null;
  stripe_subscription_plan: string | null;
  stripe_subscription_amount: number | null;
  stripe_subscription_interval: string | null;
  stripe_subscription_period_end: string | null;
  created_at: string;
  updated_at: string;
}

export interface Property {
  id: string;
  title: string;
  name: string;
  slug: string;
  description: string;
  hero_image: string;
  images: string[];
  // David/Claude 2026-12-11: single walkthrough-video URL (not a gallery
  // table like property_images -- one video per property is the common case).
  video_url?: string | null;
  price_per_night: number;
  // David/Claude 2026-10-25: Management sidebar section fields.
  weekend_price?: number | null;
  cleaning_fee?: number | null;
  cleaner_email?: string | null;
  cleaner_auto_notify?: boolean | null;
  scheduled_deletion_at?: string | null;
  max_guests: number;
  bedrooms: number;
  beds: number;
  baths: number;
  amenities: string | string[];
  brand_color: string | null;
  font_accent: string | null;
  property_details: string | null;
  section_titles?: Record<string, string> | null;
  activities: string | null;
  local_area: string | null;
  getting_there: string | null;
  address: string | null;
  latitude: number | null;
  longitude: number | null;
  location_type: 'address' | 'coordinates' | null;
  property_title: string | null;
  property_headline: string | null;
  property_intro: string | null;
  custom_domain: string | null;
  // David/Claude 2026-12-12: connect-domain flow (AdminSidebarBundle.tsx
  // WebsiteSection) -- not written into window.__PROPERTY_DATA__ since
  // they're admin-only, never read by the public-facing site.
  custom_domain_status?: 'pending_dns' | 'connecting' | 'active' | 'error' | null;
  custom_domain_error?: string | null;
  custom_domain_zone_id?: string | null;
  status: 'draft' | 'building' | 'active' | 'inactive' | null;
  site_url: string | null;
  server_ip: string | null;
  folder_path: string | null;
  owner_id: string | null;
  // Real Supabase column names that don't match the app's normalized field names above
  // (bathrooms is the DB column; `baths` is the normalized in-app field derived from it).
  bathrooms?: number | null;
  house_rules?: string | null;
  created_at: string;
  updated_at: string;
}

export interface PropertyImage {
  id: string;
  property_id: string;
  url: string;
  position: number;
  is_featured: boolean;
  is_main: boolean;
  is_background: boolean;
  // David/Claude 2026-12-11: the walkthrough video lives in this same table
  // as a row with media_type: 'video' -- so it gets the exact same
  // select/feature/delete controls as a photo. Defaults to 'image' in the DB
  // for every existing row.
  media_type?: 'image' | 'video';
  created_at: string;
}

export interface Booking {
  id: string;
  property_id: string;
  user_id: string;
  start_date: string;
  end_date: string;
  total_price: number;
  status: BookingStatus;
  guest_count: number;
  special_requests: string | null;
  created_at: string;
  updated_at: string;
  denial_reason: string | null;
  payment_status: PaymentStatus;
  stripe_payment_intent_id: string | null;
  amount_paid: number | null;
  stripe_refund_id: string | null;
  payment_created_at: string | null;
  payment_completed_at: string | null;
}

export interface BlockedDate {
  id: string;
  property_id: string;
  start_date: string;
  end_date: string;
  reason: string | null;
  created_at: string;
}

export interface Review {
  id: string;
  property_id: string;
  guest_name: string;
  guest_email: string;
  rating: number;
  review_text: string;
  stay_date: string;
  is_verified: boolean;
  display_order: number;
  created_at: string;
  updated_at: string;
}

export interface GuestProfile {
  id: string;
  user_id: string;
  property_id: string;
  guest_name: string | null;
  guest_email: string | null;
  guest_phone: string | null;
  created_at: string;
}