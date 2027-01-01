import { useEffect, useId, useRef, useState, type KeyboardEvent } from "react";
import { Icon, type IconName } from "./Icon";
import { IconButton } from "./IconButton";

export interface MenuAction {
  label: string;
  icon: IconName;
  run: () => void;
}

/** Datei vom Server laden statt etwas auszuführen */
export interface MenuDownload {
  label: string;
  icon: IconName;
  download: string;
}

/**
 * Seltene Aktionen hinter dem Symbol „mehr“ (design.md, „Buttons und Aktionen“). Die Hauptaktion
 * steht immer als eigener Knopf daneben. Tastatur wie im Kontomenü: Pfeiltasten, Pos1/Ende, Esc
 * schließt und gibt den Fokus zurück.
 */
export function MenuButton({
  label = "Weitere Aktionen",
  actions,
}: {
  label?: string;
  actions: readonly (MenuAction | MenuDownload)[];
}) {
  const [open, setOpen] = useState(false);
  const wrap = useRef<HTMLDivElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  const id = useId();
  const items = () => [...(menu.current?.querySelectorAll<HTMLElement>("[role=menuitem]") ?? [])];
  const close = () => {
    setOpen(false);
    wrap.current?.querySelector("button")?.focus();
  };

  useEffect(() => {
    if (!open) {
      return;
    }
    menu.current?.querySelector<HTMLElement>("[role=menuitem]")?.focus();
    const onPointer = (event: PointerEvent) => {
      if (event.target instanceof Node && !wrap.current?.contains(event.target)) {
        setOpen(false);
      }
    };
    document.addEventListener("pointerdown", onPointer);
    return () => document.removeEventListener("pointerdown", onPointer);
  }, [open]);

  const onKeyDown = (event: KeyboardEvent) => {
    const list = items();
    const index = list.findIndex((item) => item === document.activeElement);
    const targets: Partial<Record<string, number>> = {
      ArrowDown: index + 1,
      ArrowUp: index - 1,
      Home: 0,
      End: list.length - 1,
    };
    const target = targets[event.key];
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      close();
    } else if (event.key === "Tab") {
      setOpen(false);
    } else if (target !== undefined) {
      event.preventDefault();
      list[(target + list.length) % list.length]?.focus();
    }
  };

  return (
    <div ref={wrap} className="menu-button">
      <IconButton
        icon="mehr"
        label={label}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        onClick={() => setOpen(!open)}
      />
      {open && (
        <div
          ref={menu}
          id={id}
          role="menu"
          tabIndex={-1}
          aria-label={label}
          className="account-menu menu-button-list"
          onKeyDown={onKeyDown}
        >
          {actions.map((action) =>
            "download" in action ? (
              <a
                key={action.label}
                role="menuitem"
                tabIndex={-1}
                href={action.download}
                download
                onClick={close}
              >
                <Icon name={action.icon} />
                {action.label}
              </a>
            ) : (
              <button
                key={action.label}
                type="button"
                role="menuitem"
                tabIndex={-1}
                onClick={() => {
                  // Erst den Fokus zurück an den Knopf: Dorthin kehrt er nach einem Fenster zurück
                  close();
                  action.run();
                }}
              >
                <Icon name={action.icon} />
                {action.label}
              </button>
            ),
          )}
        </div>
      )}
    </div>
  );
}
