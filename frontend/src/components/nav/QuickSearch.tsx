import { useId, useRef, useState, type KeyboardEvent, type MouseEvent } from "react";
import { navEntries, searchPages, type NavArea } from "../../navigation";
import { RECENT_SHOWN, useNavPrefs } from "../../navPrefs";
import { MIN_LENGTH, searchUrl, SEARCH_PATH } from "../../pages/SearchPage";
import { Icon, type IconName } from "../Icon";
import { useContentHits, type ContentHits } from "./contentHits";
import { entriesFor } from "./menuGroups";
import { useModal } from "./useModal";

/** So viele Seiten stehen über den Inhalten, damit diese ohne Scrollen zu sehen sind. */
const PAGES_SHOWN = 6;

interface Option {
  id: string;
  icon: IconName;
  label: string;
  meta: string;
  path: string;
}

interface QuickSearchProps {
  areas: readonly NavArea[];
  roles: readonly string[];
  onClose: () => void;
  onNavigate: (path: string) => void;
}

/**
 * Schnellsuche (Strg+K / ⌘K): findet Seiten nach Name, Gruppe und Bereich, darunter die ersten
 * Treffer aus den Inhalten, beides nur mit Recht.
 * Ohne Eingabe stehen die zuletzt besuchten Seiten da. Enter öffnet den markierten Treffer.
 * Wird nur gezeigt, solange sie offen ist.
 */
export function QuickSearch({ areas, roles, onClose, onNavigate }: QuickSearchProps) {
  const prefs = useNavPrefs();
  const [query, setQuery] = useState("");
  const [active, setActive] = useState<string | null>(null);
  const dialog = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const titleId = useId();
  const listId = useId();
  useModal(dialog, true, onClose, input);

  const trimmed = query.trim();
  const content = useContentHits(trimmed, roles);
  const pages: Option[] = (
    trimmed === ""
      ? entriesFor(areas, prefs.recent).slice(0, RECENT_SHOWN)
      : searchPages(areas, trimmed, PAGES_SHOWN)
  ).map((hit, index) => ({
    id: `${listId}-seite-${index}`,
    icon: hit.item.icon,
    label: hit.item.label,
    meta: hit.group ? `${hit.group} · ${hit.area.label}` : hit.area.label,
    path: hit.item.path,
  }));
  const entries: Option[] = content.hits.map((hit, index) => ({
    id: `${listId}-inhalt-${index}`,
    icon: iconFor(areas, hit.link),
    label: hit.title,
    meta: [hit.module, hit.kind, hit.subtitle].filter(Boolean).join(" · "),
    path: hit.link,
  }));
  const options = [...pages, ...entries];
  // Über die Kennung gemerkt: Kommen Inhalte dazu, bleibt der gewählte Treffer markiert.
  const selected = Math.max(
    options.findIndex((option) => option.id === active),
    0,
  );
  const enough = trimmed.length >= MIN_LENGTH;
  const allUrl = enough ? searchUrl(trimmed) : SEARCH_PATH;

  const open = (path: string) => {
    onClose();
    // Erst schließen (der Fokus kehrt zurück), dann die Seite öffnen (der Fokus geht zum Inhalt).
    window.setTimeout(() => onNavigate(path), 0);
  };
  const choose = (index: number) => {
    const id = options[index]!.id;
    setActive(id);
    document.getElementById(id)?.scrollIntoView?.({ block: "nearest" });
  };
  const onKey = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "ArrowDown" && options.length > 0) {
      event.preventDefault();
      choose((selected + 1) % options.length);
    } else if (event.key === "ArrowUp" && options.length > 0) {
      event.preventDefault();
      choose((selected - 1 + options.length) % options.length);
    } else if (event.key === "Enter") {
      event.preventDefault();
      const option = options[selected];
      if (option) {
        open(option.path);
      } else if (enough) {
        open(allUrl);
      }
    }
  };
  const onBackdrop = (event: MouseEvent<HTMLDivElement>) => {
    if (event.target === event.currentTarget) {
      onClose();
    }
  };

  const note = noteFor(trimmed, options.length, content);
  const found = [
    `${options.length} Treffer`,
    content.status === "failed" || content.incomplete ? note : "",
  ]
    .filter(Boolean)
    .join(". ");

  return (
    <div className="qs-backdrop" onMouseDown={onBackdrop}>
      <div ref={dialog} className="qs" role="dialog" aria-modal="true" aria-labelledby={titleId}>
        <h2 id={titleId} className="visually-hidden">
          Schnellsuche
        </h2>
        <div className="qs-field">
          <Icon name="suche" />
          <input
            ref={input}
            type="search"
            role="combobox"
            aria-label="Werkbank durchsuchen"
            aria-autocomplete="list"
            aria-expanded={options.length > 0}
            aria-controls={listId}
            aria-activedescendant={options[selected]?.id}
            autoComplete="off"
            maxLength={100}
            placeholder="Werkbank durchsuchen …"
            value={query}
            onChange={(event) => {
              setQuery(event.target.value);
              setActive(null);
            }}
            onKeyDown={onKey}
          />
          <button type="button" className="button button-ghost qs-cancel" onClick={onClose}>
            Abbrechen
          </button>
        </div>
        <div
          className="qs-list"
          role="listbox"
          id={listId}
          aria-label={trimmed === "" ? "Zuletzt besucht" : "Treffer"}
        >
          <OptionGroup
            title={trimmed === "" ? "Zuletzt besucht" : "Seiten"}
            options={pages}
            selected={options[selected]?.id}
            onActive={setActive}
            onOpen={open}
          />
          <OptionGroup
            title="Inhalte"
            options={entries}
            selected={options[selected]?.id}
            onActive={setActive}
            onOpen={open}
          />
        </div>
        {note && <p className="qs-empty">{note}</p>}
        <p className="visually-hidden" role="status">
          {trimmed === "" || content.status === "loading" ? "" : found}
        </p>
        <a
          className="qs-all"
          href={allUrl}
          onClick={(event) => {
            event.preventDefault();
            open(allUrl);
          }}
        >
          <Icon name="suche" />
          {enough ? "Alle Treffer anzeigen" : "In allen Einträgen suchen"}
          {enough && <span className="qs-query"> für „{trimmed}“</span>}
        </a>
      </div>
    </div>
  );
}

/** Symbol der Seite, unter der der Treffer liegt. */
function iconFor(areas: readonly NavArea[], link: string): IconName {
  const path = link.split("?")[0]!;
  const parents = navEntries(areas)
    .map((entry) => entry.item)
    .filter((item) => item.path !== "/" && `${path}/`.startsWith(`${item.path}/`))
    .sort((a, b) => b.path.length - a.path.length);
  return parents[0]?.icon ?? "suche";
}

/** Hinweis unter der Liste: leer, sucht noch oder unvollständig. */
function noteFor(query: string, count: number, content: ContentHits): string {
  if (content.status === "loading") {
    return "Inhalte werden durchsucht …";
  }
  if (content.status === "failed") {
    return "Die Inhalte konnten nicht durchsucht werden. Bitte versuch es noch einmal.";
  }
  if (content.incomplete) {
    return "Ein Bereich hat nicht geantwortet, seine Treffer fehlen.";
  }
  if (count > 0) {
    return "";
  }
  if (query === "") {
    return "Noch keine Seiten besucht.";
  }
  return query.length < MIN_LENGTH
    ? "Keine Seite gefunden. Inhalte durchsucht die Werkbank ab zwei Zeichen."
    : "Nichts gefunden.";
}

interface OptionGroupProps {
  title: string;
  options: readonly Option[];
  selected: string | undefined;
  onActive: (id: string) => void;
  onOpen: (path: string) => void;
}

function OptionGroup({ title, options, selected, onActive, onOpen }: OptionGroupProps) {
  const headId = useId();
  if (options.length === 0) {
    return null;
  }
  return (
    <div role="group" aria-labelledby={headId}>
      <p className="qs-heading" id={headId}>
        {title}
      </p>
      {options.map((option) => (
        <div
          key={option.id}
          id={option.id}
          className="qs-option"
          role="option"
          aria-selected={option.id === selected}
          onMouseMove={() => onActive(option.id)}
          onClick={() => onOpen(option.path)}
        >
          <Icon name={option.icon} />
          <span className="qs-text">
            <span className="qs-label">{option.label}</span>
            <span className="qs-meta">{option.meta}</span>
          </span>
        </div>
      ))}
    </div>
  );
}
