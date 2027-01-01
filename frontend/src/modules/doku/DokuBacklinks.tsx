import { formatDateTime } from "../../api";
import { InfoTip } from "../../components/InfoTip";
import { Link } from "../../components/Link";
import { pagePath, type Backlink, type RefKind } from "./api";
import { useBacklinks } from "./useBacklinks";

/**
 * „In der Dokumentation“ an einem Objekt: Seiten, die darauf verweisen. Nur für Personen, die
 * die Dokumentation nutzen dürfen, und nur Seiten, die sie lesen dürfen (prüft der Server).
 * Ohne Zugang zur Dokumentation erscheint nichts.
 */
export function DokuBacklinks({ kind, id }: { kind: RefKind; id: string | number }) {
  const pages = useBacklinks(kind, String(id));
  return pages && <BacklinkPanel kind={kind} pages={pages} />;
}

/** Der Kasten allein, wo die Seite die Verweise schon geladen hat */
export function BacklinkPanel({ kind, pages }: { kind: RefKind; pages: readonly Backlink[] }) {
  return (
    <section
      className="panel doku-side-panel doku-backlinks"
      aria-labelledby={`doku-rueck-${kind}`}
    >
      <h2 id={`doku-rueck-${kind}`}>
        In der Dokumentation <InfoTip term="doku.verweise" />
      </h2>
      {pages.length === 0 ? (
        <p className="small">Keine Seite, die du lesen darfst, verweist hierauf.</p>
      ) : (
        <ul>
          {pages.map((page) => (
            <li key={page.id}>
              <Link to={pagePath(page.id)}>{page.title}</Link>
              <p className="small">
                {[page.path, `geändert ${formatDateTime(page.updated_at)}`]
                  .filter(Boolean)
                  .join(" · ")}
              </p>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
