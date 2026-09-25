import { matchesImageSignature, MAX_IMAGE_BYTES, IMAGE_TYPES } from "@/lib/image-upload-policy";
import type { Dictionary } from "@/lib/types";

export async function readAdminResponse<T>(response: Response, fallback: string, t: Dictionary): Promise<T> {
  if (response.status === 413) throw new Error(t.imageTooLarge);
  if (response.status === 401) throw new Error(t.sessionExpired);
  const payload = await response.json().catch(() => null);
  if (!response.ok || !payload || typeof payload !== "object") {
    throw new Error(typeof payload?.error === "string" ? payload.error : fallback);
  }
  return payload as T;
}

export async function uploadArtworkImage(file: File, artworkId: string | undefined, t: Dictionary) {
  if (file.size > MAX_IMAGE_BYTES || file.size === 0) throw new Error(t.imageTooLarge);
  if (!Object.hasOwn(IMAGE_TYPES, file.type)) throw new Error(t.imageFormatError);
  if (!matchesImageSignature(new Uint8Array(await file.slice(0, 32).arrayBuffer()), file.type)) {
    throw new Error(t.imageInvalid);
  }
  await checkImageDecodes(file, t.imageInvalid);
  const response = await fetch("/api/admin/uploads", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ size: file.size, type: file.type, artworkId }),
  });
  const upload = await readAdminResponse<{ signedUrl: string; uploadReceipt: string }>(response, t.saveError, t);
  if (!upload.signedUrl || !upload.uploadReceipt) throw new Error(t.saveError);
  // Only this request carries image bytes, and it goes directly to storage.
  const body = new FormData();
  body.set("cacheControl", "3600");
  body.set("", file);
  const result = await fetch(upload.signedUrl, { method: "PUT", body });
  if (!result.ok) {
    if (result.status === 413) throw new Error(t.storageSizeError);
    const error = await result.json().catch(() => null);
    throw new Error(`${t.imageUploadError}${typeof error?.message === "string" ? ` ${error.message}` : ""}`);
  }
  return upload.uploadReceipt;
}

function checkImageDecodes(file: File, message: string) {
  return new Promise<void>((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const image = new Image();
    const finish = (valid: boolean) => {
      URL.revokeObjectURL(url);
      if (valid) resolve();
      else reject(new Error(message));
    };
    image.onload = () => finish(image.naturalWidth > 0 && image.naturalHeight > 0);
    image.onerror = () => finish(false);
    image.src = url;
  });
}
