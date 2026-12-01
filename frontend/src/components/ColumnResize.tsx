import { useCallback, useEffect, useRef, useState, type RefObject } from "react";

/* Spaltenbreiten ziehen bei breiten Arbeitslisten (design.md „Breite Tabellen“).

   Am rechten Rand jedes Spaltenkopfs (außer dem letzten) sitzt ein Griff: mit der Maus oder
   dem Finger ziehen, mit der Tastatur die Pfeiltasten (WCAG 2.5.7: Alternative zum Ziehen).
   Breiter ziehen nimmt der rechten Nachbarspalte Platz weg; die Tabelle wird nie breiter als
   ihr Platz, weil die Breiten in Prozent gelten. Jede Spalte behält eine Mindestbreite.
   Die Breiten merkt sich der Browser je Tabelle; `reset` stellt die Vorgabe wieder her.
   In der Kartenansicht (Handy) gibt es keine Köpfe und damit nichts zu ziehen. */

const STORAGE_PREFIX = "werkbank.spalten.";
const MIN_PX = 56;
const KEY_STEP = 2;

function load(key: string): number[] | null {
  try {
    const raw = window.localStorage.getItem(STORAGE_PREFIX + key);
    const value: unknown = raw ? JSON.parse(raw) : null;
    if (
      Array.isArray(value) &&
      value.length > 1 &&
      value.every((item) => typeof item === "number" && item >= 0 && item < 100)
    ) {
      return value as number[];
    }
  } catch {
    // Speicher gesperrt oder kaputt: Vorgabe
  }
  return null;
}

function save(key: string, widths: number[] | null): void {
  try {
    if (widths) {
      window.localStorage.setItem(STORAGE_PREFIX + key, JSON.stringify(widths));
    } else {
      window.localStorage.removeItem(STORAGE_PREFIX + key);
    }
  } catch {
    // ohne Speicher eben nicht gemerkt
  }
}

function headCells(table: HTMLTableElement): HTMLTableCellElement[] {
  const row = table.tHead?.rows[0];
  return row ? Array.from(row.cells) : [];
}

function round(value: number): number {
  return Math.round(value * 100) / 100;
}

/** Breiten setzen: feste Verteilung in Prozent oder (null) wieder automatisch. */
function apply(table: HTMLTableElement, widths: number[] | null): void {
  const cells = headCells(table);
  const fits = widths !== null && widths.length === cells.length;
  table.classList.toggle("col-sized", fits);
  cells.forEach((cell, index) => {
    // 0: Spalte war ausgeblendet (wenig Platz); sie teilt sich dann den Rest
    const width = fits ? (widths[index] ?? 0) : 0;
    cell.style.width = width > 0 ? `${width}%` : "";
  });
}

/** Aktuelle Breiten der Köpfe in Prozent der Tabellenbreite. */
function measure(table: HTMLTableElement): number[] {
  const cells = headCells(table);
  const total = table.getBoundingClientRect().width || 1;
  return cells.map((cell) => round((cell.getBoundingClientRect().width / total) * 100));
}

/** Sichtbarer Name der Spalte, ohne Info-Symbol, Sortierpfeil und Griff. */
function label(cell: HTMLTableCellElement): string {
  const copy = cell.cloneNode(true) as HTMLElement;
  for (const extra of copy.querySelectorAll(".info-tip, .col-resize")) {
    extra.remove();
  }
  return (copy.textContent ?? "").replace(/[▲▼]/g, "").replace(/\s+/g, " ").trim() || "Spalte";
}

export interface ColumnResize {
  changed: boolean;
  reset: () => void;
}

type Store = (next: number[] | null) => void;

/** Griffe an die Köpfe hängen; Ergebnis räumt wieder auf. */
function setup(
  table: HTMLTableElement,
  key: string,
  current: { current: number[] | null },
  store: Store,
): () => void {
  table.classList.add("col-resize-on");
  // Neu angehängt (andere Tabelle oder anderer Schlüssel): gemerkte Breiten laden
  current.current = load(key);
  apply(table, current.current);

  const handles: HTMLElement[] = [];
  const attach = () => {
    for (const old of handles.splice(0)) {
      old.remove();
    }
    const cells = headCells(table);
    cells.slice(0, -1).forEach((cell, index) => {
      // Der Name des Griffs soll nicht in den Namen der Spalte rutschen
      if (!cell.hasAttribute("aria-label")) {
        cell.setAttribute("aria-label", label(cell));
        cell.dataset.colLabel = "1";
      }
      const handle = document.createElement("span");
      handle.className = "col-resize";
      handle.setAttribute("role", "separator");
      handle.setAttribute("aria-orientation", "vertical");
      handle.setAttribute("aria-label", `Breite der Spalte ${label(cell)}`);
      handle.setAttribute("aria-valuemin", "0");
      handle.setAttribute("aria-valuemax", "100");
      handle.title = "Breite ziehen; Pfeiltasten ändern sie, Doppelklick setzt alle zurück";
      handle.tabIndex = 0;
      const sync = () => {
        const value = current.current?.[index] ?? measure(table)[index] ?? 0;
        handle.setAttribute("aria-valuenow", String(Math.round(value)));
      };
      sync();

      const resize = (deltaPercent: number, base: number[]) => {
        const total = table.getBoundingClientRect().width || 1;
        const min = (MIN_PX / total) * 100;
        const left = base[index] ?? 0;
        const right = base[index + 1] ?? 0;
        const pair = left + right;
        const nextLeft = Math.min(Math.max(left + deltaPercent, min), pair - min);
        const next = [...base];
        next[index] = round(nextLeft);
        next[index + 1] = round(pair - nextLeft);
        current.current = next;
        apply(table, next);
        sync();
        return next;
      };

      handle.addEventListener("pointerdown", (event) => {
        event.preventDefault();
        event.stopPropagation();
        const base = current.current ?? measure(table);
        const startX = event.clientX;
        const total = table.getBoundingClientRect().width || 1;
        let last = base;
        handle.setPointerCapture?.(event.pointerId);
        handle.classList.add("is-dragging");
        const move = (moved: PointerEvent) => {
          last = resize(((moved.clientX - startX) / total) * 100, base);
        };
        const up = () => {
          handle.classList.remove("is-dragging");
          handle.removeEventListener("pointermove", move);
          handle.removeEventListener("pointerup", up);
          handle.removeEventListener("pointercancel", up);
          store(last);
        };
        handle.addEventListener("pointermove", move);
        handle.addEventListener("pointerup", up);
        handle.addEventListener("pointercancel", up);
      });
      // Kein Sortieren und kein Öffnen beim Ziehen
      handle.addEventListener("click", (event) => event.stopPropagation());
      handle.addEventListener("dblclick", (event) => {
        event.stopPropagation();
        apply(table, null);
        store(null);
      });
      handle.addEventListener("keydown", (event) => {
        if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") {
          return;
        }
        event.preventDefault();
        event.stopPropagation();
        store(
          resize(
            event.key === "ArrowRight" ? KEY_STEP : -KEY_STEP,
            current.current ?? measure(table),
          ),
        );
      });
      cell.appendChild(handle);
      handles.push(handle);
    });
  };
  attach();
  // Köpfe ändern sich (z. B. Sortierpfeil): Griffe wieder anhängen, wenn sie fehlen
  const head = table.tHead;
  const observer = new MutationObserver(() => {
    if (handles.some((handle) => !handle.isConnected)) {
      attach();
    }
  });
  if (head) {
    observer.observe(head, { childList: true, subtree: true });
  }
  return () => {
    observer.disconnect();
    for (const handle of handles) {
      handle.remove();
    }
    for (const cell of headCells(table)) {
      if (cell.dataset.colLabel) {
        cell.removeAttribute("aria-label");
        delete cell.dataset.colLabel;
      }
    }
    table.classList.remove("col-resize-on");
  };
}

/**
 * Hängt Griffe an die Spaltenköpfe der Tabelle in `ref` und hält die Breiten. `key` benennt die
 * Tabelle für den Speicher im Browser. Ergebnis: ob eigene Breiten gelten und wie man sie
 * zurücksetzt.
 */
export function useColumnResize(
  ref: RefObject<HTMLTableElement | null>,
  key: string,
): ColumnResize {
  const [widths, setWidths] = useState<number[] | null>(() => load(key));
  const [loadedKey, setLoadedKey] = useState(key);
  if (loadedKey !== key) {
    // Andere Tabelle (z. B. andere Objektart): deren Breiten
    setLoadedKey(key);
    setWidths(load(key));
  }
  // Laufender Stand für die Griffe, ohne sie bei jeder Änderung neu anzuhängen (Fokus bleibt)
  const current = useRef<number[] | null>(widths);
  const attached = useRef<{ table: HTMLTableElement; key: string; cleanup: () => void } | null>(
    null,
  );

  const store = useCallback(
    (next: number[] | null) => {
      current.current = next;
      setWidths(next);
      save(key, next);
    },
    [key],
  );

  // Nach jedem Rendern: Tabelle neu oder anderer Schlüssel? Dann Griffe neu anhängen.
  useEffect(() => {
    const table = ref.current;
    const now = attached.current;
    if (now?.table === table && now?.key === key) {
      return;
    }
    now?.cleanup();
    attached.current = table ? { table, key, cleanup: setup(table, key, current, store) } : null;
  });
  useEffect(
    () => () => {
      attached.current?.cleanup();
      attached.current = null;
    },
    [],
  );

  const reset = useCallback(() => {
    if (ref.current) {
      apply(ref.current, null);
    }
    store(null);
  }, [ref, store]);

  return { changed: widths !== null, reset };
}

/** Knopf „Spaltenbreiten zurücksetzen“, nur sichtbar, wenn eigene Breiten gelten. */
export function ColumnResetButton({ state }: { state: ColumnResize }) {
  if (!state.changed) {
    return null;
  }
  return (
    <button type="button" className="button-link col-reset" onClick={state.reset}>
      Spaltenbreiten zurücksetzen
    </button>
  );
}
