import { useState } from "react";

/* Lange Aufzählungen in einer Tabellenzelle und im Detail (z. B. Adressen einer Policy).
   Regeln in docs/design.md, Abschnitt „Lange Listen“. Offene Angaben („all“, „any“) sind
   markiert. */

const OPEN_WORDS = new Set(["all", "any"]);

/** Treffer der Suche nach vorn, damit sie in der gekürzten Liste stehen. */
function ordered(all: string[], query: string): { name: string; hit: boolean }[] {
  const q = query.trim().toLowerCase();
  const items = all.map((name) => ({ name, hit: q.length > 1 && name.toLowerCase().includes(q) }));
  return [...items.filter((item) => item.hit), ...items.filter((item) => !item.hit)];
}

/**
 * Lange Listen (Quelle, Ziel, Dienst) als Liste untereinander: in der Tabelle höchstens drei
 * Einträge und „+ N weitere“, im Detail alle als Liste mit Zahl, ab 12 aufklappbar.
 */
export function NameList({
  names,
  open,
  negate = false,
  extra = [],
  query = "",
  limit,
  label,
  contents,
}: {
  names: string[];
  open: boolean;
  negate?: boolean;
  extra?: string[];
  query?: string;
  /** Tabelle: so viele zeigen, Rest als Zahl; ohne Angabe: Detail mit Aufklappen ab 12 */
  limit?: number;
  label: string;
  /** Inhalt je Name (z. B. die IP), als kleine Zeile darunter */
  contents?: Record<string, string>;
}) {
  const [expanded, setExpanded] = useState(false);
  const all = ordered([...names, ...extra], query);
  if (all.length === 0) {
    return <span className="fg-muted">–</span>;
  }
  const marked = all.some((item) => OPEN_WORDS.has(item.name.toLowerCase()));
  const cut = limit ?? (expanded ? all.length : DETAIL_LIMIT);
  const shown = all.slice(0, cut);
  const rest = all.length - shown.length;
  return (
    <div className={open && !marked ? "fg-names fg-open-list" : "fg-names"}>
      {negate && <span className="fg-negate">nicht:</span>}
      {limit === undefined && all.length > 1 && (
        <span className="small fg-names-count">{all.length} Einträge</span>
      )}
      <ul aria-label={`${label}${negate ? " (ausgenommen)" : ""}`}>
        {shown.map((item) => {
          const isOpen = OPEN_WORDS.has(item.name.toLowerCase());
          return (
            <li
              key={item.name}
              className={
                [isOpen ? "fg-open" : "", item.hit ? "fg-name-hit" : ""]
                  .filter(Boolean)
                  .join(" ") || undefined
              }
            >
              {item.name}
              {isOpen && <span className="visually-hidden"> (offen)</span>}
              {!isOpen && contents?.[item.name] && (
                <span className="fg-name-content">{contents[item.name]}</span>
              )}
            </li>
          );
        })}
      </ul>
      {open && !marked && <span className="visually-hidden"> (offen)</span>}
      {rest > 0 && limit !== undefined && (
        <span className="small fg-names-more">+ {rest} weitere</span>
      )}
      {limit === undefined && all.length > DETAIL_LIMIT && (
        <button
          type="button"
          className="button button-ghost button-dense fg-names-toggle"
          aria-expanded={expanded}
          onClick={() => setExpanded(!expanded)}
        >
          {expanded ? "Weniger zeigen" : `Alle ${all.length} zeigen`}
        </button>
      )}
    </div>
  );
}

export const NAME_TABLE_LIMIT = 3;
const DETAIL_LIMIT = 12;
