import { Icon } from "./Icon";
import { useState, type KeyboardEvent, type ReactNode } from "react";
import { replaceParams } from "../modules/monitoring/fortigate/params";
import { useSearchParam } from "../router";
import { ConfirmButton } from "./ConfirmDialog";
import { DetailSheet } from "./DetailSheet";
import { Field } from "./Field";
import { ReadingModeButton } from "./ReadingMode";

/* Prüfblatt (design.md „Prüfen und entscheiden“): ein Eintrag einer Arbeitsliste als Blatt von
   rechts, mit festem Aufbau: Kopf mit Blättern, was nicht stimmt, Gegenüberstellung, Betroffene,
   „Was du tun kannst“, „Bewusst so lassen“, Verlauf. Die Auswahl steht in der Adresse
   (`?auswahl=`), Zurück und Esc schließen. */

/** Auswahl einer Arbeitsliste in der Adresse, mit Blättern und „weiter zum nächsten“. */
export function useReviewSelection<T>(items: readonly T[], keyOf: (item: T) => string) {
  const key = useSearchParam("auswahl");
  const index = items.findIndex((item) => keyOf(item) === key);
  const current = index >= 0 ? (items[index] ?? null) : null;
  const open = (value: string) => replaceParams({ auswahl: value });
  const close = () => replaceParams({ auswahl: "" });
  const at = (position: number) => {
    const item = items[position];
    return item === undefined ? null : () => open(keyOf(item));
  };
  return {
    key,
    current,
    position: index + 1,
    total: items.length,
    open,
    close,
    prev: index > 0 ? at(index - 1) : null,
    next: index >= 0 && index < items.length - 1 ? at(index + 1) : null,
    /** Nach einer Entscheidung: der Eintrag fällt aus der Liste, weiter mit dem nächsten
        (sonst dem vorigen, sonst schließen). Vor dem Neuladen aufrufen. */
    advance: () => {
      const following = items[index + 1] ?? items[index - 1];
      if (following === undefined) {
        close();
      } else {
        open(keyOf(following));
      }
    },
  };
}

export type ReviewSelection<T> = ReturnType<typeof useReviewSelection<T>>;

export interface ReviewKeep {
  /** Schon bewusst so gelassen */
  accepted: boolean;
  reason: string;
  /** Wer (Name oder `PersonName`) */
  by: ReactNode;
  at: string;
  canEdit: boolean;
  busy: boolean;
  onAccept: (reason: string) => void;
  onReopen: () => void;
  /** Was „so lassen“ bewirkt (Satz im Bestätigungsdialog) */
  effect?: string;
  /** Hinweis am Feld „Grund“ */
  hint?: string;
  /** Weitere Angaben zwischen Grund und Knopf, z. B. wie lange es gilt */
  extra?: ReactNode;
}

export interface ReviewCompare {
  left: { title: string; body: ReactNode };
  right: { title: string; body: ReactNode };
}

export function ReviewSheet({
  label,
  badges,
  title,
  summary,
  position,
  total,
  onPrev,
  onNext,
  onClose,
  compare,
  facts,
  actions,
  keep,
  details,
  history,
  children,
}: {
  /** Name des Dialogs, z. B. „Abweichung: …“ */
  label: string;
  /** Art bzw. Stufe als Kennzeichen */
  badges?: ReactNode;
  title: ReactNode;
  /** Was nicht stimmt, in einem Satz */
  summary?: ReactNode;
  position: number;
  total: number;
  onPrev: (() => void) | null;
  onNext: (() => void) | null;
  onClose: () => void;
  compare?: ReviewCompare;
  /** Betroffene Personen und Objekte (Inhalt einer `dl.facts`) */
  facts?: ReactNode;
  /** „Was du tun kannst“; leer: der Abschnitt fehlt */
  actions?: ReactNode;
  keep?: ReviewKeep;
  /** Angaben zum Eintrag, die man hier ändern kann (Abschnitt „Angaben“) */
  details?: ReactNode;
  history?: ReactNode;
  /** Zusätzlicher Inhalt nach dem Satz, z. B. „Wird geladen …“ */
  children?: ReactNode;
}) {
  // ↑↓ blättern, solange der Fokus nicht in einem Eingabefeld steht
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const target = event.target as HTMLElement;
    if (["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName)) {
      return;
    }
    if (event.key === "ArrowDown" && onNext) {
      event.preventDefault();
      onNext();
    } else if (event.key === "ArrowUp" && onPrev) {
      event.preventDefault();
      onPrev();
    }
  };
  return (
    <DetailSheet label={label} onClose={onClose}>
      <div className="detail-body review" onKeyDown={onKeyDown}>
        <nav className="review-nav" aria-label="Blättern">
          <button
            type="button"
            className="button button-secondary with-icon"
            disabled={!onPrev}
            onClick={() => onPrev?.()}
          >
            <Icon name="pfeil-hoch" small />
            Vorige
          </button>
          {/* Steht der Eintrag nicht in der geladenen Liste (Link, weitere Seite), fehlt „N von M“ */}
          {position > 0 && (
            <span className="small">
              {position} von {total}
            </span>
          )}
          <button
            type="button"
            className="button button-secondary with-icon"
            disabled={!onNext}
            onClick={() => onNext?.()}
          >
            Nächste
            <Icon name="pfeil-runter" small />
          </button>
          <ReadingModeButton className="review-reading" />
        </nav>
        {(badges || keep?.accepted) && (
          <p className="small review-badges">
            {badges}
            {keep?.accepted && <span className="pill pill-neutral">bewusst so gelassen</span>}
          </p>
        )}
        <h2>{title}</h2>
        {summary && <p className="review-summary">{summary}</p>}
        {children}
        {compare && (
          <div className="review-compare">
            <section aria-labelledby="review-left">
              <h3 id="review-left">{compare.left.title}</h3>
              {compare.left.body}
            </section>
            <section aria-labelledby="review-right">
              <h3 id="review-right">{compare.right.title}</h3>
              {compare.right.body}
            </section>
          </div>
        )}
        {facts && <dl className="facts">{facts}</dl>}
        {actions && !keep?.accepted && (
          <section aria-labelledby="review-todo">
            <h3 id="review-todo">Was du tun kannst</h3>
            {actions}
          </section>
        )}
        {keep && <KeepSection keep={keep} />}
        {details && (
          <section aria-labelledby="review-details">
            <h3 id="review-details">Angaben</h3>
            {details}
          </section>
        )}
        {history && (
          <section aria-labelledby="review-history">
            <h3 id="review-history">Verlauf</h3>
            {history}
          </section>
        )}
      </div>
    </DetailSheet>
  );
}

function KeepSection({ keep }: { keep: ReviewKeep }) {
  const [reason, setReason] = useState("");
  if (keep.accepted) {
    return (
      <section aria-labelledby="review-kept">
        <h3 id="review-kept">Bewusst so gelassen</h3>
        <p>
          {keep.reason}
          <span className="fg-sub">
            {keep.by}
            {keep.by && keep.at ? " · " : ""}
            {keep.at}
          </span>
        </p>
        {keep.canEdit && (
          <ConfirmButton
            className="button button-secondary"
            disabled={keep.busy}
            confirm={{
              title: "Wieder als offen führen?",
              text: "Der Eintrag steht dann wieder bei den offenen und in den Aufgaben.",
              action: "Wieder öffnen",
            }}
            onConfirm={keep.onReopen}
          >
            Wieder öffnen
          </ConfirmButton>
        )}
      </section>
    );
  }
  if (!keep.canEdit) {
    return null;
  }
  return (
    <section aria-labelledby="review-keep">
      <h3 id="review-keep">Bewusst so lassen</h3>
      <Field label="Grund" hint={keep.hint ?? "Zum Beispiel: gewollt, mit dem Team abgestimmt."}>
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
      <div className="actions">
        <ConfirmButton
          className="button button-secondary"
          disabled={keep.busy || !reason.trim()}
          confirm={{
            title: "Bewusst so lassen?",
            text:
              keep.effect ??
              "Der Eintrag verschwindet aus den offenen und aus den Aufgaben. Ändert sich an ihm etwas, ist er wieder offen.",
            action: "So lassen",
          }}
          onConfirm={() => keep.onAccept(reason.trim())}
        >
          So lassen
        </ConfirmButton>
      </div>
    </section>
  );
}
