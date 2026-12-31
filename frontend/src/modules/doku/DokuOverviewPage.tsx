import { useEffect, useState } from "react";
import { errorText } from "../../api";
import { Segmented } from "../../components/Field";
import { Icon } from "../../components/Icon";
import { InfoTip } from "../../components/InfoTip";
import { Link } from "../../components/Link";
import { Loading } from "../../components/Loading";
import { SearchField, type SearchHit as FieldHit } from "../../components/SearchField";
import { timeAgo } from "../../notifications";
import { useDokuTree } from "./DokuMenu";
import { PhonePages } from "./DokuPage";
import { NewPageDialog } from "./NewPageDialog";
import {
  fetchDokuOverview,
  pagePath,
  searchPages,
  SPACE_ROLE_LABELS,
  type DokuChanges,
  type DokuOverview,
  type SearchHit,
} from "./api";

/* Startseite der Dokumentation: Suche, „Für dich“, „Zuletzt geändert“, Arbeitsbereiche. */

const RECENT = 5;
const RECENT_MORE = 20;

function initials(name: string): string {
  const letters = name
    .split(/[\s-]+/)
    .filter(Boolean)
    .map((part) => part[0])
    .join("");
  return (letters || name).slice(0, 2).toUpperCase();
}

function namesLine(pages: string[], count: number): string {
  if (pages.length === 0) {
    return "";
  }
  const quoted = pages.map((page) => `„${page}“`).join(", ");
  return count > pages.length ? `${quoted} und weitere` : quoted;
}

export function DokuStartPage() {
  const { spaces, failed } = useDokuTree();
  const [creating, setCreating] = useState(false);
  const [changes, setChanges] = useState<DokuChanges>("alle");
  const [limit, setLimit] = useState(RECENT);
  const [data, setData] = useState<DokuOverview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [hits, setHits] = useState<SearchHit[]>([]);
  const [archived, setArchived] = useState(false);

  useEffect(() => {
    let active = true;
    fetchDokuOverview(changes, limit).then(
      (value) => {
        if (active) {
          setData(value);
          setError(null);
        }
      },
      (caught: unknown) =>
        active && setError(errorText(caught, "Die Übersicht konnte nicht geladen werden.")),
    );
    return () => {
      active = false;
    };
  }, [changes, limit]);

  // Link aus den Aufgaben (#offene-kommentare): nach dem Laden zu den offenen Kommentaren
  const hasThreads = (data?.open_threads.count ?? 0) > 0;
  useEffect(() => {
    if (hasThreads && window.location.hash === "#offene-kommentare") {
      document.getElementById("offene-kommentare")?.scrollIntoView?.({ block: "center" });
    }
  }, [hasThreads]);

  useEffect(() => {
    const term = query.trim();
    if (term.length < 2) {
      return undefined;
    }
    let active = true;
    const timer = window.setTimeout(() => {
      searchPages(term).then(
        (result) => active && setHits(result),
        () => active && setHits([]),
      );
    }, 250);
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [query]);

  const canCreate = (spaces ?? []).some(
    (space) => !space.archived && (space.role === "edit" || space.role === "manage"),
  );
  const stats = new Map((data?.spaces ?? []).map((item) => [item.id, item]));
  const shownSpaces = (spaces ?? []).filter((space) => archived || !space.archived);
  const hasArchived = (spaces ?? []).some((space) => space.archived);
  const fieldHits: FieldHit[] =
    query.trim().length >= 2
      ? hits.map((hit) => ({
          key: hit.id,
          title: hit.title,
          extra: hit.space,
          meta: hit.snippet,
          href: pagePath(hit.id),
        }))
      : [];
  const forMe = data
    ? data.mentions.length + (data.open_threads.count ? 1 : 0) + (data.open_tasks.count ? 1 : 0)
    : 0;

  return (
    <div className="page page-wide doku-home">
      <section className="panel doku-home-head" aria-labelledby="doku-home-title">
        <div className="doku-home-title-row">
          <div>
            <p className="module-label">Dokumentation</p>
            <h1 id="doku-home-title">Übersicht</h1>
          </div>
          {canCreate && (
            <button
              type="button"
              className="button button-primary"
              onClick={() => setCreating(true)}
            >
              <Icon name="plus" />
              Neue Seite
            </button>
          )}
        </div>
        <SearchField
          label="In allen Arbeitsbereichen suchen"
          value={query}
          placeholder="Titel oder Text"
          hits={fieldHits}
          total={fieldHits.length}
          onChange={(value) => {
            setQuery(value);
            if (value.trim().length < 2) {
              setHits([]);
            }
          }}
        />
      </section>
      <PhonePages pageId={null} />
      {(failed || error) && (
        <p className="hint-box hint-bad" role="alert">
          {failed || error}
        </p>
      )}
      {!spaces && !failed && <Loading page />}
      {spaces?.length === 0 && (
        <p className="hint-box">
          Du bist noch in keinem Arbeitsbereich. Die Doku-Verwaltung ordnet dich einem zu.
        </p>
      )}

      {data && spaces && spaces.length > 0 && (
        <div className="doku-home-grid">
          <section className="panel doku-home-card" aria-labelledby="doku-fuer-dich">
            <div className="doku-home-card-head">
              <h2 id="doku-fuer-dich">
                Für dich <InfoTip term="doku.fuer_dich" />
              </h2>
              {forMe > 0 && <span className="doku-home-badge">{forMe}</span>}
            </div>
            {forMe === 0 ? (
              <p className="small">Gerade nichts für dich.</p>
            ) : (
              <ul className="doku-home-list">
                {data.mentions.map((mention) => (
                  <li key={`${mention.page_id}-${mention.at}`}>
                    <span className="doku-home-dot doku-home-dot-accent" aria-hidden="true">
                      @
                    </span>
                    <div>
                      <Link to={pagePath(mention.page_id)}>
                        {mention.by || "Jemand"} hat dich erwähnt
                      </Link>
                      <p className="small">
                        in „{mention.page_title}“ · {timeAgo(mention.at)}
                      </p>
                    </div>
                  </li>
                ))}
                {data.open_threads.count > 0 && (
                  <li id="offene-kommentare">
                    <span className="doku-home-dot" aria-hidden="true">
                      <Icon name="antworten" />
                    </span>
                    <div>
                      <strong>
                        {data.open_threads.count === 1
                          ? "1 offener Kommentar"
                          : `${data.open_threads.count} offene Kommentare`}
                        , an denen du beteiligt bist
                      </strong>
                      <p className="small">
                        {namesLine(data.open_threads.pages, data.open_threads.count)}
                      </p>
                    </div>
                  </li>
                )}
                {data.open_tasks.count > 0 && (
                  <li>
                    <span className="doku-home-dot" aria-hidden="true">
                      <Icon name="aufgaben" />
                    </span>
                    <div>
                      <strong>
                        {data.open_tasks.count === 1
                          ? "1 offene Aufgabe"
                          : `${data.open_tasks.count} offene Aufgaben`}{" "}
                        auf deinen Seiten
                      </strong>
                      <p className="small">
                        {namesLine(data.open_tasks.pages, data.open_tasks.pages.length)}
                      </p>
                    </div>
                  </li>
                )}
              </ul>
            )}
          </section>

          <section className="panel doku-home-card" aria-labelledby="doku-zuletzt">
            <div className="doku-home-card-head">
              <h2 id="doku-zuletzt">Zuletzt geändert</h2>
            </div>
            <Segmented<DokuChanges>
              label="Zeigen"
              value={changes}
              options={[
                { value: "alle", label: "Alle" },
                { value: "ich", label: "Von mir" },
                { value: "andere", label: "Von anderen" },
              ]}
              onChange={(value) => {
                setChanges(value);
                setLimit(RECENT);
              }}
            />
            {data.recent.length === 0 ? (
              <p className="small">Keine Änderungen.</p>
            ) : (
              <ul className="doku-home-list doku-home-recent">
                {data.recent.map((page) => (
                  <li key={page.id}>
                    <div>
                      <Link to={pagePath(page.id)}>
                        {page.icon && <span aria-hidden="true">{page.icon} </span>}
                        {page.title}
                      </Link>
                      <p className="small">{page.path}</p>
                    </div>
                    <p className="small doku-home-when">
                      {page.by || "unbekannt"}
                      <br />
                      {timeAgo(page.at)}
                    </p>
                  </li>
                ))}
              </ul>
            )}
            {data.recent_total > data.recent.length && limit < RECENT_MORE && (
              <button
                type="button"
                className="button button-ghost with-icon"
                onClick={() => setLimit(RECENT_MORE)}
              >
                <Icon name="pfeil-unten" small />
                Weitere Änderungen zeigen
              </button>
            )}
          </section>
        </div>
      )}

      {spaces && spaces.length > 0 && (
        <section className="doku-home-spaces" aria-labelledby="doku-bereiche">
          <div className="doku-home-card-head">
            <h2 id="doku-bereiche">Arbeitsbereiche</h2>
            {hasArchived && (
              <label className="check-label">
                <input
                  type="checkbox"
                  className="check"
                  checked={archived}
                  onChange={(event) => setArchived(event.target.checked)}
                />
                Archivierte zeigen
              </label>
            )}
          </div>
          <ul className="doku-home-space-grid">
            {shownSpaces.map((space) => {
              const stat = stats.get(space.id);
              return (
                <li key={space.id} className="doku-home-space">
                  <h3>
                    <span className="doku-home-space-icon" aria-hidden="true">
                      {space.icon || initials(space.name)}
                    </span>
                    {space.name}
                  </h3>
                  {space.description && <p className="small">{space.description}</p>}
                  <p className="small doku-home-space-meta">
                    <span>
                      {(stat?.pages ?? space.pages.length) === 1
                        ? "1 Seite"
                        : `${stat?.pages ?? space.pages.length} Seiten`}
                    </span>
                    {stat?.changed_at && <span>geändert {timeAgo(stat.changed_at)}</span>}
                  </p>
                  <p className="doku-home-space-tags">
                    {space.role !== "none" && (
                      <span className="pill pill-neutral">{SPACE_ROLE_LABELS[space.role]}</span>
                    )}
                    {space.archived && <span className="pill pill-neutral">Archiv</span>}
                  </p>
                </li>
              );
            })}
          </ul>
        </section>
      )}
      {creating && spaces && (
        <NewPageDialog spaces={spaces} parentId={null} onClose={() => setCreating(false)} />
      )}
    </div>
  );
}
