import { useRef, useState } from "react";
import { FileDrop } from "../../../components/FileDrop";
import { Icon } from "../../../components/Icon";
import { FixedChoice } from "../../../components/ListChoice";
import type { SmallImage } from "../../../components/resizeImage";
import { SIDE_NAMES, type NewPhoto } from "../ModelPhotos";
import type { Photo, Side } from "../api";
import type { PortRow } from "../PortRows";
import { CornersField } from "./CornersField";
import { drawFront } from "./drawFront";
import { findFront } from "./front";
import { findPorts, type HoleGroup } from "./holes";
import { cut, encodePixels, isFront, readPixels, shrink, startCorners } from "./image";
import { PhotoPorts } from "./PhotoPorts";
import { PIXELS_MAX, wholeOf, type Corners, type Pixels } from "./pixels";

const TYPES = ["image/png", "image/jpeg", "image/webp"];
const FILE_MAX = 20 * 1024 * 1024;
/** Grenze des Servers für das fertige Bild */
const UPLOAD_MAX = 1024 * 1024;
const PIXELS_MIN = 20;
/** Nur bei diesen Arten von selbst suchen: Gitter und Laufwerke sehen Anschlüssen zu ähnlich */
const WITH_PORTS = ["switch", "router", "firewall", "patchfeld"];

type Look = "foto" | "zeichnung";
/** Was gewählt ist; daraus entsteht das Bild */
interface Choice {
  corners: Corners;
  /** ganzes Bild statt der Front */
  whole: boolean;
  look: Look;
  units: number;
  /** steht auf der Zeichnung */
  name: string;
}
interface Work extends Choice {
  file: File;
  pixels: Pixels;
  /** erkannte Ecken; null: nichts gefunden */
  found: Corners | null;
  sure: boolean;
  /** zugeschnitten, als Bildpunkte und als Bild */
  front: Pixels;
  photo: SmallImage;
}

class Unfit extends Error {}

/** Fertiges Bild prüfen, bevor es zum Server geht */
function checked(image: SmallImage): SmallImage {
  if (image.data.size > UPLOAD_MAX) {
    throw new Unfit("Das Bild ist auch verkleinert noch größer als 1 MB.");
  }
  if (Math.min(image.width, image.height) < PIXELS_MIN) {
    throw new Unfit("Das Bild ist zu klein oder zu schmal.");
  }
  return image;
}

/** Das gelesene Foto mit der ersten Wahl: Front suchen, sonst einen Rahmen zum Ziehen anbieten */
function firstLook(pixels: Pixels, units: number, name: string) {
  // Hochkant: eine senkrechte Leiste. Sie hat keine Front über die Rackbreite
  const upright = pixels.height > pixels.width * 1.5;
  const tight = isFront(pixels, units);
  const found = tight || upright ? null : findFront(pixels, units);
  const corners = tight ? wholeOf(pixels) : (found?.corners ?? startCorners(pixels, units));
  return {
    pixels,
    corners,
    found: tight ? corners : (found?.corners ?? null),
    sure: tight || upright || (found?.sure ?? false),
    whole: upright,
    look: "foto" as const,
    units,
    name,
  };
}

/** Zugeschnittenes Foto, Anschlüsse darauf und das Bild zum Speichern */
async function imagesOf(
  next: Choice & { pixels: Pixels },
  deviceKind: string,
  known?: readonly HoleGroup[],
) {
  const front = next.whole
    ? shrink(next.pixels, PIXELS_MAX)
    : cut(next.pixels, next.corners, next.units);
  const search = !next.whole && WITH_PORTS.includes(deviceKind);
  const found = known ? [...known] : search ? findPorts(front, next.units) : [];
  const photo = checked(await encodePixels(front));
  const image =
    next.look === "zeichnung"
      ? checked(await encodePixels(drawFront(front, found, next.name, next.units)))
      : photo;
  return { front, found, photo, image };
}

/** `job` liefert, was am Ende zu setzen ist. Nur das Ergebnis des letzten gilt, auch wenn ein
 * früherer länger braucht. */
type Job = () => Promise<() => void>;
function useLatest(onBusy: (busy: boolean) => void) {
  const [error, setError] = useState<string | null>(null);
  const [working, setWorking] = useState(false);
  const turn = useRef(0);
  const pause = useRef(0);
  const stop = (problem: string | null) => {
    turn.current += 1;
    window.clearTimeout(pause.current);
    setError(problem);
    setWorking(false);
    onBusy(false);
  };
  const start = (job: Job, wait: number, begin: () => void) => {
    stop(null);
    const mine = turn.current;
    begin();
    onBusy(true);
    pause.current = window.setTimeout(() => {
      job().then(
        (finish) => {
          if (turn.current === mine) {
            finish();
            stop(null);
          }
        },
        (problem: unknown) => {
          if (turn.current === mine) {
            stop(problem instanceof Unfit ? problem.message : "Das Bild lässt sich nicht lesen.");
          }
        },
      );
    }, wait);
  };
  return {
    error,
    working,
    stop,
    // Ohne Wartezeit, aber erst nach dem Zeichnen der Meldung: Das Rechnen hält die Seite an
    run: (job: Job) => start(job, 0, () => setWorking(true)),
    /** Wenn eine Weile nichts Neues kommt, ohne Meldung */
    runSoon: (job: Job) => start(job, 300, () => undefined),
  };
}

/** Ein Foto des Modells: wählen, zuschneiden, zeichnen, Anschlüsse zuordnen */
export function PhotoField({
  side,
  units,
  name: modelName,
  deviceKind,
  rows,
  groups,
  saved,
  value,
  onChange,
  onGroups,
  onRows,
  onBusy,
}: {
  side: Side;
  units: number;
  name: string;
  deviceKind: string;
  rows: readonly PortRow[];
  /** Anschlüsse auf dem Bild, das gerade zu sehen ist */
  groups: readonly HoleGroup[];
  saved: Photo | null;
  value: NewPhoto | "weg" | undefined;
  onChange: (value: NewPhoto | "weg" | undefined) => void;
  /** undefined: wieder die gespeicherten */
  onGroups: (groups: HoleGroup[] | undefined) => void;
  onRows: (rows: PortRow[]) => void;
  /** Solange ein Bild entsteht, darf das Fenster nicht speichern */
  onBusy: (busy: boolean) => void;
}) {
  const [work, setWork] = useState<Work | null>(null);
  const [editing, setEditing] = useState(false);
  const { error, working, stop, run, runSoon } = useLatest(onBusy);
  const name = SIDE_NAMES[side];
  const chosen = value === "weg" ? undefined : value;

  /** Bild nach der Wahl erzeugen. Ohne `known` werden die Anschlüsse neu gesucht. */
  const make = async (next: Omit<Work, "front" | "photo">, known?: readonly HoleGroup[]) => {
    const { front, found, photo, image } = await imagesOf(next, deviceKind, known);
    return () => {
      setWork({ ...next, front, photo });
      onGroups(found);
      onChange({ name: next.file.name, data: image.data, preview: image.preview });
    };
  };
  const take = (file: File) => {
    if (!TYPES.includes(file.type)) {
      stop("Das geht nur mit PNG, JPEG oder WebP.");
      return;
    }
    if (file.size > FILE_MAX) {
      stop("Die Datei ist größer als 20 MB.");
      return;
    }
    run(async () => {
      const first = firstLook(await readPixels(file), units, modelName);
      const finish = await make({ ...first, file });
      return () => {
        finish();
        setEditing(!first.sure);
      };
    });
  };
  const redo = (change: Partial<Choice>, known?: readonly HoleGroup[]) => {
    if (work) {
      run(() => make({ ...work, ...change }, known));
    }
  };
  /** Beim Ziehen folgt das Bild erst, wenn die Ecke kurz ruht */
  const drag = (corners: Corners) => {
    if (!work) {
      return;
    }
    setWork({ ...work, corners });
    runSoon(() => make({ ...work, corners }));
  };
  const reset = (next: NewPhoto | "weg" | undefined) => {
    stop(null);
    setWork(null);
    setEditing(false);
    onGroups(undefined);
    onChange(next);
  };

  const cropping = editing && work !== null && chosen !== undefined && !work.whole;
  const shown = chosen?.preview ?? (value === "weg" ? undefined : saved?.url);
  const outdated =
    work !== null &&
    chosen !== undefined &&
    ((!work.whole && work.units !== units) ||
      (work.look === "zeichnung" && work.name !== modelName));
  return (
    <div className="model-photo">
      <FileDrop
        label={`${name} (PNG, JPEG oder WebP, bis 20 MB)`}
        accept={TYPES.join(",")}
        file={chosen ? { name: chosen.name, size: chosen.data.size } : null}
        detail={work?.whole ? "ganzes Bild" : "zugeschnitten"}
        error={error}
        onFile={take}
        onClear={() => reset(undefined)}
      />
      <p role="status" className="small model-photo-status">
        {working && "Bild wird vorbereitet …"}
        {!working && value === "weg" && "Wird beim Speichern entfernt."}
      </p>
      {cropping && (
        <>
          {!work.sure && (
            <p className="hint-box hint-warn">
              {work.found
                ? "Das Foto ist schräg aufgenommen oder das Gerät nicht sicher erkannt. Prüf die vier Ecken und zieh sie bei Bedarf zurecht."
                : "Das Gerät ist nicht erkannt. Zieh die vier Ecken auf die Ecken des Geräts."}
            </p>
          )}
          <CornersField
            pixels={work.pixels}
            corners={work.corners}
            units={work.units}
            onChange={drag}
          />
        </>
      )}
      {shown && !cropping && <img className="photo-front" src={shown} alt={`${name}, Vorschau`} />}
      {outdated && !working && (
        <div className="hint-box" role="status">
          <p>Größe oder Name des Modells haben sich seit dem Zuschneiden geändert.</p>
          <button
            type="button"
            className="button button-secondary"
            onClick={() =>
              redo({ units, name: modelName }, work.units === units ? groups : undefined)
            }
          >
            Bild anpassen
          </button>
        </div>
      )}
      {work && chosen && (
        <CropActions
          whole={work.whole}
          editing={cropping}
          canReset={work.found !== null}
          onEdit={() => {
            setEditing(true);
            if (work.whole) {
              redo({ whole: false });
            }
          }}
          onDone={() => {
            setWork({ ...work, sure: true });
            setEditing(false);
          }}
          onReset={() => drag(work.found!)}
          onWhole={() => {
            setEditing(false);
            redo({ whole: true, look: "foto" });
          }}
        />
      )}
      {work && chosen && !cropping && !work.whole && (
        <LookChoice
          look={work.look}
          withPorts={WITH_PORTS.includes(deviceKind)}
          onChange={(look) => redo({ look, name: modelName }, groups)}
        />
      )}
      {shown && !cropping && (
        <PhotoPorts
          image={(chosen && work?.photo.preview) || shown}
          side={side}
          deviceKind={deviceKind}
          groups={groups}
          rows={rows}
          onRows={onRows}
          onChange={(next) => {
            onGroups(next);
            // Die Zeichnung besteht aus den Anschlüssen
            if (work?.look === "zeichnung" && chosen) {
              redo({}, next);
            }
          }}
        />
      )}
      {work && chosen && !cropping && groups.length === 0 && !WITH_PORTS.includes(deviceKind) && (
        <div className="actions">
          <button
            type="button"
            className="button button-ghost"
            onClick={() => onGroups(findPorts(work.front, work.units))}
          >
            Anschlüsse im Foto suchen
          </button>
        </div>
      )}
      {/* Ein Knopf für beide Richtungen, damit der Fokus auf ihm bleibt */}
      {saved && !chosen && (
        <div className="actions">
          <button
            type="button"
            className={
              value === "weg" ? "button button-ghost" : "button button-secondary button-danger"
            }
            onClick={() => reset(value === "weg" ? undefined : "weg")}
          >
            Foto der {name} {value === "weg" ? "behalten" : "entfernen"}
          </button>
        </div>
      )}
    </div>
  );
}

function CropActions({
  whole,
  editing,
  canReset,
  onEdit,
  onDone,
  onReset,
  onWhole,
}: {
  whole: boolean;
  editing: boolean;
  /** Es gibt erkannte Ecken */
  canReset: boolean;
  onEdit: () => void;
  onDone: () => void;
  onReset: () => void;
  onWhole: () => void;
}) {
  return (
    <>
      {!whole && !editing && (
        <p className="photo-done">
          <Icon name="haken" small /> Zugeschnitten und gerade gezogen.
        </p>
      )}
      <div className="actions">
        {editing ? (
          <>
            <button type="button" className="button button-secondary" onClick={onDone}>
              Ecken übernehmen
            </button>
            {canReset && (
              <button type="button" className="button button-ghost" onClick={onReset}>
                Wieder wie erkannt
              </button>
            )}
          </>
        ) : (
          <button type="button" className="button button-secondary" onClick={onEdit}>
            {whole ? "Doch zuschneiden" : "Ecken anpassen"}
          </button>
        )}
        {!whole && (
          <button type="button" className="button button-ghost" onClick={onWhole}>
            Ganzes Bild nehmen
          </button>
        )}
      </div>
    </>
  );
}

function LookChoice({
  look,
  withPorts,
  onChange,
}: {
  look: Look;
  withPorts: boolean;
  onChange: (look: Look) => void;
}) {
  return (
    <FixedChoice<Look>
      label="Darstellung"
      value={look}
      hint={
        look === "zeichnung"
          ? "Entsteht aus dem Foto. Lämpchen und Kontakte sind nur Zierde."
          : withPorts
            ? "Das zugeschnittene Foto. „Gezeichnet“ ist bei Geräten mit vielen Anschlüssen oft besser zu lesen."
            : "Das zugeschnittene Foto. Daran ist ein Gerät dieser Art meist besser zu erkennen als gezeichnet."
      }
      options={[
        { value: "foto", label: "Foto" },
        { value: "zeichnung", label: "Gezeichnet" },
      ]}
      onChange={onChange}
    />
  );
}
