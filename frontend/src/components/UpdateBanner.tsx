import { useEffect, useState } from "react";
import { NEWS_PATH } from "../navigation";
import { CURRENT_VERSION } from "../releaseInfo";
import { navigate, withLeaveGuard } from "../router";
import { UPDATE_EVENT, applyUpdate, updateAvailable } from "../sw-register";
import { Icon } from "./Icon";
import { IconButton } from "./IconButton";

const LATER_KEY = "werkbank-update-spaeter";
/** Je Fenster: Version vor dem Neuladen über die Karte */
const FROM_KEY = "werkbank-update-von";
/** „Später“ blendet die Karte so lange aus. */
export const UPDATE_LATER_MS = 4 * 60 * 60 * 1000;

function laterUntil(): number {
  try {
    return Number(window.localStorage.getItem(LATER_KEY)) || 0;
  } catch {
    return 0;
  }
}

/** Hat dieses Fenster gerade über die Karte auf eine andere Version gewechselt? */
function justUpdated(): boolean {
  try {
    const from = window.sessionStorage.getItem(FROM_KEY);
    return from !== null && from !== CURRENT_VERSION;
  } catch {
    return false;
  }
}

function reload(): void {
  withLeaveGuard(() => {
    try {
      window.localStorage.removeItem(LATER_KEY);
      window.sessionStorage.setItem(FROM_KEY, CURRENT_VERSION);
    } catch {
      // ohne Speicher geht es trotzdem weiter
    }
    void applyUpdate();
  });
}

/**
 * Hinweis auf eine neue Version als schwebende Karte (PC unten rechts, Handy unten). Gewechselt
 * wird erst nach Klick (spec.md, Kapitel 11); ungesicherte Eingaben fragen vorher nach. Was neu
 * ist, bietet die Karte erst nach dem Neuladen an: Vorher kennt die Seite die Neuigkeiten nicht.
 */
export function UpdateBanner({ releaseNotes = false }: { releaseNotes?: boolean }) {
  const [available, setAvailable] = useState(updateAvailable);
  const [updated, setUpdated] = useState(justUpdated);
  const [hiddenUntil, setHiddenUntil] = useState(laterUntil);
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    const onUpdate = () => {
      setAvailable(true);
      setNow(Date.now());
    };
    window.addEventListener(UPDATE_EVENT, onUpdate);
    // Meldung zwischen dem ersten Anzeigen und dem Anmelden des Listeners
    if (updateAvailable()) {
      onUpdate();
    }
    return () => window.removeEventListener(UPDATE_EVENT, onUpdate);
  }, []);

  useEffect(() => {
    if (!available || hiddenUntil <= now) {
      return;
    }
    // Nach „Später“ kommt die Karte von selbst wieder
    const timer = window.setTimeout(() => setNow(Date.now()), hiddenUntil - now + 1000);
    return () => window.clearTimeout(timer);
  }, [available, hiddenUntil, now]);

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
  const closeUpdated = () => {
    try {
      window.sessionStorage.removeItem(FROM_KEY);
    } catch {
      // ohne Speicher erscheint die Karte ohnehin nicht wieder
    }
    setUpdated(false);
  };

  if (available && hiddenUntil <= now) {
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
          <IconButton icon="schliessen" variant="ghost" label="Später" onClick={later} />
        </div>
        <div className="update-card-actions">
          <button type="button" className="button button-primary" onClick={reload}>
            Neu laden
          </button>
        </div>
      </aside>
    );
  }
  if (updated && releaseNotes) {
    return (
      <aside className="update-card" role="status" aria-label="Aktualisiert">
        <div className="update-card-head">
          <Icon name="haken" />
          <div>
            <p className="update-card-title">Werkbank ist aktuell</p>
            <p className="update-card-text">Du arbeitest jetzt mit Version {CURRENT_VERSION}.</p>
          </div>
          <IconButton icon="schliessen" variant="ghost" label="Schließen" onClick={closeUpdated} />
        </div>
        <div className="update-card-actions">
          <button
            type="button"
            className="button button-secondary"
            onClick={() => {
              closeUpdated();
              navigate(NEWS_PATH);
            }}
          >
            Was ist neu?
          </button>
        </div>
      </aside>
    );
  }
  return null;
}
