import { ReleaseImages } from "../components/ReleaseImages";
import { useEffect, useState } from "react";
import { WhatsNewDialog } from "../components/WhatsNew";
import { WhatsNewArtwork } from "../components/WhatsNewArt";
import { markReleaseSeen, RELEASES } from "../release-notes";
import { slidesFor, WHATS_NEW } from "../whats-new";
import { ReadingModeButton } from "../components/ReadingMode";

const dateFormat = new Intl.DateTimeFormat("de-DE", { dateStyle: "long" });

function formatDate(iso: string): string {
  return dateFormat.format(new Date(`${iso}T00:00:00`));
}

interface NewsPageProps {
  /** Wird aufgerufen, sobald die Neuigkeiten als gesehen gelten. */
  onSeen?: () => void;
  /** Rollen für die Folien von „Was ist neu“ */
  roles?: readonly string[];
  /** „Highlights ansehen“ anbieten (Release Notes eingeschaltet) */
  highlights?: boolean;
}

/** Was sich in der Werkbank geändert hat – nur, was man in der Anwendung bemerkt. */
export function NewsPage({ onSeen, roles = [], highlights = false }: NewsPageProps) {
  const [showHighlights, setShowHighlights] = useState(false);
  useEffect(() => {
    markReleaseSeen();
    onSeen?.();
  }, [onSeen]);
  const slides = slidesFor(WHATS_NEW, roles);
  const highlightRelease = RELEASES.find((entry) => entry.version === WHATS_NEW.version);
  const first = slides[0];

  return (
    <div className="news">
      <header className="page-head news-head">
        <div>
          <h1>Neuigkeiten</h1>
          <p className="page-sub">Was sich in der Werkbank geändert hat.</p>
        </div>
        <ReadingModeButton />
      </header>
      {highlights && highlightRelease && first && (
        <section className="panel news-highlights" aria-labelledby="news-highlights">
          <div className="news-highlights-art" aria-hidden="true">
            <WhatsNewArtwork art={first.art} label="" />
          </div>
          <div>
            <p className="small">Großes Release · Version {WHATS_NEW.version}</p>
            <h2 id="news-highlights">{highlightRelease.summary}</h2>
            <p className="small">
              {slides.length} {slides.length === 1 ? "Folie" : "Folien"} mit Erläuterungen
            </p>
            <button
              type="button"
              className="button button-primary"
              onClick={() => setShowHighlights(true)}
            >
              Highlights ansehen
            </button>
          </div>
        </section>
      )}
      {showHighlights && (
        <WhatsNewDialog release={WHATS_NEW} roles={roles} onDone={() => setShowHighlights(false)} />
      )}
      {RELEASES.map((release) => (
        <section
          className="panel news-release"
          key={release.version}
          aria-labelledby={`version-${release.version}`}
        >
          <div className="panel-head">
            <h2 id={`version-${release.version}`}>Version {release.version}</h2>
            <span className="small">{formatDate(release.date)}</span>
          </div>
          <div className="news-body">
            <p>{release.summary}</p>
            {release.sections.map((section) => (
              <div key={section.area}>
                <h3>{section.area}</h3>
                <ul>
                  {section.entries.map((entry) => (
                    <li key={entry}>{entry}</li>
                  ))}
                </ul>
                {section.images && <ReleaseImages images={section.images} />}
              </div>
            ))}
          </div>
        </section>
      ))}
    </div>
  );
}
