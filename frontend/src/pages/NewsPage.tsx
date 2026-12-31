import { Loading } from "../components/Loading";
import { ReleaseImages } from "../components/ReleaseImages";
import { Fragment, useEffect, useLayoutEffect, useState, type ReactNode } from "react";
import { SearchField } from "../components/SearchField";
import { ShowMore } from "../components/ShowMore";
import { WhatsNewDialog } from "../components/WhatsNew";
import { WhatsNewArtwork } from "../components/WhatsNewArt";
import type { Release } from "../release-notes";
import { lastSeenRelease, markReleaseSeen } from "../releaseInfo";
import { highlightsFor, slidesFor, WHATS_NEW, type WhatsNewRelease } from "../whats-new";
import { ReadingModeButton } from "../components/ReadingMode";

const dateFormat = new Intl.DateTimeFormat("de-DE", { dateStyle: "long" });
/** So viele Versionen zeigt die Seite zuerst, „Weitere anzeigen“ jeweils so viele mehr */
export const NEWS_STEP = 10;

/** Die Texte aller Versionen; erst hier geladen, damit sie nicht jede Seite größer machen. */
function loadReleases(): Promise<readonly Release[]> {
  return import("../release-notes").then((module) => module.RELEASES);
}

function needleOf(query: string): string {
  return query.trim().toLocaleLowerCase("de");
}

/** Text mit markierten Treffern der Suche */
function marked(text: string, needle: string): ReactNode {
  if (!needle) {
    return text;
  }
  const lower = text.toLocaleLowerCase("de");
  const out: ReactNode[] = [];
  let from = 0;
  let at = lower.indexOf(needle);
  while (at >= 0) {
    out.push(text.slice(from, at), <mark key={at}>{text.slice(at, at + needle.length)}</mark>);
    from = at + needle.length;
    at = lower.indexOf(needle, from);
  }
  out.push(text.slice(from));
  return out.map((part, index) => <Fragment key={index}>{part}</Fragment>);
}

function matches(release: Release, needle: string): boolean {
  return [
    release.version,
    release.summary,
    ...release.sections.flatMap((section) => [section.area, ...section.entries]),
  ].some((text) => text.toLocaleLowerCase("de").includes(needle));
}

/** Wie viele Versionen beim Öffnen zu sehen sind: mindestens bis zur gesuchten (#version-…)
    und bis zur ältesten, die die Person noch nicht gesehen hat. */
export function initialCount(
  releases: readonly Release[],
  hash: string,
  seen: string | null,
): number {
  let count = NEWS_STEP;
  const target = /^#version-(.+)$/.exec(hash)?.[1];
  const targetAt = target ? releases.findIndex((release) => release.version === target) : -1;
  if (targetAt >= 0) {
    count = Math.max(count, targetAt + 1);
  }
  const seenAt = seen ? releases.findIndex((release) => release.version === seen) : -1;
  if (seenAt > 0) {
    count = Math.max(count, seenAt);
  }
  return count;
}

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
  const [releases, setReleases] = useState<readonly Release[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [query, setQuery] = useState("");
  // Vor dem Markieren als gesehen merken, bis wohin die Person schon gelesen hatte
  const [seenBefore] = useState(lastSeenRelease);
  const [count, setCount] = useState(NEWS_STEP);
  const needle = needleOf(query);
  useEffect(() => {
    markReleaseSeen();
    onSeen?.();
  }, [onSeen]);
  useEffect(() => {
    let active = true;
    loadReleases().then(
      (list) => {
        if (active) {
          setCount(initialCount(list, window.location.hash, seenBefore));
          setReleases(list);
        }
      },
      () => active && setFailed(true),
    );
    return () => {
      active = false;
    };
  }, [seenBefore]);
  // Link auf eine Version (#version-…): bis dorthin aufklappen und hinspringen, auch wenn
  // sich nur der Anker ändert
  const [hash, setHash] = useState(() => window.location.hash);
  useEffect(() => {
    const onHash = () => setHash(window.location.hash);
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, []);
  const [hashSeen, setHashSeen] = useState(hash);
  if (releases && hash !== hashSeen) {
    setHashSeen(hash);
    setCount(Math.max(count, initialCount(releases, hash, null)));
  }
  useLayoutEffect(() => {
    const target = hash.slice(1);
    if (releases && target.startsWith("version-")) {
      document.getElementById(target)?.scrollIntoView?.();
    }
  }, [releases, hash]);
  const all = releases ?? [];
  const slides = slidesFor(WHATS_NEW, roles);
  // Oben nur, solange das große Release das neueste in den Neuigkeiten ist
  const highlightRelease = all[0]?.version === WHATS_NEW.version ? all[0] : undefined;
  const first = slides[0];
  const found = needle ? all.filter((release) => matches(release, needle)) : all;
  // Mit Suche alle Treffer, sonst stückweise
  const limit = needle ? found.length : count;
  const shown = found.slice(0, limit);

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
      <div className="news-search no-read">
        <SearchField
          label="In den Neuigkeiten suchen"
          value={query}
          onChange={setQuery}
          placeholder="Begriff oder Version, z. B. Kontingent"
          noPanel
        />
        {needle && releases && (
          <p className="small" role="status">
            {found.length === 0
              ? "Keine Version passt zur Suche."
              : `${found.length} ${found.length === 1 ? "Version" : "Versionen"} mit „${query.trim()}“`}
          </p>
        )}
      </div>
      {failed && (
        <p role="alert" className="hint-box hint-bad">
          Die Neuigkeiten konnten nicht geladen werden. Lade die Seite bitte neu.
        </p>
      )}
      {!releases && !failed && <Loading page />}
      {shown.map((release) => {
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
              <p>{marked(release.summary, needle)}</p>
              {own && ownSlides.length > 0 && (
                <p className="no-read">
                  <span className="small">Großes Release · </span>
                  <button
                    type="button"
                    className="button button-secondary"
                    aria-label={`Highlights ansehen: Version ${release.version}`}
                    onClick={() => setShowHighlights(own)}
                  >
                    Highlights ansehen
                  </button>
                </p>
              )}
              {release.sections.map((section) => (
                <div key={section.area}>
                  <h3>{marked(section.area, needle)}</h3>
                  <ul>
                    {section.entries.map((entry) => (
                      <li key={entry}>{marked(entry, needle)}</li>
                    ))}
                  </ul>
                  {section.images && <ReleaseImages images={section.images} />}
                </div>
              ))}
            </div>
          </section>
        );
      })}
      {!needle && (
        <div className="no-read">
          <ShowMore
            shown={shown.length}
            total={found.length}
            onMore={() => setCount(count + NEWS_STEP)}
            onAll={() => setCount(found.length)}
          />
        </div>
      )}
    </div>
  );
}
