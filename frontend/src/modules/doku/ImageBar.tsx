import { Icon } from "../../components/Icon";
import { useRemoveBlock } from "./BlockFrame";
import { STEPS } from "./ImageResize";

/** Leiste über dem gewählten Bild: Größe in Stufen, Angaben ändern, entfernen. */
export function ImageBar({
  percent,
  onPercent,
  onSettings,
  onRemove,
}: {
  percent: number;
  onPercent: (percent: number) => void;
  onSettings: () => void;
  onRemove: () => void;
}) {
  const [remove, dialog] = useRemoveBlock("Bild", onRemove);
  return (
    <div className="doku-image-anchor">
      <div
        className="doku-image-bar"
        role="toolbar"
        aria-label="Bild"
        // Der Fokus bleibt im Text, sonst verliert der Editor beim Klick die Auswahl
        onMouseDown={(event) => event.preventDefault()}
      >
        <div className="doku-image-steps" role="group" aria-label="Größe">
          {STEPS.map((step) => (
            <button
              key={step.percent}
              type="button"
              className="button button-ghost"
              aria-pressed={percent === step.percent}
              onClick={() => onPercent(step.percent)}
            >
              {step.label}
            </button>
          ))}
        </div>
        <button type="button" className="button button-ghost with-icon" onClick={onSettings}>
          <Icon name="einstellungen" />
          <span>Ändern</span>
        </button>
        <button type="button" className="button button-ghost with-icon" onClick={remove}>
          <Icon name="loeschen" />
          <span>Entfernen</span>
        </button>
      </div>
      {dialog}
    </div>
  );
}
