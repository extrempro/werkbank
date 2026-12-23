import { useEffect, useRef, useState } from "react";
import { openPdf, renderPage, type OpenedPdf } from "../tools/image-convert/pdfread";
import { Icon } from "./Icon";
import { IconButton } from "./IconButton";

/** Auflösung der gezeichneten Seite: auch vergrößert noch scharf */
const PREVIEW_DPI = 200;
const ZOOMS = [100, 150, 200] as const;
const PHONE = "(max-width: 760px)";

function startsOpen(): boolean {
  return typeof window.matchMedia !== "function" || !window.matchMedia(PHONE).matches;
}

/**
 * Vorschau einer PDF neben einer Maske: pdf.js zeichnet die Seiten im Browser, die Datei geht
 * dafür nirgends hin. Blättern, vergrößern und ausblenden; am Handy anfangs ausgeblendet.
 * Wechselt die Datei, gehört ein neuer `key` dazu.
 */
export function PdfPreview({
  source,
  name,
}: {
  /** Gewählte Datei oder Adresse eines gespeicherten Belegs in der Werkbank */
  source: File | string;
  name: string;
}) {
  const [open, setOpen] = useState(startsOpen);
  return (
    <div className="pdf-preview">
      <button
        type="button"
        className="button button-ghost with-icon"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        <Icon name={open ? "pfeil-unten" : "pfeil-rechts"} small />
        Vorschau
      </button>
      {open && <PdfPages source={source} name={name} />}
    </div>
  );
}

function PdfPages({ source, name }: { source: File | string; name: string }) {
  const sheet = useRef<HTMLDivElement>(null);
  const [pdf, setPdf] = useState<OpenedPdf | null>(null);
  const [page, setPage] = useState(1);
  const [zoom, setZoom] = useState(0);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    let opened: OpenedPdf | null = null;
    const load = async () => {
      let file: Blob;
      if (typeof source === "string") {
        const response = await fetch(source, { credentials: "same-origin" });
        if (!response.ok) {
          throw new Error("Der Beleg konnte nicht geladen werden.");
        }
        file = await response.blob();
      } else {
        file = source;
      }
      opened = await openPdf(file);
      if (active) {
        setPdf(opened);
      } else {
        opened.close();
      }
    };
    load().catch((problem: unknown) => {
      if (active) {
        setError(problem instanceof Error ? problem.message : "Die Vorschau geht hier nicht.");
      }
    });
    return () => {
      active = false;
      opened?.close();
    };
  }, [source]);

  useEffect(() => {
    if (!pdf) {
      return;
    }
    let active = true;
    renderPage(pdf.document, page, PREVIEW_DPI)
      .then((canvas) => {
        if (!active) {
          return;
        }
        canvas.setAttribute("role", "img");
        canvas.setAttribute("aria-label", `${name}, Seite ${page} von ${pdf.pages}`);
        sheet.current?.replaceChildren(canvas);
      })
      .catch(() => {
        if (active) {
          setError("Die Seite ließ sich nicht darstellen.");
        }
      });
    return () => {
      active = false;
    };
  }, [pdf, page, name]);

  if (error) {
    return (
      <p role="status" className="hint-box">
        Keine Vorschau: {error}
      </p>
    );
  }
  return (
    <>
      {pdf ? (
        <div className="actions pdf-preview-bar">
          {pdf.pages > 1 && (
            <>
              <IconButton
                icon="zurueck"
                label="Vorige Seite"
                disabled={page === 1}
                onClick={() => setPage(page - 1)}
              />
              <span className="small" role="status">
                Seite {page} von {pdf.pages}
              </span>
              <IconButton
                icon="weiter"
                label="Nächste Seite"
                disabled={page === pdf.pages}
                onClick={() => setPage(page + 1)}
              />
            </>
          )}
          <IconButton
            icon="minus"
            label="Vorschau verkleinern"
            disabled={zoom === 0}
            onClick={() => setZoom(zoom - 1)}
          />
          <IconButton
            icon="plus"
            label="Vorschau vergrößern"
            disabled={zoom === ZOOMS.length - 1}
            onClick={() => setZoom(zoom + 1)}
          />
        </div>
      ) : (
        <p role="status" className="small">
          Vorschau wird geladen …
        </p>
      )}
      <div className="pdf-preview-page" role="region" aria-label="Vorschau des Belegs" tabIndex={0}>
        <div ref={sheet} style={{ width: `${ZOOMS[zoom]}%` }} />
      </div>
    </>
  );
}
