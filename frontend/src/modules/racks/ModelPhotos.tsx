import { ApiError } from "../../api";
import { deletePhoto, photoKey, saveLayout, savePhoto, type Photos, type Side } from "./api";
import type { HoleGroup } from "./photo/holes";
import { layoutOf, type Layouts } from "./photo/layout";
import { PhotoField } from "./photo/PhotoField";
import type { PortRow } from "./PortRows";

export const SIDES: readonly Side[] = ["vorn", "hinten"];
export const SIDE_NAMES: Record<Side, string> = { vorn: "Vorderseite", hinten: "Rückseite" };

export interface NewPhoto {
  name: string;
  data: Blob;
  preview: string;
}
/** Je Seite: neues Foto, „weg“ oder unverändert (fehlt) */
export type PhotoDraft = Partial<Record<Side, NewPhoto | "weg">>;

async function removePhoto(model: number, side: Side) {
  await deletePhoto(model, side).catch((problem: unknown) => {
    // Schon von jemand anderem entfernt: genau das war gewollt
    if (!(problem instanceof ApiError && problem.status === 404)) {
      throw problem;
    }
  });
}

/** Ändert nur die Seiten, an denen sich etwas tut; `done` nach jedem Foto, damit nichts doppelt
 * läuft. Die Lage der Anschlüsse kommt danach: Ein neues Foto fängt ohne an. */
export async function sendPhotos(
  model: number,
  {
    draft,
    saved,
    layouts,
    rows,
  }: {
    draft: PhotoDraft;
    saved: Photos | null;
    layouts: Layouts;
    rows: readonly PortRow[];
  },
  done: (side: Side) => void,
) {
  for (const side of SIDES) {
    const change = draft[side];
    const old = saved?.[side];
    if (change === "weg") {
      await removePhoto(model, side);
    } else if (change || old) {
      const photo = change ? await savePhoto(model, side, change.data) : photoKey(old!);
      const layout = layoutOf(layouts[side], rows, side);
      // Auch unverändert: Art oder Steckerform der Zeile kann neu sein, und die gehört dazu
      if (layout.length > 0 || (!change && old!.layout.length > 0)) {
        await saveLayout(model, side, photo, layout);
      }
    }
    // Erst jetzt: Scheitert die Lage, kommt beim nächsten Versuch auch das Foto noch einmal
    if (change) {
      done(side);
    }
  }
}

/** Freiwillige Fotos im Fenster „Modell“; gespeichert werden sie mit dem Modell */
export function ModelPhotos({
  units,
  name,
  deviceKind,
  rows,
  saved,
  draft,
  layouts,
  onChange,
  onLayout,
  onRows,
  onBusy,
}: {
  units: number;
  name: string;
  deviceKind: string;
  /** Zeilen unter „Anschlüsse“ */
  rows: readonly PortRow[];
  saved: Photos | null;
  draft: PhotoDraft;
  layouts: Layouts;
  /** undefined: wieder die gespeicherten */
  onLayout: (side: Side, groups: HoleGroup[] | undefined) => void;
  onRows: (rows: PortRow[]) => void;
  onBusy: (side: Side, busy: boolean) => void;
  onChange: (side: Side, value: NewPhoto | "weg" | undefined) => void;
}) {
  return (
    <fieldset className="field-wide model-photos">
      <legend className="form-label">Fotos (freiwillig)</legend>
      <p className="form-hint">
        Alle Geräte dieses Modells zeigen sie, am Gerät und im Rack. Ein Produktbild des Herstellers
        reicht: Die Werkbank sucht das Gerät darin, schneidet es zu und zieht es gerade. Aufnahmen
        aus dem Serverraum nimm besser nicht, darauf sind oft Schilder, Adressen oder Namen zu
        lesen.
      </p>
      <div className="model-photo-list">
        {SIDES.map((side) => (
          <PhotoField
            key={side}
            side={side}
            units={units}
            name={name}
            deviceKind={deviceKind}
            rows={rows}
            groups={layouts[side]}
            onGroups={(groups) => onLayout(side, groups)}
            onRows={onRows}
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
