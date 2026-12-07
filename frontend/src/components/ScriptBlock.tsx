import { useEffect, useId, useState } from "react";
import { Icon } from "./Icon";

/** Befehle zum Kopieren (z. B. PowerShell): Kopf mit Sprache und „Kopieren“, darunter der Text
 *  in fester Breite, scrollbar und mit der Tastatur erreichbar. Der Text wird nur angezeigt,
 *  nie ausgeführt. */
export function ScriptBlock({
  script,
  language,
  label,
}: {
  script: string;
  /** z. B. „PowerShell“ */
  language: string;
  /** Name für Screenreader und den Knopf, z. B. „Befehle für Exchange Online“ */
  label: string;
}) {
  const id = useId();
  const [state, setState] = useState<"idle" | "done" | "failed">("idle");
  useEffect(() => {
    if (state === "idle") {
      return;
    }
    const timer = window.setTimeout(() => setState("idle"), 2500);
    return () => window.clearTimeout(timer);
  }, [state]);
  const canCopy = typeof navigator !== "undefined" && Boolean(navigator.clipboard);
  return (
    <div className="script-block">
      <div className="script-block-bar">
        <span className="script-block-language" id={id}>
          {language}
        </span>
        {canCopy && (
          <button
            type="button"
            className="button with-icon"
            onClick={() =>
              void navigator.clipboard.writeText(script).then(
                () => setState("done"),
                () => setState("failed"),
              )
            }
          >
            <Icon name={state === "done" ? "haken" : "kopieren"} small />
            {state === "done" ? "Kopiert" : "Kopieren"}
          </button>
        )}
        <span className="visually-hidden" role="status">
          {state === "done" ? `${label} kopiert` : state === "failed" ? "Kopieren ging nicht" : ""}
        </span>
      </div>
      <pre tabIndex={0} aria-label={label} aria-describedby={id}>
        <code>{script}</code>
      </pre>
    </div>
  );
}
