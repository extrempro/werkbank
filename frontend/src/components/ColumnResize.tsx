import { useCallback, useEffect, useRef, useState, type RefObject } from "react";
import { Icon } from "./Icon";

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

/** Ausgeblendete Spalte (z. B. Nebenspalte, wenn rechts eine Ansicht offen ist)? */
function hidden(cell: HTMLTableCellElement): boolean {
  return window.getComputedStyle(cell).display === "none";
}

/**
 * Anteil, mit dem die gemerkten Breiten der sichtbaren Spalten auf 100 % gestreckt werden.
 * Gemerkt wird je Spalte, auch für gerade ausgeblendete; sonst würden die übrigen Spalten
 * nur einen Teil der Tabelle füllen, sobald Nebenspalten wegfallen.
 */
function scaleOf(cells: HTMLTableCellElement[], widths: number[]): number {
  const sum = cells.reduce(
    (total, cell, index) => total + (hidden(cell) ? 0 : (widths[index] ?? 0)),
    0,
  );
  return sum > 0 ? 100 / sum : 1;
}

/** Breiten setzen: feste Verteilung in Prozent oder (null) wieder automatisch. */
function apply(table: HTMLTableElement, widths: number[] | null): void {
  const cells = headCells(table);
  const fits = widths !== null && widths.length === cells.length;
  table.classList.toggle("col-sized", fits);
  const scale = fits ? scaleOf(cells, widths) : 1;
  cells.forEach((cell, index) => {
    const width = fits && !hidden(cell) ? (widths[index] ?? 0) * scale : 0;
    const next = width > 0 ? `${round(width)}%` : "";
    // Nur setzen, was sich ändert: sonst löst jedes Setzen eine neue Messung aus
    if (cell.style.width !== next) {
      cell.style.width = next;
    }
  });
}

/**
 * Aktuelle Breiten der Köpfe in Prozent der Tabellenbreite. Ausgeblendete Spalten bekommen
 * die mittlere Breite der sichtbaren, damit sie beim Wiedereinblenden nicht verschwinden.
 */
function measure(table: HTMLTableElement): number[] {
  const cells = headCells(table);
  const total = table.getBoundingClientRect().width || 1;
  const shown = cells.map((cell) =>
    hidden(cell) ? null : (cell.getBoundingClientRect().width / total) * 100,
  );
  const visible = shown.filter((width): width is number => width !== null);
  const average = visible.length > 0 ? visible.reduce((a, b) => a + b, 0) / visible.length : 0;
  const raw = shown.map((width) => width ?? average);
  const sum = raw.reduce((a, b) => a + b, 0) || 1;
  return raw.map((width) => round((width / sum) * 100));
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
        const cells = headCells(table);
        // Nachbar ist die nächste sichtbare Spalte; ohne sie gibt es nichts zu verteilen.
        const neighbour = cells.findIndex((entry, at) => at > index && !hidden(entry));
        if (neighbour < 0 || hidden(cell)) {
          return base;
        }
        // Gezogen wird in der sichtbaren Verteilung, gemerkt in der vollen.
        const scale = scaleOf(cells, base);
        const total = table.getBoundingClientRect().width || 1;
        const min = (MIN_PX / total) * 100;
        const left = (base[index] ?? 0) * scale;
        const right = (base[neighbour] ?? 0) * scale;
        const pair = left + right;
        const nextLeft = Math.min(Math.max(left + deltaPercent, min), pair - min);
        const next = [...base];
        next[index] = round(nextLeft / scale);
        next[neighbour] = round((pair - nextLeft) / scale);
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
  // Spalten fallen weg oder kommen wieder (Container-Query, Ansicht daneben): neu verteilen
  // Nur bei geänderter Breite und nur mit eigenen Breiten; Höhe und eigene Änderungen zählen
  // nicht, sonst schaukelt sich das Messen auf (Bildlaufleiste kommt und geht).
  let lastWidth = -1;
  const sized =
    typeof ResizeObserver === "undefined"
      ? null
      : new ResizeObserver((entries) => {
          const width = Math.round(entries[0]?.contentRect.width ?? 0);
          if (width === lastWidth) {
            return;
          }
          lastWidth = width;
          if (current.current !== null) {
            window.requestAnimationFrame(() => apply(table, current.current));
          }
        });
  sized?.observe(table.parentElement ?? table);
  return () => {
    observer.disconnect();
    sized?.disconnect();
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
    <button type="button" className="button button-ghost col-reset with-icon" onClick={state.reset}>
      <Icon name="rueckgaengig" small />
      Spaltenbreiten zurücksetzen
    </button>
  );
}
