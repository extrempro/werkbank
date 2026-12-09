import { useEffect, useSyncExternalStore } from "react";
import { Icon } from "./Icon";

/*
 * Lesemodus für Seiten, die man vor allem liest (Doku, Handbuch, Neuigkeiten, Ticket, Projekt):
 * Menü, Bereichsleiste und Knopfleisten verschwinden, der Inhalt steht mittig in Lesebreite mit
 * etwas größerer Schrift (styles.css, `[data-lesemodus]`). Esc oder „Lesemodus beenden“ schaltet
 * zurück; beim Verlassen der Seite endet er von selbst. Nicht gespeichert.
 * Elemente, die im Lesemodus stören (Werkzeugleisten, Bearbeiten), bekommen die Klasse `no-read`.
 */

const root = () => document.documentElement;
const isOn = () => root().dataset.lesemodus === "an";

export function setReadingMode(on: boolean): void {
  if (on) {
    root().dataset.lesemodus = "an";
  } else {
    delete root().dataset.lesemodus;
  }
}

function subscribe(listener: () => void): () => void {
  const observer = new MutationObserver(listener);
  observer.observe(root(), { attributes: true, attributeFilter: ["data-lesemodus"] });
  return () => observer.disconnect();
}

export function useReadingMode(): boolean {
  return useSyncExternalStore(subscribe, isOn);
}

/** Knopf „Lesemodus“ für den Kopf einer Leseseite. */
export function ReadingModeButton({ className = "" }: { className?: string }) {
  const on = useReadingMode();

  useEffect(() => {
    if (!on) {
      return;
    }
    const onKey = (event: KeyboardEvent) => {
      // Esc beendet nur, wenn kein Dialog offen ist (der schließt sich selbst)
      if (event.key === "Escape" && !document.querySelector("dialog[open], [role='dialog']")) {
        setReadingMode(false);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [on]);

  // Seite verlassen: Lesemodus aus
  useEffect(() => () => setReadingMode(false), []);

  return (
    <button
      type="button"
      className={`button button-secondary with-icon reading-mode-button ${className}`.trim()}
      aria-pressed={on}
      onClick={() => setReadingMode(!on)}
    >
      <Icon name="lesemodus" />
      {on ? "Lesemodus beenden" : "Lesemodus"}
    </button>
  );
}
