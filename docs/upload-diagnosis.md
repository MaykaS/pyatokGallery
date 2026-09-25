# Image upload diagnosis — 2026-09-25

Site tested: https://pyatok-gallery.vercel.app/

## Resolution in the local working tree

The findings below describe the original investigation. They have now been
addressed in code: direct signed storage uploads, server-verified receipts,
clear upload errors and retry recovery, original-image admin previews, multipart
error handling, and file validation. Original image quality is preserved.

Additional fixes: forms retain entered values on failure (React form actions
previously reset them on resolved errors), saves/deletes cannot race through the
same UI, create retries reuse one row, storage cleanup cannot turn a committed
save/delete into a reported failure, and the gallery sort selector has a submit
button. Dependencies were updated to Next.js/eslint-config-next 16.3.6 and patched
transitive versions; npm audit reports zero known vulnerabilities.

Validation: 17 automated regression tests; lint and production build; HTTP
integration tests with the actual Next.js production server and a local Supabase
protocol fixture. Browser QA confirmed corrupt-image rejection preserves form
values, an 8 MB JPEG uploads successfully and renders at its original 1200×800
resolution, metadata-only editing preserves the image, sorting submits/reorders,
and Russian upload guidance renders. No browser console errors were captured.

These changes are not deployed. Live signed uploads could not be tested because
production credentials are not configured in this checkout. The integration
fixture verifies the application and SDK protocol, not production RLS/bucket
configuration. See README for setup, limits, and abandoned-upload cleanup.

## 1. Confirmed: large requests exceed Vercel's ingress limit

The dashboard sends the full original image in multipart FormData to
`/api/admin/artworks` (or the PATCH endpoint when editing). The server buffers it
and uploads it to Supabase. There is no compression or direct-to-storage upload.

Unauthenticated POST probes against the live create endpoint produced:

| File size (decimal bytes) | HTTP result | Meaning |
| --- | --- | --- |
| 100,000 | 401 JSON Unauthorized | Request reached app authentication |
| 4,000,000 | 401 JSON Unauthorized | Request reached app authentication |
| 5,000,000 | 413 plain text FUNCTION_PAYLOAD_TOO_LARGE | Vercel rejected request |
| 8,000,000 | 413 plain text FUNCTION_PAYLOAD_TOO_LARGE | Vercel rejected request |

No credentials were sent and no artwork was created. The small probes establish
that these payloads reach the app, not that authenticated storage succeeds.
Vercel documents a 4.5 MB request-body limit; multipart headers and other form
fields also count. This is an ingress limit, so changing a Next.js Server Actions
body limit or a Supabase bucket limit cannot solve it. These uploads use route
handlers, not Server Actions.

References: `components/admin-dashboard.tsx:73`, `lib/artworks.ts:155`.
Documentation: https://vercel.com/docs/functions/limitations

## 2. Confirmed: rejected uploads silently leave the save button disabled

`handleSubmit` sets `isSubmitting` to true, then calls `fetch` and unconditionally
parses JSON. There is no catch/finally. Vercel's actual 413 response is plain text,
so JSON parsing throws before an error can be shown or the button re-enabled.
A network interruption or HTML gateway error has the same effect.

The diagnostic script executes the actual submit handler with mocked responses:

| Scenario | Button remains disabled | Visible error |
| --- | --- | --- |
| Successful JSON response | No | None |
| JSON storage rejection | No | Storage error |
| Plain-text 413 | Yes | None |
| HTML 502 | Yes | None |
| Network interruption | Yes | None |

Reference: `components/admin-dashboard.tsx:62`.

## 3. Confirmed: admin previews use a disabled Supabase feature

`getAdminPreviewUrl` rewrites original URLs to Supabase's image transformation
endpoint. Three real images sampled from the public gallery returned HTTP 200
for their original URLs, but HTTP 403 for the exact 320×320 transformation URLs
used by the dashboard:

```json
{"statusCode":"403","error":"FeatureNotEnabled","message":"feature not enabled for this tenant","code":"FeatureNotEnabled"}
```

The dashboard has no image error fallback. This is a display failure independent
of the upload failure: an already-saved image can appear broken in the admin.
The observed error establishes that the feature is unavailable; the project's
subscription and dashboard settings were not inspected.

References: `lib/storage-image.ts:8`, `components/admin-dashboard.tsx:217`,
`components/admin-dashboard.tsx:284`.
Documentation: https://supabase.com/docs/guides/storage/serving/image-transformations

## 4. Confirmed: malformed multipart errors bypass API error handling

Both POST and PATCH call `request.formData()` outside the try/catch. Actual
malformed multipart Request objects passed into the route handlers reject without
producing the intended JSON error response. This was reproduced locally with
authentication mocked as successful and no database/storage calls.

References: `app/api/admin/artworks/route.ts:14`,
`app/api/admin/artworks/[id]/route.ts:21`.

## 5. Confirmed validation gap; impact on Grandpa's files remains unverified

The picker accepts `image/*`, and the server checks only that a nonempty File
exists. There is no size, MIME, image-decode validation, or conversion. Local
fixtures (100 KB JPEG, 8 MB JPEG, HEIC, and even text/plain) were passed unchanged
to mocked storage. Fixtures test transport/validation, not image decoding.
Storage may reject a type or size based on its own settings; those settings were
not available. The public gallery renders originals, so a format that a browser
cannot display can also be stored successfully yet look broken.

## Recommended fixes

1. Use authenticated, short-lived signed uploads directly to Supabase, then save
   artwork metadata through the app API. Validate uploaded object ownership and
   file constraints before attaching it to a row. Preserve original artwork
   quality; optional browser resizing is a separate product choice.
2. Handle non-JSON errors and network failures, give 413 a clear message, and
   restore the submit state in finally. Preserve entered fields on failure.
3. Restore original-image previews or add a fallback when transformation fails.
   Longer term, generate thumbnails without relying on an unavailable feature.
4. Move multipart parsing inside the route error handlers.
5. Define supported formats and a storage-compatible file size policy; show
   clear guidance before uploading and enforce the policy server-side.

## Reproduce local findings

```sh
npm ci
node scripts/diagnose-uploads.mjs
```

The original diagnostic entry point now runs the regression suite asserting
corrected behavior. It uses the actual source functions with mocked network and
storage dependencies and makes no external writes. `npm test` runs the same suite.
The initial live hosting limit and live preview failure above were directly
reproduced before making the fixes.
