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

/** Längste Seite höchstens `max` Pixel; scheitert, wenn der Browser das Bild nicht lesen kann. */
export async function resizeImage(file: File, max: number): Promise<SmallImage> {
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
  let data = await encode(canvas, "image/webp");
  if (data?.type !== "image/webp") {
    // Ältere Safari-Versionen schreiben kein WebP; JPEG kennt keine Durchsicht, daher weißer Grund
    context.globalCompositeOperation = "destination-over";
    context.fillStyle = "#fff";
    context.fillRect(0, 0, canvas.width, canvas.height);
    data = await encode(canvas, "image/jpeg");
  }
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
