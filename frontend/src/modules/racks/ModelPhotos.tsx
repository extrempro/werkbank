import { useState } from "react";
import { FileDrop } from "../../components/FileDrop";
import { resizeImage } from "../../components/resizeImage";
import { deletePhoto, savePhoto, type Photo, type Photos, type Side } from "./api";

export const SIDES: readonly Side[] = ["vorn", "hinten"];
export const SIDE_NAMES: Record<Side, string> = { vorn: "Vorderseite", hinten: "Rückseite" };
const TYPES = ["image/png", "image/jpeg", "image/webp"];
const FILE_MAX = 20 * 1024 * 1024;
/** Reicht auch für die große Ansicht am Gerät */
const PIXELS_MAX = 1600;
/** Grenze des Servers für das verkleinerte Bild */
const UPLOAD_MAX = 1024 * 1024;

interface NewPhoto {
  name: string;
  data: Blob;
  preview: string;
}
/** Je Seite: neues Foto, „weg“ oder unverändert (fehlt) */
export type PhotoDraft = Partial<Record<Side, NewPhoto | "weg">>;

/** Ändert nur die Seiten, an denen sich etwas tut; `done` nach jeder, damit nichts doppelt läuft */
export async function sendPhotos(model: number, draft: PhotoDraft, done: (side: Side) => void) {
  for (const side of SIDES) {
    const change = draft[side];
    if (!change) {
      continue;
    }
    await (change === "weg" ? deletePhoto(model, side) : savePhoto(model, side, change.data));
    done(side);
  }
}

function PhotoField({
  side,
  saved,
  value,
  onChange,
}: {
  side: Side;
  saved: Photo | null;
  value: NewPhoto | "weg" | undefined;
  onChange: (value: NewPhoto | "weg" | undefined) => void;
}) {
  const [error, setError] = useState<string | null>(null);
  const name = SIDE_NAMES[side];
  const chosen = value === "weg" ? undefined : value;
  const take = async (file: File) => {
    if (!TYPES.includes(file.type)) {
      setError("Das geht nur mit PNG, JPEG oder WebP.");
      return;
    }
    if (file.size > FILE_MAX) {
      setError("Die Datei ist größer als 20 MB.");
      return;
    }
    try {
      const small = await resizeImage(file, PIXELS_MAX);
      if (small.data.size > UPLOAD_MAX) {
        setError("Das Bild ist auch verkleinert noch größer als 1 MB.");
        return;
      }
      setError(null);
      onChange({ name: file.name, ...small });
    } catch {
      setError("Das Bild lässt sich nicht lesen.");
    }
  };
  const shown = chosen?.preview ?? (value === "weg" ? undefined : saved?.url);
  return (
    <div className="model-photo">
      <FileDrop
        label={`${name} (PNG, JPEG oder WebP, bis 20 MB)`}
        accept={TYPES.join(",")}
        file={chosen ? { name: chosen.name, size: chosen.data.size } : null}
        detail="verkleinert"
        error={error}
        onFile={(file) => void take(file)}
        onClear={() => onChange(undefined)}
      />
      {shown && <img className="device-photo" src={shown} alt={`${name}, Vorschau`} />}
      {saved && !value && (
        <div className="actions">
          <button
            type="button"
            className="button button-secondary button-danger"
            onClick={() => onChange("weg")}
          >
            Foto der {name} entfernen
          </button>
        </div>
      )}
      {value === "weg" && (
        <div className="actions">
          <span role="status">Wird beim Speichern entfernt.</span>
          <button type="button" className="button button-ghost" onClick={() => onChange(undefined)}>
            Foto der {name} behalten
          </button>
        </div>
      )}
    </div>
  );
}

/** Freiwillige Fotos im Fenster „Modell“; gespeichert werden sie mit dem Modell */
export function ModelPhotos({
  saved,
  draft,
  onChange,
}: {
  saved: Photos | null;
  draft: PhotoDraft;
  onChange: (side: Side, value: NewPhoto | "weg" | undefined) => void;
}) {
  return (
    <fieldset className="field-wide model-photos">
      <legend className="form-label">Fotos (freiwillig)</legend>
      <p className="form-hint">
        Alle Geräte dieses Modells zeigen sie, am Gerät und im Rack. Nimm am besten eng
        zugeschnittene Produktbilder statt Aufnahmen aus dem Serverraum: Darauf sind oft Schilder,
        Adressen oder Namen zu lesen.
      </p>
      <div className="model-photo-pair">
        {SIDES.map((side) => (
          <PhotoField
            key={side}
            side={side}
            saved={saved?.[side] ?? null}
            value={draft[side]}
            onChange={(value) => onChange(side, value)}
          />
        ))}
      </div>
    </fieldset>
  );
}
