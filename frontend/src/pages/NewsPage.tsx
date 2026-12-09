import { ReleaseImages } from "../components/ReleaseImages";
import { useEffect, useState } from "react";
import { WhatsNewDialog } from "../components/WhatsNew";
import { WhatsNewArtwork } from "../components/WhatsNewArt";
import { markReleaseSeen, RELEASES } from "../release-notes";
import { highlightsFor, slidesFor, WHATS_NEW, type WhatsNewRelease } from "../whats-new";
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
  /** „Highlights ansehen“ anbieten (Release Notes eingeschaltet). Oben steht die Karte nur,
      solange das große Release das neueste ist; sonst im Abschnitt seiner Version. */
  highlights?: boolean;
}

/** Was sich in der Werkbank geändert hat – nur, was man in der Anwendung bemerkt. */
export function NewsPage({ onSeen, roles = [], highlights = false }: NewsPageProps) {
  const [showHighlights, setShowHighlights] = useState<WhatsNewRelease | null>(null);
  useEffect(() => {
    markReleaseSeen();
    onSeen?.();
  }, [onSeen]);
  const slides = slidesFor(WHATS_NEW, roles);
  // Oben nur, solange das große Release das neueste in den Neuigkeiten ist
  const highlightRelease = RELEASES[0]?.version === WHATS_NEW.version ? RELEASES[0] : undefined;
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
              onClick={() => setShowHighlights(WHATS_NEW)}
            >
              Highlights ansehen
            </button>
          </div>
        </section>
      )}
      {showHighlights && (
        <WhatsNewDialog
          release={showHighlights}
          roles={roles}
          onDone={() => setShowHighlights(null)}
        />
      )}
      {RELEASES.map((release) => {
        const own = highlights ? highlightsFor(release.version) : null;
        const ownSlides = own ? slidesFor(own, roles) : [];
        return (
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
              {own && ownSlides.length > 0 && (
                <p className="no-read">
                  <span className="small">Großes Release · </span>
                  <button
                    type="button"
                    className="button button-secondary"
                    aria-label={`Highlights von Version ${release.version} ansehen`}
                    onClick={() => setShowHighlights(own)}
                  >
                    Highlights ansehen
                  </button>
                </p>
              )}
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
        );
      })}
    </div>
  );
}
