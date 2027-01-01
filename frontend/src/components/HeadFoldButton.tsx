import { Icon } from "./Icon";

/** Klappt Überschrift, Suche und Filter über einer langen Liste ein und aus (design.md, „Kopf
 * einklappen“). Steht neben den Reitern und bleibt dort, der Fokus also auch. */
export function HeadFoldButton({ folded, onToggle }: { folded: boolean; onToggle: () => void }) {
  return (
    <button
      type="button"
      className="button button-ghost with-icon head-fold"
      aria-expanded={!folded}
      title={folded ? "Überschrift, Suche und Filter zeigen" : "Mehr Platz für die Liste"}
      onClick={onToggle}
    >
      <Icon name={folded ? "alles-ausklappen" : "alles-einklappen"} small />
      <span>{folded ? "Kopf ausklappen" : "Kopf einklappen"}</span>
    </button>
  );
}
