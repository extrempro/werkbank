import { useEffect, useState } from "react";

/** Vollbild: füllt das Fenster und, wo der Browser es erlaubt, den ganzen Bildschirm */
export function useFullScreen() {
  const [full, setFull] = useState(false);
  useEffect(() => {
    if (!full) {
      return;
    }
    const onLeave = () => document.fullscreenElement ?? setFull(false);
    document.addEventListener("fullscreenchange", onLeave);
    const leave = () => document.exitFullscreen().catch(() => undefined);
    let open = true;
    // Am iPhone gibt es das nicht, dort bleibt es beim gefüllten Fenster
    document.documentElement.requestFullscreen?.().then(
      () => (open ? undefined : leave()),
      () => undefined,
    );
    return () => {
      open = false;
      document.removeEventListener("fullscreenchange", onLeave);
      if (document.fullscreenElement) {
        void leave();
      }
    };
  }, [full]);
  return [full, setFull] as const;
}
