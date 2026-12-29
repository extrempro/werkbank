import { useEffect, useState } from "react";

/**
 * Vom Kopf der Seite zu einem Block im Überblick springen. Ist gerade ein anderer Reiter offen,
 * wechselt die Seite erst dorthin; der Fokus geht auf die Überschrift des Blocks.
 */
export function useJump(onOverview: boolean, openOverview: () => void): (id: string) => void {
  const [target, setTarget] = useState<{ id: string } | null>(null);
  useEffect(() => {
    if (!target || !onOverview) {
      return;
    }
    // Erst nach dem Zeichnen, sonst gewinnt das Hochscrollen beim Seitenwechsel
    const timer = window.setTimeout(() => {
      const heading = document.getElementById(target.id);
      heading?.closest("section")?.scrollIntoView({ block: "start" });
      heading?.focus({ preventScroll: true });
      setTarget(null);
    }, 0);
    return () => window.clearTimeout(timer);
  }, [target, onOverview]);
  return (id) => {
    if (!onOverview) {
      openOverview();
    }
    setTarget({ id });
  };
}
