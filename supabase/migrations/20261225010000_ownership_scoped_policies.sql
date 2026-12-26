-- Replace "any admin" checks with property-ownership checks. Super admins (platform_admins) keep full access.
create or replace function public.owns_property(pid uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select public.is_super_admin()
      or exists (select 1 from public.properties p where p.id = pid and p.owner_id = auth.uid());
$$;
grant execute on function public.owns_property(uuid) to anon, authenticated;

create or replace function public.owns_storage_path(path text)
returns boolean language sql stable security definer set search_path = public as $$
  select public.is_super_admin()
      or (split_part(path,'/',1) ~ '^[0-9a-f-]{36}$' and public.owns_property(split_part(path,'/',1)::uuid));
$$;
grant execute on function public.owns_storage_path(text) to anon, authenticated;

-- properties
drop policy if exists properties_insert_policy on public.properties;
drop policy if exists properties_update_policy on public.properties;
drop policy if exists properties_delete_policy on public.properties;
create policy properties_insert_policy on public.properties for insert to authenticated
  with check (public.is_super_admin() or (owner_id = auth.uid() and public.is_admin()));
create policy properties_update_policy on public.properties for update to authenticated
  using (public.is_super_admin() or owner_id = auth.uid())
  with check (public.is_super_admin() or owner_id = auth.uid());
create policy properties_delete_policy on public.properties for delete to authenticated
  using (public.is_super_admin() or owner_id = auth.uid());

-- property_images
drop policy if exists property_images_insert_policy on public.property_images;
drop policy if exists property_images_update_policy on public.property_images;
drop policy if exists property_images_delete_policy on public.property_images;
create policy property_images_insert_policy on public.property_images for insert to authenticated
  with check (public.owns_property(property_id));
create policy property_images_update_policy on public.property_images for update to authenticated
  using (public.owns_property(property_id)) with check (public.owns_property(property_id));
create policy property_images_delete_policy on public.property_images for delete to authenticated
  using (public.owns_property(property_id));

-- blocked_dates
drop policy if exists blocked_dates_insert_policy on public.blocked_dates;
drop policy if exists blocked_dates_update_policy on public.blocked_dates;
drop policy if exists blocked_dates_delete_policy on public.blocked_dates;
create policy blocked_dates_insert_policy on public.blocked_dates for insert to authenticated
  with check (public.owns_property(property_id));
create policy blocked_dates_update_policy on public.blocked_dates for update to authenticated
  using (public.owns_property(property_id)) with check (public.owns_property(property_id));
create policy blocked_dates_delete_policy on public.blocked_dates for delete to authenticated
  using (public.owns_property(property_id));

-- reviews
drop policy if exists reviews_select_policy on public.reviews;
drop policy if exists reviews_update_policy on public.reviews;
drop policy if exists reviews_delete_policy on public.reviews;
create policy reviews_select_policy on public.reviews for select to public
  using (is_verified = true or public.owns_property(property_id));
create policy reviews_update_policy on public.reviews for update to authenticated
  using (public.owns_property(property_id)) with check (public.owns_property(property_id));
create policy reviews_delete_policy on public.reviews for delete to authenticated
  using (public.owns_property(property_id));

-- bookings
drop policy if exists bookings_select_policy on public.bookings;
drop policy if exists bookings_insert_policy on public.bookings;
drop policy if exists bookings_update_policy on public.bookings;
drop policy if exists bookings_delete_policy on public.bookings;
create policy bookings_select_policy on public.bookings for select to public
  using ((auth.uid() is not null and user_id = auth.uid()) or public.owns_property(property_id));
create policy bookings_insert_policy on public.bookings for insert to authenticated
  with check (user_id = auth.uid() or public.owns_property(property_id));
create policy bookings_update_policy on public.bookings for update to authenticated
  using ((user_id = auth.uid() and status = 'pending'::booking_status) or public.owns_property(property_id))
  with check ((user_id = auth.uid() and status = 'pending'::booking_status) or public.owns_property(property_id));
create policy bookings_delete_policy on public.bookings for delete to authenticated
  using (public.owns_property(property_id));

-- property_wifi, guest_leads
drop policy if exists "owners manage wifi" on public.property_wifi;
create policy "owners manage wifi" on public.property_wifi for all to authenticated
  using (public.owns_property(property_id)) with check (public.owns_property(property_id));
drop policy if exists "owners read leads" on public.guest_leads;
drop policy if exists "owners delete leads" on public.guest_leads;
create policy "owners read leads" on public.guest_leads for select to authenticated
  using (public.owns_property(property_id));
create policy "owners delete leads" on public.guest_leads for delete to authenticated
  using (public.owns_property(property_id));

-- profiles: only own row, guests of your properties, or super admin
drop policy if exists profiles_select_policy on public.profiles;
drop policy if exists profiles_update_policy on public.profiles;
create policy profiles_select_policy on public.profiles for select to public
  using (id = auth.uid() or public.is_super_admin()
    or exists (select 1 from bookings b join properties p on p.id = b.property_id
               where b.user_id = profiles.id and p.owner_id = auth.uid()));
create policy profiles_update_policy on public.profiles for update to authenticated
  using (id = (select auth.uid()) or public.is_super_admin())
  with check (id = (select auth.uid()) or public.is_super_admin());

-- storage (paths are <property_id>/<file>)
drop policy if exists storage_images_insert on storage.objects;
drop policy if exists storage_images_update on storage.objects;
drop policy if exists storage_images_delete on storage.objects;
drop policy if exists storage_videos_insert on storage.objects;
drop policy if exists storage_videos_update on storage.objects;
drop policy if exists storage_videos_delete on storage.objects;
create policy storage_images_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'property-images' and public.owns_storage_path(name));
create policy storage_images_update on storage.objects for update to authenticated
  using (bucket_id = 'property-images' and public.owns_storage_path(name))
  with check (bucket_id = 'property-images' and public.owns_storage_path(name));
create policy storage_images_delete on storage.objects for delete to authenticated
  using (bucket_id = 'property-images' and public.owns_storage_path(name));
create policy storage_videos_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'property-videos' and public.owns_storage_path(name));
create policy storage_videos_update on storage.objects for update to authenticated
  using (bucket_id = 'property-videos' and public.owns_storage_path(name))
  with check (bucket_id = 'property-videos' and public.owns_storage_path(name));
create policy storage_videos_delete on storage.objects for delete to authenticated
  using (bucket_id = 'property-videos' and public.owns_storage_path(name));
