import { useCallback, useEffect, useId, useRef, useState, type RefObject } from "react";
import { createPortal } from "react-dom";
import { useConfirm } from "../../../components/ConfirmDialog";
import { FileDrop } from "../../../components/FileDrop";
import { Icon } from "../../../components/Icon";
import { IconButton } from "../../../components/IconButton";
import { useModal } from "../../../components/nav/useModal";
import type { SmallImage } from "../../../components/resizeImage";
import { formName } from "../plugs";
import type { PortRow } from "../PortRows";
import { CornersField } from "./CornersField";
import type { HoleGroup } from "./holes";
import { likeRows, targetsOf } from "./layout";
import { PhotoPicture } from "./PhotoPicture";
import { PhotoPorts } from "./PhotoPorts";
import { blockWith, type Block } from "./search";
import {
  drawingOf,
  imageOf,
  problemText,
  readWork,
  recut,
  savedWork,
  soon,
  TYPES,
  type About,
  type Work,
} from "./work";
import { Loading } from "../../../components/Loading";

const STEPS = ["Foto", "Zuschnitt", "Anschlüsse"];
type Step = 0 | 1 | 2;

interface WorkProps {
  about: About;
  /** Zeilen unter „Anschlüsse“ */
  rows: readonly PortRow[];
  /** Stand vom letzten Mal, solange das Modell offen ist */
  start: Work | null;
  /** gespeichertes Foto mit den Anschlüssen darauf */
  saved: { url: string; groups: readonly HoleGroup[] } | null;
  /** `image` ist null, wenn am gespeicherten Foto nur die Anschlüsse neu sind */
  onDone: (work: Work, image: SmallImage | null) => void;
}

/** Schließen mit Rückfrage, solange etwas verloren ginge, und was Esc gerade bedeutet */
function useClosing({
  box,
  heading,
  changed,
  onClose,
}: {
  box: RefObject<HTMLElement | null>;
  heading: RefObject<HTMLElement | null>;
  changed: boolean;
  onClose: () => void;
}) {
  const [ask, confirmDialog] = useConfirm();
  // Beendet das Einzeichnen im Schritt „Anschlüsse“; null: Es wird nichts eingezeichnet
  const stop = useRef<(() => void) | null>(null);
  const close = () => {
    // Esc schließt zuerst eine offene Erklärung (InfoTip)
    if (box.current?.querySelector(".info-bubble")) {
      return;
    }
    if (!changed) {
      onClose();
      return;
    }
    ask(
      {
        title: "Foto verwerfen?",
        text: "Was du in diesem Fenster geändert hast, geht verloren.",
        action: "Verwerfen",
        danger: true,
      },
      onClose,
    );
  };
  /** Esc beendet zuerst das Einzeichnen, nicht gleich das Fenster */
  const escape = () => (stop.current ? stop.current() : close());
  const onStop = useCallback((end: (() => void) | null) => {
    stop.current = end;
  }, []);
  useModal(box, true, escape, heading);
  return { close, onStop, confirmDialog };
}

/** Das gespeicherte Foto einmal beim Öffnen laden */
function useSavedPhoto(
  first: Pick<WorkProps, "start" | "saved" | "about">,
  onLoad: (result: Work | Error) => void,
) {
  const opening = useRef(first);
  const done = useRef(onLoad);
  useEffect(() => {
    const { start, saved, about } = opening.current;
    if (start || !saved) {
      return;
    }
    let open = true;
    savedWork(saved.url, saved.groups, about)
      .catch((problem: unknown) => (problem instanceof Error ? problem : new Error()))
      .then((result) => open && done.current(result));
    return () => {
      open = false;
    };
  }, []);
}

/** Der Stand des Fotos, der Schritt und alles, was dabei rechnet */
function usePhotoWork({
  about,
  rows,
  start,
  saved,
  heading,
  onDone,
}: WorkProps & { heading: RefObject<HTMLElement | null> }) {
  const [work, setWork] = useState(start);
  const [step, setStep] = useState<Step>(start ? 2 : 0);
  const [busy, setBusy] = useState(!start && saved !== null);
  const [changed, setChanged] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [asked, setAsked] = useState(false);
  // Wer das Fenster schließt, während noch gerechnet wird, will das Ergebnis nicht mehr
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  useSavedPhoto({ start, saved, about }, (next) => {
    setBusy(false);
    if (next instanceof Error) {
      setError(problemText(next));
    } else {
      setWork(next);
      setStep(2);
    }
  });
  const change = (next: Partial<Work>) => {
    setChanged(true);
    setWork((current) => current && { ...current, ...next });
  };
  const go = (next: Step) => {
    setStep(next);
    setError(null);
    // Der gedrückte Knopf kann mit dem Schritt verschwinden
    heading.current?.focus();
  };
  /** Etwas, das kurz rechnet; bis dahin sind die Knöpfe gesperrt */
  const run = async (job: () => Promise<void>) => {
    setError(null);
    setBusy(true);
    await soon();
    await job().catch((problem: unknown) => setError(problemText(problem)));
    setBusy(false);
  };
  const split = (blocks: readonly Block[]) => likeRows(blocks, rows, about.side).map(blockWith);
  const take = (file: File) =>
    void run(async () => {
      const next = await readWork(file, about);
      setWork({ ...next, blocks: split(next.blocks) });
      setChanged(true);
      go(next.sure ? 2 : 1);
    });
  const toPorts = () =>
    void run(async () => {
      if (work) {
        const next = recut(work, about);
        setWork(next === work ? work : { ...next, blocks: split(next.blocks) });
        go(2);
      }
      return Promise.resolve();
    });
  const finish = () => {
    if (!work) {
      return;
    }
    if (work.blocks.some((block) => block.check)) {
      setAsked(true);
      return;
    }
    void run(async () => {
      const image = work.file === null ? null : await imageOf(work);
      if (alive.current) {
        onDone(work, image);
      }
    });
  };
  return { work, step, busy, changed, error, asked, change, go, take, toPorts, finish };
}

/** Eigenes Fenster für ein Foto des Modells: wählen, zuschneiden, Anschlüsse zeigen. Erst
 * „Übernehmen“ ändert etwas am Modell. */
export function PhotoWindow({
  title,
  about,
  rows,
  start,
  saved,
  onClose,
  onDone,
}: WorkProps & {
  /** „Vorderseite“ oder „Rückseite“ */
  title: string;
  onClose: () => void;
}) {
  const box = useRef<HTMLDivElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const titleId = useId();
  const { work, step, busy, changed, error, asked, change, go, take, toPorts, finish } =
    usePhotoWork({ about, rows, start, saved, heading, onDone });
  const { close, onStop, confirmDialog } = useClosing({ box, heading, changed, onClose });
  /** Zu den Anschlüssen nie mit einem alten Zuschnitt; einen unsicheren vorher zeigen */
  const open = (next: Step) =>
    next < 2 ? go(next) : step === 0 && work?.sure === false ? go(1) : toPorts();
  /** Das gespeicherte Foto ist schon zugeschnitten */
  const canCrop = work !== null && work.file !== null;
  return (
    <>
      {createPortal(
        <div className="form-dialog-backdrop">
          <div
            ref={box}
            className="form-dialog form-dialog-wide photo-window"
            role="dialog"
            aria-modal="true"
            aria-labelledby={titleId}
          >
            <div className="form-dialog-head">
              <h2 id={titleId} ref={heading} tabIndex={-1}>
                {title} {about.name && <small>{about.name}</small>}
              </h2>
              <ol className="photo-steps" aria-label="Schritte">
                {STEPS.map((text, index) => (
                  <li key={text}>
                    <button
                      type="button"
                      aria-current={index === step ? "step" : undefined}
                      disabled={busy || !work || (index === 1 && !canCrop)}
                      onClick={() => open(index as Step)}
                    >
                      <span className="photo-step-number" aria-hidden="true">
                        {work && index < step ? <Icon name="haken" small /> : index + 1}
                      </span>
                      {text}
                    </button>
                  </li>
                ))}
              </ol>
              <IconButton
                icon="schliessen"
                label="Fotofenster schließen"
                title="Fotofenster schließen (Esc)"
                onClick={close}
              />
            </div>
            <div className="form-dialog-body">
              {step === 0 && <ChooseStep work={work} busy={busy} error={error} onFile={take} />}
              {step === 1 && work && <CropStep work={work} onChange={change} />}
              {step === 2 && work && (
                <PhotoPorts
                  front={work.front}
                  units={work.units}
                  blocks={work.blocks}
                  look={work.look}
                  canDraw={work.file !== null}
                  drawing={() => drawingOf(work)}
                  asked={asked}
                  onStop={onStop}
                  onLook={(look) => change({ look })}
                  onChange={(blocks) => change({ blocks })}
                />
              )}
            </div>
            <div className="form-dialog-foot">
              {step === 2 && work && (
                <div className="photo-outcome" role="status">
                  <Outcome blocks={work.blocks} rows={rows} about={about} asked={asked} />
                </div>
              )}
              {step === 2 && error && (
                <p role="alert" className="hint-box hint-bad form-dialog-error">
                  {error}
                </p>
              )}
              <div className="actions">
                {step === 2 && (
                  <button
                    type="button"
                    className="button button-primary"
                    disabled={busy}
                    onClick={finish}
                  >
                    Übernehmen
                  </button>
                )}
                {step === 1 && (
                  <button
                    type="button"
                    className="button button-primary"
                    disabled={busy}
                    onClick={toPorts}
                  >
                    Weiter
                  </button>
                )}
                {step === 0 && work && (
                  <button
                    type="button"
                    className="button button-primary"
                    disabled={busy}
                    onClick={() => open(2)}
                  >
                    Weiter
                  </button>
                )}
                {step === 0 ? (
                  <button type="button" className="button button-secondary" onClick={close}>
                    Abbrechen
                  </button>
                ) : (
                  <button
                    type="button"
                    className="button button-secondary"
                    disabled={busy}
                    onClick={() => go(step === 2 && canCrop ? 1 : 0)}
                  >
                    Zurück
                  </button>
                )}
              </div>
            </div>
          </div>
        </div>,
        document.body,
      )}
      {confirmDialog}
    </>
  );
}

function ChooseStep({
  work,
  busy,
  error,
  onFile,
}: {
  work: Work | null;
  busy: boolean;
  error: string | null;
  onFile: (file: File) => void;
}) {
  return (
    <>
      <FileDrop
        label={`${work ? "Anderes Foto" : "Foto"} wählen (PNG, JPEG oder WebP, bis 20 MB)`}
        accept={TYPES.join(",")}
        disabled={busy}
        error={error}
        onFile={onFile}
      />
      <p className="form-hint">
        Die Werkbank schneidet das Gerät aus und sucht die Anschlüsse. Am besten klappt es mit einem
        Produktbild des Herstellers. Aufnahmen aus dem Serverraum nimm besser nicht, darauf sind oft
        Schilder, Adressen oder Namen zu lesen.
      </p>
      {busy && <Loading text="Bild wird vorbereitet …" />}
      {work && (
        <figure className="photo-current">
          <figcaption>Bisher: {work.file ?? "das gespeicherte Foto"}</figcaption>
          <PhotoPicture pixels={work.front} label="Bisheriges Foto" />
        </figure>
      )}
    </>
  );
}

function CropStep({ work, onChange }: { work: Work; onChange: (next: Partial<Work>) => void }) {
  return (
    <>
      <div>
        <h3>
          {work.whole
            ? "Das ganze Bild wird genommen"
            : "Sitzen die vier Ecken auf den Ecken des Geräts?"}
        </h3>
        <p className={work.sure || work.whole ? "form-hint" : "hint-box hint-warn"}>
          {work.whole
            ? "Das passt für Fotos, auf denen nur das Gerät zu sehen ist."
            : work.sure
              ? "Das Gerät ist erkannt. Du kannst weitergehen oder eine Ecke ziehen."
              : "Das Gerät ist nicht sicher erkannt. Zieh die Ecken zurecht, darunter siehst du das Ergebnis."}
        </p>
      </div>
      {work.whole ? (
        <PhotoPicture pixels={work.pixels} label="Ganzes Bild" />
      ) : (
        <CornersField
          pixels={work.pixels}
          corners={work.corners}
          units={work.units}
          onChange={(corners) => onChange({ corners })}
        />
      )}
      {work.blocks.length > 0 && (
        <p className="form-hint">
          Änderst du den Ausschnitt, sucht die Werkbank die Anschlüsse danach neu.
        </p>
      )}
      <div className="actions">
        {work.found && !work.whole && work.corners !== work.found && (
          <button
            type="button"
            className="button button-ghost"
            onClick={() => onChange({ corners: work.found! })}
          >
            Wieder wie erkannt
          </button>
        )}
        <button
          type="button"
          className="button button-ghost"
          onClick={() => onChange({ whole: !work.whole })}
        >
          {work.whole ? "Doch zuschneiden" : "Ganzes Bild nehmen"}
        </button>
      </div>
    </>
  );
}

/** Was „Übernehmen“ an den Zeilen unter „Anschlüsse“ tut */
function Outcome({
  blocks,
  rows,
  about,
  asked,
}: {
  blocks: readonly Block[];
  rows: readonly PortRow[];
  about: About;
  asked: boolean;
}) {
  if (asked && blocks.some((block) => block.check)) {
    return <strong>Sag zuerst bei „Bitte prüfen“, was es für Anschlüsse sind.</strong>;
  }
  if (blocks.length === 0) {
    return "Das Foto wird ohne Anschlüsse übernommen.";
  }
  const targets = targetsOf(blocks, rows, about.side);
  const texts = blocks.map((block, index) => {
    const count = block.holes.length;
    const row = targets[index];
    const now = !row
      ? "neu"
      : Number(row.count) === count
        ? "schon da"
        : `bisher ${row.count || 0}`;
    return `${count}-mal ${formName(block)} (${now})`;
  });
  return (
    <>
      <strong>Trägt am Modell ein:</strong> {texts.join(", ")}
    </>
  );
}
