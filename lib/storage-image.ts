// Supabase image transformations are unavailable on this project.
// Original public URLs work without that feature; callers lazy-load previews.
export function getAdminPreviewUrl(publicUrl: string) {
  return publicUrl;
}
