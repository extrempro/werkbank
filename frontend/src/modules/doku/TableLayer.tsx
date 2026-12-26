import {
  useCallback,
  useRef,
  useState,
  useSyncExternalStore,
  type KeyboardEvent,
  type PointerEvent,
} from "react";
import { createPortal } from "react-dom";
import type { Editor } from "@tiptap/react";
import { IconButton } from "../../components/IconButton";
import { COLUMN_MAX, COLUMN_MIN } from "./tableData";
import { columnActions, placeCaret } from "./tableActions";
import { TableMenu } from "./TableMenu";
import { tableViews, type DokuTableView } from "./tableView";

const KEY_STEP = 10;
/** Ab hier gilt eine Bewegung als Ziehen (sonst verstellte schon ein Doppelklick die Breite) */
const DRAG_START = 3;

/** Rand einer Spalte: ziehen, Pfeiltasten oder Doppelklick (an den Inhalt anpassen). */
function ColumnHandle({ view, col, right }: { view: DokuTableView; col: number; right: number }) {
  const drag = useRef<{ x: number; width: number; moved: boolean } | null>(null);
  const [active, setActive] = useState(false);
  const width = view.widths[col] ?? 0;
  const onPointerDown = (event: PointerEvent<HTMLSpanElement>) => {
    if (event.button !== 0) {
      return;
    }
    event.preventDefault();
    event.currentTarget.setPointerCapture?.(event.pointerId);
    drag.current = { x: event.clientX, width, moved: false };
  };
  const onPointerMove = (event: PointerEvent) => {
    const now = drag.current;
    if (!now) {
      return;
    }
    const delta = event.clientX - now.x;
    if (now.moved || Math.abs(delta) >= DRAG_START) {
      now.moved = true;
      setActive(true);
      view.previewWidth(col, now.width + delta);
    }
  };
  const finish = (save: boolean) => {
    if (drag.current?.moved) {
      view.endPreview(save);
    }
    drag.current = null;
    setActive(false);
  };
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key === "Escape") {
      finish(false);
    }
    if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
      event.preventDefault();
      view.setWidth(col, width + (event.key === "ArrowRight" ? KEY_STEP : -KEY_STEP));
    }
  };
  const last = col === view.widths.length - 1;
  return (
    <span
      role="separator"
      tabIndex={0}
      aria-orientation="vertical"
      aria-label={`Breite der Spalte ${view.columnName(col)}`}
      aria-valuenow={width}
      aria-valuemin={COLUMN_MIN}
      aria-valuemax={COLUMN_MAX}
      title="Breite ziehen; Pfeiltasten ändern sie, Doppelklick passt sie an den Inhalt an"
      className={[
        "doku-col-handle",
        active ? "doku-col-handle-active" : "",
        last ? "doku-col-handle-last" : "",
      ]
        .filter(Boolean)
        .join(" ")}
      style={{ left: right }}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={() => finish(true)}
      onPointerCancel={() => finish(false)}
      onDoubleClick={() => view.fitWidth(col)}
      onKeyDown={onKeyDown}
    />
  );
}

/** Knopf im Spaltenkopf: beim Bearbeiten das Menü der Spalte, beim Lesen sortiert er. */
function HeadButton({
  editor,
  view,
  col,
  right,
}: {
  editor: Editor;
  view: DokuTableView;
  col: number;
  right: number;
}) {
  const [menu, setMenu] = useState<HTMLElement | null>(null);
  const close = useCallback(() => setMenu(null), []);
  const name = view.columnName(col);
  const className = col === view.widths.length - 1 ? "doku-head-last" : undefined;
  if (!view.editable) {
    const direction = view.sort?.col === col ? view.sort.direction : null;
    const next = direction === null ? "aufsteigend sortieren" : "absteigend sortieren";
    return (
      <IconButton
        icon={
          direction === null ? "sortieren" : direction === "auf" ? "pfeil-hoch" : "pfeil-runter"
        }
        variant="ghost"
        small
        className={["doku-head-button", className, direction ? "doku-head-on" : ""]
          .filter(Boolean)
          .join(" ")}
        style={{ left: right }}
        label={direction === "ab" ? "Reihenfolge der Seite zeigen" : `Spalte ${name} ${next}`}
        onClick={() => view.cycleSort(col)}
      />
    );
  }
  return (
    <>
      <IconButton
        icon="sortieren"
        variant="ghost"
        small
        className={["doku-head-button", className].filter(Boolean).join(" ")}
        style={{ left: right }}
        label={`Spalte ${name}: sortieren und mehr`}
        title="Sortieren und mehr"
        aria-haspopup="menu"
        aria-expanded={menu !== null}
        onMouseDown={(event) => event.preventDefault()}
        onClick={(event) => {
          placeCaret(editor, view, col);
          setMenu(menu ? null : event.currentTarget);
        }}
      />
      {menu && (
        <TableMenu
          label={`Spalte ${name}`}
          anchor={menu}
          actions={columnActions(editor, view, col)}
          onClose={close}
        />
      )}
    </>
  );
}

function TableOverlay({ editor, view }: { editor: Editor; view: DokuTableView }) {
  const buttons = view.header && (view.editable || view.sortable);
  const rights = view.widths.map((_, col) =>
    view.widths.slice(0, col + 1).reduce((sum, width) => sum + width, 0),
  );
  return (
    <>
      {createPortal(
        <>
          {view.editable &&
            rights.map((right, col) => (
              <ColumnHandle key={col} view={view} col={col} right={right} />
            ))}
          {/* Eigene Zeile, die mit der Kopfzeile stehen bleibt */}
          <div className="doku-head-row">
            {buttons &&
              rights.map((right, col) => (
                <HeadButton key={col} editor={editor} view={view} col={col} right={right} />
              ))}
          </div>
        </>,
        view.layer,
      )}
      {createPortal(
        view.sort && (
          <>
            <span>
              Nur für dich nach Spalte {view.columnName(view.sort.col)}{" "}
              {view.sort.direction === "auf" ? "aufsteigend" : "absteigend"} sortiert
            </span>
            <button
              type="button"
              className="button button-ghost button-dense"
              onClick={() => view.clearSort()}
            >
              Reihenfolge der Seite
            </button>
          </>
        ),
        view.note,
      )}
    </>
  );
}

/** Griffe und Sortierknöpfe an allen Tabellen des Editors. */
export function TableOverlays({ editor }: { editor: Editor }) {
  const views = tableViews(editor);
  useSyncExternalStore(views.subscribe, views.getVersion);
  return views.all().map((view) => <TableOverlay key={view.id} editor={editor} view={view} />);
}
