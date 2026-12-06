import { useEffect, useState } from "react";
import { withLeaveGuard } from "../router";
import { UPDATE_EVENT, applyUpdate } from "../sw-register";
import { Icon } from "./Icon";

const LATER_KEY = "werkbank-update-spaeter";
const NEWS_KEY = "werkbank-nach-update-neuigkeiten";
/** „Später“ blendet die Karte so lange aus. */
export const UPDATE_LATER_MS = 4 * 60 * 60 * 1000;

function laterUntil(): number {
  try {
    return Number(window.localStorage.getItem(LATER_KEY)) || 0;
  } catch {
    return 0;
  }
}

/** Nach dem Neuladen über „Was ist neu?“: einmal true, danach false. */
export function openNewsAfterUpdate(): boolean {
  try {
    if (window.localStorage.getItem(NEWS_KEY) === "1") {
      window.localStorage.removeItem(NEWS_KEY);
      return true;
    }
  } catch {
    // ohne Speicher keine Weiterleitung
  }
  return false;
}

/**
 * Hinweis auf eine neue Version als schwebende Karte (PC unten rechts, Handy unten). Gewechselt
 * wird erst nach Klick (spec.md, Kapitel 11); ungesicherte Eingaben fragen vorher nach.
 */
export function UpdateBanner({ releaseNotes = false }: { releaseNotes?: boolean }) {
  const [worker, setWorker] = useState<ServiceWorker | null>(null);
  const [hiddenUntil, setHiddenUntil] = useState(laterUntil);
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    const onUpdate = (event: Event) => {
      setWorker((event as CustomEvent<ServiceWorker>).detail);
      setNow(Date.now());
    };
    window.addEventListener(UPDATE_EVENT, onUpdate);
    return () => window.removeEventListener(UPDATE_EVENT, onUpdate);
  }, []);

  useEffect(() => {
    if (!worker || hiddenUntil <= now) {
      return;
    }
    // Nach „Später“ kommt die Karte von selbst wieder
    const timer = window.setTimeout(() => setNow(Date.now()), hiddenUntil - now + 1000);
    return () => window.clearTimeout(timer);
  }, [worker, hiddenUntil, now]);

  if (!worker || hiddenUntil > now) {
    return null;
  }
  const reload = (news: boolean) =>
    withLeaveGuard(() => {
      try {
        window.localStorage.removeItem(LATER_KEY);
        if (news) {
          window.localStorage.setItem(NEWS_KEY, "1");
        }
      } catch {
        // ohne Speicher geht es trotzdem weiter
      }
      applyUpdate(worker);
    });
  const later = () => {
    const until = Date.now() + UPDATE_LATER_MS;
    try {
      window.localStorage.setItem(LATER_KEY, String(until));
    } catch {
      // ohne Speicher gilt „Später“ bis zum Neuladen
    }
    setHiddenUntil(until);
    setNow(Date.now());
  };
  return (
    <aside className="update-card" role="status" aria-label="Neue Version">
      <div className="update-card-head">
        <Icon name="wiederholen" />
        <div>
          <p className="update-card-title">Neue Version verfügbar</p>
          <p className="update-card-text">
            Eine neue Version der Werkbank ist bereit. Neu geladen wird erst, wenn du es willst.
          </p>
        </div>
        <button
          type="button"
          className="row-button"
          aria-label="Später"
          title="Später"
          onClick={later}
        >
          <Icon name="schliessen" />
        </button>
      </div>
      <div className="update-card-actions">
        {releaseNotes && (
          <button type="button" className="button button-secondary" onClick={() => reload(true)}>
            Was ist neu?
          </button>
        )}
        <button type="button" className="button button-primary" onClick={() => reload(false)}>
          Neu laden
        </button>
      </div>
    </aside>
  );
}
