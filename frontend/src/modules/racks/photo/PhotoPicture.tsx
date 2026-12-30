import { useEffect, useRef } from "react";
import { paint } from "./image";
import type { Pixels } from "./pixels";

/** Bildpunkte als Bild; Hochkantes bleibt ganz sichtbar */
export function PhotoPicture({ pixels, label }: { pixels: Pixels; label: string }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    if (canvas.current) {
      paint(canvas.current, pixels);
    }
  }, [pixels]);
  return (
    <canvas
      ref={canvas}
      className="photo-picture"
      data-upright={pixels.height > pixels.width || undefined}
      role="img"
      aria-label={label}
    />
  );
}
