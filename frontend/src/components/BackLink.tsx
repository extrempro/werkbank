import type { MouseEvent, ReactNode } from "react";
import { navigate } from "../router";
import { Icon } from "./Icon";

interface BackLinkProps {
  /** Ziel des Rücksprungs (echte Adresse, auch für „In neuem Tab öffnen“) */
  to: string;
  /** Sichtbar nur das Ziel, z. B. „Einstellungen“ oder „Alle Geräte“ */
  children: ReactNode;
  /** Statt zu navigieren etwas auf derselben Seite tun, z. B. das Detail schließen */
  onBack?: () => void;
  /** Zusatzklasse, z. B. `case-back` (nur am Handy und Tablet sichtbar) */
  className?: string;
  /** Nur der Pfeil, neben der Überschrift einer Seite mit kompaktem Kopf (design.md) */
  compact?: boolean;
}

/**
 * Rücksprung zur übergeordneten Seite oder Liste: Pfeil und Ziel, ohne „Zurück zu …“.
 * Steht ganz oben über Bereichszeile und Überschrift (Regeln in docs/design.md,
 * Abschnitt „Zurück-Links“). Screenreader hören „Zurück: <Ziel>“.
 */
export function BackLink({ to, children, onBack, className, compact = false }: BackLinkProps) {
  const onClick = (event: MouseEvent<HTMLAnchorElement>) => {
    const modified = event.metaKey || event.ctrlKey || event.shiftKey || event.altKey;
    if (event.defaultPrevented || event.button !== 0 || modified) {
      return;
    }
    event.preventDefault();
    if (onBack) {
      onBack();
      return;
    }
    navigate(to);
    document.getElementById("inhalt")?.focus();
  };
  if (compact) {
    return (
      <a
        href={to}
        className="button button-secondary icon-button"
        title={typeof children === "string" ? `Zurück: ${children}` : undefined}
        onClick={onClick}
      >
        <Icon name="zurueck" />
        <span className="visually-hidden">Zurück: {children}</span>
      </a>
    );
  }
  return (
    <a href={to} className={className ? `back-link ${className}` : "back-link"} onClick={onClick}>
      <Icon name="zurueck" />
      <span className="visually-hidden">Zurück:</span> {children}
    </a>
  );
}
