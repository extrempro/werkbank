import { useId, type ReactNode } from "react";

/** Was das Eingabeelement eines Felds an Eigenschaften bekommt. */
export interface FieldControl {
  id: string;
  className: "field-control";
  "aria-required": true | undefined;
  "aria-invalid": true | undefined;
  "aria-describedby": string | undefined;
}

/**
 * Ein Feld einer Maske (docs/design.md, „Masken und Suche“): Beschriftung über dem Feld,
 * Pflicht mit „*“, darunter ein Hinweis oder statt ihm der Fehler. Das Eingabeelement
 * (input, select, textarea) bekommt Kennung, Klasse und ARIA über `children`.
 *
 *   <Field label="Name" required hint="So heißt das Gerät in Listen." error={problem}>
 *     {(control) => <input {...control} value={name} onChange={…} />}
 *   </Field>
 */
export function Field({
  label,
  required = false,
  hint,
  error,
  wide = false,
  id: fixedId,
  info,
  className,
  children,
}: {
  label: string;
  /** zusätzliche Klasse, z. B. „narrow“ für kurze Zahlenfelder */
  className?: string;
  /** Info-Symbol neben der Beschriftung (InfoTip) */
  info?: ReactNode;
  /** feste Kennung des Eingabeelements, z. B. für die Links der Fehlerübersicht */
  id?: string;
  required?: boolean;
  hint?: ReactNode;
  error?: string | null;
  /** über beide Spalten einer zweispaltigen Maske */
  wide?: boolean;
  children: (control: FieldControl) => ReactNode;
}) {
  const ownId = useId();
  const id = fixedId ?? ownId;
  const noteId = useId();
  const note = error || hint ? noteId : undefined;
  return (
    <div className={["field", wide ? "field-wide" : "", className ?? ""].filter(Boolean).join(" ")}>
      {info ? (
        <span className="field-info-head">
          <label htmlFor={id} className="field-label">
            {label}
            {required && (
              <span className="field-required" aria-hidden="true">
                {" "}
                *
              </span>
            )}
          </label>
          {info}
        </span>
      ) : (
        <label htmlFor={id} className="field-label">
          {label}
          {required && (
            <span className="field-required" aria-hidden="true">
              {" "}
              *
            </span>
          )}
        </label>
      )}
      {children({
        id,
        className: "field-control",
        "aria-required": required || undefined,
        "aria-invalid": error ? true : undefined,
        "aria-describedby": note,
      })}
      {error ? (
        <p id={noteId} className="field-error">
          <svg
            width="14"
            height="14"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2.5"
            aria-hidden="true"
          >
            <circle cx="12" cy="12" r="9" />
            <path d="M12 8v5M12 16h.01" />
          </svg>
          {error}
        </p>
      ) : (
        hint && (
          <p id={noteId} className="field-hint">
            {hint}
          </p>
        )
      )}
    </div>
  );
}

/** Eine fehlende oder falsche Angabe: Kennung des Felds, Name und was zu tun ist. */
export interface Problem {
  id: string;
  label: string;
  text: string;
}

/** Text des Fehlers für ein Feld, `null` ohne Fehler. */
export function problemFor(problems: readonly Problem[], id: string): string | null {
  return problems.find((problem) => problem.id === id)?.text ?? null;
}

/** Hinweis oben in einer Maske mit Pflichtfeldern. */
export function RequiredNote() {
  return (
    <p className="field-hint">
      Felder mit <span aria-hidden="true">*</span>
      <span className="visually-hidden">Stern</span> sind Pflicht.
    </p>
  );
}

/**
 * Nach dem Absenden oben in der Maske: „n Angaben fehlen noch“ mit Links zu den Feldern.
 * `problems`: Feldkennung (id des Eingabeelements) und Name des Felds.
 */
export function ErrorSummary({
  problems,
}: {
  problems: readonly { id: string; label: string; text?: string }[];
}) {
  if (problems.length === 0) {
    return null;
  }
  return (
    <div className="error-summary" role="alert">
      <strong>
        {problems.length === 1 ? "1 Angabe fehlt noch." : `${problems.length} Angaben fehlen noch.`}
      </strong>
      <ul>
        {problems.map((problem) => (
          <li key={problem.id}>
            <a
              href={`#${problem.id}`}
              onClick={(event) => {
                event.preventDefault();
                const field = document.getElementById(problem.id);
                // In einem zugeklappten Bereich käme der Fokus nicht an
                field?.closest("details")?.setAttribute("open", "");
                field?.focus();
              }}
            >
              {problem.label}
            </a>
            {problem.text && `: ${problem.text}`}
          </li>
        ))}
      </ul>
    </div>
  );
}

/**
 * Auswahlkarten für Daten mit 1–4 Einträgen (über `ListChoice`): Name und kurze
 * Erklärung je Karte, Raster bricht um (PC drei Spalten, Handy eine). Darunter echte
 * Auswahlknöpfe (Tastatur, Screenreader).
 */
export function ChoiceCards<T extends string>({
  legend,
  value,
  options,
  onChange,
  required = false,
  hint,
  error = null,
  id,
  wide = true,
  disabled = false,
}: {
  legend: ReactNode;
  value: T | null;
  /** `preview`: kleines Bild über dem Namen (schmückend, für Screenreader verborgen) */
  options: readonly { value: T; label: string; hint?: string; preview?: ReactNode }[];
  onChange: (value: T) => void;
  required?: boolean;
  hint?: ReactNode;
  error?: string | null;
  /** Kennung des ersten Auswahlknopfs, z. B. für die Links der Fehlerübersicht */
  id?: string;
  /** über beide Spalten einer zweispaltigen Maske (Standard) */
  wide?: boolean;
  disabled?: boolean;
}) {
  const name = useId();
  const noteId = useId();
  const note = error || hint ? noteId : undefined;
  return (
    <fieldset
      className={wide ? "choice-cards field-wide" : "choice-cards"}
      aria-describedby={note}
      disabled={disabled}
    >
      <legend className="field-label">
        {legend}
        {required && (
          <span className="field-required" aria-hidden="true">
            {" "}
            *
          </span>
        )}
      </legend>
      <div className="choice-cards-grid">
        {options.map((option, index) => (
          <label
            key={option.value}
            className={value === option.value ? "choice-card choice-card-on" : "choice-card"}
          >
            <input
              id={index === 0 ? id : undefined}
              type="radio"
              name={name}
              value={option.value}
              checked={value === option.value}
              onChange={() => onChange(option.value)}
            />
            <span className="choice-card-text">
              {option.preview && (
                <span className="choice-card-preview" aria-hidden="true">
                  {option.preview}
                </span>
              )}
              <span className="choice-card-label">{option.label}</span>
              {option.hint && <span className="small">{option.hint}</span>}
            </span>
          </label>
        ))}
      </div>
      {error ? (
        <p id={noteId} className="field-error">
          {error}
        </p>
      ) : (
        hint && (
          <p id={noteId} className="field-hint">
            {hint}
          </p>
        )
      )}
    </fieldset>
  );
}

/**
 * Knopfleiste für 2–4 feste Möglichkeiten, die nicht mehr werden (Ja/Nein, Netto/Brutto):
 * Beschriftung über der Leiste, der gewählte Knopf mit `aria-pressed`.
 */
export function Segmented<T extends string>({
  label,
  value,
  options,
  onChange,
  hint,
  info,
  wide = false,
  required = false,
  error = null,
  id,
  compact = false,
}: {
  label: string;
  value: T;
  options: readonly { value: T; label: string }[];
  /** In einer Leiste: Knöpfe verbunden, `label` nur für Screenreader; ohne Hinweis und Fehler */
  compact?: boolean;
  onChange: (value: T) => void;
  hint?: ReactNode;
  /** z. B. ein Info-Symbol neben der Beschriftung */
  info?: ReactNode;
  wide?: boolean;
  required?: boolean;
  /** Fehler (ersetzt den Hinweis) */
  error?: string | null;
  /** Kennung des ersten Knopfs, z. B. für die Links der Fehlerübersicht */
  id?: string;
}) {
  const labelId = useId();
  const hintId = useId();
  const note = error || hint ? hintId : undefined;
  const buttons = options.map((option, index) => (
    <button
      key={option.value}
      id={index === 0 ? id : undefined}
      type="button"
      data-value={option.value}
      aria-pressed={value === option.value}
      onClick={() => onChange(option.value)}
    >
      {option.label}
    </button>
  ));
  if (compact) {
    return (
      <div
        className="segmented segmented-compact"
        role="group"
        aria-label={label}
        data-abstand="verbunden"
      >
        {buttons}
      </div>
    );
  }
  return (
    <div className={wide ? "field field-wide" : "field"}>
      <span className="field-info-head">
        <span className="field-label" id={labelId}>
          {label}
          {required && (
            <span className="field-required" aria-hidden="true">
              {" "}
              *
            </span>
          )}
        </span>
        {info}
      </span>
      <div className="segmented" role="group" aria-labelledby={labelId} aria-describedby={note}>
        {buttons}
      </div>
      {error ? (
        <p id={hintId} className="field-error">
          {error}
        </p>
      ) : (
        hint && (
          <p id={hintId} className="field-hint">
            {hint}
          </p>
        )
      )}
    </div>
  );
}

/**
 * Mehrfachauswahl aus wenigen festen Werten oder Einträgen (bis etwa acht), z. B.
 * Zuständigkeiten: Chips mit echten Kontrollkästchen, die umbrechen. Gewählt: blauer
 * Rahmen, leicht hinterlegt. Für mehr Einträge eine Auswahl mit Suche nehmen.
 */
export function CheckChips<T extends string | number>({
  legend,
  value,
  options,
  onChange,
  hint,
  wide = true,
  disabled = false,
}: {
  legend: string;
  value: readonly T[];
  options: readonly { value: T; label: string }[];
  onChange: (value: T[]) => void;
  hint?: ReactNode;
  /** über beide Spalten einer zweispaltigen Maske (Standard) */
  wide?: boolean;
  disabled?: boolean;
}) {
  const noteId = useId();
  const toggle = (entry: T) =>
    onChange(
      options
        .map((option) => option.value)
        .filter((item) => (item === entry ? !value.includes(item) : value.includes(item))),
    );
  return (
    <fieldset
      className={wide ? "check-chips field-wide" : "check-chips"}
      aria-describedby={hint ? noteId : undefined}
      disabled={disabled}
    >
      <legend className="field-label">{legend}</legend>
      <div className="check-chips-row">
        {options.map((option) => (
          <label
            key={option.value}
            className={value.includes(option.value) ? "check-chip check-chip-on" : "check-chip"}
          >
            <input
              type="checkbox"
              className="check"
              checked={value.includes(option.value)}
              onChange={() => toggle(option.value)}
            />
            <span>{option.label}</span>
          </label>
        ))}
      </div>
      {hint && (
        <p id={noteId} className="field-hint">
          {hint}
        </p>
      )}
    </fieldset>
  );
}
