import { Icon } from "./Icon";

/** Klappt Suche und Filter über einer langen Liste ein und aus (design.md, „Filter einklappen“).
 * Steht neben den Reitern und bleibt dort, der Fokus also auch. */
export function FilterFoldButton({ folded, onToggle }: { folded: boolean; onToggle: () => void }) {
  return (
    <button
      type="button"
      className="button button-ghost with-icon filter-fold"
      aria-expanded={!folded}
      title={folded ? "Suche und Filter zeigen" : "Mehr Platz für die Liste"}
      onClick={onToggle}
    >
      <Icon name={folded ? "alles-ausklappen" : "alles-einklappen"} small />
      <span>{folded ? "Filter ausklappen" : "Filter einklappen"}</span>
    </button>
  );
}
