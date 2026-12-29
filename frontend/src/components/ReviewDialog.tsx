import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useId,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import { setLeaveGuard } from "../router";
import { ConfirmButton, useConfirm } from "./ConfirmDialog";
import { pageWithArrows, SheetPager } from "./DetailSheet";
import { ChoiceCards, Field } from "./Field";
import { IconButton } from "./IconButton";
import { useLeaveGuard } from "./LeaveGuard";
import { useModal } from "./nav/useModal";
import { KeptSection, type ReviewCompare, type ReviewKeep } from "./ReviewSheet";

/* Entscheiden im Fenster (design.md „Prüfen und entscheiden“): ein Eintrag einer Arbeitsliste, an
   dem man etwas wählt oder einträgt. Links steht, was nicht stimmt, rechts „Was soll gelten?“,
   die Knöpfe stehen fest unten. Reine Leselisten nutzen weiter `ReviewSheet` (Blatt von rechts).
   Die Auswahl steht wie dort in der Adresse (`useReviewSelection`). */

interface Window {
  foot: HTMLElement | null;
  /** Eingaben sind gespeichert: beim Schließen nicht mehr fragen */
  saved: () => void;
}

const WindowContext = createContext<Window>({ foot: null, saved: () => undefined });

/** Knöpfe einer Entscheidung in der festen Leiste unten im Fenster, die Hauptaktion zuerst. */
export function WindowActions({ children }: { children: ReactNode }) {
  const { foot } = useContext(WindowContext);
  return foot ? createPortal(children, foot) : null;
}

/** Aufrufen, wenn eine Eingabe gespeichert ist und das Fenster offen bleibt (z. B. eine Notiz). */
export function useWindowSaved(): () => void {
  return useContext(WindowContext).saved;
}

export interface ReviewChoice {
  value: string;
  label: string;
  /** Was die Wahl bedeutet, auf der Karte */
  hint?: string;
  /** Felder und Folgen dieser Möglichkeit; ihre Knöpfe stehen in `WindowActions` */
  body: ReactNode;
}

const KEEP = "so-lassen";

export function ReviewDialog({
  label,
  badges,
  title,
  summary,
  position,
  total,
  onPrev,
  onNext,
  onClose,
  busy = false,
  dirty: exact,
  compare,
  facts,
  question = "Was soll gelten?",
  choices = [],
  decide,
  keep,
  history,
  children,
}: {
  /** Name des Fensters, z. B. „Abweichung: …“ */
  label: string;
  badges?: ReactNode;
  title: ReactNode;
  /** Was nicht stimmt, in einem Satz */
  summary?: ReactNode;
  position: number;
  total: number;
  onPrev: (() => void) | null;
  onNext: (() => void) | null;
  onClose: () => void;
  /** Speichern läuft: Das Fenster bleibt offen. */
  busy?: boolean;
  /** Genau verglichen, ob etwas geändert ist; ohne Angabe zählt jede Eingabe in ein Feld */
  dirty?: boolean;
  compare?: ReviewCompare;
  /** Betroffene Personen und Objekte (Inhalt einer `dl.facts`) */
  facts?: ReactNode;
  /** Überschrift über der Entscheidung */
  question?: string;
  /** Möglichkeiten zur Wahl; „Bewusst so lassen“ kommt mit `keep` von selbst dazu */
  choices?: readonly ReviewChoice[];
  /** Eigene Maske statt der Karten, ihre Knöpfe in `WindowActions` */
  decide?: ReactNode;
  keep?: ReviewKeep;
  history?: ReactNode;
  /** Zusätzlicher Inhalt nach dem Satz, z. B. „Wird geladen …“ */
  children?: ReactNode;
}) {
  const box = useRef<HTMLDivElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const id = useId();
  const [foot, setFoot] = useState<HTMLElement | null>(null);
  const [choice, setChoice] = useState<string | null>(null);
  const [touched, setTouched] = useState(false);
  const dirty = exact ?? touched;
  const saved = useCallback(() => setTouched(false), []);
  const [ask, confirmDialog] = useConfirm();
  const leaveDialog = useLeaveGuard(dirty);

  /** Mit Eingaben erst fragen, dann schließen oder blättern */
  const leave = useCallback(
    (go: () => void) => {
      // Esc schließt zuerst eine offene Erklärung (InfoTip), nicht gleich das Fenster
      if (busy || box.current?.querySelector(".info-bubble")) {
        return;
      }
      if (!dirty) {
        go();
        return;
      }
      ask(
        {
          title: "Eingaben verwerfen?",
          text: "Deine Eingaben sind noch nicht gespeichert und gehen verloren.",
          action: "Verwerfen",
          danger: true,
        },
        () => {
          setLeaveGuard(null);
          setTouched(false);
          go();
        },
      );
    },
    [ask, busy, dirty],
  );
  const close = useCallback(() => leave(onClose), [leave, onClose]);
  useModal(box, true, close, heading);
  const prev = onPrev && (() => leave(onPrev));
  const next = onNext && (() => leave(onNext));

  const offerKeep = keep !== undefined && !keep.accepted && keep.canEdit;
  const options: ReviewChoice[] = offerKeep
    ? [
        ...choices,
        {
          value: KEEP,
          label: "Bewusst so lassen",
          hint: "Die Ausnahme ist gewollt, du nennst den Grund.",
          body: <KeepForm keep={keep} />,
        },
      ]
    : [...choices];
  const chosen = options.find((option) => option.value === choice);
  // Am Handy stehen die Felder der Wahl sonst unter dem sichtbaren Bereich
  const body = useRef<HTMLElement>(null);
  useEffect(() => {
    if (choice !== null) {
      body.current?.scrollIntoView?.({ block: "nearest" });
    }
  }, [choice]);
  const deciding = decide !== undefined || options.length > 0;
  const side = deciding || keep?.accepted;

  return (
    <WindowContext.Provider value={{ foot, saved }}>
      {createPortal(
        <div
          className="form-dialog-backdrop"
          onMouseDown={(event) => event.target === event.currentTarget && close()}
        >
          <div
            ref={box}
            className={side ? "form-dialog review-window" : "form-dialog review-window-read"}
            role="dialog"
            aria-modal="true"
            aria-label={label}
            onKeyDown={(event) => pageWithArrows(event, { onPrev: prev, onNext: next })}
          >
            <div className="form-dialog-head">
              <div>
                {(badges || keep?.accepted) && (
                  <p className="small review-badges">
                    {badges}
                    {keep?.accepted && (
                      <span className="pill pill-neutral">
                        {keep.title ?? "bewusst so gelassen"}
                      </span>
                    )}
                  </p>
                )}
                <h2 ref={heading} tabIndex={-1}>
                  {title}
                </h2>
              </div>
              <div className="review-window-tools">
                <nav className="review-window-paging" aria-label="Blättern">
                  <SheetPager position={position} total={total} onPrev={prev} onNext={next} />
                </nav>
                <IconButton
                  icon="schliessen"
                  label="Fenster schließen"
                  title="Fenster schließen (Esc)"
                  onClick={close}
                />
              </div>
            </div>
            <div
              className="form-dialog-body review-window-body"
              // Felder melden jede Eingabe; die Wahl einer Karte allein ist noch keine
              onChange={(event) => {
                const target = event.target as HTMLElement;
                if (!(target instanceof HTMLInputElement && target.type === "radio")) {
                  setTouched(true);
                }
              }}
            >
              <div className="review-window-main">
                {summary && <div className="review-summary">{summary}</div>}
                {children}
                {compare && (
                  <div className="review-compare">
                    {[compare.left, compare.right].map((part, index) => (
                      <section key={index} aria-labelledby={`${id}-seite-${index}`}>
                        <h3 id={`${id}-seite-${index}`}>{part.title}</h3>
                        {part.body}
                      </section>
                    ))}
                  </div>
                )}
                {facts && <dl className="facts">{facts}</dl>}
                {history && (
                  <section aria-labelledby={`${id}-verlauf`}>
                    <h3 id={`${id}-verlauf`}>Verlauf</h3>
                    {history}
                  </section>
                )}
              </div>
              {side && (
                <div className="review-window-side">
                  {deciding && (
                    <section aria-labelledby={`${id}-frage`}>
                      <h3 id={`${id}-frage`}>{question}</h3>
                      {decide}
                      {options.length > 0 && (
                        <ChoiceCards<string>
                          legend={<span className="visually-hidden">{question}</span>}
                          value={choice}
                          options={options}
                          onChange={(value) => {
                            setChoice(value);
                            // Die Felder der vorigen Wahl sind damit weg
                            setTouched(false);
                          }}
                        />
                      )}
                    </section>
                  )}
                  {chosen && (
                    <section
                      key={chosen.value}
                      ref={body}
                      className="review-window-choice"
                      aria-label={chosen.label}
                    >
                      {chosen.body}
                    </section>
                  )}
                  {keep?.accepted && <KeptSection keep={keep} />}
                </div>
              )}
            </div>
            {deciding && (
              <div className="form-dialog-foot" data-leiste-unten="fenster">
                {options.length > 0 && !chosen && !decide && (
                  <div className="form-dialog-summary">Wähl zuerst, was gelten soll.</div>
                )}
                <div className="actions">
                  <div ref={setFoot} className="review-window-slot" />
                  <button
                    type="button"
                    className="button button-secondary"
                    disabled={busy}
                    onClick={close}
                  >
                    Schließen
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>,
        document.body,
      )}
      {confirmDialog}
      {leaveDialog}
    </WindowContext.Provider>
  );
}

function KeepForm({ keep }: { keep: ReviewKeep }) {
  const [reason, setReason] = useState("");
  const ready = !keep.busy && reason.trim() !== "";
  const button = { className: "button button-primary", disabled: !ready };
  return (
    <div className="settings-form">
      <Field
        label="Grund"
        required
        hint={keep.hint ?? "Zum Beispiel: gewollt, mit dem Team abgestimmt."}
      >
        {(control) => (
          <input
            {...control}
            type="text"
            maxLength={300}
            value={reason}
            onChange={(event) => setReason(event.target.value)}
          />
        )}
      </Field>
      {keep.extra}
      <p className="form-effect">
        {keep.effect ??
          "Der Eintrag verschwindet aus den offenen und aus den Aufgaben. Ändert sich an ihm etwas, ist er wieder offen."}
      </p>
      <WindowActions>
        {keep.final ? (
          <ConfirmButton
            {...button}
            confirm={{
              title: "Bewusst so lassen?",
              text: keep.effect ?? "Das lässt sich hier nicht wieder öffnen.",
              action: "So lassen",
            }}
            onConfirm={() => keep.onAccept(reason.trim())}
          >
            So lassen
          </ConfirmButton>
        ) : (
          <button type="button" {...button} onClick={() => keep.onAccept(reason.trim())}>
            So lassen
          </button>
        )}
      </WindowActions>
    </div>
  );
}
