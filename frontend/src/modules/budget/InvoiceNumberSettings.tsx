import { useEffect, useState, type FormEvent } from "react";
import { errorText } from "../../api";
import { useSettled } from "../../components/useSettled";
import { Feedback, type FeedbackMessage } from "../../components/Feedback";
import { Field } from "../../components/Field";
import { InfoTip } from "../../components/InfoTip";
import {
  previewNumberFormat,
  saveNumberFormat,
  type NumberFormat,
  type NumberFormatPreview,
} from "./api";

const START: NumberFormat = { prefix: "RE", separator: "-", year_digits: 2, digits: 5 };
const DIGITS = [3, 4, 5, 6, 7, 8];

function matchText({ total, matching }: NumberFormatPreview): string {
  if (total === 0) {
    return "Bisher hat noch keine Rechnung eine interne Nummer.";
  }
  return matching === total
    ? `Alle vorhandenen internen Nummern (${total}) passen.`
    : `${matching} von ${total} vorhandenen internen Nummern passen. Die übrigen bleiben gültig, geprüft wird nur, was neu oder geändert ist.`;
}

/** Schema der internen Rechnungsnummer: Vorsatz, Trennzeichen, Jahr und Stellen, mit Beispiel. */
export function InvoiceNumberSettings({ initial }: { initial: NumberFormat | null }) {
  const [active, setActive] = useState(initial !== null);
  const [prefix, setPrefix] = useState((initial ?? START).prefix);
  const [separator, setSeparator] = useState((initial ?? START).separator);
  const [yearDigits, setYearDigits] = useState((initial ?? START).year_digits);
  const [digits, setDigits] = useState((initial ?? START).digits);
  const [preview, setPreview] = useState<NumberFormatPreview | null>(null);
  const [message, setMessage] = useState<FeedbackMessage | null>(null);
  const [busy, setBusy] = useState(false);

  const format: NumberFormat = {
    prefix: prefix.trim(),
    separator,
    year_digits: yearDigits,
    digits,
  };
  const settled = useSettled(JSON.stringify(format), 300);
  useEffect(() => {
    if (!active) {
      return;
    }
    let current = true;
    previewNumberFormat(JSON.parse(settled) as NumberFormat)
      .then((result) => current && setPreview(result))
      .catch(() => current && setPreview(null));
    return () => {
      current = false;
    };
  }, [active, settled]);

  const onSubmit = (event: FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setMessage(null);
    saveNumberFormat(active ? format : null)
      .then(() =>
        setMessage({
          kind: "status",
          text: active
            ? "Das Schema ist gespeichert und gilt ab jetzt für neue und geänderte Nummern."
            : "Gespeichert. Die interne Nummer wird nur noch auf Doppelte geprüft.",
        }),
      )
      .catch((error: unknown) =>
        setMessage({
          kind: "alert",
          text: errorText(error, "Das Schema konnte nicht gespeichert werden."),
        }),
      )
      .finally(() => setBusy(false));
  };

  return (
    <section className="panel" aria-labelledby="budget-nummer-titel">
      <div className="panel-head">
        <h2 id="budget-nummer-titel">
          Interne Rechnungsnummer <InfoTip term="budget.interne-nummer" />
        </h2>
      </div>
      <form className="detail-body settings-form" onSubmit={onSubmit} noValidate>
        <p className="small">
          Die interne Nummer ist an jeder Rechnung Pflicht und darf nur einmal vorkommen. Mit einem
          Schema prüft die Werkbank zusätzlich, ob sie richtig aufgebaut ist.
        </p>
        <label className="check-label">
          <input
            type="checkbox"
            className="check"
            checked={active}
            onChange={(event) => setActive(event.target.checked)}
          />
          <span>Aufbau der Nummer prüfen</span>
        </label>
        {active && (
          <>
            <div className="tool-row">
              <Field label="Vorsatz" className="narrow" hint="Darf leer sein.">
                {(control) => (
                  <input
                    {...control}
                    type="text"
                    value={prefix}
                    maxLength={10}
                    onChange={(event) => setPrefix(event.target.value)}
                  />
                )}
              </Field>
              <Field label="Trennzeichen" className="narrow">
                {(control) => (
                  <select
                    {...control}
                    value={separator}
                    onChange={(event) => setSeparator(event.target.value)}
                  >
                    <option value="-">Bindestrich ( - )</option>
                    <option value=".">Punkt ( . )</option>
                    <option value="/">Schrägstrich ( / )</option>
                    <option value="">keines</option>
                  </select>
                )}
              </Field>
              <Field label="Jahr" className="narrow">
                {(control) => (
                  <select
                    {...control}
                    value={yearDigits}
                    onChange={(event) => setYearDigits(Number(event.target.value))}
                  >
                    <option value={2}>zweistellig</option>
                    <option value={4}>vierstellig</option>
                    <option value={0}>ohne Jahr</option>
                  </select>
                )}
              </Field>
              <Field label="Stellen der laufenden Nummer" className="narrow">
                {(control) => (
                  <select
                    {...control}
                    value={digits}
                    onChange={(event) => setDigits(Number(event.target.value))}
                  >
                    {DIGITS.map((count) => (
                      <option key={count} value={count}>
                        {count}
                      </option>
                    ))}
                  </select>
                )}
              </Field>
            </div>
            {preview && (
              <p className="hint-box" role="status">
                So sieht eine Nummer aus: <strong className="mono">{preview.example}</strong>
                <br />
                {matchText(preview)}
              </p>
            )}
            <p className="small">
              Groß- und Kleinschreibung ist beim Eintragen egal. Das Jahr wird nicht mit dem
              Rechnungsdatum verglichen.
            </p>
          </>
        )}
        <div className="actions">
          <button type="submit" className="button button-primary" disabled={busy}>
            Schema speichern
          </button>
        </div>
        <Feedback message={message} onClose={() => setMessage(null)} />
      </form>
    </section>
  );
}
