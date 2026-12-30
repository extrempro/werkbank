import { IconButton } from "./IconButton";
import { Link } from "./Link";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";

/**
 * Rückmeldung nach einer Aktion, immer im sichtbaren Bereich (docs/design.md › Rückmeldungen):
 * unten mittig, auf dem Handy über der Leiste unten, und immer über unten haftenden Leisten
 * der Seite (BOTTOM_BARS).
 *
 * - kind "status": Erfolg, verschwindet nach einigen Sekunden von selbst (Pause, solange die
 *   Maus darauf steht oder der Fokus darin ist).
 * - kind "alert": Fehler, bleibt bis zum Schließen oder bis eine neue Meldung kommt.
 *
 * Die Seite behält ihren Zustand (message); onClose setzt ihn zurück.
 */
export interface FeedbackMessage {
  kind: "status" | "alert";
  text: string;
  /** Ein Knopf in der Meldung, z. B. „Rückgängig“; geht dasselbe auch anders, nie der einzige Weg */
  action?: { label: string; onClick: () => void };
  /** Dazu ein Weg zu dem, worum es geht, z. B. „Gerät öffnen“; beide stehen dann unter dem Text */
  link?: { label: string; to: string };
}

export const FEEDBACK_SECONDS = 6;
/** Mit Knopf bleibt mehr Zeit, ihn zu erreichen. */
export const FEEDBACK_ACTION_SECONDS = 12;

/**
 * Leisten, die unten am Bildschirm haften (Antwortleiste der Tickets, Knöpfe einer Maske,
 * Auswahlleiste, Tabellenleiste der Doku). Die Meldung rückt darüber, damit sie keine Knöpfe
 * verdeckt: Sonst stünde die Maus beim Klick auf den Knopf auf der Meldung, die dann pausiert
 * und stehen bleibt. Neue haftende Leisten bekommen `data-leiste-unten`.
 */
export const BOTTOM_BARS =
  ".ticket-composer, .form-actions, .selection-bar, .doku-table-bar, [data-leiste-unten]";

/** Abstand der Meldung vom unteren Rand, damit sie über allen unten haftenden Leisten steht. */
export function liftAboveBars(): number {
  const height = window.innerHeight;
  let top = height;
  for (const bar of document.querySelectorAll<HTMLElement>(BOTTOM_BARS)) {
    const box = bar.getBoundingClientRect();
    // Nur Leisten, die gerade am unteren Rand stehen und sichtbar sind; ein Fenster in der Mitte
    // endet höher, die Meldung (mit Abstand rund 90 px hoch) läge sonst auf seinen Knöpfen
    const reach = bar.dataset.leisteUnten === "fenster" ? 90 : 24;
    if (box.height > 0 && box.bottom >= height - reach && box.top < height) {
      top = Math.min(top, box.top);
    }
  }
  return top < height ? Math.ceil(height - top) + 8 : 0;
}

let region: HTMLElement | null = null;

/** Ein gemeinsamer Bereich für alle Meldungen, damit sie sich stapeln statt überlappen. */
function feedbackRegion(): HTMLElement {
  if (region && document.body.contains(region)) {
    return region;
  }
  region = document.createElement("div");
  region.className = "feedback-region";
  document.body.appendChild(region);
  return region;
}

export function Feedback({
  message,
  onClose,
}: {
  message: FeedbackMessage | null;
  onClose: () => void;
}) {
  const [paused, setPaused] = useState(false);
  const close = useRef(onClose);
  useEffect(() => {
    close.current = onClose;
  });

  const kind = message?.kind;
  const text = message?.text;
  const seconds = message?.action || message?.link ? FEEDBACK_ACTION_SECONDS : FEEDBACK_SECONDS;
  // Am Inhalt festgemacht, nicht am Objekt: Seiten bauen die Meldung oft bei jedem Rendern neu
  useEffect(() => {
    if (kind !== "status" || paused) {
      return;
    }
    const timer = window.setTimeout(() => close.current(), seconds * 1000);
    return () => window.clearTimeout(timer);
  }, [kind, text, paused, seconds]);

  // Über unten haftenden Leisten stehen; neu messen, solange die Meldung zu sehen ist
  const shown = Boolean(message);
  useEffect(() => {
    if (!shown) {
      return;
    }
    const target = feedbackRegion();
    let frame = 0;
    const place = () => {
      frame = 0;
      const lift = liftAboveBars();
      target.style.bottom = lift > 0 ? `${lift}px` : "";
    };
    const schedule = () => {
      if (!frame) frame = window.requestAnimationFrame(place);
    };
    place();
    window.addEventListener("scroll", schedule, { passive: true });
    window.addEventListener("resize", schedule);
    // Öffnet sich nach der Meldung noch ein Blatt mit fester Knopfleiste, rückt sie darüber
    const watcher = new MutationObserver(schedule);
    watcher.observe(document.body, { childList: true, subtree: true });
    return () => {
      watcher.disconnect();
      if (frame) window.cancelAnimationFrame(frame);
      window.removeEventListener("scroll", schedule);
      window.removeEventListener("resize", schedule);
      target.style.bottom = "";
    };
  }, [shown]);

  if (!message || typeof document === "undefined") {
    return null;
  }
  const bad = message.kind === "alert";
  const action = message.action && (
    <button
      type="button"
      className="button button-secondary feedback-action"
      onClick={message.action.onClick}
    >
      {message.action.label}
    </button>
  );
  return createPortal(
    <div
      role={message.kind}
      className={bad ? "feedback feedback-bad" : "feedback"}
      onMouseEnter={() => setPaused(true)}
      onMouseLeave={() => setPaused(false)}
      onFocus={() => setPaused(true)}
      onBlur={() => setPaused(false)}
    >
      <span className="feedback-icon" aria-hidden="true">
        {bad ? "!" : "✓"}
      </span>
      <span className="feedback-text">{message.text}</span>
      {message.link ? (
        <span className="actions feedback-both">
          {action}
          <Link to={message.link.to} className="button button-secondary">
            {message.link.label}
          </Link>
        </span>
      ) : (
        action
      )}
      <IconButton
        icon="schliessen"
        variant="plain"
        className="feedback-close"
        label="Meldung schließen"
        onClick={() => close.current()}
      />
    </div>,
    feedbackRegion(),
  );
}
