import { useEffect, useState, type RefObject } from "react";

interface Entry {
  id: string;
  title: string;
  /** Stand aus dem Kennzeichen im Kopf des Kastens, z. B. „eingerichtet“ */
  status: string | null;
  ok: boolean;
}

function read(root: HTMLElement): Entry[] {
  return [...root.querySelectorAll<HTMLElement>("section.panel")].flatMap((section) => {
    const id = section.getAttribute("aria-labelledby");
    const heading = id ? document.getElementById(id) : null;
    if (!id || !heading || !section.contains(heading)) {
      return [];
    }
    const pill = section.querySelector<HTMLElement>(".panel-head .pill");
    return [
      {
        id,
        // Nur der Text der Überschrift, ohne Knöpfe darin (z. B. das Info-Symbol)
        title: [...heading.childNodes]
          .filter((node) => !(node instanceof HTMLElement && node.querySelector("button, svg")))
          .filter((node) => !(node instanceof HTMLButtonElement))
          .map((node) => node.textContent ?? "")
          .join("")
          .trim(),
        status: pill?.textContent?.trim() || null,
        ok: pill?.classList.contains("pill-ok") ?? false,
      },
    ];
  });
}

/**
 * „Auf dieser Seite“ für lange Sammelseiten (Verwaltung): je Kasten ein Sprung zur Überschrift,
 * dazu sein Stand, wie ihn der Kasten selbst im Kopf zeigt. Die Kästen laden einzeln, deshalb
 * liest die Liste sie nach jeder Änderung neu.
 */
export function SectionIndex({
  container,
  unsaved = [],
}: {
  container: RefObject<HTMLElement | null>;
  unsaved?: readonly string[];
}) {
  const [entries, setEntries] = useState<Entry[]>([]);
  useEffect(() => {
    const root = container.current;
    if (!root) {
      return;
    }
    const update = () =>
      setEntries((previous) => {
        const next = read(root);
        return JSON.stringify(next) === JSON.stringify(previous) ? previous : next;
      });
    update();
    const observer = new MutationObserver(update);
    observer.observe(root, { childList: true, subtree: true, characterData: true });
    return () => observer.disconnect();
  }, [container]);

  if (entries.length < 3) {
    return null;
  }
  return (
    <nav className="panel section-index" aria-label="Auf dieser Seite">
      <p className="section-index-title">Auf dieser Seite</p>
      <ul>
        {entries.map((entry) => (
          <li key={entry.id}>
            <a href={`#${entry.id}`}>{entry.title}</a>
            {entry.status && (
              <span className={entry.ok ? "pill pill-ok" : "pill pill-neutral"}>
                {entry.status}
              </span>
            )}
            {unsaved.includes(entry.title) && (
              <span className="pill pill-todo">nicht gespeichert</span>
            )}
          </li>
        ))}
      </ul>
    </nav>
  );
}
