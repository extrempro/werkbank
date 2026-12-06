import type { Editor } from "@tiptap/react";
import { useEffect, useMemo, useState } from "react";
import { Icon } from "../../components/Icon";
import { InfoTip } from "../../components/InfoTip";
import { BoxTitle, type Collapse } from "./SideBox";
import { activeHeading, collectHeadings, goToHeading, type TocHeading } from "./toc";

/** Überschriften des Editors, aktuell gehalten (auch bei Änderungen anderer). */
export function useHeadings(editor: Editor | null, maxLevel = 3): TocHeading[] {
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    if (!editor) {
      return;
    }
    const onTransaction = ({ transaction }: { transaction: { docChanged: boolean } }) => {
      if (transaction.docChanged) {
        setRevision((value) => value + 1);
      }
    };
    editor.on("transaction", onTransaction);
    return () => {
      editor.off("transaction", onTransaction);
    };
  }, [editor]);
  return useMemo(() => {
    void revision;
    return editor && !editor.isDestroyed ? collectHeadings(editor.state.doc, maxLevel) : [];
  }, [editor, maxLevel, revision]);
}

/** Abschnitt, in dem die Ansicht steht; folgt dem Scrollen. */
function useActive(editor: Editor | null, headings: TocHeading[]): number {
  const [active, setActive] = useState(-1);
  useEffect(() => {
    if (!editor || headings.length === 0) {
      return;
    }
    let frame = 0;
    const update = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => setActive(activeHeading(editor, headings)));
    };
    update();
    window.addEventListener("scroll", update, { passive: true });
    window.addEventListener("resize", update);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("scroll", update);
      window.removeEventListener("resize", update);
    };
  }, [editor, headings]);
  return headings.length === 0 ? -1 : active;
}

/**
 * „Auf dieser Seite“: alle Überschriften als Liste mit Links, die aktuelle hervorgehoben.
 * Rechts dauerhaft neben dem Text, auf Tablet und Handy im Blatt „Inhalt und Kommentare“.
 */
export function DokuToc({
  editor,
  onHide,
  onPicked,
  collapse,
}: {
  editor: Editor | null;
  /** Kasten auf- und zuklappbar (Leiste neben dem Text) */
  collapse?: Collapse;
  /** Leiste ausblenden (nur neben dem Text) */
  onHide?: () => void;
  /** Nach dem Klick, z. B. um das Blatt zu schließen */
  onPicked?: () => void;
}) {
  const headings = useHeadings(editor);
  const active = useActive(editor, headings);
  return (
    <section
      className={`panel doku-side-panel doku-toc${collapse && !collapse.open ? " doku-box-closed" : ""}`}
      aria-labelledby="doku-toc-titel"
    >
      <div className="doku-toc-head">
        <BoxTitle id="doku-toc-titel" bodyId="doku-toc-inhalt" collapse={collapse}>
          Auf dieser Seite
        </BoxTitle>
        <InfoTip term="doku.inhalt" />
        {onHide && (
          <button
            type="button"
            className="row-button"
            aria-label="Seitenleiste ausblenden"
            title="Seitenleiste ausblenden"
            onClick={onHide}
          >
            <Icon name="pfeil-rechts" />
          </button>
        )}
      </div>
      {collapse && !collapse.open ? null : headings.length === 0 ? (
        <p className="small" id="doku-toc-inhalt">
          Die Seite hat noch keine Überschriften.
        </p>
      ) : (
        <nav aria-label="Inhalt der Seite" className="doku-toc-list" id="doku-toc-inhalt">
          <ul>
            {headings.map((heading, index) => (
              <li key={`${heading.pos}-${heading.text}`}>
                <a
                  href={`#ueberschrift-${index + 1}`}
                  className={`doku-toc-link doku-toc-level-${heading.level}`}
                  aria-current={index === active ? "location" : undefined}
                  onClick={(event) => {
                    event.preventDefault();
                    if (editor) {
                      onPicked?.();
                      // Erst nach dem Schließen des Blatts springen, sonst springt der Fokus zurück
                      window.setTimeout(() => goToHeading(editor, heading), onPicked ? 50 : 0);
                    }
                  }}
                >
                  {heading.text}
                </a>
              </li>
            ))}
          </ul>
        </nav>
      )}
    </section>
  );
}
