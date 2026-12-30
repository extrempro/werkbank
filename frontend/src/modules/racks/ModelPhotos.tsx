import { useRef, useState } from "react";
import { ApiError } from "../../api";
import { Icon } from "../../components/Icon";
import { deletePhoto, photoKey, saveLayout, savePhoto, type Photos, type Side } from "./api";
import type { SmallImage } from "../../components/resizeImage";
import type { HoleGroup } from "./photo/holes";
import { blockWith } from "./photo/search";
import { allEntered, enterGroups, followed, kindKey, layoutOf, type Layouts } from "./photo/layout";
import { PhotoWindow } from "./photo/PhotoWindow";
import { imageOf, isOutdated, problemText, refitted, type About, type Work } from "./photo/work";
import { formName } from "./plugs";
import { PortDrawing } from "./PortForms";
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

/** Freiwillige Fotos im Fenster „Modell“, je Seite eine Karte; bearbeitet werden sie in einem
 * eigenen Fenster, gespeichert mit dem Modell. */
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
  /** Solange ein Bild entsteht, darf das Fenster nicht speichern */
  onBusy: (side: Side, busy: boolean) => void;
  onChange: (side: Side, value: NewPhoto | "weg" | undefined) => void;
}) {
  const [open, setOpen] = useState<Side | null>(null);
  // Bild und Zuschnitt vom letzten Mal, damit sich beides weiter ändern lässt
  const [works, setWorks] = useState<Partial<Record<Side, Work>>>({});
  const savedPhoto = (side: Side) => (draft[side] === undefined ? saved?.[side] : null) ?? null;
  const about = (side: Side): About => ({ side, units, name, deviceKind });
  const take = (side: Side, work: Work, image: SmallImage | null) => {
    const next = enterGroups(work.blocks, rows, side, deviceKind);
    setWorks((current) => ({
      ...current,
      [side]: work.file === null ? undefined : { ...work, blocks: next.groups.map(blockWith) },
    }));
    if (image) {
      onChange(side, { name: work.file!, data: image.data, preview: image.preview });
    }
    onRows(next.rows);
    onLayout(side, next.groups);
    setOpen(null);
  };
  /** `value` undefined: zurück zum gespeicherten */
  const reset = (side: Side, value: "weg" | undefined) => {
    setWorks((current) => ({ ...current, [side]: undefined }));
    onLayout(side, undefined);
    onChange(side, value);
  };
  /** Größe oder Name haben sich geändert: dasselbe Bild noch einmal erzeugen */
  const refit = async (side: Side, work: Work) => {
    const next = refitted(work, units, name);
    onBusy(side, true);
    const image = await imageOf(next).finally(() => onBusy(side, false));
    setWorks((current) => ({ ...current, [side]: next }));
    onChange(side, { name: next.file!, data: image.data, preview: image.preview });
  };
  const chosen = open && savedPhoto(open);
  const start = open && works[open];
  return (
    <fieldset className="field-wide model-photos">
      <legend className="form-label">Fotos (freiwillig)</legend>
      <p className="form-hint">
        Alle Geräte dieses Modells zeigen sie, am Gerät und im Rack. Am besten nimmst du ein
        Produktbild des Herstellers.
      </p>
      <div className="model-photo-list">
        {SIDES.map((side) => {
          const work = works[side];
          return (
            <PhotoCard
              key={side}
              side={side}
              value={draft[side]}
              savedUrl={saved?.[side]?.url ?? null}
              groups={followed(layouts[side], rows)}
              fits={allEntered(layouts[side], rows, side)}
              onOpen={() => setOpen(side)}
              onReset={(value) => reset(side, value)}
              onRefit={work && isOutdated(work, units, name) ? () => refit(side, work) : undefined}
            />
          );
        })}
      </div>
      {open && (
        <PhotoWindow
          key={open}
          title={SIDE_NAMES[open]}
          about={about(open)}
          rows={rows}
          start={start ? { ...start, blocks: followed(start.blocks, rows) } : null}
          saved={chosen && { url: chosen.url, groups: followed(layouts[open], rows) }}
          onClose={() => setOpen(null)}
          onDone={(work, image) => take(open, work, image)}
        />
      )}
    </fieldset>
  );
}

/** Eine Seite des Modells: Bild, was darauf eingezeichnet ist, und der Weg ins Fotofenster */
function PhotoCard({
  side,
  value,
  savedUrl,
  groups,
  fits,
  onOpen,
  onReset,
  onRefit,
}: {
  side: Side;
  value: PhotoDraft[Side];
  savedUrl: string | null;
  groups: readonly HoleGroup[];
  /** Passen die Anschlüsse auf dem Bild noch zu den Zeilen? */
  fits: boolean;
  onOpen: () => void;
  onReset: (value: "weg" | undefined) => void;
  /** fehlt, solange das Bild zu Größe und Name passt */
  onRefit?: () => Promise<void>;
}) {
  const edit = useRef<HTMLButtonElement>(null);
  const [error, setError] = useState<string | null>(null);
  const title = SIDE_NAMES[side];
  const gone = value === "weg";
  const url = gone ? null : (value?.preview ?? savedUrl);
  const remove = () => {
    onReset(savedUrl && !gone ? "weg" : undefined);
    if (!savedUrl) {
      // Der Knopf verschwindet mit dem Foto
      edit.current?.focus();
    }
  };
  return (
    <section className="model-photo" aria-labelledby={`foto-${side}`}>
      <h4 id={`foto-${side}`}>{title}</h4>
      {url ? (
        <img className="photo-front" src={url} alt={`${title}, Vorschau`} />
      ) : (
        <p className="model-photo-empty">
          <Icon name="bild" /> {gone ? "Wird beim Speichern entfernt." : "Noch kein Foto"}
        </p>
      )}
      {url && (
        <ul className="model-photo-ports" aria-label="Anschlüsse im Bild">
          {groups.map((group, index) => (
            <li key={index}>
              <PortDrawing art={kindKey(group)} />
              {group.holes.length}-mal {formName(group)}
            </li>
          ))}
          {groups.length === 0 && <li>Keine Anschlüsse im Bild</li>}
        </ul>
      )}
      {url && !fits && (
        <p className="hint-box hint-warn" role="status">
          Bild und Zeilen unter „Anschlüsse“ passen nicht mehr zusammen. Öffne das Foto und klick
          auf „Übernehmen“, sonst fehlen diese Anschlüsse im Bild.
        </p>
      )}
      {url && onRefit && (
        <div className="hint-box" role="status">
          <p>Größe oder Name des Modells haben sich seit dem Zuschneiden geändert.</p>
          <button
            type="button"
            className="button button-secondary"
            onClick={() => {
              setError(null);
              onRefit().catch((problem: unknown) => setError(problemText(problem)));
            }}
          >
            Bild anpassen
          </button>
        </div>
      )}
      {error && (
        <p role="alert" className="field-error">
          {error}
        </p>
      )}
      <div className="actions">
        <button
          ref={edit}
          type="button"
          className="button button-secondary"
          aria-describedby={`foto-${side}`}
          onClick={onOpen}
        >
          {url ? "Foto und Anschlüsse bearbeiten" : "Foto hinzufügen"}
        </button>
        {/* Ein Knopf für beide Richtungen, damit der Fokus auf ihm bleibt */}
        {(url || gone) && (
          <button type="button" className="button button-ghost" onClick={remove}>
            Foto der {title} {gone ? "behalten" : "entfernen"}
          </button>
        )}
      </div>
    </section>
  );
}
