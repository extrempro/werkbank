import { useId, useRef, useState, type DragEvent, type ReactNode } from "react";

/* Datei wählen (design.md „Datei wählen“): Ablagefläche zum Hineinziehen oder Auswählen,
   nach der Wahl eine Karte mit Name, Größe und „Andere Datei“. Das native Eingabefeld bleibt
   für Screenreader und Tests da, bedient wird es über den Knopf. Mit `multiple` bleibt die
   Fläche stehen und nimmt mehrere Dateien an; die Liste zeigt die Seite selbst. */

function size(bytes: number): string {
  if (bytes < 1024) {
    return `${bytes} B`;
  }
  if (bytes < 1024 * 1024) {
    return `${Math.round(bytes / 1024)} KB`;
  }
  return `${(bytes / (1024 * 1024)).toFixed(1).replace(".", ",")} MB`;
}

export function FileDrop({
  label,
  hint,
  accept,
  disabled = false,
  file = null,
  detail,
  error,
  multiple = false,
  onFile,
  onFiles,
  onClear,
}: {
  /** z. B. „Excel-Datei (.xlsx, bis 10 MB)“; Text oder Text mit unsichtbarem Zusatz */
  label: ReactNode;
  hint?: string;
  accept?: string;
  disabled?: boolean;
  /** gewählte Datei; null: noch keine (bei `multiple` ohne Bedeutung) */
  file?: { name: string; size: number } | null;
  /** Zusatz unter dem Namen, z. B. „2 Blätter gelesen“ */
  detail?: string;
  /** Fehler zu Typ oder Größe, steht direkt an der Fläche */
  error?: string | null;
  /** mehrere Dateien auf einmal; dann `onFiles` statt `onFile` */
  multiple?: boolean;
  onFile?: (file: File) => void;
  onFiles?: (files: File[]) => void;
  onClear?: () => void;
}) {
  const id = useId();
  const input = useRef<HTMLInputElement>(null);
  const [over, setOver] = useState(false);
  const pick = () => input.current?.click();
  const take = (list: FileList | null | undefined) => {
    const chosen = [...(list ?? [])];
    if (chosen.length === 0 || disabled) {
      return;
    }
    if (multiple) {
      onFiles?.(chosen);
    } else {
      onFile?.(chosen[0] as File);
    }
  };
  const drop = (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    setOver(false);
    take(event.dataTransfer.files);
  };
  const shown = multiple ? null : file;
  return (
    <div className="file-drop-field">
      <label htmlFor={id} id={`${id}-label`} className="form-label">
        {label}
      </label>
      {hint && <span className="form-hint">{hint}</span>}
      <input
        ref={input}
        id={id}
        type="file"
        className="visually-hidden"
        tabIndex={-1}
        accept={accept}
        multiple={multiple}
        disabled={disabled}
        onChange={(event) => {
          const chosen = event.target.files;
          take(chosen);
          event.target.value = "";
        }}
      />
      {shown ? (
        <div className="file-drop-card">
          <span className="file-drop-icon" aria-hidden="true">
            ▤
          </span>
          <span className="file-drop-name">
            <strong>{shown.name}</strong>
            <span className="small">
              {size(shown.size)}
              {detail ? ` · ${detail}` : ""}
            </span>
          </span>
          <button
            type="button"
            className="button button-secondary"
            aria-describedby={`${id}-label`}
            disabled={disabled}
            onClick={pick}
          >
            Andere Datei
          </button>
          {onClear && (
            <button
              type="button"
              className="button button-secondary"
              aria-label={`${shown.name} entfernen`}
              disabled={disabled}
              onClick={onClear}
            >
              ×
            </button>
          )}
        </div>
      ) : (
        <div
          className={over ? "file-drop-zone is-over" : "file-drop-zone"}
          onDragOver={(event) => {
            event.preventDefault();
            setOver(true);
          }}
          onDragLeave={() => setOver(false)}
          onDrop={drop}
        >
          <span className="file-drop-icon" aria-hidden="true">
            ⇪
          </span>
          <span>{multiple ? "Dateien hierher ziehen" : "Datei hierher ziehen"}</span>
          <span className="small">oder</span>
          <button
            type="button"
            className="button button-secondary"
            aria-describedby={`${id}-label`}
            disabled={disabled}
            onClick={pick}
          >
            {multiple ? "Dateien auswählen" : "Datei auswählen"}
          </button>
        </div>
      )}
      {error && (
        <p role="alert" className="field-error">
          {error}
        </p>
      )}
    </div>
  );
}
