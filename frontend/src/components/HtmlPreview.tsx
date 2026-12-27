import { useEffect, useRef, useState } from "react";

/** Nachrichten zwischen Werkbank und Vorschau, wie auf dem Server (tools/html_preview.py). */
const PREVIEW_MESSAGE = "werkbank-html-vorschau";
const PREVIEW_READY = "werkbank-html-bereit";

/** Wartezeit nach dem Tippen, bevor die Vorschau neu gezeichnet wird. */
const PREVIEW_DELAY = 250;

/**
 * Fremdes HTML ansehen, ohne ihm zu trauen: eine eigene Seite der Werkbank im iframe mit enger
 * Sicherheitsrichtlinie (kein Zugriff auf Konto und Werkbank, keine Skripte aus dem HTML). Der
 * Inhalt bleibt im Browser und kommt über einen eigenen Nachrichtenkanal hinein.
 */
export function HtmlPreview({
  src,
  title,
  html,
  className = "",
}: {
  /** Adresse der leeren Vorschau-Seite */
  src: string;
  title: string;
  html: string;
  className?: string;
}) {
  // Kanal zur Vorschau; jede neue Meldung „bereit“ (auch nach Neuladen) bringt einen neuen.
  const [port, setPort] = useState<MessagePort | null>(null);
  const frame = useRef<HTMLIFrameElement>(null);

  // Die Vorschau meldet sich, sobald sie bereit ist (auch nach jedem Neuladen des Rahmens).
  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      if (
        event.source === frame.current?.contentWindow &&
        (event.data as { type?: unknown } | null)?.type === PREVIEW_READY &&
        event.ports[0]
      ) {
        setPort(event.ports[0]);
      }
    };
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, []);

  useEffect(() => {
    if (!port) {
      return undefined;
    }
    const timer = window.setTimeout(
      () => port.postMessage({ type: PREVIEW_MESSAGE, html }),
      PREVIEW_DELAY,
    );
    return () => window.clearTimeout(timer);
  }, [html, port]);

  useEffect(() => () => port?.close(), [port]);

  return (
    <iframe
      ref={frame}
      className={`html-editor-frame ${className}`.trim()}
      title={title}
      src={src}
      sandbox="allow-scripts"
      referrerPolicy="no-referrer"
      // Mit der Tastatur erreichbar, damit sich eine lange Vorschau scrollen lässt
      tabIndex={0}
    />
  );
}
