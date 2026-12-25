-- Satish Photo Frame & Photo Studio
-- Optional Safe Migration: Consolidate Legacy 'Birthday' Photographs into 'Events'
--
-- Safety guarantees:
--   - Does NOT delete any gallery_images records.
--   - Does NOT delete any gallery_sections rows.
--   - Preserves storage_path, status, title, submitted_by, and created_at.
--   - Does NOT modify or weaken any RLS policies.
--
-- Step 1 (Inspect first): Run this SELECT query before making changes:
--   select id, category, title, status, storage_path, created_at
--   from public.gallery_images
--   where lower(trim(category)) in ('birthday', 'birthdays');

-- Step 2: Ensure 'Events' exists in gallery_sections.
insert into public.gallery_sections (category, base_count)
values ('Events', 1)
on conflict (category) do nothing;

-- Step 3: Safely reassign any legacy 'Birthday' / 'Birthdays' photographs to 'Events'.
update public.gallery_images
set category = 'Events'
where lower(trim(category)) in ('birthday', 'birthdays');

-- Note: The 'Birthday' row in public.gallery_sections is intentionally left intact.
-- If it is empty and you verify no records reference it, the frontend already handles
-- it gracefully via legacyCategoryAliases ('Birthday' -> 'Events').
