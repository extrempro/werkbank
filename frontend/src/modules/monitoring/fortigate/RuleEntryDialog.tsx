import { useState } from "react";
import { errorText, formatDateTime } from "../../../api";
import type { FeedbackMessage } from "../../../components/Feedback";
import { ChoiceCards, Field } from "../../../components/Field";
import { Link } from "../../../components/Link";
import { PersonName } from "../../../components/PersonName";
import { ReviewDialog, useWindowSaved, WindowActions } from "../../../components/ReviewDialog";
import type { ReviewSelection } from "../../../components/ReviewSheet";
import { ScriptBlock } from "../../../components/ScriptBlock";
import { today } from "../../inventory/api";
import {
  assignRuleEntry,
  keepRuleEntry,
  reopenRuleEntry,
  type KeepMonths,
  type RuleEntry,
  type RulePerson,
} from "./rulesApi";

export const MONTHS: { value: "6" | "12" | "0"; label: string; hint?: string }[] = [
  { value: "6", label: "6 Monate" },
  { value: "12", label: "12 Monate" },
  { value: "0", label: "unbegrenzt", hint: "bis sich die Policy ändert" },
];

export function dayText(value: string): string {
  return value.slice(0, 10).split("-").reverse().join(".");
}

const WHY: Record<RuleEntry["why"], string> = {
  review: "Das Review ist fällig.",
  geaendert: "Die Policy ist neu oder wurde geändert.",
  altbestand: "Die Policy ist seit dem Start unverändert (Altbestand).",
};

export function StatusPill({ entry }: { entry: RuleEntry }) {
  return entry.status === "jetzt" ? (
    <span className="pill pill-todo">Jetzt zu erledigen</span>
  ) : entry.status === "altbestand" ? (
    <span className="pill pill-neutral">Altbestand</span>
  ) : null;
}

/** Ein Eintrag im Fenster: Ist und Soll, Vorschlag, Zuständig und Frist, „Bewusst so lassen“. */
export function RuleEntryDialog({
  entry,
  review,
  people,
  canEdit,
  onDone,
  onMessage,
}: {
  entry: RuleEntry;
  review: ReviewSelection<RuleEntry>;
  people: RulePerson[];
  canEdit: boolean;
  /** `next`: Eintrag ist entschieden, weiter mit dem nächsten */
  onDone: (text: string, next: boolean) => void;
  onMessage: (message: FeedbackMessage) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [months, setMonths] = useState<"6" | "12" | "0">("12");
  const run = (
    action: () => Promise<unknown>,
    text: string,
    fail: string,
    next: boolean,
    saved?: () => void,
  ) => {
    setBusy(true);
    action()
      .then(
        () => {
          saved?.();
          onDone(text, next);
        },
        (caught: unknown) => onMessage({ kind: "alert", text: errorText(caught, fail) }),
      )
      .finally(() => setBusy(false));
  };
  const kept = entry.kept;
  return (
    <ReviewDialog
      label={`Offene Punkte: ${entry.title}`}
      badges={
        <>
          <StatusPill entry={entry} />
          <span>{entry.device}</span>
        </>
      }
      title={entry.title}
      summary={`${entry.issues.length === 1 ? "Eine Vorgabe passt" : `${entry.issues.length} Punkte passen`} nicht. ${WHY[entry.why]}`}
      position={review.position}
      total={review.total}
      onPrev={review.prev}
      onNext={review.next}
      onClose={review.close}
      busy={busy}
      facts={
        <>
          <div>
            <dt>Gerät</dt>
            <dd>
              <Link to={entry.link}>
                {entry.device}
                {entry.policy_id !== null && ` · Policy ${entry.policy_id}`}
              </Link>
            </dd>
          </div>
          {entry.group && (
            <div>
              <dt>Gruppe</dt>
              <dd>{entry.group}</dd>
            </div>
          )}
          <div>
            <dt>Offen seit</dt>
            <dd>{entry.since ? formatDateTime(entry.since) : "–"}</dd>
          </div>
          {!kept && (
            <div>
              <dt>Zuständig</dt>
              <dd>
                {entry.owner ? (
                  <PersonName oid={entry.owner.oid} name={entry.owner.name} />
                ) : (
                  "niemand"
                )}
                {entry.due_on && ` · bis ${dayText(entry.due_on)}`}
              </dd>
            </div>
          )}
        </>
      }
      choices={
        canEdit && !kept
          ? [
              {
                value: "beheben",
                label: "Am Gerät beheben",
                hint: "Du legst fest, wer sich bis wann kümmert.",
                body: (
                  <AssignForm
                    entry={entry}
                    people={people}
                    busy={busy}
                    onSave={(owner, due, saved) =>
                      run(
                        () => assignRuleEntry(entry.key, owner, due),
                        "Zuständigkeit und Frist sind gespeichert.",
                        "Das ließ sich nicht speichern.",
                        false,
                        saved,
                      )
                    }
                  />
                ),
              },
            ]
          : []
      }
      keep={{
        accepted: kept !== null,
        reason: kept?.reason ?? "",
        by: kept?.by ? <PersonName oid={kept.by.oid} name={kept.by.name} /> : "",
        at: kept
          ? `${formatDateTime(kept.at)} · ${
              kept.until
                ? `gilt bis ${dayText(kept.until)}`
                : "unbegrenzt, bis sich die Policy ändert"
            }`
          : "",
        canEdit,
        busy,
        hint: "Warum ist das so gewollt? Am besten mit Ticket.",
        effect:
          "Die Policy verschwindet aus den offenen Punkten. Ändert sie sich oder läuft die Frist ab, ist sie wieder offen.",
        extra: (
          <ChoiceCards<"6" | "12" | "0">
            legend="Gültig"
            value={months}
            options={MONTHS}
            onChange={setMonths}
          />
        ),
        onAccept: (reason) =>
          run(
            () => keepRuleEntry(entry.key, reason, Number(months) as KeepMonths),
            "Die Policy ist bewusst so gelassen.",
            "Das ließ sich nicht speichern.",
            true,
          ),
        onReopen: () =>
          run(
            () => reopenRuleEntry(entry.key),
            "Die Policy ist wieder offen.",
            "Die Policy ließ sich nicht wieder öffnen.",
            true,
          ),
      }}
      history={
        entry.history.length > 0 ? (
          <ul className="fg-rule-history">
            {entry.history.map((item, index) => (
              <li key={index}>
                <span className="small">{formatDateTime(item.at)}</span>
                {item.by && <PersonName oid={item.by.oid} name={item.by.name} />}
                <span>{item.text}</span>
              </li>
            ))}
          </ul>
        ) : undefined
      }
    >
      <ul className="fg-rule-issues" aria-label="Was nicht passt">
        {entry.issues.map((issue, index) => (
          <li key={index}>
            <h3>{issue.title}</h3>
            <dl>
              <div>
                <dt>Ist</dt>
                <dd>{issue.actual}</dd>
              </div>
              <div>
                <dt>Soll</dt>
                <dd>{issue.target}</dd>
              </div>
            </dl>
          </li>
        ))}
      </ul>
      {entry.suggestion && (
        <section aria-labelledby="fg-regelwerk-vorschlag">
          <h3 id="fg-regelwerk-vorschlag">Vorschlag zum Kopieren</h3>
          <ScriptBlock script={entry.suggestion} language="FortiOS" label="Befehle für das Gerät" />
          <p className="small">
            Bitte vor dem Einfügen prüfen. Die Werkbank setzt nur ein, was sie sicher weiß, und
            ändert nichts am Gerät. Nach dem nächsten Abruf verschwindet der Eintrag von selbst.
          </p>
        </section>
      )}
    </ReviewDialog>
  );
}

function AssignForm({
  entry,
  people,
  busy,
  onSave,
}: {
  entry: RuleEntry;
  people: RulePerson[];
  busy: boolean;
  onSave: (owner: string, due: string, saved: () => void) => void;
}) {
  const saved = useWindowSaved();
  const [owner, setOwner] = useState(entry.owner?.oid ?? "");
  const [due, setDue] = useState(entry.due_on ?? "");
  const unchanged = owner === (entry.owner?.oid ?? "") && due === (entry.due_on ?? "");
  // Wer das Recht nicht mehr hat, bleibt als bisherige Wahl sichtbar
  const missing = entry.owner && !people.some((person) => person.oid === entry.owner?.oid);
  return (
    <div className="settings-form">
      <Field label="Zuständig" hint="Alle, die FortiGate in der Werkbank sehen dürfen.">
        {(control) => (
          <select {...control} value={owner} onChange={(event) => setOwner(event.target.value)}>
            <option value="">niemand</option>
            {missing && entry.owner && (
              <option value={entry.owner.oid}>{entry.owner.name} (ohne Recht)</option>
            )}
            {people.map((person) => (
              <option key={person.oid} value={person.oid}>
                {person.name}
              </option>
            ))}
          </select>
        )}
      </Field>
      <Field label="Frist" hint="Leer lassen, wenn es keine Frist gibt.">
        {(control) => (
          <input
            {...control}
            type="date"
            min={today()}
            value={due}
            onChange={(event) => setDue(event.target.value)}
          />
        )}
      </Field>
      <p className="form-effect">
        Wer zuständig ist, sieht den Eintrag in seinen Aufgaben, bis er behoben ist.
      </p>
      <WindowActions>
        <button
          type="button"
          className="button button-primary"
          disabled={busy || unchanged}
          onClick={() => onSave(owner, due, saved)}
        >
          Speichern
        </button>
      </WindowActions>
    </div>
  );
}
