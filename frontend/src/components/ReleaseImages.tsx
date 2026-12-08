import { useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { ReleaseImage } from "../release-notes";
import { Icon } from "./Icon";
import { useModal } from "./nav/useModal";

// Bilder der Neuigkeiten: WebP in src/assets/neuigkeiten, mit dem Update ausgeliefert
const FILES = import.meta.glob<string>("../assets/neuigkeiten/*.webp", {
  query: "?url",
  import: "default",
  eager: true,
});

export function releaseImageUrl(file: string): string | undefined {
  return FILES[`../assets/neuigkeiten/${file}`];
}

/** Bilder zu einem Abschnitt der Neuigkeiten, z. B. Vorher und Nachher; Klick zeigt sie groß. */
export function ReleaseImages({ images }: { images: readonly ReleaseImage[] }) {
  const [open, setOpen] = useState<ReleaseImage | null>(null);
  const shown = images.filter((image) => releaseImageUrl(image.file));
  if (shown.length === 0) {
    return null;
  }
  return (
    <div className={shown.length > 1 ? "news-images news-images-pair" : "news-images"}>
      {shown.map((image) => (
        <figure key={image.file} className="news-image">
          <button
            type="button"
            className="news-image-open"
            onClick={() => setOpen(image)}
            aria-label={`${image.label ? `${image.label}: ` : ""}${image.alt} (groß anzeigen)`}
          >
            <img src={releaseImageUrl(image.file)} alt="" loading="lazy" decoding="async" />
          </button>
          {(image.label || image.caption) && (
            <figcaption>
              {image.label && <strong>{image.label}</strong>}
              {image.label && image.caption && " · "}
              {image.caption}
            </figcaption>
          )}
        </figure>
      ))}
      {open && <ImageZoom image={open} onClose={() => setOpen(null)} />}
    </div>
  );
}

function ImageZoom({ image, onClose }: { image: ReleaseImage; onClose: () => void }) {
  const box = useRef<HTMLDivElement>(null);
  const close = useRef<HTMLButtonElement>(null);
  useModal(box, true, onClose, close);
  const title = `${image.label ? `${image.label}: ` : ""}${image.alt}`;
  return createPortal(
    <div
      ref={box}
      className="image-zoom"
      role="dialog"
      aria-modal="true"
      aria-label={title}
      onClick={(event) => {
        if (event.target === event.currentTarget) {
          onClose();
        }
      }}
    >
      <div className="image-zoom-head">
        <p>{title}</p>
        <button
          ref={close}
          type="button"
          className="image-zoom-close"
          onClick={onClose}
          aria-label="Schließen"
        >
          <Icon name="schliessen" />
        </button>
      </div>
      <div className="image-zoom-stage">
        <img src={releaseImageUrl(image.file)} alt={image.alt} />
      </div>
    </div>,
    document.body,
  );
}
