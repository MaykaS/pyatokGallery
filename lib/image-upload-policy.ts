export const MAX_IMAGE_BYTES = 50 * 1024 * 1024;
export const IMAGE_TYPES = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
  "image/gif": "gif",
  "image/avif": "avif",
} as const;
export const IMAGE_ACCEPT = Object.keys(IMAGE_TYPES).join(",");

export function validateImageMetadata(size: number, type: string) {
  if (!Number.isSafeInteger(size) || size <= 0 || size > MAX_IMAGE_BYTES) {
    throw new Error("Choose an image smaller than 50 MB.");
  }
  if (!Object.hasOwn(IMAGE_TYPES, type)) {
    throw new Error("Use JPG, PNG, WebP, GIF, or AVIF. Export HEIC/TIFF photos as JPG first.");
  }
}

// Check file signatures as well as the MIME type supplied by the browser.
export function matchesImageSignature(bytes: Uint8Array, type: string) {
  const text = (start: number, end: number) =>
    String.fromCharCode(...bytes.subarray(start, end));
  switch (type) {
    case "image/jpeg":
      return bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
    case "image/png":
      return [137, 80, 78, 71, 13, 10, 26, 10].every((value, index) => bytes[index] === value);
    case "image/webp":
      return text(0, 4) === "RIFF" && text(8, 12) === "WEBP";
    case "image/gif":
      return ["GIF87a", "GIF89a"].includes(text(0, 6));
    case "image/avif":
      return text(4, 8) === "ftyp" && ["avif", "avis"].includes(text(8, 12));
    default:
      return false;
  }
}
