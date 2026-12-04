import { useEffect, useState } from "react";
import { Icon } from "./Icon";

/** Kopieren als kleines Symbol direkt hinter dem Wert: legt einen Text in die Zwischenablage
 *  und zeigt kurz einen Haken mit „Kopiert“ (design.md „Kopieren“). Der Name des Knopfs
 *  (`label`, z. B. „Anmeldename kopieren“) steht in `aria-label` und als Hinweis beim Zeigen.
 *  Ohne Zwischenablage (kein sicherer Kontext) erscheint er nicht. */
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
  const tone = state === "done" ? " is-done" : state === "failed" ? " is-failed" : "";
  return (
    <button
      type="button"
      className={`copy-icon${tone}`}
      aria-label={label}
      title={label}
      onClick={() =>
        void navigator.clipboard.writeText(value).then(
          () => setState("done"),
          () => setState("failed"),
        )
      }
    >
      <Icon name={state === "done" ? "haken" : state === "failed" ? "warnung" : "kopieren"} />
      {state !== "idle" && (
        <span className="copy-tip" aria-hidden="true">
          {state === "done" ? "Kopiert" : "Ging nicht"}
        </span>
      )}
      <span className="visually-hidden" role="status">
        {state === "done"
          ? "In die Zwischenablage kopiert"
          : state === "failed"
            ? "Kopieren ging nicht. Markiere den Wert und kopiere ihn selbst."
            : ""}
      </span>
    </button>
  );
}
