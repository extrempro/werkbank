import type { ReactNode } from "react";

/** Abschnitt einer Maske mit Überschrift; eine Nummer nur bei einer echten Reihenfolge. */
export function FormStep({
  number,
  title,
  hint,
  children,
}: {
  number?: number;
  title: string;
  hint?: string;
  children: ReactNode;
}) {
  return (
    <fieldset className={number === undefined ? "form-step form-step-plain" : "form-step"}>
      <legend>
        {number !== undefined && (
          <span className="form-step-number" aria-hidden="true">
            {number}
          </span>
        )}
        {title}
        {hint && <span className="form-step-hint"> ({hint})</span>}
      </legend>
      <div className="form-step-body">{children}</div>
    </fieldset>
  );
}
