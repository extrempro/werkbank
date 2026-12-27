import { stickyBarHeight } from "./stickyBar";
import type { Editor } from "@tiptap/react";
import type { Node as PmNode } from "@tiptap/pm/model";

/** Eine Überschrift der Seite für das Inhaltsverzeichnis. */
export interface TocHeading {
  level: number;
  text: string;
  /** Stelle im Dokument (zum Springen) */
  pos: number;
  /** Nummer wie „2.1“ (nur bei nummerierten Verzeichnissen genutzt) */
  number: string;
}

/** Überschriften bis zur Ebene `maxLevel`, ohne leere, mit fortlaufender Nummer. */
export function collectHeadings(doc: PmNode, maxLevel = 3): TocHeading[] {
  const found: TocHeading[] = [];
  const counters = [0, 0, 0];
  doc.descendants((node, pos) => {
    if (node.type.name !== "heading") {
      // In Tabellen, Listen und Hinweisen stehen keine Überschriften des Verzeichnisses
      return node.type.name === "doc";
    }
    const level = Number(node.attrs.level) || 1;
    const text = node.textContent.trim();
    if (level > maxLevel || !text) {
      return false;
    }
    counters[level - 1] = (counters[level - 1] ?? 0) + 1;
    for (let deeper = level; deeper < counters.length; deeper++) {
      counters[deeper] = 0;
    }
    const number = counters
      .slice(0, level)
      .map((value) => String(value || 1))
      .join(".");
    found.push({ level, text, pos, number });
    return false;
  });
  return found;
}

function reducedMotion(): boolean {
  return typeof window.matchMedia === "function"
    ? window.matchMedia("(prefers-reduced-motion: reduce)").matches
    : true;
}

/** Zur Überschrift springen: sichtbar machen und den Fokus dorthin setzen. */
export function goToHeading(editor: Editor, heading: TocHeading): void {
  const dom = editor.view.nodeDOM(heading.pos);
  if (!(dom instanceof HTMLElement)) {
    return;
  }
  dom.scrollIntoView({ behavior: reducedMotion() ? "auto" : "smooth", block: "start" });
  if (editor.isEditable) {
    editor
      .chain()
      .setTextSelection(heading.pos + 1)
      .run();
    editor.view.focus();
  } else {
    // Lesen: Überschrift fokussierbar machen, damit Screenreader und Tastatur dort weitermachen
    dom.setAttribute("tabindex", "-1");
    dom.focus({ preventScroll: true });
    dom.addEventListener("blur", () => dom.removeAttribute("tabindex"), { once: true });
  }
}

/** Index der Überschrift, in deren Abschnitt die Ansicht gerade steht (oder -1). */
export function activeHeading(
  editor: Editor,
  headings: TocHeading[],
  offset = 120 + stickyBarHeight(),
): number {
  let active = -1;
  headings.forEach((heading, index) => {
    const dom = editor.view.nodeDOM(heading.pos);
    if (dom instanceof HTMLElement && dom.getBoundingClientRect().top <= offset) {
      active = index;
    }
  });
  return active;
}
