import { useEffect, useState } from "react";

/** Kleiner Knopf „Kopieren“: legt einen Text in die Zwischenablage und sagt kurz „Kopiert“.
    Ohne Zwischenablage (z. B. ohne HTTPS) bleibt er weg; der Text steht ja daneben. */
export function CopyButton({ value, label }: { value: string; label: string }) {
  const [state, setState] = useState<"idle" | "done" | "failed">("idle");
  useEffect(() => {
    if (state === "idle") {
      return;
    }
    const timer = window.setTimeout(() => setState("idle"), 2000);
    return () => window.clearTimeout(timer);
  }, [state]);
  if (typeof navigator === "undefined" || !navigator.clipboard) {
    return null;
  }
  return (
    <button
      type="button"
      className="button button-secondary copy-button"
      aria-label={label}
      title={label}
      onClick={() =>
        void navigator.clipboard.writeText(value).then(
          () => setState("done"),
          () => setState("failed"),
        )
      }
    >
      {state === "done" ? "Kopiert" : state === "failed" ? "Ging nicht" : "Kopieren"}
      <span className="visually-hidden" role="status">
        {state === "done" ? "In die Zwischenablage kopiert" : ""}
      </span>
    </button>
  );
}
