import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from "react";
import { createPortal } from "react-dom";
import { Icon, type IconName } from "../../components/Icon";
import { PHONE_QUERY, useMediaQuery } from "../../components/FilterBar";

export interface TableAction {
  label: string;
  icon: IconName;
  run: () => void;
  disabled?: boolean;
  danger?: boolean;
  /** Trennlinie davor */
  divided?: boolean;
  /** Schalter: an oder aus, das Symbol steht nur bei „an“ */
  checked?: boolean;
}

const GAP = 4;

/** Lage unter (oder ohne Platz über) dem Knopf, immer ganz im Fenster. */
function usePlace(anchor: HTMLElement, box: { current: HTMLElement | null }, active: boolean) {
  const [style, setStyle] = useState<CSSProperties>({ visibility: "hidden" });
  useLayoutEffect(() => {
    const element = box.current;
    if (!active || !element) {
      return;
    }
    const place = () => {
      const rect = anchor.getBoundingClientRect();
      const height = Math.min(element.scrollHeight + 2, window.innerHeight - 2 * GAP);
      const below = rect.bottom + GAP + height <= window.innerHeight;
      const top = below ? rect.bottom + GAP : rect.top - GAP - height;
      const left = Math.min(rect.left, window.innerWidth - element.offsetWidth - 2 * GAP);
      setStyle({
        top: Math.max(GAP, Math.min(top, window.innerHeight - height - GAP)),
        left: Math.max(2 * GAP, left),
      });
    };
    place();
    window.addEventListener("resize", place);
    window.addEventListener("scroll", place, true);
    return () => {
      window.removeEventListener("resize", place);
      window.removeEventListener("scroll", place, true);
    };
  }, [anchor, box, active]);
  return style;
}

/**
 * Aktionen einer Zeile oder Spalte: am Computer ein Menü am Knopf, am Handy ein Blatt von unten.
 * Esc und Klick daneben schließen; Pfeiltasten wechseln den Eintrag.
 */
export function TableMenu({
  label,
  anchor,
  actions,
  onClose,
}: {
  label: string;
  anchor: HTMLElement;
  actions: readonly TableAction[];
  onClose: () => void;
}) {
  const phone = useMediaQuery(PHONE_QUERY);
  const box = useRef<HTMLDivElement>(null);
  const style = usePlace(anchor, box, !phone);
  useEffect(() => {
    box.current
      ?.querySelector<HTMLElement>("button:not(:disabled)")
      ?.focus({ preventScroll: true });
  }, []);
  useEffect(() => {
    const onPointer = (event: PointerEvent) => {
      const target = event.target as Node;
      if (!box.current?.contains(target) && !anchor.contains(target)) {
        onClose();
      }
    };
    document.addEventListener("pointerdown", onPointer);
    return () => document.removeEventListener("pointerdown", onPointer);
  }, [anchor, onClose]);
  const onKeyDown = (event: React.KeyboardEvent) => {
    if (event.key === "Escape" || event.key === "Tab") {
      event.preventDefault();
      event.stopPropagation();
      onClose();
      anchor.focus();
      return;
    }
    const step = event.key === "ArrowDown" ? 1 : event.key === "ArrowUp" ? -1 : 0;
    if (step) {
      event.preventDefault();
      const items = Array.from(
        box.current?.querySelectorAll<HTMLElement>("button:not(:disabled)") ?? [],
      );
      const at = items.indexOf(document.activeElement as HTMLElement);
      items[(at + step + items.length) % items.length]?.focus();
    }
  };
  // Am Handy ein sichtbarer Weg zurück, wie im Blatt „Mehr …“
  const shown: readonly TableAction[] = phone
    ? [...actions, { label: "Schließen", icon: "schliessen", run: () => anchor.focus() }]
    : actions;
  const items = (
    <div
      ref={box}
      role="menu"
      aria-label={label}
      className={phone ? "doku-sheet" : "doku-tablemenu"}
      style={phone ? undefined : style}
      onKeyDown={onKeyDown}
    >
      {shown.map((action) => (
        <button
          key={action.label}
          type="button"
          role={action.checked === undefined ? "menuitem" : "menuitemcheckbox"}
          aria-checked={action.checked}
          tabIndex={-1}
          disabled={action.disabled}
          className={[
            "with-icon",
            action.danger ? "doku-danger" : "",
            action.divided ? "doku-tablemenu-divided" : "",
            action.checked === false ? "doku-tablemenu-off" : "",
          ]
            .filter(Boolean)
            .join(" ")}
          onClick={() => {
            onClose();
            action.run();
          }}
        >
          <Icon name={action.icon} small />
          {action.label}
        </button>
      ))}
    </div>
  );
  return createPortal(
    phone ? <div className="doku-sheet-backdrop">{items}</div> : items,
    document.body,
  );
}
