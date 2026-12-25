create table if not exists public.gallery_sections (
  category text primary key,
  base_count integer not null check (base_count >= 0)
);

insert into public.gallery_sections (category, base_count)
values
  ('Weddings', 1),
  ('Pre-Weddings', 1),
  ('Maternity', 1),
  ('Newborn', 1),
  ('Family', 1),
  ('Portraits', 1),
  ('Events', 1),
  ('Photo Frames', 1)
on conflict (category) do update set base_count = excluded.base_count;

create table if not exists public.gallery_admins (
  user_id uuid primary key references auth.users (id) on delete cascade
);

create table if not exists public.gallery_images (
  id uuid primary key default gen_random_uuid(),
  category text not null references public.gallery_sections (category),
  title text not null check (char_length(title) between 1 and 120),
  storage_path text not null unique,
  submitted_by uuid not null references auth.users (id) on delete cascade,
  status text not null default 'pending' check (status in ('pending', 'approved', 'rejected')),
  created_at timestamptz not null default now()
);

create index if not exists gallery_images_category_status_idx
  on public.gallery_images (category, status);

alter table public.gallery_sections enable row level security;
alter table public.gallery_admins enable row level security;
alter table public.gallery_images enable row level security;

grant select on public.gallery_sections to anon, authenticated;
grant select on public.gallery_admins to authenticated;
grant select, insert, update, delete on public.gallery_images to authenticated;
grant select on public.gallery_images to anon;
grant usage on schema public to anon, authenticated;

create or replace function public.is_gallery_admin()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.gallery_admins
    where user_id = (select auth.uid())
  );
$$;

revoke all on function public.is_gallery_admin() from public;
grant execute on function public.is_gallery_admin() to anon, authenticated;

drop policy if exists "Anyone can read gallery sections" on public.gallery_sections;
create policy "Anyone can read gallery sections"
  on public.gallery_sections for select
  to anon, authenticated
  using (true);

drop policy if exists "Users can read their own admin status" on public.gallery_admins;
create policy "Users can read their own admin status"
  on public.gallery_admins for select
  to authenticated
  using (user_id = (select auth.uid()));

drop policy if exists "Anyone can read approved images" on public.gallery_images;
create policy "Anyone can read approved images"
  on public.gallery_images for select
  to anon, authenticated
  using (
    status = 'approved'
    or submitted_by = (select auth.uid())
    or (select public.is_gallery_admin())
  );

drop trigger if exists gallery_image_limit_before_insert on public.gallery_images;
drop function if exists public.enforce_gallery_image_limit();

create or replace function public.enforce_gallery_image_limit()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  section_base_count integer;
  active_image_count integer;
begin
  if tg_op = 'UPDATE' then
    return new;
  end if;

  perform pg_advisory_xact_lock(hashtext(new.category));

  select base_count into section_base_count
  from public.gallery_sections
  where category = new.category;

  if section_base_count is null then
    raise exception 'Unknown gallery section';
  end if;

  select count(*) into active_image_count
  from public.gallery_images
  where category = new.category
    and status in ('pending', 'approved');

  if section_base_count + active_image_count >= 20 then
    raise exception 'This gallery section has reached its 20 image limit';
  end if;

  return new;
end;
$$;

create trigger gallery_image_limit_before_insert
  before insert on public.gallery_images
  for each row execute function public.enforce_gallery_image_limit();

drop policy if exists "Signed-in users can submit pending images" on public.gallery_images;
create policy "Signed-in users can submit pending images"
  on public.gallery_images for insert
  to authenticated
  with check (
    submitted_by = (select auth.uid())
    and status = 'pending'
  );

drop policy if exists "Submitters and admins can remove pending images" on public.gallery_images;
create policy "Submitters and admins can remove pending images"
  on public.gallery_images for delete
  to authenticated
  using (
    status = 'pending'
    and (
      submitted_by = (select auth.uid())
      or (select public.is_gallery_admin())
    )
  );

drop policy if exists "Admins can moderate images" on public.gallery_images;
create policy "Admins can moderate images"
  on public.gallery_images for update
  to authenticated
  using ((select public.is_gallery_admin()))
  with check ((select public.is_gallery_admin()));

create or replace function public.get_gallery_section_usage()
returns table (category text, total bigint, pending bigint)
language sql
stable
security definer
set search_path = ''
as $$
  select
    sections.category,
    sections.base_count + count(images.id) filter (where images.status in ('pending', 'approved')) as total,
    count(images.id) filter (where images.status = 'pending') as pending
  from public.gallery_sections as sections
  left join public.gallery_images as images on images.category = sections.category
  group by sections.category, sections.base_count
  order by sections.category;
$$;

revoke all on function public.get_gallery_section_usage() from public;
grant execute on function public.get_gallery_section_usage() to anon, authenticated;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'community-gallery',
  'community-gallery',
  false,
  10485760,
  array['image/jpeg', 'image/png', 'image/webp']
)
on conflict (id) do update set
  public = false,
  file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists "Read approved gallery files or files awaiting moderation" on storage.objects;
create policy "Read approved gallery files or files awaiting moderation"
  on storage.objects for select
  to anon, authenticated
  using (
    bucket_id = 'community-gallery'
    and exists (
      select 1 from public.gallery_images as images
      where images.storage_path = name
        and (
          images.status = 'approved'
          or images.submitted_by = (select auth.uid())
          or (select public.is_gallery_admin())
        )
    )
  );

drop policy if exists "Signed-in users can upload their pending gallery images" on storage.objects;
create policy "Signed-in users can upload their pending gallery images"
  on storage.objects for insert
  to authenticated
  with check (
    bucket_id = 'community-gallery'
    and exists (
      select 1 from public.gallery_images as images
      where images.storage_path = name
        and images.submitted_by = (select auth.uid())
        and images.status = 'pending'
    )
  );

drop policy if exists "Submitters or admins can delete pending gallery files" on storage.objects;
create policy "Submitters or admins can delete pending gallery files"
  on storage.objects for delete
  to authenticated
  using (
    bucket_id = 'community-gallery'
    and exists (
      select 1 from public.gallery_images as images
      where images.storage_path = name
        and (
          (images.status = 'pending' and images.submitted_by = (select auth.uid()))
          or (select public.is_gallery_admin())
        )
    )
  );
