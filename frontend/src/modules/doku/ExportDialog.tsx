import { useEffect, useRef, useState, type FormEvent } from "react";
import { errorText } from "../../api";
import { Field, Segmented } from "../../components/Field";
import { InfoTip } from "../../components/InfoTip";
import { BlockDialog } from "./BlockDialog";
import {
  diagramPicture,
  downloadExport,
  fetchPreview,
  type Diagram,
  type ExportFormat,
  type ExportOptions,
  type ExportPreview,
  type ExportScope,
} from "./exportApi";

const FORMATS = [
  { value: "pdf", label: "PDF" },
  { value: "docx", label: "Word" },
] as const satisfies readonly { value: ExportFormat; label: string }[];

const SCOPES = [
  { value: "seite", label: "Nur diese Seite" },
  { value: "unterseiten", label: "Mit Unterseiten" },
  { value: "bereich", label: "Ganzer Arbeitsbereich" },
] as const satisfies readonly { value: ExportScope; label: string }[];

const EXAMPLES: Record<string, string> = {
  Mailadresse: "z. B. ina@example.com",
  "Erster Tag": "z. B. 01.03.2027",
};
/** Wartezeit nach der letzten Eingabe, bevor die Vorschau neu entsteht */
const DELAY_MS = 500;
/** Wie der Server (export_api.py) */
const VALUE_MAX = 100;

type Choice = Omit<ExportOptions, "diagrams">;

interface PreviewState {
  data: ExportPreview | null;
  error: string | null;
  busy: boolean;
}

/**
 * Vorschau zur jeweils letzten Auswahl. Es läuft immer nur eine Anfrage; ändert sich inzwischen
 * etwas, folgt danach genau eine weitere. Diagramme zeichnet der Browser und schickt sie mit.
 */
function usePreview(pageId: string, choice: Choice) {
  const [state, setState] = useState<PreviewState>({ data: null, error: null, busy: true });
  const drawn = useRef(new Map<string, Diagram | null>());
  const latest = useRef<Choice | null>(null);
  const running = useRef(false);
  const open = useRef(true);
  const key = JSON.stringify(choice);

  useEffect(() => {
    open.current = true;
    return () => {
      open.current = false;
    };
  }, []);

  useEffect(() => {
    const diagrams = () => [...drawn.current.values()].filter((item) => item !== null);
    const load = async (wanted: Choice): Promise<ExportPreview> => {
      const data = await fetchPreview(pageId, { ...wanted, diagrams: diagrams() });
      const missing = data.diagrams.filter((code) => !drawn.current.has(code));
      if (missing.length === 0) {
        return data;
      }
      for (const code of missing) {
        drawn.current.set(code, await diagramPicture(code));
      }
      return fetchPreview(pageId, { ...wanted, diagrams: diagrams() });
    };
    const work = async () => {
      if (running.current) {
        return;
      }
      running.current = true;
      while (latest.current && open.current) {
        const wanted = latest.current;
        latest.current = null;
        let next: PreviewState;
        try {
          next = { data: await load(wanted), error: null, busy: false };
        } catch (problem) {
          const text = errorText(problem, "Die Vorschau ließ sich nicht erzeugen.");
          next = { data: null, error: text, busy: false };
        }
        if (latest.current === null && open.current) {
          // Bei einem Fehler bleiben die Angaben der letzten Vorschau (Felder verschwinden nicht)
          setState((before) => ({ ...next, data: next.data ?? before.data }));
        }
      }
      running.current = false;
    };
    const timer = window.setTimeout(() => {
      latest.current = JSON.parse(key) as Choice;
      setState((before) => ({ ...before, busy: true }));
      void work();
    }, DELAY_MS);
    return () => window.clearTimeout(timer);
  }, [pageId, key]);

  return {
    ...state,
    diagrams: () => [...drawn.current.values()].filter((item) => item !== null),
  };
}

function Sheets({ preview, format }: { preview: PreviewState; format: ExportFormat }) {
  const { data, error, busy } = preview;
  if (error) {
    return (
      <p className="hint-box hint-bad" role="alert">
        {error}
      </p>
    );
  }
  const shown = data?.sheets.length ?? 0;
  const total = data?.total ?? null;
  const amount =
    total === null
      ? `die ersten ${shown} Blätter`
      : shown < total
        ? `die ersten ${shown} von ${total} Blättern`
        : total === 1
          ? "ein Blatt"
          : `${total} Blätter`;
  return (
    <>
      <p className="small" role="status">
        {busy ? "Die Vorschau entsteht …" : `Vorschau: ${amount}`}
      </p>
      {format === "docx" && (
        <p className="small">In Word können Umbrüche und Schrift etwas anders aussehen.</p>
      )}
      {/* Der Rahmen scrollt, auch mit der Tastatur */}
      <div
        className="doku-export-sheets"
        role="group"
        aria-label="Vorschau"
        tabIndex={0}
        aria-busy={busy}
      >
        {data?.sheets.map((sheet, index) => (
          <img
            key={index}
            src={`data:image/png;base64,${sheet}`}
            alt={total === null ? `Blatt ${index + 1}` : `Blatt ${index + 1} von ${total}`}
          />
        ))}
      </div>
    </>
  );
}

/** Fenster „Exportieren“: Format, Umfang, Platzhalter und Vorschau (docs/spec.md 8f). */
export function ExportDialog({
  pageId,
  title,
  space,
  onClose,
  onDone,
}: {
  pageId: string;
  title: string;
  space: string;
  onClose: () => void;
  onDone: () => void;
}) {
  const [format, setFormat] = useState<ExportFormat>("pdf");
  const [scope, setScope] = useState<ExportScope>("seite");
  const [live, setLive] = useState(false);
  const [values, setValues] = useState<Record<string, string>>({});
  const [sending, setSending] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  const choice: Choice = { scope, live, values };
  const preview = usePreview(pageId, choice);
  const { data } = preview;

  const submit = (event: FormEvent) => {
    event.preventDefault();
    setSending(true);
    setFailed(null);
    downloadExport(pageId, scope === "bereich" ? space : title, format, {
      ...choice,
      diagrams: preview.diagrams(),
    }).then(onDone, (problem: unknown) => {
      setSending(false);
      setFailed(errorText(problem, "Die Datei ließ sich nicht erzeugen."));
    });
  };

  return (
    <BlockDialog label={`„${title}“ exportieren`} size="export" onClose={onClose}>
      <form className="doku-picker" onSubmit={submit}>
        <h2 className="doku-picker-title">„{title}“ exportieren</h2>
        <div className="doku-export">
          <div className="doku-export-form">
            <Segmented label="Format" value={format} options={FORMATS} onChange={setFormat} />
            <Segmented
              label="Umfang"
              value={scope}
              options={SCOPES}
              onChange={setScope}
              hint={
                scope !== "seite" && data
                  ? `${data.pages === 1 ? "Eine Seite" : `${data.pages} Seiten`}, nur solche, die du lesen darfst.`
                  : undefined
              }
            />
            {(data?.has_live || live) && (
              <div className="doku-export-live">
                <label className="doku-check">
                  <input
                    type="checkbox"
                    className="check"
                    checked={live}
                    onChange={(event) => setLive(event.target.checked)}
                  />
                  <span>Live-Bausteine als Tabelle mitnehmen</span>
                </label>
                <InfoTip term="doku.export-live" />
              </div>
            )}
            {data && data.placeholders.length > 0 && (
              <fieldset className="doku-export-values">
                <legend>Platzhalter ausfüllen</legend>
                <p className="small">Was leer bleibt, wird eine Linie zum Ausfüllen von Hand.</p>
                {data.placeholders.map((name) => (
                  <Field key={name} label={name}>
                    {(control) => (
                      <input
                        {...control}
                        type="text"
                        value={values[name] ?? ""}
                        maxLength={VALUE_MAX}
                        placeholder={EXAMPLES[name]}
                        autoComplete="off"
                        onChange={(event) => setValues({ ...values, [name]: event.target.value })}
                      />
                    )}
                  </Field>
                ))}
              </fieldset>
            )}
            {data && data.left_out.length > 0 && (
              <section aria-labelledby="doku-export-ohne">
                <h3 id="doku-export-ohne">Bleibt draußen</h3>
                <ul className="small">
                  {data.left_out.map((entry) => (
                    <li key={entry}>{entry}</li>
                  ))}
                </ul>
              </section>
            )}
            <p className="hint-box">
              Wer die Datei bekommt, kann alles darin lesen. Die Rechte der Doku gelten dort nicht
              mehr.
            </p>
          </div>
          <div className="doku-export-preview">
            <Sheets preview={preview} format={format} />
          </div>
        </div>
        {failed && (
          <p className="hint-box hint-bad" role="alert">
            {failed}
          </p>
        )}
        <div className="doku-picker-actions">
          <button
            type="submit"
            className="button button-primary with-icon"
            // Erst nach der Vorschau: Dann sind die Diagramme gezeichnet und die Liste bekannt
            disabled={sending || preview.busy}
          >
            {sending ? "Wird erzeugt …" : "Herunterladen"}
          </button>
          <button type="button" className="button button-secondary" onClick={onClose}>
            Abbrechen
          </button>
        </div>
      </form>
    </BlockDialog>
  );
}
