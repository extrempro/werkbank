import type { ComponentProps, MouseEvent } from "react";
import { fromHere, navigate } from "../router";

/*
 * Klickbare Zeilen (design.md, „Klickbare Zeilen“): Führt eine Zeile zu einem Detail, ist die
 * ganze Zeile anklickbar. Für Tastatur und Screenreader bleibt der Link oder Knopf im Titel
 * zuständig; die Zeile selbst bekommt keine Rolle und keinen Tabstopp.
 */

/** Bedienelemente in der Zeile behalten ihre eigene Aktion. */
const OWN_CONTROLS =
  "a, button, input, select, textarea, label, summary, [role='menuitem'], [contenteditable='true']";

function ownControl(target: EventTarget | null): boolean {
  return target instanceof Element && target.closest(OWN_CONTROLS) !== null;
}

/** Wer Text markiert (z. B. eine IP zum Kopieren), will nichts öffnen. */
function textSelected(): boolean {
  const selection = typeof window.getSelection === "function" ? window.getSelection() : null;
  return selection !== null && !selection.isCollapsed && selection.toString().trim() !== "";
}

function openInNewTab(href: string) {
  window.open(href, "_blank", "noopener");
}

export interface RowLinkOptions {
  /** Ziel in der Werkbank; Strg/Cmd- und Mittelklick öffnen es in einem neuen Tab. */
  href?: string;
  /** Statt eines Ziels: öffnet das Detail auf derselben Seite (z. B. Seitenblatt). */
  onOpen?: () => void;
  selected?: boolean;
  className?: string;
}

export interface RowLinkProps {
  className: string;
  onClick: (event: MouseEvent<HTMLElement>) => void;
  onAuxClick?: (event: MouseEvent<HTMLElement>) => void;
}

/** Eigenschaften für eine Tabellenzeile `<tr {...rowLink({ href })}>`. */
export function rowLink({
  href,
  onOpen,
  selected = false,
  className,
}: RowLinkOptions): RowLinkProps {
  const open = () =>
    fromHere(() => {
      if (onOpen) {
        onOpen();
      } else if (href) {
        navigate(href);
      }
    });
  return {
    className: ["row-link", selected ? "is-selected" : "", className ?? ""]
      .filter(Boolean)
      .join(" "),
    onClick: (event) => {
      if (event.defaultPrevented || event.button !== 0 || ownControl(event.target)) {
        return;
      }
      if (textSelected()) {
        return;
      }
      if (href && (event.ctrlKey || event.metaKey)) {
        openInNewTab(href);
        return;
      }
      open();
    },
    onAuxClick: href
      ? (event) => {
          if (event.button === 1 && !ownControl(event.target)) {
            event.preventDefault();
            openInNewTab(href);
          }
        }
      : undefined,
  };
}

/** Tabellenzeile als Komponente, wenn das Öffnen auf Refs der Seite zugreift. */
export function LinkRow({
  href,
  onOpen,
  selected,
  className,
  children,
  ...rest
}: RowLinkOptions & Omit<ComponentProps<"tr">, "onClick" | "onAuxClick" | "className">) {
  return (
    <tr {...rest} {...rowLink({ href, onOpen, selected, className })}>
      {children}
    </tr>
  );
}
