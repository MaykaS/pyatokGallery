# Pyatok Gallery

Minimalist online gallery built with Next.js, Tailwind, and Supabase.

## Setup

1. Copy `.env.example` to `.env.local`.
2. Fill in:
   - `NEXT_PUBLIC_SUPABASE_URL`
   - `NEXT_PUBLIC_SUPABASE_ANON_KEY`
   - `ADMIN_PASSWORD`
   - Optionally `SUPABASE_SERVICE_ROLE_KEY` for server-side database/storage access
     with anonymous writes disabled by your Supabase policies. Never expose this
     key to the browser. Existing installations can keep their current anon-key
     configuration, but their write policies should be reviewed separately.
3. Make sure your Supabase project has:
   - an `artworks` table
   - a public storage bucket named `artwork-images`
   - a `dimensions` column on `artworks` (see `supabase/migrations/20260713_add_dimensions_column.sql`)

## Run locally

```bash
npm install
npm run dev
```

Open `http://localhost:3000`.

## Project notes

- Public pages fetch artworks on the server.
- Admin writes happen through server-side route handlers.
- The admin session is stored in an httpOnly cookie.
- UI text is translated with a small dictionary in `lib/i18n.ts`.

## Image uploads

- The authenticated `/api/admin/uploads` endpoint issues a signed Supabase upload
  URL. The browser sends the original image directly to storage, bypassing
  Vercel's 4.5 MB function request limit.
- Artwork save requests contain metadata and a signed upload receipt, never the
  file itself. The server checks the receipt, stored size, content type, and file
  signature before saving. Receipts expire after two hours and are bound to a
  create operation or a specific artwork being edited.
- JPG, PNG, WebP, GIF, and AVIF are supported up to 50 MiB. Browser decoding is
  checked before upload. HEIC/TIFF must be exported to a supported format first.
  Configure Supabase's global/bucket limits and allowed MIME types accordingly;
  stricter storage limits still apply. Image quality is not reduced.
- Admin previews use original public URLs because this project's Supabase image
  transformation endpoint is disabled.
- Retrying a failed metadata save reuses the uploaded image. A lost create
  response cannot create duplicate rows when retried with the same receipt.
  Files left by abandoned uploads or permanently failed saves can remain in the
  `uploads/` prefix. Remove only unreferenced files after the two-hour receipt
  window, with a safety margin; never remove files referenced by artworks.
- Failure to remove an old image after a committed edit/delete is logged as
  `Artwork storage cleanup failed`; it does not misreport the row change as a
  failure. Such files require later cleanup.

## Verification

```bash
npm test
npm run lint
npm run build
npm run test:integration
```

The integration check uses a production Next.js server on port 3100 and an
in-memory Supabase protocol fixture on port 3101. It overrides credentials with
local test values and never contacts production. Run it after building.
For browser QA, `node scripts/smoke-upload.mjs --serve` keeps the isolated gallery
open at `http://127.0.0.1:3100/admin`, password `local-upload-test`.
Live Supabase policies and bucket limits must still be verified after deployment.
