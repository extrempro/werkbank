import type { MouseEvent, ReactNode } from "react";
import { asReturn, fromHere, navigate, navigateBeside } from "../router";

interface LinkProps {
  to: string;
  children: ReactNode;
  className?: string;
  "aria-current"?: "page" | "true";
  /** Ganzer Name, wo nur ein Kürzel steht; enthält den sichtbaren Text */
  "aria-label"?: string;
  /** Tooltip, z. B. der ganze Name, wenn er gekürzt angezeigt wird */
  title?: string;
  /** Gleichrangige Seite, z. B. ein anderes Mitglied des Stacks: „Zurück“ bleibt dort dasselbe */
  beside?: boolean;
  /** Führt zurück zur Liste (z. B. im Pfad über der Seite): Sie öffnet an der alten Stelle */
  returns?: boolean;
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
export function Link({ to, children, className, title, beside, returns, ...aria }: LinkProps) {
  const onClick = (event: MouseEvent<HTMLAnchorElement>) => {
    if (!isPlainClick(event)) {
      return;
    }
    event.preventDefault();
    if (returns) {
      asReturn(() => navigate(to));
    } else if (beside) {
      navigateBeside(to);
    } else if (event.currentTarget.closest("main, dialog, [role='dialog']")) {
      fromHere(() => navigate(to));
    } else {
      navigate(to);
    }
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
