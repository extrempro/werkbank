import type { MouseEvent, ReactNode } from "react";
import { navigate } from "../router";

interface LinkProps {
  to: string;
  children: ReactNode;
  className?: string;
  "aria-current"?: "page" | "true";
  /** Ganzer Name, wo nur ein Kürzel steht; enthält den sichtbaren Text */
  "aria-label"?: string;
  /** Tooltip, z. B. der ganze Name, wenn er gekürzt angezeigt wird */
  title?: string;
}

/**
 * Gewöhnlicher Linksklick ohne Zusatztaste? Nur dann bleibt der Wechsel in der Seite;
 * Strg-, Umschalt- oder Mittelklick öffnet wie gewohnt ein neues Tab oder Fenster.
 */
export function isPlainClick(event: MouseEvent<HTMLAnchorElement>): boolean {
  const modified = event.metaKey || event.ctrlKey || event.shiftKey || event.altKey;
  return !event.defaultPrevented && event.button === 0 && !modified;
}

/** Verweis innerhalb der Werkbank ohne Neuladen der Seite. */
export function Link({ to, children, className, title, ...aria }: LinkProps) {
  const onClick = (event: MouseEvent<HTMLAnchorElement>) => {
    if (!isPlainClick(event)) {
      return;
    }
    event.preventDefault();
    navigate(to);
    document.getElementById("inhalt")?.focus();
  };
  return (
    <a
      href={to}
      className={className}
      title={title}
      aria-current={aria["aria-current"]}
      aria-label={aria["aria-label"]}
      onClick={onClick}
    >
      {children}
    </a>
  );
}
