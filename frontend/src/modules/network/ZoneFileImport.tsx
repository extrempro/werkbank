import { useState } from "react";
import { errorText } from "../../api";
import { useConfirm } from "../../components/ConfirmDialog";
import { ChoiceCards } from "../../components/Field";
import { FileDrop } from "../../components/FileDrop";
import {
  applyZoneFile,
  previewZoneFile,
  type Zone,
  type ZoneFileMode,
  type ZoneFilePreview,
  type ZoneFileSample,
} from "./api";

/** Größte Zonendatei (wie der Server: 2 MB Text). */
const MAX_BYTES = 2_000_000;
const SAMPLES = 5;

function Samples({ title, rows, more }: { title: string; rows: ZoneFileSample[]; more: number }) {
  if (rows.length === 0) {
    return null;
  }
  return (
    <div>
      <h3 className="small">{title}</h3>
      <ul className="plain mono small dns-wrap">
        {rows.slice(0, SAMPLES).map((row) => (
          <li key={`${row.name}|${row.type}|${row.value}`}>
            {row.name} {row.type} {row.value}
          </li>
        ))}
        {more > Math.min(rows.length, SAMPLES) && (
          <li className="budget-muted">+ {more - Math.min(rows.length, SAMPLES)} weitere</li>
        )}
      </ul>
    </div>
  );
}

/** Zonendatei (BIND-Format) einlesen: Datei wählen, Vorschau, bestätigen. */
export function ZoneFileImport({
  zone,
  onDone,
  onCancel,
}: {
  zone: Zone;
  onDone: (text: string) => void;
  onCancel: () => void;
}) {
  const [file, setFile] = useState<File | null>(null);
  const [content, setContent] = useState("");
  const [fileError, setFileError] = useState<string | null>(null);
  const [mode, setMode] = useState<ZoneFileMode>("ergaenzen");
  const [preview, setPreview] = useState<ZoneFilePreview | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [ask, confirmDialog] = useConfirm();

  const check = (text: string, chosen: ZoneFileMode) => {
    setBusy(true);
    setFailure(null);
    previewZoneFile(zone.id, text, chosen)
      .then(setPreview)
      .catch((problem: unknown) => {
        setPreview(null);
        setFailure(errorText(problem, "Die Zonendatei ließ sich nicht lesen."));
      })
      .finally(() => setBusy(false));
  };

  const take = (chosen: File) => {
    setPreview(null);
    if (chosen.size > MAX_BYTES) {
      setFile(null);
      setFileError("Die Datei ist größer als 2 MB.");
      return;
    }
    setFileError(null);
    setFile(chosen);
    chosen
      .text()
      .then((text) => {
        setContent(text);
        check(text, mode);
      })
      .catch(() => setFileError("Die Datei ließ sich nicht lesen."));
  };

  const blocked =
    preview === null || preview.origin_mismatch !== null || preview.incomplete !== null;
  const changes = preview ? preview.new + (mode === "ersetzen" ? preview.removed : 0) : 0;

  const apply = () =>
    ask(
      {
        title: "Zonendatei übernehmen?",
        text:
          mode === "ersetzen"
            ? `${preview?.new ?? 0} Einträge kommen dazu, ${preview?.removed ?? 0} fallen weg. Die Zone entspricht danach der Datei.`
            : `${preview?.new ?? 0} Einträge kommen dazu; vorhandene bleiben.`,
        action: "Übernehmen",
        danger: mode === "ersetzen" && (preview?.removed ?? 0) > 0,
      },
      () =>
        applyZoneFile(zone.id, content, mode)
          .then((done) =>
            onDone(
              done.new + done.removed === 0
                ? "Die Zone entsprach schon der Datei."
                : `Zonendatei übernommen: ${done.new} neu, ${done.removed} entfernt.`,
            ),
          )
          .catch((problem: unknown) =>
            setFailure(errorText(problem, "Die Zonendatei ließ sich nicht übernehmen.")),
          ),
    );

  return (
    <div className="form-grid">
      <p className="field-wide">
        Eine Zonendatei im BIND-Format, wie sie DNS-Anbieter zum Herunterladen anbieten. Die
        Werkbank ändert nichts beim Anbieter.
      </p>
      <div className="field-wide">
        <FileDrop
          label="Zonendatei (.zone, .txt oder .db, bis 2 MB)"
          accept=".zone,.txt,.db,text/plain"
          file={file}
          detail={preview ? `${preview.read} Einträge gelesen` : undefined}
          error={fileError}
          disabled={busy}
          onFile={take}
          onClear={() => {
            setFile(null);
            setContent("");
            setPreview(null);
          }}
        />
      </div>
      <ChoiceCards<ZoneFileMode>
        legend="Was mit vorhandenen Einträgen passiert"
        value={mode}
        onChange={(chosen) => {
          setMode(chosen);
          if (content) {
            check(content, chosen);
          }
        }}
        options={[
          {
            value: "ergaenzen",
            label: "Ergänzen",
            hint: "Neue Einträge kommen dazu, vorhandene bleiben.",
          },
          {
            value: "ersetzen",
            label: "Ersetzen",
            hint: "Die Zone entspricht danach genau der Datei.",
          },
        ]}
      />
      {failure && (
        <p role="alert" className="hint-box hint-bad field-wide">
          {failure}
        </p>
      )}
      {preview && (
        <div className="field-wide dns-wrap" role="status">
          {preview.incomplete && (
            <p className="hint-box hint-bad">
              {preview.incomplete} Teil sie auf oder kürze sie, damit nichts verloren geht.
            </p>
          )}
          {preview.origin_mismatch && (
            <p className="hint-box hint-bad">
              Die Datei gehört zur Zone {preview.origin_mismatch}, nicht zu {zone.name}.
            </p>
          )}
          {preview.errors.length > 0 && (
            <div className="hint-box hint-warn">
              <p>
                {preview.errors.length === 1
                  ? "Eine Zeile lässt sich nicht lesen und wird übersprungen:"
                  : `${preview.errors.length} Zeilen lassen sich nicht lesen und werden übersprungen:`}
              </p>
              <ul className="plain small dns-wrap">
                {preview.errors.slice(0, SAMPLES).map((error) => (
                  <li key={error}>{error}</li>
                ))}
                {preview.errors.length > SAMPLES && (
                  <li>+ {preview.errors.length - SAMPLES} weitere</li>
                )}
              </ul>
            </div>
          )}
          <p>
            {preview.read} gelesen · {preview.new} neu · {preview.same} schon vorhanden
            {mode === "ersetzen" && ` · ${preview.removed} fallen weg`}
          </p>
          <Samples title="Neu" rows={preview.new_samples} more={preview.new} />
          {mode === "ersetzen" && (
            <Samples title="Fallen weg" rows={preview.removed_samples} more={preview.removed} />
          )}
        </div>
      )}
      <div className="actions field-wide">
        <button type="button" className="button button-secondary" onClick={onCancel}>
          Abbrechen
        </button>
        <button
          type="button"
          className="button button-primary"
          disabled={busy || blocked || changes === 0}
          onClick={apply}
        >
          Übernehmen
        </button>
      </div>
      {confirmDialog}
    </div>
  );
}
