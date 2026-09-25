import type { PostgrestError } from "@supabase/supabase-js";

import { getSupabaseServerClient } from "@/lib/supabase";
import type { ArtworkInsert, ArtworkRow, ArtworkUpdate } from "@/lib/types";

import { STORAGE_BUCKET, getUploadPublicUrl, readUploadReceipt, verifyUploadedImage } from "@/lib/artwork-upload";

export async function getAllArtworks() {
  const supabase = getSupabaseServerClient();

  const { data, error } = await supabase
    .from("artworks")
    .select("id, title, description, medium, year, image_url, created_at, dimensions")
    .order("created_at", { ascending: false });

  if (error) {
    throw buildSupabaseError("Unable to load artworks.", error);
  }

  return (data ?? []) as ArtworkRow[];
}

export async function getArtworkById(id: string) {
  const supabase = getSupabaseServerClient();

  const { data, error } = await supabase
    .from("artworks")
    .select("id, title, description, medium, year, image_url, created_at, dimensions")
    .eq("id", id)
    .maybeSingle();

  if (error) {
    throw buildSupabaseError("Unable to load artwork.", error);
  }

  return (data ?? null) as ArtworkRow | null;
}

export async function createArtwork(formData: FormData) {
  const artworkInput = parseArtworkFormData(formData);
  const receipt = readUploadReceipt(String(formData.get("uploadReceipt") ?? ""));
  // A retry after a lost response must not create a duplicate artwork.
  const existing = await getArtworkById(receipt.artworkId);
  if (existing) {
    if (existing.image_url !== getUploadPublicUrl(receipt.path)) throw new Error("Upload already used.");
    return existing;
  }
  const publicUrl = await verifyUploadedImage(receipt);
  const supabase = getSupabaseServerClient();

  const insertPayload: ArtworkInsert & { id: string } = {
    id: receipt.artworkId,
    ...artworkInput,
    image_url: publicUrl,
  };

  const { data, error } = await supabase
    .from("artworks")
    .insert(insertPayload)
    .select("id, title, description, medium, year, image_url, created_at, dimensions")
    .single();

  if (error) {
    // Keep the uploaded file available for retry if the database write fails.
    // A simultaneous retry may already have saved this same receipt.
    if (error.code === "23505") {
      const saved = await getArtworkById(receipt.artworkId);
      if (saved?.image_url === publicUrl) return saved;
    }
    throw buildSupabaseError("Unable to save the artwork row.", error);
  }

  return data as ArtworkRow;
}

export async function updateArtwork(id: string, formData: FormData) {
  const existingArtwork = await getArtworkById(id);

  if (!existingArtwork) {
    throw new Error("Artwork not found.");
  }

  const artworkInput = parseArtworkFormData(formData);
  const token = String(formData.get("uploadReceipt") ?? "");
  const nextImageUrl = token
    ? await verifyUploadedImage(readUploadReceipt(token, id))
    : existingArtwork.image_url;

  const supabase = getSupabaseServerClient();
  const updatePayload: ArtworkUpdate = {
    ...artworkInput,
    image_url: nextImageUrl,
  };

  const { data, error } = await supabase
    .from("artworks")
    .update(updatePayload)
    .eq("id", id)
    .select("id, title, description, medium, year, image_url, created_at, dimensions")
    .single();

  if (error) {
    throw buildSupabaseError("Unable to update the artwork row.", error);
  }

  if (nextImageUrl !== existingArtwork.image_url) {
    await deleteStorageFile(existingArtwork.image_url);
  }

  return data as ArtworkRow;
}

export async function deleteArtworkById(id: string) {
  const existingArtwork = await getArtworkById(id);

  if (!existingArtwork) {
    // Retrying a delete after a lost response is already a success.
    return;
  }

  const supabase = getSupabaseServerClient();
  const { error } = await supabase.from("artworks").delete().eq("id", id);

  if (error) {
    throw buildSupabaseError("Unable to delete the artwork row.", error);
  }

  await deleteStorageFile(existingArtwork.image_url);
}

function parseArtworkFormData(formData: FormData) {
  const image = formData.get("image");
  if (image instanceof File && image.size > 0) {
    throw new Error("Please refresh this page to use the new image uploader.");
  }
  const title = String(formData.get("title") ?? "").trim();
  const description = String(formData.get("description") ?? "").trim();
  const medium = String(formData.get("medium") ?? "").trim();
  const yearValue = String(formData.get("year") ?? "").trim();
  const dimensions = String(formData.get("dimensions") ?? "").trim();

  if (!title || !medium || !yearValue) {
    throw new Error("Please fill in title, medium, and year.");
  }

  if (title.length > 300 || medium.length > 100 || dimensions.length > 100 || description.length > 10000) {
    throw new Error("Artwork details are too long.");
  }
  const year = Number(yearValue);

  if (!Number.isInteger(year) || year < 1 || year > 9999) {
    throw new Error("Year must be a whole number between 1 and 9999.");
  }

  return {
    title,
    description: description || null,
    medium,
    year,
    dimensions: dimensions || null,
  };
}

async function deleteStorageFile(publicUrl: string) {
  const storagePath = getStoragePathFromPublicUrl(publicUrl);

  if (!storagePath) {
    return;
  }

  // The database change has already committed. Cleanup must not report it as failed.
  try {
    const { error } = await getSupabaseServerClient().storage.from(STORAGE_BUCKET).remove([storagePath]);
    if (error) console.error("Artwork storage cleanup failed:", storagePath, error.message);
  } catch (error) {
    console.error("Artwork storage cleanup failed:", storagePath, error);
  }
}

function getStoragePathFromPublicUrl(publicUrl: string) {
  const marker = `/storage/v1/object/public/${STORAGE_BUCKET}/`;
  const markerIndex = publicUrl.indexOf(marker);

  if (markerIndex === -1) {
    return null;
  }

  return publicUrl.slice(markerIndex + marker.length);
}

function buildSupabaseError(message: string, error: PostgrestError | Error) {
  return new Error(`${message} ${error.message}`);
}
