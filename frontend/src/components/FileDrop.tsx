import { useId, useRef, useState, type DragEvent } from "react";

/* Datei wählen (design.md „Datei wählen“): Ablagefläche zum Hineinziehen oder Auswählen,
   nach der Wahl eine Karte mit Name, Größe und „Andere Datei“. Das native Eingabefeld bleibt
   für Screenreader und Tests da, bedient wird es über den Knopf. */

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
  file,
  detail,
  onFile,
  onClear,
}: {
  /** z. B. „Excel-Datei (.xlsx, bis 10 MB)“ */
  label: string;
  hint?: string;
  accept?: string;
  disabled?: boolean;
  /** gewählte Datei; null: noch keine */
  file: { name: string; size: number } | null;
  /** Zusatz unter dem Namen, z. B. „2 Blätter gelesen“ */
  detail?: string;
  onFile: (file: File) => void;
  onClear?: () => void;
}) {
  const id = useId();
  const input = useRef<HTMLInputElement>(null);
  const [over, setOver] = useState(false);
  const pick = () => input.current?.click();
  const drop = (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    setOver(false);
    const dropped = event.dataTransfer.files?.[0];
    if (dropped && !disabled) {
      onFile(dropped);
    }
  };
  return (
    <div className="file-drop-field">
      <label htmlFor={id} className="form-label">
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
        disabled={disabled}
        onChange={(event) => {
          const chosen = event.target.files?.[0];
          event.target.value = "";
          if (chosen) {
            onFile(chosen);
          }
        }}
      />
      {file ? (
        <div className="file-drop-card">
          <span className="file-drop-icon" aria-hidden="true">
            ▤
          </span>
          <span className="file-drop-name">
            <strong>{file.name}</strong>
            <span className="small">
              {size(file.size)}
              {detail ? ` · ${detail}` : ""}
            </span>
          </span>
          <button
            type="button"
            className="button button-secondary"
            disabled={disabled}
            onClick={pick}
          >
            Andere Datei
          </button>
          {onClear && (
            <button
              type="button"
              className="button button-secondary"
              aria-label={`${file.name} entfernen`}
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
          <span>Datei hierher ziehen</span>
          <span className="small">oder</span>
          <button
            type="button"
            className="button button-secondary"
            disabled={disabled}
            onClick={pick}
          >
            Datei auswählen
          </button>
        </div>
      )}
    </div>
  );
}
