import { useRef, useState } from "react";
import { ApiError } from "../../api";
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
const PIXELS_MIN = 20;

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
    if (change === "weg") {
      await deletePhoto(model, side).catch((problem: unknown) => {
        // Schon von jemand anderem entfernt: genau das war gewollt
        if (!(problem instanceof ApiError && problem.status === 404)) {
          throw problem;
        }
      });
    } else {
      await savePhoto(model, side, change.data);
    }
    done(side);
  }
}

function PhotoField({
  side,
  saved,
  value,
  onChange,
  onBusy,
}: {
  side: Side;
  saved: Photo | null;
  value: NewPhoto | "weg" | undefined;
  onChange: (value: NewPhoto | "weg" | undefined) => void;
  /** Solange ein Bild verkleinert wird, darf das Fenster nicht speichern */
  onBusy: (busy: boolean) => void;
}) {
  const [error, setError] = useState<string | null>(null);
  const [working, setWorking] = useState(false);
  // Zählt jede Wahl: Nur das Ergebnis der letzten gilt, auch wenn eine frühere länger braucht
  const turn = useRef(0);
  const name = SIDE_NAMES[side];
  const chosen = value === "weg" ? undefined : value;
  const settle = (problem: string | null) => {
    turn.current += 1;
    setError(problem);
    setWorking(false);
    onBusy(false);
  };
  const set = (next: NewPhoto | "weg" | undefined) => {
    settle(null);
    onChange(next);
  };
  const take = async (file: File) => {
    if (!TYPES.includes(file.type)) {
      settle("Das geht nur mit PNG, JPEG oder WebP.");
      return;
    }
    if (file.size > FILE_MAX) {
      settle("Die Datei ist größer als 20 MB.");
      return;
    }
    settle(null);
    const mine = turn.current;
    setWorking(true);
    onBusy(true);
    const small = await resizeImage(file, PIXELS_MAX).catch(() => null);
    if (turn.current !== mine) {
      return;
    }
    if (!small) {
      settle("Das Bild lässt sich nicht lesen.");
    } else if (small.data.size > UPLOAD_MAX) {
      settle("Das Bild ist auch verkleinert noch größer als 1 MB.");
    } else if (Math.min(small.width, small.height) < PIXELS_MIN) {
      settle("Das Bild ist zu klein oder zu schmal.");
    } else {
      set({ name: file.name, data: small.data, preview: small.preview });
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
        onClear={() => set(undefined)}
      />
      <p role="status" className="small model-photo-status">
        {working && "Bild wird verkleinert …"}
        {value === "weg" && "Wird beim Speichern entfernt."}
      </p>
      {shown && <img className="device-photo" src={shown} alt={`${name}, Vorschau`} />}
      {/* Ein Knopf für beide Richtungen, damit der Fokus auf ihm bleibt */}
      {saved && !chosen && (
        <div className="actions">
          <button
            type="button"
            className={
              value === "weg" ? "button button-ghost" : "button button-secondary button-danger"
            }
            onClick={() => set(value === "weg" ? undefined : "weg")}
          >
            Foto der {name} {value === "weg" ? "behalten" : "entfernen"}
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
  onBusy,
}: {
  saved: Photos | null;
  draft: PhotoDraft;
  onBusy: (side: Side, busy: boolean) => void;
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
            onBusy={(busy) => onBusy(side, busy)}
          />
        ))}
      </div>
    </fieldset>
  );
}
