/** Kontingent, das nicht je Person zählt: „In Benutzung“ als Zahl mit Notiz statt Personenliste. */
import { useState, type FormEvent } from "react";
import { errorText, formatDateTime } from "../../api";
import type { FeedbackMessage } from "../../components/Feedback";
import { Field } from "../../components/Field";
import { InfoTip } from "../../components/InfoTip";
import { setUsed, type Quota } from "./api";
import { Dialog, UsageBar } from "./parts";

export function NumberPanel({
  softwareId,
  quota,
  canManage,
  onChanged,
  setMessage,
}: {
  softwareId: number;
  quota: Quota;
  canManage: boolean;
  onChanged: () => void;
  setMessage: (message: FeedbackMessage | null) => void;
}) {
  const [editing, setEditing] = useState(false);
  const { used, quantity } = quota;
  const free = used === null || quantity === null ? null : quantity - used;
  return (
    <>
      <section className="panel sw-stand" aria-label="Stand des Kontingents">
        <dl className="sw-stand-numbers">
          <div className="sw-stand-usage">
            <dt>
              In Benutzung <InfoTip term="software.in_benutzung" />
            </dt>
            <dd>
              {used === null ? "–" : quantity === null ? used : `${used} von ${quantity}`}
              {used !== null && <UsageBar assigned={used} quantity={quantity} />}
            </dd>
          </div>
          {free !== null && (
            <div>
              <dt>{free < 0 ? "Zu viel in Benutzung" : "Frei"}</dt>
              <dd>{Math.abs(free)}</dd>
            </div>
          )}
        </dl>
        <div className="sw-stand-sync">
          <p className="small">
            {quota.used_at
              ? `Eingetragen am ${formatDateTime(quota.used_at)}`
              : "Noch nicht eingetragen"}
          </p>
          {canManage && (
            <button
              type="button"
              className="button button-secondary"
              onClick={() => setEditing(true)}
            >
              {used === null ? "Zahl eintragen" : "Zahl ändern"}
            </button>
          )}
        </div>
      </section>
      <section className="panel" aria-label="Lizenz ohne Personen">
        <div className="detail-body sw-number">
          <p>
            Diese Lizenz hängt nicht an Personen. Deshalb gibt es hier keine Personenliste, nur die
            Zahl in Benutzung. Einen Abgleich mit Entra gibt es dafür nicht.
          </p>
          {quota.used_note && (
            <p>
              <strong>Notiz:</strong> {quota.used_note}
            </p>
          )}
          {canManage && (
            <p className="small">
              Willst du Personen eintragen, stell in der Übersicht das Lizenzmodell auf „Pro
              Person“.
            </p>
          )}
        </div>
      </section>
      {editing && (
        <UsedDialog
          softwareId={softwareId}
          quota={quota}
          onClose={() => setEditing(false)}
          onSaved={() => {
            setEditing(false);
            setMessage({ kind: "status", text: "„In Benutzung“ ist gespeichert." });
            onChanged();
          }}
        />
      )}
    </>
  );
}

function UsedDialog({
  softwareId,
  quota,
  onClose,
  onSaved,
}: {
  softwareId: number;
  quota: Quota;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [used, setUsedText] = useState(quota.used === null ? "" : String(quota.used));
  const [note, setNote] = useState(quota.used_note);
  const [problem, setProblem] = useState<string | undefined>(undefined);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const number = /^\d{1,7}$/.test(used.trim()) ? Number(used.trim()) : null;
  const over = quota.quantity !== null && number !== null ? number - quota.quantity : 0;
  const onSubmit = (event: FormEvent) => {
    event.preventDefault();
    if (used.trim() && number === null) {
      setProblem("Nur eine ganze Zahl bis 9999999.");
      return;
    }
    setBusy(true);
    setError(null);
    setUsed(softwareId, quota.id, { used: number, note: note.trim() })
      .then(onSaved)
      .catch((failure: unknown) => {
        setError(errorText(failure, "Die Zahl ließ sich nicht speichern."));
        setBusy(false);
      });
  };
  return (
    <Dialog id="zahl-titel" title={`„${quota.name}“: in Benutzung`} onClose={onClose}>
      <form className="feedback-body settings-form" onSubmit={onSubmit} noValidate>
        <Field
          label={quota.quantity === null ? "In Benutzung" : `In Benutzung (von ${quota.quantity})`}
          hint="leer: nicht eingetragen"
          error={problem}
        >
          {(control) => (
            <input
              {...control}
              type="text"
              inputMode="numeric"
              value={used}
              onChange={(event) => {
                setUsedText(event.target.value);
                setProblem(undefined);
              }}
            />
          )}
        </Field>
        <Field label="Notiz" hint="freiwillig, z. B. woher die Zahl kommt">
          {(control) => (
            <input
              {...control}
              type="text"
              maxLength={300}
              value={note}
              onChange={(event) => setNote(event.target.value)}
            />
          )}
        </Field>
        {over > 0 && <p className="hint-box">Das sind {over} mehr, als das Kontingent hat.</p>}
        {error && (
          <p role="alert" className="hint-box hint-bad">
            {error}
          </p>
        )}
        <div className="confirm-actions">
          <button type="button" className="button button-secondary" onClick={onClose}>
            Abbrechen
          </button>
          <button type="submit" className="button button-primary" disabled={busy}>
            Speichern
          </button>
        </div>
      </form>
    </Dialog>
  );
}
