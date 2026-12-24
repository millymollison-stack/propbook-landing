-- Applied directly in Supabase on 2026-12-21.
-- guest_profiles (guest name/email/phone) was readable by anyone with the public key.
drop policy if exists "Enable read access for all users" on public.guest_profiles;
drop policy if exists "public_guest_profiles_select" on public.guest_profiles;
