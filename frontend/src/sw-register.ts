import { NAVIGATE_EVENT } from "./router";

/** Diese Seite ist älter als die Version auf dem Server (components/UpdateBanner.tsx). */
export const UPDATE_EVENT = "werkbank:update-available";

/** Frühestens nach dieser Zeit wird erneut nach einer neuen Version gefragt. */
export const UPDATE_CHECK_MIN_MS = 60 * 1000;
/** Eine offene Seite fragt in diesem Abstand von selbst nach. */
export const UPDATE_CHECK_INTERVAL_MS = 5 * 60 * 1000;
/** So lange darf der neue Service Worker zum Übernehmen brauchen, dann lädt die Seite trotzdem. */
export const RELOAD_FALLBACK_MS = 2000;

let available = false;
let reloadRequested = false;

/** Wurde schon eine neue Version gemeldet? Für Anzeigen, die erst nach der Meldung entstehen. */
export function updateAvailable(): boolean {
  return available;
}

function reloadPage(): void {
  reloadRequested = false;
  window.location.reload();
}

/**
 * Auf die neue Version wechseln: Ein wartender Service Worker übernimmt zuerst, dann lädt die
 * Seite neu. Wartet keiner, weil schon ein anderes Fenster gewechselt hat, lädt sie sofort.
 */
export async function applyUpdate(): Promise<void> {
  const registration = await navigator.serviceWorker?.getRegistration().catch(() => undefined);
  if (!registration?.waiting) {
    reloadPage();
    return;
  }
  reloadRequested = true;
  registration.waiting.postMessage("SKIP_WAITING");
  window.setTimeout(() => {
    if (reloadRequested) {
      reloadPage();
    }
  }, RELOAD_FALLBACK_MS);
}

/**
 * Vergleicht das eigene Hauptskript mit dem, das der Server jetzt ausliefert (der Name ändert
 * sich mit jeder Version). Nach F5 läuft schon die neue Version, obwohl der neue Service Worker
 * noch wartet; dann gibt es nichts zu melden. `null`: nicht festzustellen, z. B. ohne Netz.
 */
export async function isPageOutdated(): Promise<boolean | null> {
  const own = document.querySelector('script[type="module"][src*="/assets/"]')?.getAttribute("src");
  if (!own) {
    return null;
  }
  try {
    const response = await fetch("/", { cache: "no-store" });
    return response.ok ? !(await response.text()).includes(`"${own}"`) : null;
  } catch {
    return null;
  }
}

function announce(): void {
  available = true;
  window.dispatchEvent(new Event(UPDATE_EVENT));
}

/** Ein neuer Service Worker ist da: melden, außer diese Seite ist nachweislich schon neu. */
async function onNewWorker(): Promise<void> {
  if ((await isPageOutdated()) !== false) {
    announce();
  }
}

/**
 * Fragt regelmäßig nach einer neuen Version. Ohne das prüft der Browser nur beim Laden
 * einer Seite; die Werkbank wechselt ihre Seiten aber ohne Neuladen, sodass ein offenes
 * Fenster eine neue Version sonst nie bemerkt.
 * Gefragt wird im festen Abstand, beim Seitenwechsel, wenn das Fenster wieder nach vorn kommt
 * und wenn das Netz zurückkommt, aber nie öfter als einmal in der Minute.
 */
export function watchForUpdates(registration: { update: () => Promise<unknown> }): void {
  let last = Date.now();
  const check = () => {
    if (document.visibilityState !== "visible" || Date.now() - last < UPDATE_CHECK_MIN_MS) {
      return;
    }
    last = Date.now();
    // Ohne Netz schlägt die Anfrage fehl; der nächste Anlass versucht es wieder.
    registration.update().catch(() => undefined);
  };
  window.setInterval(check, UPDATE_CHECK_INTERVAL_MS);
  document.addEventListener("visibilitychange", check);
  window.addEventListener("focus", check);
  window.addEventListener("online", check);
  window.addEventListener(NAVIGATE_EVENT, check);
}

function watchInstalling(registration: ServiceWorkerRegistration): void {
  registration.addEventListener("updatefound", () => {
    const installing = registration.installing;
    installing?.addEventListener("statechange", () => {
      if (installing.state === "installed" && navigator.serviceWorker.controller) {
        void onNewWorker();
      }
    });
  });
}

/** Registriert den Service Worker und meldet neue Versionen an die Oberfläche. */
export function registerServiceWorker(): void {
  if (!("serviceWorker" in navigator) || import.meta.env.DEV) {
    return;
  }
  // Eine nachgeladene Datei fehlt: Meist hat der Server schon eine neue Version.
  window.addEventListener("vite:preloadError", () => {
    void isPageOutdated().then((outdated) => outdated && announce());
  });
  window.addEventListener("load", () => {
    // Beim allerersten Besuch übernimmt der Service Worker ebenfalls (clients.claim).
    let controlled = navigator.serviceWorker.controller !== null;
    navigator.serviceWorker
      .register("/sw.js")
      .then((registration) => {
        if (registration.waiting && navigator.serviceWorker.controller) {
          void onNewWorker();
        }
        watchForUpdates(registration);
        watchInstalling(registration);
      })
      .catch(() => undefined);

    // Neu geladen wird nur in dem Fenster, in dem die Person es angestoßen hat. In allen
    // anderen bleiben Eingaben stehen; dort erscheint die Karte.
    navigator.serviceWorker.addEventListener("controllerchange", () => {
      if (reloadRequested) {
        reloadPage();
      } else if (controlled) {
        void onNewWorker();
      }
      controlled = true;
    });
  });
}
