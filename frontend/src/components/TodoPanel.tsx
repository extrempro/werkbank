import { useId, useState, type ReactNode } from "react";
import { PHONE_QUERY, useMediaQuery } from "./FilterBar";
import { Icon } from "./Icon";

export interface TodoItem {
  key: string;
  /** Worum es geht, z. B. die Adresse */
  what: ReactNode;
  /** `what` als Text, wenn es mehr als Text ist */
  label?: string;
  /** Was nicht stimmt; Gegenüberstellungen mit `TodoCompare` */
  text: ReactNode;
  action: string;
  run: () => void;
}

const SHOWN = 3;
/** Am Handy nur der erste Punkt, sonst füllt der Kasten den ganzen Bildschirm */
const SHOWN_PHONE = 1;

/**
 * „N Punkte zu klären“ über einer Liste (design.md, „Zu klären über der Liste“): die ersten Punkte
 * mit je einem Knopf dorthin, wo sie geklärt werden. Ohne offene Punkte steht hier nichts.
 */
export function TodoPanel({
  items,
  title,
  total = items.length,
  rest = "Die übrigen stehen in der Liste.",
}: {
  items: readonly TodoItem[];
  /** Statt „N Punkte zu klären“, wo sich genauer sagen lässt, was nicht stimmt */
  title?: string;
  /** Alle offenen Punkte, wenn der Server nur die ersten liefert */
  total?: number;
  /** Wo die Punkte stehen, die der Server nicht mitliefert */
  rest?: string;
}) {
  const [all, setAll] = useState(false);
  const id = useId();
  const limit = useMediaQuery(PHONE_QUERY) ? SHOWN_PHONE : SHOWN;
  if (items.length === 0) {
    return null;
  }
  return (
    <section className="todo-panel" aria-labelledby={id}>
      <h2 id={id}>
        <Icon name="warnung" />
        {title ??
          (total === 1 ? "1 Punkt zu klären" : `${total.toLocaleString("de")} Punkte zu klären`)}
      </h2>
      <ul>
        {(all ? items : items.slice(0, limit)).map((item) => (
          <li key={item.key}>
            <strong className="dns-wrap">{item.what}</strong>
            <div className="dns-wrap">{item.text}</div>
            <button
              type="button"
              className="button button-secondary button-dense"
              aria-label={`${item.action}, ${item.label ?? (typeof item.what === "string" ? item.what : "")}`}
              onClick={item.run}
            >
              {item.action}
            </button>
          </li>
        ))}
      </ul>
      {all && total > items.length && <p className="small">{rest}</p>}
      {items.length > limit && (
        <button
          type="button"
          className="button button-ghost button-dense"
          aria-expanded={all}
          onClick={() => setAll(!all)}
        >
          {all
            ? "Weniger zeigen"
            : items.length < total
              ? `Die ersten ${items.length} zeigen`
              : `Alle ${items.length} zeigen`}
        </button>
      )}
    </section>
  );
}

/** Soll und Ist nebeneinander, am Handy untereinander */
export function TodoCompare({
  sides,
}: {
  sides: readonly [[string, ReactNode], [string, ReactNode]];
}) {
  return (
    <dl className="todo-compare">
      {sides.map(([name, value]) => (
        <div key={name}>
          <dt>{name}</dt>
          <dd>{value}</dd>
        </div>
      ))}
    </dl>
  );
}

/** Kennzeichen an der betroffenen Zeile; die Zeile bekommt dazu `data-klaeren` */
export function TodoPill({ count }: { count: number }) {
  return count > 0 ? <span className="pill pill-todo nowrap">{count} zu klären</span> : null;
}
