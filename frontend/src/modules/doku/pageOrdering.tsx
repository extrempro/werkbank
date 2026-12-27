import { useEffect, useRef, useState, type RefObject } from "react";
import { createPortal } from "react-dom";
import { Feedback, type FeedbackMessage } from "../../components/Feedback";
import type { TreeSpace } from "./api";
import { MovePageDialog } from "./MovePageDialog";
import { usePageDrag, type PageDrag } from "./pageDrag";
import { usePageMove } from "./pageMove";
import { ancestors, PageOrder } from "./treeOrder";

/** Neben dem Zeiger: welche Seite, und wohin sie käme. */
function DragLabel({ drag, spaces }: { drag: PageDrag; spaces: TreeSpace[] }) {
  const { page, target, x, y } = drag;
  const space = spaces.find((entry) => entry.pages.some(({ id }) => id === page.id));
  const text =
    target.kind === "none"
      ? target.reason
      : space
        ? new PageOrder(space).describe(target.place)
        : "";
  const left = Math.max(8, Math.min(x + 16, window.innerWidth - 268));
  return createPortal(
    <div
      className="doku-drag-label"
      aria-hidden="true"
      style={{ transform: `translate(${left}px, ${Math.max(8, y - 76)}px)` }}
    >
      <strong>{page.title}</strong>
      <span>{text}</span>
    </div>,
    document.body,
  );
}

/**
 * „Seiten ordnen“: erst einschalten, dann ziehen. Der Klick auf den Griff öffnet stattdessen den
 * Dialog. Esc beendet das Ordnen, wenn der Fokus im Menü oder nirgends steht.
 */
export function usePageOrdering(
  spaces: TreeSpace[] | null,
  refs: {
    tree: RefObject<HTMLDivElement | null>;
    /** „Seiten ordnen“ und „Fertig“: nach dem Umschalten bekommt der andere Knopf den Fokus */
    begin: RefObject<HTMLButtonElement | null>;
    done: RefObject<HTMLButtonElement | null>;
  },
  isOpen: (id: string) => boolean,
  openPages: (ids: string[]) => void,
) {
  const { tree, begin, done } = refs;
  const [on, setOn] = useState(false);
  const [picking, setPicking] = useState<{ id: string; space_id: number; title: string } | null>(
    null,
  );
  const [message, setMessage] = useState<FeedbackMessage | null>(null);
  const refocus = useRef<string | null>(null);
  const mover = usePageMove(setMessage, (id) => {
    refocus.current = id;
  });
  const { drag, start } = usePageDrag(tree, {
    isOpen,
    onExpand: (id) => openPages([id]),
    onBegin: () => setMessage(null),
    onDrop: mover.move,
  });
  const toggled = useRef(false);
  const set = (value: boolean) => {
    toggled.current = true;
    setOn(value);
  };

  // Der Knopf, der gerade geklickt wurde, verschwindet: Fokus auf sein Gegenstück
  useEffect(() => {
    if (toggled.current) {
      toggled.current = false;
      (on ? done : begin).current?.focus({ preventScroll: true });
    }
  }, [on, begin, done]);

  // Nach dem Verschieben steht die Zeile woanders: Weg dorthin aufklappen, Fokus auf den Griff
  useEffect(() => {
    const id = refocus.current;
    if (id === null) {
      return;
    }
    openPages([...ancestors(spaces ?? [], id)].filter((key) => key !== id));
    const frame = window.requestAnimationFrame(() => {
      // Erst hier erledigt: Lädt der Baum vorher noch einmal, gilt der Wunsch weiter
      refocus.current = null;
      const grip = tree.current?.querySelector<HTMLElement>(`[data-doku-griff="${id}"]`);
      // „Rückgängig“ nach „Fertig“: Griffe gibt es nicht mehr
      (grip ?? begin.current)?.focus({ preventScroll: true });
    });
    return () => window.cancelAnimationFrame(frame);
    // Nur nach dem Laden des Baums; openPages ist bei jedem Rendern neu
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [spaces]);

  // Beim Ziehen und in einem Fenster gehört Esc dem Zug bzw. dem Fenster
  const quiet = picking !== null || mover.dialog !== null || drag !== null;
  useEffect(() => {
    if (!on || quiet) {
      return;
    }
    const key = (event: KeyboardEvent) => {
      const focus = document.activeElement;
      const here =
        focus === document.body || tree.current?.parentElement?.parentElement?.contains(focus);
      if (event.key === "Escape" && here) {
        event.preventDefault();
        event.stopPropagation();
        set(false);
      }
    };
    window.addEventListener("keydown", key, true);
    return () => window.removeEventListener("keydown", key, true);
  }, [on, quiet, tree]);

  const dialogs = (
    <>
      {picking && (
        <MovePageDialog page={picking} onClose={() => setPicking(null)} onSelect={mover.move} />
      )}
      {mover.dialog}
      {drag && spaces && <DragLabel drag={drag} spaces={spaces} />}
      <Feedback message={message} onClose={() => setMessage(null)} />
    </>
  );
  return { on, set, drag, start, pick: setPicking, dialogs };
}
