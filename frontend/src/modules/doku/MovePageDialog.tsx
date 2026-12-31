import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { createPortal } from "react-dom";
import { errorText } from "../../api";
import { Loading } from "../../components/Loading";
import { useModal } from "../../components/nav/useModal";
import {
  buildTree,
  fetchTree,
  type PageNode,
  type Place,
  type TreePage,
  type TreeSpace,
} from "./api";
import { PageOrder, samePlace } from "./treeOrder";

/** Wert der Auswahl „Oben im Arbeitsbereich“ (statt einer Seite). */
const TOP = "";
const END = "";

interface Option {
  id: string;
  label: string;
}

/** Seiten als Liste mit Einrückung; die Seite selbst und ihre Unterseiten fehlen. */
function places(nodes: PageNode[], skip: string, depth = 0): Option[] {
  return nodes.flatMap((node) =>
    node.id === skip
      ? []
      : node.can_edit
        ? [
            { id: node.id, label: `${" ".repeat(depth)}${node.title}` },
            ...places(node.children, skip, depth + 1),
          ]
        : places(node.children, skip, depth + 1),
  );
}

/**
 * Neuen Platz für eine Seite wählen: im selben Arbeitsbereich oben oder unter einer Seite, dazu
 * die Reihenfolge. Verschoben wird erst danach (`usePageMove`), mit Rückfrage, falls sich Rechte
 * ändern.
 */
export function MovePageDialog({
  page,
  onClose,
  onSelect,
}: {
  page: { id: string; space_id: number; title: string };
  onClose: () => void;
  onSelect: (space: TreeSpace, page: TreePage, place: Place) => void;
}) {
  const box = useRef<HTMLFormElement>(null);
  const titleId = useId();
  const [space, setSpace] = useState<TreeSpace | null>(null);
  // null: noch nichts gewählt, es gilt der jetzige Platz
  const [chosen, setChosen] = useState<Place | null>(null);
  const [error, setError] = useState<string | null>(null);
  useModal(box, true, onClose);

  useEffect(() => {
    let alive = true;
    fetchTree().then(
      (spaces) => alive && setSpace(spaces.find((entry) => entry.id === page.space_id) ?? null),
      (problem: unknown) =>
        alive && setError(errorText(problem, "Die Seiten konnten nicht geladen werden.")),
    );
    return () => {
      alive = false;
    };
  }, [page.space_id]);

  const order = space && new PageOrder(space);
  const entry = order?.page(page.id);
  const current = order && entry ? order.place(entry) : null;
  const place = chosen ?? current ?? { parent_id: null, before_id: null };
  const targets = space ? places(buildTree(space.pages), page.id) : [];
  const siblings = (order?.children(place.parent_id) ?? []).filter((p) => p.id !== page.id);
  const canTop = order?.canDrop(null) ?? false;

  const submit = (event: FormEvent) => {
    event.preventDefault();
    onClose();
    if (space && entry && current && !samePlace(place, current)) {
      onSelect(space, entry, place);
    }
  };

  return createPortal(
    <div className="confirm-backdrop" onClick={onClose}>
      <form
        ref={box}
        className="confirm-dialog doku-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        onClick={(event) => event.stopPropagation()}
        onSubmit={submit}
      >
        <h2 id={titleId}>„{page.title}“ verschieben</h2>
        <p className="small">
          Unterseiten wandern mit. Gelten am neuen Platz andere Rechte, fragt die Werkbank vorher
          nach.
        </p>
        {!space && !error && <Loading />}
        {space && !entry && (
          <p className="hint-box hint-bad" role="alert">
            Die Seite gibt es nicht mehr, oder du darfst sie nicht sehen.
          </p>
        )}
        {space && entry && (
          <>
            <label className="doku-field">
              <span>Neuer Platz in „{space.name}“</span>
              <select
                value={place.parent_id ?? TOP}
                onChange={(event) =>
                  setChosen({ parent_id: event.target.value || null, before_id: null })
                }
              >
                {(canTop || place.parent_id === null) && (
                  <option value={TOP} disabled={!canTop}>
                    Oben im Arbeitsbereich
                  </option>
                )}
                {/* Unter einer Seite, die man nur lesen darf: zeigen, aber nicht wählbar */}
                {current?.parent_id && !targets.some(({ id }) => id === current.parent_id) && (
                  <option value={current.parent_id} disabled>
                    Unter: {order?.page(current.parent_id)?.title} (nur lesen)
                  </option>
                )}
                {targets.map((target) => (
                  <option key={target.id} value={target.id}>
                    Unter: {target.label}
                  </option>
                ))}
              </select>
            </label>
            <label className="doku-field">
              <span>Reihenfolge</span>
              <select
                value={place.before_id ?? END}
                onChange={(event) => setChosen({ ...place, before_id: event.target.value || null })}
              >
                <option value={END}>Am Ende</option>
                {siblings.map((sibling) => (
                  <option key={sibling.id} value={sibling.id}>
                    Vor „{sibling.title}“
                  </option>
                ))}
              </select>
            </label>
          </>
        )}
        {error && (
          <p className="hint-box hint-bad" role="alert">
            {error}
          </p>
        )}
        <div className="confirm-actions">
          <button type="button" className="button button-secondary" onClick={onClose}>
            Abbrechen
          </button>
          <button type="submit" className="button button-primary" disabled={!entry}>
            Verschieben
          </button>
        </div>
      </form>
    </div>,
    document.body,
  );
}
