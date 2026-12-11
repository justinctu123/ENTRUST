# Supabase setup

This folder contains the database schema and Edge Functions for ENTRUST. The foundation migration is applied to the configured Supabase project.

## Database

`migrations/20261209140000_entrust_foundation.sql` creates the schema, Row Level Security policies, private `stone-art` Storage bucket, and a server-only rate-limit function. It has been applied to the configured project.

Apply new database migrations with `supabase db push`, and deploy changed Edge Functions with `supabase functions deploy <function-name>` from the project root.

New Auth accounts receive the `member` role. Promote creator and exhibition accounts only through a trusted Supabase SQL session or backend process; never accept role changes from browser-submitted user metadata.

```sql
update public.users
set role_key = 'creator'
where id = (
  select id from auth.users where email = 'creator@example.com'
);
```

For a dedicated TouchDesigner account, use `display_device` instead of `creator`. The account can read enabled display content but cannot modify it.

## Edge Functions

Set these function secrets before deployment:

- `SITE_ORIGIN`: exact browser origin allowed to call the functions, including scheme and port when applicable.
- `RATE_LIMIT_SECRET`: a private random secret used to hash client addresses before rate-limit records are stored.
- `TURNSTILE_SECRET_KEY`: Cloudflare Turnstile secret required by `submit-comment`.
- `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY`: Supabase project URL and server-only service key, normally provided by the Supabase Edge Function runtime. Keep the service key exclusively on the server.

`complete-deposit` and `get-stone-asset` are deployed. `submit-comment` is not deployed yet; configure `TURNSTILE_SECRET_KEY` first. The comment form must also provide a Turnstile token. The asset function issues short-lived signed URLs only for public previews or assets available to an authorized creator/display device.

`get-stone-asset` intentionally does not require a JWT at the API gateway so public gallery visitors do not need anonymous Auth accounts. The function itself enforces visibility: public callers can request only published preview images; drawing files remain creator-only, and exhibition-device access requires a valid role-bearing JWT. Requests are rate limited.

## Function request shapes

- `complete-deposit`: `shapeKey`, `materialKey`, `imageType`, `imageBase64`, optional `drawingData`, `title`, `description`, `publicText`, and `galleryVisibility`. The image is limited to PNG/WebP and 3 MB. Visibility defaults to public; creators can hide a stone later in the admin interface.
- `submit-comment`: `stoneId`, `authorName`, `body`, and a verified `captchaToken`. New comments enter moderation as `pending`.
- `get-stone-asset`: `stoneId` and optional `assetType` (`preview` or creator-only `drawing`). Successful responses contain a signed URL valid for two minutes.

## Browser development

The site uses Vite to load only the public `VITE_SUPABASE_URL` and `VITE_SUPABASE_PUBLISHABLE_KEY` from the ignored `.env.local` file. Never add a service-role or other secret key to a `VITE_` variable. Install dependencies with `npm install`, then run `npm run dev`; the configured origin is `http://127.0.0.1:5500`.

## Public deployment

The project is configured for Netlify in the root `netlify.toml`: Netlify builds with `npm run build` and publishes `dist/`. The `main` branch is connected to the Netlify site, so pushes to `main` trigger a new deployment.

Set these site environment variables in Netlify before deploying:

- `VITE_SUPABASE_URL`
- `VITE_SUPABASE_PUBLISHABLE_KEY`

The publishable key is intended for browser use. Never set the Supabase service-role key in Netlify's `VITE_` variables or commit `.env.local`.

After the first deploy, use the stable Netlify URL as the Supabase Auth Site URL and add `https://<site-name>.netlify.app/**` to the allowed Redirect URLs. Also update the deployed Edge Functions' `SITE_ORIGIN` secret to the exact Netlify origin (`https://<site-name>.netlify.app`) so browser requests pass the origin check. Keep these production settings unchanged when adding more creators.

The deposit flow signs in anonymously when the visitor submits a completed stone, then calls `complete-deposit`. Enable anonymous sign-ins in Supabase Auth settings. New deposits are public by default; creators can change visibility in the admin interface.

The creator interface is available at `/admin.html` and does not provide public sign-up. Create the creator's email/password account in Supabase Auth, then promote that account using the trusted SQL example above. The interface checks the creator profile before loading records, and database RLS remains the enforcement boundary for every read and update.

## Current integration boundary

The deposit flow lets authors add a required public title and optional public description before confirmation; unfinished artwork and author text remain in `sessionStorage`. The responsive public gallery is available at `/gallery.html`. It reads only published stones through RLS, supports search and shape/color filters, requests short-lived signed previews, and displays approved comments. Color filters map to the existing stone material palettes. The exhibition page is available at `/exhibition.html`; it displays only public stones with `display_enabled = true`, retrieves previews through `get-stone-asset`, and does not add synthetic demo stones. While open, it refreshes the eligible stone list every 30 seconds; newly eligible stones enter from the center with a ripple and particle effect. Its `window.entrustExhibition` API exposes normalized-coordinate `applyExternalForce` and `setStoneMotion` methods for future integrations; it does not open a WebSocket or connect to TouchDesigner. Hidden stones still require an authenticated `display_device` session and are not exposed by the public exhibition page. The creator interface can inspect and filter stones by shape and color, edit descriptive fields, set gallery/display visibility, and delete one or multiple selected stones. Stone deletion also removes associated comments and favorites through database cascades and then removes the artwork files from Storage. Comment moderation/submission, category management, favorites, and TouchDesigner synchronization remain subsequent integration work. Only completed deposits are uploaded.
