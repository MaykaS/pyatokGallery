// Rotate at the original resolution. PNG avoids repeated JPEG quality loss.
export async function rotateImage(source: File | string, degrees: number, errorMessage: string): Promise<File> {
  if (![90, 180, 270].includes(degrees)) throw new Error(errorMessage);
  let blob: Blob = source instanceof File ? source : new Blob();
  if (typeof source === "string") {
    const response = await fetch(source, { signal: AbortSignal.timeout(60_000) });
    if (!response.ok) throw new Error(errorMessage);
    blob = await response.blob();
  }
  const url = URL.createObjectURL(blob);
  const image = new Image();
  try {
    await new Promise<void>((resolve, reject) => {
      image.onload = () => resolve();
      image.onerror = () => reject(new Error(errorMessage));
      image.src = url;
    });
    const canvas = document.createElement("canvas");
    const swap = degrees === 90 || degrees === 270;
    canvas.width = swap ? image.naturalHeight : image.naturalWidth;
    canvas.height = swap ? image.naturalWidth : image.naturalHeight;
    const context = canvas.getContext("2d");
    if (!context || !canvas.width || !canvas.height) throw new Error(errorMessage);
    try {
      context.translate(canvas.width / 2, canvas.height / 2);
      context.rotate(degrees * Math.PI / 180);
      context.drawImage(image, -image.naturalWidth / 2, -image.naturalHeight / 2);
      const result = await new Promise<Blob>((resolve, reject) => {
        canvas.toBlob((value) => value ? resolve(value) : reject(new Error(errorMessage)), "image/png");
      });
      return new File([result], "rotated-artwork.png", { type: "image/png" });
    } finally {
      canvas.width = 0;
      canvas.height = 0;
    }
  } catch {
    throw new Error(errorMessage);
  } finally {
    URL.revokeObjectURL(url);
  }
}
