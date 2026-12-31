import type { MouseEvent, ReactNode } from "react";
import { asReturn, navigate, navigateBack, originNow } from "../router";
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
  /** Führt dorthin, woher man über einen Link kam, und nennt diese Seite; sonst gilt `to` */
  toOrigin?: boolean;
  /** `to` ist genauer als die Herkunft, z. B. das Gerät an seinem jetzigen Platz im Rack */
  exact?: boolean;
}

const pathOf = (url: string) => url.split("?")[0];

/**
 * Rücksprung zur übergeordneten Seite oder Liste: Pfeil und Ziel, ohne „Zurück zu …“.
 * Steht ganz oben über Bereichszeile und Überschrift (Regeln in docs/design.md,
 * Abschnitt „Zurück-Links“). Screenreader hören „Zurück: <Ziel>“.
 */
export function BackLink({
  to: fallback,
  children: name,
  onBack,
  className,
  compact = false,
  toOrigin = false,
  exact = false,
}: BackLinkProps) {
  const origin = toOrigin ? originNow() : null;
  const same = origin !== null && pathOf(origin.url) === pathOf(fallback);
  const to = origin && !exact ? origin.url : fallback;
  // Führt es ohnehin dorthin, bleibt der gewohnte Name
  const elsewhere = origin !== null && !same && !exact;
  const children = elsewhere ? origin.label : name;
  const onClick = (event: MouseEvent<HTMLAnchorElement>) => {
    const modified = event.metaKey || event.ctrlKey || event.shiftKey || event.altKey;
    if (event.defaultPrevented || event.button !== 0 || modified) {
      return;
    }
    event.preventDefault();
    if (onBack) {
      asReturn(onBack);
      return;
    }
    if (origin && (same || !exact)) {
      navigateBack(origin, to);
    } else if (exact) {
      navigate(to);
    } else {
      asReturn(() => navigate(to));
    }
    document.getElementById("inhalt")?.focus();
  };
  if (compact) {
    return (
      <a
        href={to}
        className={
          elsewhere
            ? "button button-secondary with-icon back-named"
            : "button button-secondary icon-button"
        }
        title={typeof children === "string" ? `Zurück: ${children}` : undefined}
        onClick={onClick}
      >
        <Icon name="zurueck" />
        {elsewhere ? (
          <>
            <span className="visually-hidden">Zurück:</span>{" "}
            <span className="back-name">{children}</span>
          </>
        ) : (
          <span className="visually-hidden">Zurück: {children}</span>
        )}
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

/** Auf Seiten im Menü, die sonst kein „Zurück“ brauchen: nur, wenn man von anderswo kam, z. B. aus
 *  einem Ticket. `section`: Wechsel innerhalb dieses Bereichs zählen nicht. */
export function OriginLink({ section }: { section: string }) {
  const origin = originNow();
  return origin && !pathOf(origin.url)?.startsWith(section) ? (
    <BackLink toOrigin to={section}>
      {origin.label}
    </BackLink>
  ) : null;
}
