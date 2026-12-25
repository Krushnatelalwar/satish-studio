# Satish Photo Frame & Photo Studio

## Shared gallery setup

Shared image uploads use Supabase Storage and require a Supabase project. Without these steps, the portfolio remains viewable, but uploads and shared-gallery sign-in stay unavailable.

1. Create a Supabase project and open its SQL Editor.
2. Run [`supabase/gallery-setup.sql`](./supabase/gallery-setup.sql). This creates the private image bucket (`community-gallery`), gallery tables (`gallery_sections`, `gallery_admins`, `gallery_images`), row-level security policies, and a database-enforced 20-image-per-section limit. The limit includes the existing portfolio image in each section and images waiting for approval.
3. Run [`supabase/admin-upload-migration.sql`](./supabase/admin-upload-migration.sql) in the Supabase SQL Editor. This enables authorized administrators to directly publish approved photographs, upload to the private bucket with path ownership checks, and delete published photographs while keeping all public/community submission policies strict and unchanged.
4. In Supabase Authentication settings, enable email/password sign-in and configure the site URL and redirect URLs for your local and deployed website origins. Configure SMTP before public launch if account verification emails must reach all visitors.
5. Copy `.env.example` to `.env.local` and fill in the project URL and publishable/anon key from Supabase project settings:

   ```text
   VITE_SUPABASE_URL=https://your-project.supabase.co
   VITE_SUPABASE_ANON_KEY=your-publishable-or-anon-key
   ```

   These browser variables must contain only the publishable/anon key. Never put a Supabase service-role key in the website or commit `.env.local`.
6. Restart the Vite server. Visitors can create an account, sign in, and submit JPG, PNG, or WebP images (up to 10 MB). Submissions are private and do not appear in the public galleries until approved.

## Private admin photo upload portal (`/upload-photos`)

A dedicated, unlisted administration dashboard is available at `/upload-photos`. It is completely separate from the public website and has no links in public navigation.

### Create the first administrator

1. In Supabase Dashboard → **Authentication → Users**, create a user with your administrator email and a strong password (or sign up once on the main site). Make sure the user's email is confirmed.
2. Run this query in the Supabase SQL Editor, replacing the email address:

   ```sql
   insert into public.gallery_admins (user_id)
   select id from auth.users where lower(email) = lower('admin@example.com')
   on conflict do nothing;
   ```

### Log in and publish photographs

1. Open `https://your-domain.com/upload-photos` (or `http://localhost:5173/upload-photos` locally) on mobile, tablet, or desktop.
2. Sign in with your administrator email and password.
3. Select one of the 8 gallery categories (`Weddings`, `Pre-Weddings`, `Maternity`, `Newborn`, `Family`, `Portraits`, `Events`, `Photo Frames`).
4. Drag & drop or select one or more JPG, PNG, or WebP photographs (max 10 MB each, respecting the 20-image-per-category limit).
5. Review the previews and click **Upload & Publish**. Photos are uploaded to the private `community-gallery` bucket, recorded as `approved`, and appear immediately on the public website without rebuilding or redeploying.
6. Use the **Manage Gallery** tab to search, filter by category, preview, or permanently delete published photographs (storage file and database record).
7. Use the **Pending Review** tab to approve or reject community submissions. Rejected image files are removed from storage.

### Deployment notes

When deploying this Vite single-page app to static hosting (such as Vercel or Netlify), ensure SPA fallback rewrites route `/upload-photos` to `index.html`:

- **Netlify** (`public/_redirects`): `/* /index.html 200`
- **Vercel** (`vercel.json`): `{ "rewrites": [{ "source": "/(.*)", "destination": "/index.html" }] }`

Also add the same `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY` environment variables in your hosting provider's dashboard before deploying.

The bucket is private; visitors can only get short-lived image links for approved gallery entries. All upload, publishing, moderation, and deletion permissions are enforced by Supabase row-level security, not just by the interface.
