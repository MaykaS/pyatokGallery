import { createHmac, randomUUID, timingSafeEqual } from "node:crypto";

import { IMAGE_TYPES, matchesImageSignature, validateImageMetadata } from "@/lib/image-upload-policy";
import { getSupabaseServerClient } from "@/lib/supabase";

export const STORAGE_BUCKET = "artwork-images";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
type UploadReceipt = {
  path: string;
  artworkId: string;
  intent: "create" | "update";
  size: number;
  type: string;
  expires: number;
};

function signature(value: string) {
  const secret = process.env.ADMIN_PASSWORD;
  if (!secret) throw new Error("Missing ADMIN_PASSWORD.");
  return createHmac("sha256", secret).update(`artwork-upload:${value}`).digest();
}

export async function prepareArtworkUpload(input: { size: number; type: string; artworkId?: string }) {
  validateImageMetadata(input.size, input.type);
  if (input.artworkId !== undefined && !UUID.test(input.artworkId)) {
    throw new Error("Invalid artwork ID.");
  }
  const extension = IMAGE_TYPES[input.type as keyof typeof IMAGE_TYPES];
  const receipt: UploadReceipt = {
    path: `uploads/${randomUUID()}.${extension}`,
    artworkId: input.artworkId ?? randomUUID(),
    intent: input.artworkId ? "update" : "create",
    size: input.size,
    type: input.type,
    expires: Date.now() + 2 * 60 * 60 * 1000,
  };
  const payload = Buffer.from(JSON.stringify(receipt)).toString("base64url");
  const uploadReceipt = `${payload}.${signature(payload).toString("base64url")}`;
  const { data, error } = await getSupabaseServerClient().storage
    .from(STORAGE_BUCKET).createSignedUploadUrl(receipt.path, { upsert: false });
  if (error) throw new Error(`Unable to start image upload. ${error.message}`);
  return { signedUrl: data.signedUrl, uploadReceipt };
}

export function readUploadReceipt(token: string, artworkId?: string): UploadReceipt {
  if (token.length > 2048) throw new Error("Invalid upload receipt.");
  const [payload, mac, extra] = token.split(".");
  if (!payload || !mac || extra !== undefined) throw new Error("Invalid upload receipt.");
  const supplied = Buffer.from(mac, "base64url");
  const expected = signature(payload);
  if (supplied.length !== expected.length || !timingSafeEqual(supplied, expected)) {
    throw new Error("Invalid upload receipt.");
  }
  const receipt: UploadReceipt = JSON.parse(Buffer.from(payload, "base64url").toString());
  if (receipt.expires < Date.now()) throw new Error("Upload expired. Choose the image again and retry.");
  if (receipt.intent !== (artworkId ? "update" : "create") || (artworkId && receipt.artworkId !== artworkId)) {
    throw new Error("This upload belongs to a different artwork.");
  }
  return receipt;
}

export function getUploadPublicUrl(path: string) {
  return getSupabaseServerClient().storage.from(STORAGE_BUCKET).getPublicUrl(path).data.publicUrl;
}

export async function verifyUploadedImage(receipt: UploadReceipt) {
  // The URL comes from a server-signed path, never a user-supplied URL.
  const publicUrl = getUploadPublicUrl(receipt.path);
  const response = await fetch(publicUrl, {
    headers: { Range: "bytes=0-31" }, cache: "no-store", signal: AbortSignal.timeout(30_000),
  });
  const reader = response.body?.getReader();
  try {
    if (!response.ok || !reader) throw new Error("Image upload is incomplete. Please retry.");
    const size = Number(response.status === 206
      ? response.headers.get("content-range")?.split("/").at(-1)
      : response.headers.get("content-length"));
    const type = response.headers.get("content-type")?.split(";")[0];
    if (size !== receipt.size || type !== receipt.type) {
      throw new Error("Uploaded image does not match the selected file.");
    }
    const header = new Uint8Array(32);
    let length = 0;
    while (length < header.length) {
      const { value, done } = await reader.read();
      if (done) break;
      const chunk = value.subarray(0, header.length - length);
      header.set(chunk, length);
      length += chunk.length;
    }
    if (!matchesImageSignature(header.subarray(0, length), receipt.type)) {
      throw new Error("This file is not a valid supported image.");
    }
    return publicUrl;
  } finally {
    await reader?.cancel();
  }
}
