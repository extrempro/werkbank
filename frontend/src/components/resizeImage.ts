/** Bild vor dem Hochladen verkleinern. Dabei fallen Zusatzangaben wie Aufnahmeort und Gerät weg. */

export interface SmallImage {
  data: Blob;
  width: number;
  height: number;
  /** als data:-Adresse zum Ansehen, blob:-Adressen lässt die Anwendung nicht zu */
  preview: string;
}

const encode = (canvas: HTMLCanvasElement, type: string) =>
  new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, type, 0.85));

const asDataUrl = (blob: Blob) =>
  new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error("Nicht lesbar"));
    reader.readAsDataURL(blob);
  });

/** Durchsichtige Stellen werden weiß, denn JPEG kennt keine Durchsicht. */
function encodeJpeg(canvas: HTMLCanvasElement, context: CanvasRenderingContext2D) {
  context.globalCompositeOperation = "destination-over";
  context.fillStyle = "#fff";
  context.fillRect(0, 0, canvas.width, canvas.height);
  return encode(canvas, "image/jpeg");
}

async function smallImage(canvas: HTMLCanvasElement, data: Blob | null): Promise<SmallImage> {
  if (!data) {
    throw new Error("Nicht umwandelbar");
  }
  return {
    data,
    width: canvas.width,
    height: canvas.height,
    preview: await asDataUrl(data),
  };
}

export async function encodeWebp(
  canvas: HTMLCanvasElement,
  context: CanvasRenderingContext2D,
): Promise<SmallImage> {
  const data = await encode(canvas, "image/webp");
  // Ältere Safari-Versionen schreiben kein WebP
  return smallImage(canvas, data?.type === "image/webp" ? data : await encodeJpeg(canvas, context));
}

/**
 * Längste Seite höchstens `max` Pixel; scheitert, wenn der Browser das Bild nicht lesen kann.
 * Ohne `pngMax` entsteht WebP. Mit `pngMax` nur, was auch Word, PDF und Mailprogramme zeigen:
 * Aus PNG wird wieder PNG (scharfe Schrift in Bildschirmfotos), solange es höchstens so viele
 * Bytes hat, sonst JPEG.
 */
export async function resizeImage(file: File, max: number, pngMax?: number): Promise<SmallImage> {
  const image = await createImageBitmap(file, { imageOrientation: "from-image" });
  const scale = Math.min(1, max / Math.max(image.width, image.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(image.width * scale));
  canvas.height = Math.max(1, Math.round(image.height * scale));
  const context = canvas.getContext("2d");
  if (!context) {
    throw new Error("Kein Zeichenbereich");
  }
  context.drawImage(image, 0, 0, canvas.width, canvas.height);
  image.close();
  if (pngMax === undefined) {
    return encodeWebp(canvas, context);
  }
  let data = file.type === "image/png" ? await encode(canvas, "image/png") : null;
  if (!data || data.size > pngMax) {
    data = await encodeJpeg(canvas, context);
  }
  return smallImage(canvas, data);
}
