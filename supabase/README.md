# Supabase setup

This folder contains the database schema and Edge Functions for PONDUS. The foundation migration is applied to the configured Supabase project.

## Database

`migrations/20261209140000_entrust_foundation.sql` creates the schema, Row Level Security policies, private `stone-art` Storage bucket, and a server-only rate-limit function. It has been applied to the configured project.

Apply new database migrations with `supabase db push`, and deploy changed Edge Functions with `supabase functions deploy <function-name>` from the project root.

`migrations/20261213010000_stone_model_library.sql` adds the shared GLB model catalog, seeds the ten bundled models, creates the public-read `stone-models` bucket with creator-only uploads, and adds the nullable `stones.model_id` relation. Apply this migration before deploying `complete-deposit` and `manage-stone-model`.

`migrations/20261214010000_stone_model_shapes.sql` adds the model shape classification. Apply it first, then deploy `manage-stone-model` and `complete-deposit`, and finally deploy the updated website. Existing models default to `smooth` (圓潤) until creators change them; existing completed stones are not modified. New deposits use the model's current classification at submission time.

When a deposit has no title, `complete-deposit` assigns the next three-digit number using `next_unnamed_stone_title()`. Apply `20261212013000_unnamed_stone_numbering.sql` and deploy the updated `complete-deposit` function together.

`20261212020000_comment_experience.sql` adds the shared comment limits, filter terms, and random-alias list. Apply it and deploy the updated `submit-comment` function before enabling comment submissions.

`20261212030000_comment_rate_limit_settings.sql` adds creator-editable comment rate limits. Apply it before deploying the updated `submit-comment` function and creator page.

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

Configure `TURNSTILE_SECRET_KEY` before deploying `submit-comment`. The browser also needs the public Turnstile site key. The function publishes valid comments immediately and uses database-managed limits and filter terms. Creators can set the per-IP comment attempt limit (1–1000) and window (1–1440 minutes); the default remains 5 attempts per 15 minutes. Attempts that reach the rate-limit check count even when later validation fails. Changes apply to existing counters and their original window start; they do not reset them. The asset function issues short-lived signed URLs only for public previews or assets available to an authorized creator/display device.

`submit-comment` and `get-stone-asset` intentionally do not require a JWT at the API gateway so public gallery visitors do not need anonymous Auth accounts. `submit-comment` still checks the exact `SITE_ORIGIN`, Turnstile, the rate limit, and that the target stone is public before writing. `get-stone-asset` enforces visibility: public callers can request only published preview images; drawing files remain creator-only, and exhibition-device access requires a valid role-bearing JWT. Requests are rate limited.

## Function request shapes

- `complete-deposit`: `shapeKey`, `materialKey`, `modelId`, `imageType`, `imageBase64`, optional `drawingData`, `title`, `description`, `publicText`, and `galleryVisibility`. The image is limited to PNG/WebP and 3 MB. The model must be active in `stone_models`; its classification takes precedence over `shapeKey`. Completed 3D artwork remains a PNG for existing gallery and exhibition displays.
- `manage-stone-model`: creator-authenticated `register`, `update`, `rename`, `activate`, and `remove` operations. `register` accepts `shapeKey` and `update` changes both `modelName` and `shapeKey`; valid shapes are `smooth`, `angular`, and `flat`. Registration validates the stored GLB 2.0 file, its UV attributes, and its triangle count; removal archives referenced models and permanently removes unused catalog entries.
- `submit-comment`: `stoneId`, optional `authorName`, `body`, and a verified `captchaToken`. Blank names are randomly selected from `comment_aliases`; accepted comments are immediately `approved`.
- `get-stone-asset`: `stoneId` and optional `assetType` (`preview` or creator-only `drawing`). Successful responses contain a signed URL valid for two minutes.

## Browser development

The site uses Vite to load the public `VITE_SUPABASE_URL`, `VITE_SUPABASE_PUBLISHABLE_KEY`, and `VITE_TURNSTILE_SITE_KEY` from the ignored `.env.local` file. Never add a service-role or other secret key to a `VITE_` variable. Install dependencies with `npm install`, then run `npm run dev`; the configured origin is `http://127.0.0.1:5500`.

The site self-hosts Noto Sans TC for body text and Noto Serif TC for main headings through `@fontsource-variable/noto-sans-tc` and `@fontsource-variable/noto-serif-tc`. Their SIL Open Font Licenses are included with the font packages.

The deposit flow links to `/about.html` for the work's concept and returns visitors to their previous step.

The exhibition stone dialog links to `/gallery.html?stone=<uuid>`, which loads that public stone directly and opens its comments even if it is outside the gallery's latest 200 results. Missing, hidden, and invalid stones show a message instead.

## Public deployment

The project is configured for Netlify in the root `netlify.toml`: Netlify builds with `npm run build` and publishes `dist/`. The `main` branch is connected to the Netlify site, so pushes to `main` trigger a new deployment.

Set these site environment variables in Netlify before deploying:

- `VITE_SUPABASE_URL`
- `VITE_SUPABASE_PUBLISHABLE_KEY`
- `VITE_TURNSTILE_SITE_KEY`

The publishable key is intended for browser use. Never set the Supabase service-role key in Netlify's `VITE_` variables or commit `.env.local`.

After the first deploy, use the stable Netlify URL as the Supabase Auth Site URL and add `https://<site-name>.netlify.app/**` to the allowed Redirect URLs. Also update the deployed Edge Functions' `SITE_ORIGIN` secret to the exact Netlify origin (`https://<site-name>.netlify.app`) so browser requests pass the origin check. Keep these production settings unchanged when adding more creators.

The deposit flow signs in anonymously when the visitor submits a completed stone, then calls `complete-deposit`. Enable anonymous sign-ins in Supabase Auth settings. New deposits are public by default; creators can change visibility in the admin interface. The public model catalog reads active entries from `stone_models`; the ten bundled GLB files are served from `/models/`, while creator uploads are stored in the shared `stone-models` bucket.

The creator interface is available at `/admin.html` and does not provide public sign-up. Create the creator's email/password account in Supabase Auth, then promote that account using the trusted SQL example above. The interface checks the creator profile before loading records, and database RLS remains the enforcement boundary for every read and update.

Select a stone and open its comment view to manage that stone's comments. Switching back to the stone details preserves unsaved edits.

## Current integration boundary

The deposit flow lets authors add an optional public title and description before confirmation; unfinished artwork and author text remain in `sessionStorage`. The responsive public gallery is available at `/gallery.html`. It reads only published stones through RLS, supports search and shape/color filters, requests short-lived signed previews, and displays approved comments oldest first. Visitors can submit plain-text comments with a Turnstile check, an optional name, and a time-limited rate limit; blank names use the shared random-alias list. Comment length limits, filter terms, and the warning text are shared across the site and editable by creators. The creator interface also supports hiding/restoring or deleting comments. These comment features require the comment migration, deployed function, and Turnstile environment variables described above. Color filters map to the existing stone material palettes.

The exhibition at `/exhibition.html` displays up to 15 randomly selected public stones with `display_enabled = true` (up to 8 on smaller screens), using completed previews from `get-stone-asset`. Visitors can tap a stone to push it, long-press or use the keyboard to view its information, and reshuffle the selection. The page checks for new eligible stones every 30 seconds while visible, and reconciles the complete eligible list at least every five minutes. New stones enter at the center and replace the earliest displayed stone. Updates to visibility or metadata for older stones are reflected at the next full reconciliation. The `window.entrustExhibition` API exposes normalized-coordinate `applyExternalForce` and `setStoneMotion` methods for future integrations; it does not open a WebSocket or connect to TouchDesigner. Hidden stones still require an authenticated `display_device` session and are not exposed by the public exhibition page.

The creator interface can inspect and filter stones by shape and color, edit descriptive fields, set gallery/display visibility, and delete one or multiple selected stones. Stone deletion also removes associated comments and favorites through database cascades and then removes the artwork files from Storage. Category management, favorites, and TouchDesigner synchronization remain subsequent integration work. Only completed deposits are uploaded.
