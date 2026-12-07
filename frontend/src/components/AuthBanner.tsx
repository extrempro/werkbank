import { useEffect, useState } from "react";
import { AUTH_EVENT, stepUpLoginUrl, type AuthProblem } from "../api";

/**
 * Deutlicher Hinweis, wenn eine Änderung, das Laden einer Seite oder ein Export an einer zu
 * alten Anmeldung scheitert (Verwaltung, spec.md 6.1). Bietet die erneute Anmeldung an und
 * führt danach zurück.
 */
export function AuthBanner() {
  const [shown, setShown] = useState<"aendern" | "laden" | null>(null);

  useEffect(() => {
    const onProblem = (event: Event) => {
      const detail = (event as CustomEvent<AuthProblem>).detail;
      if (detail === "anmeldung-zu-alt") {
        setShown("aendern");
      } else if (detail === "anmeldung-zu-alt-laden") {
        // Eine gescheiterte Änderung bleibt die wichtigere Meldung
        setShown((current) => current ?? "laden");
      }
    };
    window.addEventListener(AUTH_EVENT, onProblem);
    return () => window.removeEventListener(AUTH_EVENT, onProblem);
  }, []);

  if (shown === null) {
    return null;
  }
  return (
    <div className="update-banner auth-banner" role="alert">
      {shown === "aendern" ? (
        <span>
          <strong>Bitte melde dich erneut an.</strong> Änderungen in der Verwaltung gehen zur
          Sicherheit nur kurz nach einer Anmeldung. Deine letzte Änderung wurde nicht gespeichert.
        </span>
      ) : (
        <span>
          <strong>Bitte melde dich erneut an.</strong> Diese Angaben zeigt die Werkbank zur
          Sicherheit nur kurz nach einer Anmeldung. Danach kommst du hierher zurück.
        </span>
      )}
      <a
        className="button button-primary"
        href={stepUpLoginUrl(window.location.pathname + window.location.search)}
      >
        Erneut anmelden
      </a>
      <button type="button" className="button button-secondary" onClick={() => setShown(null)}>
        Später
      </button>
    </div>
  );
}
