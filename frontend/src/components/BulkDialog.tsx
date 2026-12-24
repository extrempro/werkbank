import { useEffect, useEffectEvent, useId, useState, type FormEvent, type ReactNode } from "react";
import { errorText } from "../api";
import {
  BULK_TYPE_LIMIT,
  bulkDoneText,
  BulkSummary,
  type BulkDone,
  type BulkPreview,
} from "./Bulk";
import type { FeedbackMessage } from "./Feedback";
import { FormDialog } from "./FormDialog";
import { Icon } from "./Icon";

/** So lange wartet die Vorschau nach der letzten Eingabe, damit nicht jeder Buchstabe anfragt. */
const PREVIEW_DELAY = 300;

type Loaded = { key: string; preview: BulkPreview | null; error: string | null };

/**
 * Mehrere Einträge in einem Fenster ändern (design.md, „Mehrfachbearbeitung und Export“): oben die
 * Felder, darunter die Vorschau des Servers, sobald sie vollständig sind. Der Knopf nennt die Zahl
 * der Einträge und führt aus; ein zweites Fenster zum Bestätigen gibt es nicht.
 */
export function BulkDialog<B extends { ids: (number | string)[] }>({
  title,
  sub,
  narrow = true,
  dirty,
  body,
  previewBody = body,
  ready = true,
  preview,
  apply,
  noun,
  action,
  verb,
  danger = false,
  children,
  onClose,
  onDone,
  onMessage,
  onExport,
  failText,
}: {
  title: string;
  sub?: ReactNode;
  narrow?: boolean;
  dirty: boolean;
  /** Anfrage an den Server; null, solange etwas fehlt */
  body: B | null;
  /** Anfrage für die Vorschau, wenn sie schon vor der letzten Angabe feststeht (z. B. Grund) */
  previewBody?: B | null;
  /** false, solange die Maske selbst noch etwas lädt */
  ready?: boolean;
  preview: (body: B) => Promise<BulkPreview>;
  apply: (body: B) => Promise<BulkDone>;
  /** z. B. (3) → „3 Stellen“ */
  noun: (count: number) => string;
  /** Knopf, „{n}“ wird durch die Zahl ersetzt, z. B. „{n} ändern“ */
  action: string;
  /** Rückmeldung danach, z. B. „geändert“ */
  verb: string;
  /** Lässt sich nicht rückgängig machen: roter Knopf, ab BULK_TYPE_LIMIT die Zahl eintippen */
  danger?: boolean;
  /** Felder; ohne Felder nur die Vorschau */
  children?: ReactNode;
  onClose: () => void;
  /** Nach dem Ausführen: Fenster schließen, Auswahl aufheben, Liste neu laden */
  onDone: (done: BulkDone) => void;
  onMessage: (message: FeedbackMessage) => void;
  /** „Ganze Liste als Excel“ */
  onExport?: (ids: B["ids"]) => void;
  failText: string;
}) {
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [typed, setTyped] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const headingId = useId();
  const typedId = useId();
  const key = previewBody && ready ? JSON.stringify(previewBody) : "";

  const load = useEffectEvent(() =>
    previewBody ? preview(previewBody) : Promise.reject(new Error("Vorschau ohne Anfrage")),
  );
  useEffect(() => {
    if (!key) {
      return;
    }
    let active = true;
    const timer = window.setTimeout(
      () =>
        load().then(
          (result) => active && setLoaded({ key, preview: result, error: null }),
          (problem: unknown) =>
            active &&
            setLoaded({
              key,
              preview: null,
              error: errorText(problem, "Die Vorschau ist fehlgeschlagen."),
            }),
        ),
      PREVIEW_DELAY,
    );
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [key]);

  const current = key !== "" && loaded?.key === key ? loaded : null;
  // Beim Ändern bleibt die letzte Vorschau stehen, bis die neue da ist: nichts springt
  const shown = key === "" ? null : (loaded?.preview ?? null);
  const affected = current?.preview?.affected ?? 0;
  const typeIn = danger && affected >= BULK_TYPE_LIMIT ? String(affected) : null;
  const canApply =
    body !== null && affected > 0 && !busy && (typeIn === null || typed.trim() === typeIn);

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!canApply || !body) {
      return;
    }
    setBusy(true);
    setError(null);
    apply(body).then(
      (done) => {
        onDone(done);
        onMessage({ kind: "status", text: bulkDoneText(done, noun, verb) });
      },
      (problem: unknown) => {
        setError(errorText(problem, failText));
        setBusy(false);
      },
    );
  };

  return (
    <FormDialog
      narrow={narrow}
      title={title}
      sub={sub}
      dirty={dirty}
      busy={busy}
      error={error ?? current?.error ?? null}
      onClose={onClose}
      onSubmit={submit}
      actions={
        <button
          type="submit"
          className={danger ? "button confirm-button-danger" : "button button-primary"}
          disabled={!canApply}
          aria-busy={busy || undefined}
        >
          {affected > 0 ? action.replace("{n}", noun(affected)) : action.replace("{n} ", "")}
        </button>
      }
    >
      {children}
      <section className="bulk-preview" aria-labelledby={headingId}>
        <h3 id={headingId}>Vorschau</h3>
        <p role="status" className="small">
          {key === ""
            ? "Sobald alles ausgefüllt ist, steht hier, was sich ändert."
            : !current
              ? "Vorschau wird berechnet …"
              : current.preview && affected === 0
                ? "Dabei ändert sich nichts."
                : ""}
        </p>
        {shown && (
          <div aria-busy={!current}>
            <BulkSummary preview={shown} showChange={!danger} />
            {onExport && previewBody && (
              <p>
                <button
                  type="button"
                  className="button button-ghost with-icon"
                  onClick={() => onExport(previewBody.ids)}
                >
                  <Icon name="herunterladen" small />
                  Ganze Liste als Excel
                </button>
              </p>
            )}
          </div>
        )}
        {danger && affected > 0 && (
          <p className="confirm-warning">Das lässt sich nicht rückgängig machen.</p>
        )}
        {typeIn !== null && (
          <div className="confirm-type">
            <label htmlFor={typedId}>
              Zur Bestätigung eintippen: <strong>{typeIn}</strong>
            </label>
            <input
              id={typedId}
              inputMode="numeric"
              autoComplete="off"
              value={typed}
              onChange={(event) => setTyped(event.target.value)}
            />
          </div>
        )}
      </section>
    </FormDialog>
  );
}
