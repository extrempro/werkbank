import { useEffect, useId, useState, type FormEvent } from "react";
import { searchAll, type SearchHit, type SearchResult } from "../api";
import { Link } from "../components/Link";
import { Loading } from "../components/Loading";
import { searchHandbook, topicPath } from "../handbook";
import { TOOLS_PATH } from "../navigation";
import { navigate, useSearchParam } from "../router";
import { CATEGORY_LABELS, searchTools } from "../tools";

export const SEARCH_PATH = "/suche";
export const MIN_LENGTH = 2;
/** So viele Treffer je Art stehen zuerst da; der Rest über „Weitere anzeigen“. */
const SHOWN = 5;

export function searchUrl(query: string): string {
  return `${SEARCH_PATH}?${new URLSearchParams({ q: query }).toString()}`;
}

function moduleClass(module: string): string {
  if (module === "IT-Tools") {
    return "module-tag module-tag-tools";
  }
  if (module.startsWith("M365")) {
    return "module-tag module-tag-m365";
  }
  return module === "Evergreen" ? "module-tag module-tag-evergreen" : "module-tag";
}

type State =
  | { status: "idle" | "loading" | "error" }
  | { status: "ready"; result: SearchResult; query: string };

interface HitGroup {
  module: string;
  kind: string;
  hits: SearchHit[];
}

/** Treffer nach Bereich und Art, in der Reihenfolge, in der sie zuerst vorkommen. */
export function groupHits(hits: readonly SearchHit[]): HitGroup[] {
  const groups = new Map<string, HitGroup>();
  for (const hit of hits) {
    const key = `${hit.module}|${hit.kind}`;
    const group = groups.get(key) ?? { module: hit.module, kind: hit.kind, hits: [] };
    group.hits.push(hit);
    groups.set(key, group);
  }
  return [...groups.values()];
}

function HitGroupPanel({ group, more }: { group: HitGroup; more: boolean }) {
  const titleId = useId();
  const [open, setOpen] = useState(false);
  const { hits } = group;
  const shown = open ? hits : hits.slice(0, SHOWN);
  return (
    <section className="panel" aria-labelledby={titleId}>
      <div className="panel-head">
        <h2 id={titleId} className="search-group-title">
          <span className={moduleClass(group.module)}>{group.module}</span> {group.kind}
        </h2>
        <span className="small">{more ? `Mehr als ${hits.length}` : hits.length} Treffer</span>
      </div>
      <ul className="rows">
        {shown.map((hit, index) => (
          <li key={`${hit.link}-${index}`}>
            <span className="row-main">
              <Link to={hit.link} className="row-title">
                {hit.title}
              </Link>
              {hit.subtitle && <span className="small">{hit.subtitle}</span>}
            </span>
          </li>
        ))}
      </ul>
      {hits.length > shown.length && (
        <div className="search-more">
          <button type="button" className="button button-ghost" onClick={() => setOpen(true)}>
            Weitere {hits.length - shown.length} anzeigen
            <span className="visually-hidden"> ({group.kind})</span>
          </button>
        </div>
      )}
      {open && more && (
        <p className="small search-more">
          Hier stehen die ersten {hits.length}. Mit einem weiteren Wort grenzt du die Suche ein.
        </p>
      )}
    </section>
  );
}

/** Treffer unter den IT-Tools. Die Tools liegen im Browser, deshalb sucht nicht der Server. */
export function toolHits(query: string): SearchHit[] {
  return searchTools(query).map((tool) => ({
    module: "IT-Tools",
    kind: "Tool",
    title: tool.name,
    subtitle: CATEGORY_LABELS[tool.category],
    link: `${TOOLS_PATH}/${tool.id}`,
  }));
}

/** Treffer im Handbuch, nur in den Themen, die zu den Rollen passen. Sucht der Browser. */
export function handbookHits(query: string, roles: readonly string[]): SearchHit[] {
  return searchHandbook(query, roles, 5).map((hit) => ({
    module: "Handbuch",
    kind: "Thema",
    title: hit.topic.title,
    subtitle: hit.area.title,
    link: topicPath(hit.area.id, hit.topic.id),
  }));
}

/** Suche über alle Bereiche, die die Person sehen darf, dazu IT-Tools und Handbuch. */
export function SearchPage({ roles = [] }: { roles?: readonly string[] }) {
  const query = useSearchParam("q").trim();
  const [draft, setDraft] = useState(query);
  const [state, setState] = useState<State>({ status: "idle" });

  // Übernimmt den Begriff, wenn er sich über die Kopfzeile oder „Zurück“ ändert.
  const [lastQuery, setLastQuery] = useState(query);
  if (lastQuery !== query) {
    setLastQuery(query);
    setDraft(query);
  }

  useEffect(() => {
    if (query.length < MIN_LENGTH) {
      return;
    }
    let active = true;
    searchAll(query)
      .then((result) => {
        if (active) {
          setState({ status: "ready", query, result });
        }
      })
      .catch(() => {
        if (active) {
          setState({ status: "error" });
        }
      });
    return () => {
      active = false;
    };
  }, [query]);

  const onSubmit = (event: FormEvent) => {
    event.preventDefault();
    const next = draft.trim();
    if (next.length >= MIN_LENGTH) {
      navigate(searchUrl(next));
    }
  };

  const tooShort = query.length < MIN_LENGTH;
  const fromServer = !tooShort && state.status === "ready" && state.query === query ? state : null;
  const withTools = roles.includes("Tools.User");
  // Die Tools sucht der Browser selbst: Ihre Treffer stehen sofort da, auch wenn der Server
  // noch sucht oder nicht antwortet.
  const tools = !tooShort && withTools ? toolHits(query) : [];
  const handbook = tooShort ? [] : handbookHits(query, roles);
  const failed = !tooShort && state.status === "error";
  const ready =
    fromServer || failed || tools.length > 0 || handbook.length > 0
      ? { query, hits: [...tools, ...(fromServer?.result.hits ?? []), ...handbook] }
      : null;
  const more = fromServer?.result.more ?? [];
  const loading = !tooShort && !fromServer && !failed;

  return (
    <div className="page">
      <header className="page-head">
        <h1>Suche</h1>
        <p className="page-sub">
          Sucht in den Bereichen, die du sehen darfst, zum Beispiel in Doku-Seiten, Geräten, Racks
          und Netzen. Treffer gibt es auch {withTools && "in den IT-Tools und "}im Handbuch.
        </p>
      </header>

      <form className="search-form" role="search" onSubmit={onSubmit}>
        <label htmlFor="suchbegriff">Suchbegriff</label>
        <div className="search-row">
          <input
            id="suchbegriff"
            type="search"
            value={draft}
            maxLength={100}
            autoComplete="off"
            onChange={(event) => setDraft(event.target.value)}
          />
          <button type="submit" className="button button-primary">
            Suchen
          </button>
        </div>
        <p className="small">
          Mindestens {MIN_LENGTH} Zeichen, z. B. ein Name, eine IP-Adresse oder EV-2026-014. Mehrere
          Wörter müssen alle vorkommen, die Reihenfolge ist egal.
        </p>
      </form>

      {loading && <Loading text="Wird gesucht …" />}
      {failed && (
        <p role="alert">
          Die Suche in den Modulen ist fehlgeschlagen. Bitte versuch es noch einmal.
          {withTools
            ? " Die Treffer unter den IT-Tools und im Handbuch stehen trotzdem da."
            : " Die Treffer im Handbuch stehen trotzdem da."}
        </p>
      )}
      {fromServer?.result.incomplete && (
        <p role="alert">
          Ein Bereich hat nicht geantwortet, seine Treffer fehlen. Bitte versuch es noch einmal.
        </p>
      )}
      {ready && !loading && ready.hits.length === 0 && (
        <p className="panel panel-empty" role="status">
          Keine Treffer für „{ready.query}“.
        </p>
      )}
      {ready && ready.hits.length > 0 && (
        <>
          <p className="search-count" role="status">
            {more.length > 0 && "Mehr als "}
            {ready.hits.length} Treffer für „{ready.query}“
          </p>
          {groupHits(ready.hits).map((group) => (
            <HitGroupPanel
              key={`${ready.query}|${group.module}|${group.kind}`}
              group={group}
              more={more.some((m) => m.module === group.module && m.kind === group.kind)}
            />
          ))}
        </>
      )}
    </div>
  );
}
