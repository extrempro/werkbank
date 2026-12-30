import { useState } from "react";
import { errorText } from "../../api";
import { Field } from "../../components/Field";
import { createPartner, updatePartner, type Partner } from "./api";

/** Firma anlegen, ohne die Rechnung zu verlassen. Gibt es den Partner schon, wird er
 *  Rechnungssteller, statt ein zweites Mal zu entstehen. */
export function NewInvoicer({
  name: initial,
  partners,
  onSaved,
  onCancel,
}: {
  name: string;
  partners: readonly Partner[];
  /** mit der Rückmeldung */
  onSaved: (partner: Partner, text: string) => void;
  onCancel: () => void;
}) {
  const [name, setName] = useState(initial);
  const [both, setBoth] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const wanted = name.trim();
  const known = partners.find(
    (entry) => entry.name.toLocaleLowerCase("de") === wanted.toLocaleLowerCase("de"),
  );
  const ready = known?.active && known.is_invoicer;
  const submit = () => {
    if (busy) {
      return;
    }
    if (!wanted) {
      setError("Trag den Namen der Firma ein.");
      return;
    }
    if (known && ready) {
      onSaved(known, `„${known.name}“ ist gewählt.`);
      return;
    }
    setBusy(true);
    setError(null);
    (known
      ? updatePartner(known.id, {
          name: known.name,
          is_contract_partner: known.is_contract_partner,
          is_invoicer: true,
          customer_number: known.customer_number,
          note: known.note,
          active: true,
        })
      : createPartner({
          name: wanted,
          is_contract_partner: both,
          is_invoicer: true,
          customer_number: "",
          note: "",
          active: true,
        })
    ).then(
      (saved) =>
        onSaved(
          known ? { ...known, ...saved } : saved,
          known
            ? `„${saved.name}“ ist jetzt auch Rechnungssteller.`
            : `„${saved.name}“ ist als Rechnungssteller angelegt.`,
        ),
      (problem: unknown) => {
        setError(errorText(problem, "Der Partner konnte nicht gespeichert werden."));
        setBusy(false);
      },
    );
  };
  return (
    <div
      className="new-invoicer"
      role="group"
      aria-labelledby="neuer-steller"
      onKeyDown={(event) => {
        // Enter legt die Firma an und schickt nicht schon die Rechnung ab
        if (event.key === "Enter" && event.target instanceof HTMLInputElement) {
          event.preventDefault();
          submit();
        }
      }}
    >
      <p id="neuer-steller">
        <strong>Neuer Rechnungssteller</strong>
      </p>
      <Field label="Name der Firma" id="rechnung-steller" required error={error}>
        {(control) => (
          <input
            {...control}
            type="text"
            value={name}
            maxLength={120}
            autoComplete="off"
            autoFocus
            onChange={(event) => setName(event.target.value)}
          />
        )}
      </Field>
      {known ? (
        <p role="status" className="hint-box">
          {ready
            ? "Diese Firma gibt es schon als Rechnungssteller."
            : known.active
              ? "Diese Firma gibt es schon als Vertragspartner. Sie wird damit auch Rechnungssteller."
              : "Diese Firma gibt es schon, sie ist stillgelegt. Sie wird damit wieder aktiv und Rechnungssteller."}
        </p>
      ) : (
        <>
          <label className="check-label">
            <input
              type="checkbox"
              className="check"
              checked={both}
              onChange={(event) => setBoth(event.target.checked)}
            />
            <span>Auch Vertragspartner</span>
          </label>
          <p className="small">Kundennummer und Notiz ergänzt du später am Partner.</p>
        </>
      )}
      <div className="actions">
        <button type="button" className="button button-primary" disabled={busy} onClick={submit}>
          {known ? "Diese Firma wählen" : "Anlegen und wählen"}
        </button>
        <button
          type="button"
          className="button button-secondary"
          disabled={busy}
          onClick={onCancel}
        >
          Doch eine andere suchen
        </button>
      </div>
    </div>
  );
}
