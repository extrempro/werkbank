import { useId } from "react";
import { saveWidth, useWidth, type WidthChoice } from "../layoutWidth";

const OPTIONS: readonly { value: WidthChoice; label: string }[] = [
  { value: "normal", label: "Normal" },
  { value: "breiter", label: "Breiter" },
];

/** Auswahl der Inhaltsbreite (Konto › Darstellung). */
export function WidthSwitch() {
  const choice = useWidth();
  const name = useId();
  return (
    <fieldset className="theme-switch">
      <legend>Breite</legend>
      <div className="theme-options">
        {OPTIONS.map((option) => (
          <label key={option.value}>
            <input
              type="radio"
              name={name}
              value={option.value}
              checked={choice === option.value}
              onChange={() => saveWidth(option.value)}
            />
            <span>{option.label}</span>
          </label>
        ))}
      </div>
      <p className="small">
        „Breiter“ gibt Tabellen, Matrizen und Rastern auf großen Bildschirmen mehr Platz. Texte
        behalten ihre Lesebreite.
      </p>
    </fieldset>
  );
}
