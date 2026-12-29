import { useState, type ReactNode } from "react";
import { replaceParams } from "../modules/monitoring/fortigate/params";
import { setLeaveGuard, useSearchParam } from "../router";
import { ConfirmButton, useConfirm } from "./ConfirmDialog";
import { DetailSheet, pageWithArrows, SheetPager } from "./DetailSheet";
import { Field } from "./Field";
import { useLeaveGuard } from "./LeaveGuard";
import { ReadingModeButton } from "./ReadingMode";

/* Prüfblatt (design.md „Prüfen und entscheiden“) für Listen, in denen man vor allem liest; wo man
   etwas wählt oder einträgt, `ReviewDialog` (Fenster). Ein Eintrag als Blatt von rechts, mit
   festem Aufbau: Kopf mit Blättern, was nicht stimmt, Gegenüberstellung, Betroffene,
   „Was du tun kannst“, „Bewusst so lassen“, Verlauf. Die Auswahl steht in der Adresse
   (`?auswahl=`), Zurück und Esc schließen. */

/** Auswahl einer Arbeitsliste in der Adresse, mit Blättern und „weiter zum nächsten“. `param`: wo
    `?auswahl=` auf der Seite schon etwas anderes meint. */
export function useReviewSelection<T>(
  items: readonly T[],
  keyOf: (item: T) => string,
  param = "auswahl",
) {
  const key = useSearchParam(param);
  const index = items.findIndex((item) => keyOf(item) === key);
  const current = index >= 0 ? (items[index] ?? null) : null;
  const open = (value: string) => replaceParams({ [param]: value });
  const close = () => replaceParams({ [param]: "" });
  const at = (position: number) => {
    const item = items[position];
    return item === undefined ? null : () => open(keyOf(item));
  };
  const leave = (gone: (item: T) => boolean) => {
    // Die Eingaben sind gerade gespeichert, der Wächter soll nicht mehr fragen
    setLeaveGuard(null);
    const before = items.slice(0, Math.max(index, 0)).filter((item) => !gone(item));
    const following = items.slice(index + 1).find((item) => !gone(item)) ?? before.at(-1);
    if (following === undefined) {
      close();
    } else {
      open(keyOf(following));
    }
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
    advance: () => leave(() => false),
    /** Wie `advance`, überspringt aber, was mit derselben Entscheidung ebenfalls wegfällt */
    advancePast: leave,
  };
}

export type ReviewSelection<T> = ReturnType<typeof useReviewSelection<T>>;

export interface ReviewKeep {
  /** Schon bewusst so gelassen */
  accepted: boolean;
  /** Was entschieden ist, wenn es nicht „Bewusst so gelassen“ heißt */
  title?: string;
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
  /** Lässt sich hier nicht wieder öffnen: im Fenster vorher fragen */
  final?: boolean;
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
  dirty = false,
  compare,
  decide,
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
  /** Ungespeicherte Eingaben: vor Schließen, Blättern und Verlassen der Seite fragen */
  dirty?: boolean;
  compare?: ReviewCompare;
  /** Entscheidung oder ihr Ergebnis, vor den Angaben */
  decide?: { title: string; body: ReactNode };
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
  const [ask, discardDialog] = useConfirm();
  const leaveDialog = useLeaveGuard(dirty);
  const guarded = (action: () => void) => () =>
    dirty
      ? ask(
          {
            title: "Eingaben verwerfen?",
            text: "Deine Eingaben sind noch nicht gespeichert und gehen verloren.",
            action: "Verwerfen",
            danger: true,
          },
          () => {
            setLeaveGuard(null);
            action();
          },
        )
      : action();
  const prev = onPrev && guarded(onPrev);
  const next = onNext && guarded(onNext);
  const sheet = (
    <DetailSheet label={label} onClose={guarded(onClose)}>
      <div
        className="detail-body review"
        onKeyDown={(event) => pageWithArrows(event, { onPrev: prev, onNext: next })}
      >
        <nav className="review-nav" aria-label="Blättern">
          <SheetPager position={position} total={total} onPrev={prev} onNext={next} />
          <ReadingModeButton className="review-reading" />
        </nav>
        {(badges || keep?.accepted) && (
          <p className="small review-badges">
            {badges}
            {keep?.accepted && (
              <span className="pill pill-neutral">{keep.title ?? "bewusst so gelassen"}</span>
            )}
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
        {decide && (
          <section aria-labelledby="review-decide">
            <h3 id="review-decide">{decide.title}</h3>
            {decide.body}
          </section>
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
  return (
    <>
      {sheet}
      {discardDialog}
      {leaveDialog}
    </>
  );
}

function KeepSection({ keep }: { keep: ReviewKeep }) {
  const [reason, setReason] = useState("");
  if (keep.accepted) {
    return <KeptSection keep={keep} />;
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

/** „Bewusst so gelassen“: Grund, wer und wann, dazu „Wieder öffnen“. */
export function KeptSection({ keep }: { keep: ReviewKeep }) {
  return (
    <section aria-labelledby="review-kept">
      <h3 id="review-kept">{keep.title ?? "Bewusst so gelassen"}</h3>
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
