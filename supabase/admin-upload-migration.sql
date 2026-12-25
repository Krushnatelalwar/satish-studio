-- Satish Photo Frame & Photo Studio
-- Migration: Private Admin Photo Upload System
--
-- Compatible with existing supabase/gallery-setup.sql schema.
-- Run this script in the Supabase SQL Editor AFTER gallery-setup.sql.
-- Reuses existing tables (gallery_sections, gallery_admins, gallery_images)
-- and existing private storage bucket (community-gallery).
-- Does NOT drop or weaken any existing public/community RLS policies.

-- 1. Explicitly prevent client-side role escalation on gallery_admins.
revoke insert, update, delete on public.gallery_admins from anon, authenticated;

-- 2. Add index to speed up recent uploads and chronological admin listing.
create index if not exists gallery_images_created_at_idx
  on public.gallery_images (created_at desc);

-- 3. Allow ONLY authorized administrators to insert directly as 'approved'
--    (or 'pending'). Ordinary authenticated users remain restricted by the
--    existing "Signed-in users can submit pending images" policy.
drop policy if exists "Admins can insert approved gallery images" on public.gallery_images;
create policy "Admins can insert approved gallery images"
  on public.gallery_images for insert
  to authenticated
  with check (
    submitted_by = (select auth.uid())
    and status in ('pending', 'approved')
    and storage_path like ((select auth.uid())::text || '/%')
    and (select public.is_gallery_admin())
  );

-- 4. Allow ONLY authorized administrators to delete any gallery image record
--    (including approved/published or rejected images). Ordinary users remain
--    restricted to deleting only their own pending submissions.
drop policy if exists "Admins can delete gallery images" on public.gallery_images;
create policy "Admins can delete gallery images"
  on public.gallery_images for delete
  to authenticated
  using ((select public.is_gallery_admin()));

-- 5. Allow ONLY authorized administrators to upload files for their approved
--    (or pending) gallery_images records inside the existing private bucket,
--    enforcing storage path ownership (<admin-user-id>/<file>).
drop policy if exists "Admins can upload approved gallery images" on storage.objects;
create policy "Admins can upload approved gallery images"
  on storage.objects for insert
  to authenticated
  with check (
    bucket_id = 'community-gallery'
    and (select public.is_gallery_admin())
    and name like ((select auth.uid())::text || '/%')
    and exists (
      select 1 from public.gallery_images as images
      where images.storage_path = name
        and images.submitted_by = (select auth.uid())
        and images.status in ('pending', 'approved')
    )
  );
