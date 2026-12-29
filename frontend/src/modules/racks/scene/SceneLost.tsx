import type { ReactNode } from "react";

/** Statt der 3D-Ansicht, wenn sie nicht geht: Die flache zeigt dasselbe. */
export function SceneLost({
  children,
  button = "Kabel flach ansehen",
  onFlat,
}: {
  children: ReactNode;
  button?: string;
  onFlat: () => void;
}) {
  return (
    <div className="cable-stage cable-lost">
      <p role="alert">{children}</p>
      <button type="button" className="button button-secondary" onClick={onFlat}>
        {button}
      </button>
    </div>
  );
}
