import { useId, useState, type FormEvent } from "react";
import { errorText } from "../../api";
import { BulkSummary, type BulkPreview } from "../../components/Bulk";
import { Feedback, type FeedbackMessage } from "../../components/Feedback";
import { ChoiceCards } from "../../components/Field";
import { FormDialog } from "../../components/FormDialog";
import { Icon } from "../../components/Icon";
import { Loading } from "../../components/Loading";
import { setLeaveGuard } from "../../router";
import {
  exportRenumbering,
  previewRenumbering,
  updateNumberRange,
  type NumberRange,
  type RenumberKey,
} from "./api";

const NOUNS: Record<RenumberKey, [string, string]> = {
  stelle: ["Stelle", "Stellen"],
  arbeitsplatz: ["Arbeitsplatz", "Arbeitsplätze"],
};

function renumberKey(key: NumberRange["key"]): RenumberKey | null {
  return key === "stelle" || key === "arbeitsplatz" ? key : null;
}

function counted(key: RenumberKey, count: number): string {
  return `${count} ${NOUNS[key][count === 1 ? 0 : 1]}`;
}

type Scope = "neue" | "alle";

/**
 * Sollen auch die vorhandenen Einträge das Präfix bekommen? Beim Ändern des Präfixes mit Auswahl
 * (Vorgabe: nur neue), beim Nachholen nur die Vorschau.
 */
function RenumberDialog({
  entry,
  range,
  prefix,
  first,
  onClose,
  onSaved,
}: {
  entry: NumberRange;
  range: RenumberKey;
  prefix: string;
  first: BulkPreview;
  onClose: () => void;
  onSaved: (next: NumberRange[], text: string) => void;
}) {
  const changing = prefix !== entry.prefix;
  const [scope, setScope] = useState<Scope>(changing ? "neue" : "alle");
  const [preview, setPreview] = useState(first);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const all = scope === "alle";
  const [one, many] = NOUNS[range];
  const onSubmit = (event: FormEvent) => {
    event.preventDefault();
    if (busy || (all && preview.affected === 0)) {
      return;
    }
    setBusy(true);
    setError(null);
    updateNumberRange(entry.key, prefix, all ? preview.affected : undefined).then(
      (next) => {
        setLeaveGuard(null);
        onSaved(
          next,
          all
            ? `${counted(range, preview.affected)} auf „${prefix}“ umgestellt.`
            : `Neue ${many} bekommen jetzt das Präfix „${prefix}“.`,
        );
      },
      (problem: unknown) => {
        setError(errorText(problem, "Das Präfix konnte nicht gespeichert werden."));
        setBusy(false);
        // Der Stand kann sich geändert haben: gleich die neue Vorschau zeigen
        previewRenumbering(range, prefix).then(setPreview, () => undefined);
      },
    );
  };

  return (
    <FormDialog
      narrow
      title={changing ? `Präfix für ${many} ändern` : `Vorhandene ${many} umstellen`}
      sub={changing ? `Bisher „${entry.prefix}“, neu „${prefix}“` : `Neues Präfix „${prefix}“`}
      dirty={false}
      busy={busy}
      error={error}
      onClose={onClose}
      onSubmit={onSubmit}
      actions={
        <button
          type="submit"
          className="button button-primary"
          disabled={busy || (all && preview.affected === 0)}
          aria-busy={busy || undefined}
        >
          {!all
            ? "Präfix speichern"
            : preview.affected > 0
              ? `${counted(range, preview.affected)} umstellen`
              : "Umstellen"}
        </button>
      }
    >
      {changing && (
        <ChoiceCards<Scope>
          legend="Für welche soll es gelten?"
          value={scope}
          onChange={setScope}
          options={[
            {
              value: "neue",
              label: `Nur für neue ${many}`,
              hint: `Die nächste Nummer ist ${prefix}${entry.next_number.slice(entry.prefix.length)}. Vorhandene behalten ihre.`,
            },
            {
              value: "alle",
              label: "Auch für vorhandene",
              hint:
                preview.affected > 0
                  ? `${counted(range, preview.affected)} mit anderem Präfix. Die Zahl dahinter bleibt.`
                  : "Das geht mit diesem Präfix nicht, den Grund siehst du nach der Auswahl.",
            },
          ]}
        />
      )}
      {all && (
        <section className="bulk-preview" aria-label="Vorschau">
          <BulkSummary preview={preview} />
          {preview.affected > 0 && (
            <>
              <p>
                <button
                  type="button"
                  className="button button-ghost with-icon"
                  onClick={() =>
                    exportRenumbering(range, prefix).catch((problem: unknown) =>
                      setError(errorText(problem, "Der Export ist fehlgeschlagen.")),
                    )
                  }
                >
                  <Icon name="herunterladen" small />
                  Ganze Liste als Excel
                </button>
              </p>
              <p className="small">
                Die bisherige Nummer steht danach im Verlauf, und die Suche findet{" "}
                {one === "Stelle" ? "die Stelle" : "den Arbeitsplatz"} auch darüber. Schilder und
                von Hand geschriebene Texte ändern sich nicht mit.
              </p>
            </>
          )}
        </section>
      )}
    </FormDialog>
  );
}

/** Präfix eines Nummernkreises ändern. */
function NumberRangeForm({
  entry,
  canEdit,
  onSaved,
}: {
  entry: NumberRange;
  canEdit: boolean;
  onSaved: (next: NumberRange[], text: string) => void;
}) {
  const [prefix, setPrefix] = useState(entry.prefix);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [asked, setAsked] = useState<{ prefix: string; preview: BulkPreview } | null>(null);
  const inputId = useId();
  const range = renumberKey(entry.key);

  const run = async (wanted: string) => {
    setError(null);
    setBusy(true);
    try {
      if (range) {
        const preview = await previewRenumbering(range, wanted);
        if (preview.affected > 0 || preview.warning) {
          setAsked({ prefix: wanted, preview });
          return;
        }
      }
      onSaved(await updateNumberRange(entry.key, wanted), "Das Präfix ist gespeichert.");
    } catch (problem) {
      setError(errorText(problem, "Das Präfix konnte nicht gespeichert werden."));
    } finally {
      setBusy(false);
    }
  };

  const onSubmit = (event: FormEvent) => {
    event.preventDefault();
    const wanted = prefix.trim();
    if (!/^[A-Za-z0-9][A-Za-z0-9._/-]{0,9}$/.test(wanted)) {
      setError("Erlaubt sind Buchstaben, Ziffern und . _ / -, höchstens 10 Zeichen.");
      return;
    }
    void run(wanted);
  };

  return (
    // Das Fenster steht neben dem Formular: Sein Absenden käme sonst auch hier an
    <>
      <form className="settings-form form-stack" onSubmit={onSubmit} noValidate>
        <label htmlFor={inputId}>Präfix für {entry.label}</label>
        <div className="tool-row">
          <input
            id={inputId}
            type="text"
            value={prefix}
            maxLength={10}
            disabled={!canEdit}
            autoComplete="off"
            spellCheck={false}
            onChange={(event) => setPrefix(event.target.value)}
          />
          {canEdit && (
            <button
              type="submit"
              className="button button-secondary"
              disabled={busy || prefix.trim() === entry.prefix}
            >
              Präfix speichern
            </button>
          )}
        </div>
        <p className="small">
          Nächste Nummer: <span className="mono">{entry.next_number}</span>
        </p>
        {range && entry.outdated > 0 && (
          <div className="form-stack">
            <p className="small">
              {counted(range, entry.outdated)} {entry.outdated === 1 ? "hat" : "haben"} noch ein
              anderes Präfix.
            </p>
            {canEdit && (
              <div className="actions">
                <button
                  type="button"
                  className="button button-secondary"
                  disabled={busy}
                  onClick={() => void run(entry.prefix)}
                >
                  Vorhandene umstellen
                </button>
              </div>
            )}
          </div>
        )}
        {error && (
          <p role="alert" className="hint-box hint-bad">
            {error}
          </p>
        )}
      </form>
      {asked && range && (
        <RenumberDialog
          entry={entry}
          range={range}
          prefix={asked.prefix}
          first={asked.preview}
          onClose={() => setAsked(null)}
          onSaved={(next, text) => {
            setAsked(null);
            onSaved(next, text);
          }}
        />
      )}
    </>
  );
}

/** Stammdaten › Nummernkreise */
export function NumberRangesPanel({
  ranges,
  canEdit,
  onSaved,
}: {
  ranges: NumberRange[] | null;
  canEdit: boolean;
  onSaved: (next: NumberRange[]) => void;
}) {
  const [message, setMessage] = useState<FeedbackMessage | null>(null);
  return (
    <section className="panel" aria-labelledby="stamm-nummern">
      <Feedback message={message} onClose={() => setMessage(null)} />
      <div className="panel-head">
        <h2 id="stamm-nummern">Nummernkreise</h2>
      </div>
      <div className="detail-body">
        <p className="small">
          Beim Anlegen vergibt die Werkbank die nächste freie Nummer: Präfix und eine dreistellige
          Zahl. Ein neues Präfix gilt für neue Einträge, bei Stellen und Arbeitsplätzen auf Wunsch
          auch für die vorhandenen.
        </p>
        {!ranges && <Loading />}
        {ranges && (
          <div className="number-ranges">
            {ranges.map((entry) => (
              <NumberRangeForm
                key={`${entry.key}-${entry.prefix}`}
                entry={entry}
                canEdit={canEdit}
                onSaved={(next, text) => {
                  onSaved(next);
                  setMessage({ kind: "status", text });
                }}
              />
            ))}
          </div>
        )}
      </div>
    </section>
  );
}
