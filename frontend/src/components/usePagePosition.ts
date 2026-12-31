import { isValidElement, useLayoutEffect, useRef, type ReactNode } from "react";
import { positionNow } from "../router";

/** So lange darf eine Seite laden, bis die alte Stelle nicht mehr gesucht wird */
const RESTORE_MS = 10_000;

/** Wer selbst scrollt oder klickt, wird nicht mehr an die alte Stelle geholt. */
const OWN_MOVES = ["wheel", "touchmove", "keydown", "pointerdown"] as const;

const scrollTo = (top: number) => {
  if (Math.round(window.scrollY) !== top) {
    window.scrollTo({ top, behavior: "instant" });
  }
};

/**
 * Bringt die Seite an die Stelle `top`, sobald sie lang genug ist: Listen laden erst nach.
 * Gibt zurück, womit man das Warten beendet.
 */
function restore(top: number): () => void {
  const most = () => document.documentElement.scrollHeight - window.innerHeight;
  scrollTo(Math.max(0, Math.min(top, most())));
  if (most() >= top || typeof ResizeObserver === "undefined") {
    return () => undefined;
  }
  const watch = new ResizeObserver(() => {
    scrollTo(Math.max(0, Math.min(top, most())));
    if (most() >= top) {
      stop();
    }
  });
  const timer = window.setTimeout(() => stop(), RESTORE_MS);
  const stop = () => {
    watch.disconnect();
    window.clearTimeout(timer);
    OWN_MOVES.forEach((name) => window.removeEventListener(name, stop));
  };
  OWN_MOVES.forEach((name) => window.addEventListener(name, stop, { passive: true }));
  watch.observe(document.body);
  return stop;
}

/** Auf schmalen Bildschirmen ersetzt der gewählte Eintrag seine Liste, statt daneben zu stehen. */
const listHidden = () =>
  [...document.querySelectorAll("main .case-list, main .list-only")].some(
    (list) => getComputedStyle(list).display === "none",
  );

/**
 * Eine andere Seite beginnt oben, „Zurück“ führt an die alte Stelle. Ohne das übernähme der
 * Browser die Stelle der vorigen Seite. Dieselbe Seite (gleiche Komponente, gleicher `key`) mit
 * einem anderen Reiter oder einer anderen Auswahl bleibt stehen, auch wenn sich der Pfad ändert.
 * `section` trennt Seiten, die sich Komponente und `key` teilen.
 */
export function usePagePosition(page: ReactNode, path: string, section?: string): void {
  const type = isValidElement(page) ? page.type : null;
  const key = isValidElement(page) ? page.key : null;
  const shown = useRef({ type, key, section, path, alone: false });
  useLayoutEffect(() => {
    // Beim ersten Anzeigen und nach dem Neuladen gilt, was der Browser macht
    const before = shown.current;
    const alone = listHidden();
    shown.current = { type, key, section, path, alone };
    const same = before.type === type && before.key === key && before.section === section;
    if (same && (before.path === path || (!alone && !before.alone))) {
      return;
    }
    return restore(positionNow() ?? 0);
  }, [type, key, path, section]);
}
