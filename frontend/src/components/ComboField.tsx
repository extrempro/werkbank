import { useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { errorText } from "../api";
import { useFloating } from "./floating";
import { useSettled } from "./useSettled";

export interface ComboItem {
  id: number | string;
  label: string;
  /** eine Zeile Zusatz, z. B. Hersteller oder Gebäude und Etage */
  detail: string;
  /** Überschrift über aufeinanderfolgenden Treffern, z. B. „Zuletzt verwendet“ */
  heading?: string;
}

export interface ComboResult<T extends ComboItem = ComboItem> {
  items: T[];
  /** Zahl aller Treffer (kann größer sein als `items`) */
  total: number;
  /** Eigene Zählzeile, z. B. wenn etwas ausgeblendet ist oder nicht alles durchsucht wurde */
  status?: string;
}

export interface ComboFieldProps<T extends ComboItem> {
  label: string;
  value: T | null;
  onChange: (item: T | null) => void;
  /** Suche (auf dem Server oder in einer geladenen Liste); leerer Text: die ersten Einträge */
  search: (query: string) => Promise<ComboResult<T>>;
  placeholder?: string;
  /** Mehrzahl für die Zählzeile ohne Eingabe, z. B. „Räume“ → „31 Räume · tippe zum Eingrenzen“ */
  unit?: string;
  required?: boolean;
  hint?: ReactNode;
  error?: string | null;
  /** Was die Suche außer der Eingabe eingrenzt: Ändert es sich, gelten alte Treffer nicht mehr */
  scope?: string;
  /** Treffer, die nicht angeboten werden (z. B. schon gewählte) */
  exclude?: readonly (number | string)[];
  /** Kennung des Eingabefelds, z. B. für die Links der Fehlerübersicht */
  id?: string;
  /** Gesucht wird erst ab so vielen Zeichen (z. B. 2 für die Suche in Entra); 0: schon leer */
  minLength?: number;
  /** Text ohne Treffer, z. B. mit dem Hinweis, dass nur Sichtbares gefunden wird */
  nothingFound?: (query: string) => string;
  /** Fokus beim Erscheinen (z. B. in einem kleinen Fenster nur mit diesem Feld) */
  autoFocus?: boolean;
  /** Esc bei geschlossenem Fenster, z. B. um ein umgebendes Fenster zu schließen */
  onEscape?: () => void;
  /**
   * Freier Text: Der eingetippte Text gilt auch ohne Wahl (z. B. ein Name, der nicht in
   * Entra steht). Das Feld zeigt dann `text`; ein Treffer ist erst nach ↑↓ markiert, Enter
   * übernimmt also nie ungefragt den ersten Vorschlag.
   */
  freeText?: { text: string; onText: (text: string) => void; maxLength?: number };
  /** Eigene Darstellung eines Treffers (z. B. mit Avatar); Vorgabe: Name und Zusatz */
  renderItem?: (item: T) => ReactNode;
  /** Steht am Ende der Treffer, solange keiner genau so heißt, z. B. „„X“ anlegen“ */
  create?: { label: (query: string) => string; onCreate: (query: string) => void };
}

/** Aufeinanderfolgende Treffer mit derselben Überschrift, mit ihrer Stelle in der ganzen Liste */
function groupsOf<T extends ComboItem>(items: readonly T[]) {
  const groups: { name?: string; items: { item: T; index: number }[] }[] = [];
  items.forEach((item, index) => {
    const last = groups.at(-1);
    if (last && last.name === item.heading) {
      last.items.push({ item, index });
    } else {
      groups.push({ name: item.heading, items: [{ item, index }] });
    }
  });
  return groups;
}

/**
 * Auswahl mit Echtzeitsuche (docs/design.md, „Masken und Suche“): Schon beim Antippen öffnet
 * ein schwebendes Fenster über dem Inhalt; jedes Zeichen grenzt ein. ↑↓ wählt, Enter
 * übernimmt, Esc schließt; das Fenster schließt auch, sobald der Fokus das Feld verlässt.
 * Gewählt steht der Eintrag mit „Ändern“ da.
 */
export function ComboField<T extends ComboItem>({
  label,
  value,
  onChange,
  search,
  placeholder,
  unit,
  required = false,
  hint,
  error = null,
  scope = "",
  exclude = [],
  id,
  minLength = 0,
  nothingFound,
  autoFocus = false,
  onEscape,
  freeText,
  renderItem,
  create,
}: ComboFieldProps<T>) {
  const [ownQuery, setOwnQuery] = useState("");
  const query = freeText ? freeText.text : ownQuery;
  const setQuery = freeText ? freeText.onText : setOwnQuery;
  const [open, setOpen] = useState(false);
  // Ohne freien Text ist der erste Treffer markiert, mit freiem Text erst nach ↑↓
  const start = freeText ? -1 : 0;
  const [active, setActive] = useState(start);
  const [found, setFound] = useState<{ scope: string; result: ComboResult<T> } | null>(null);
  const result = found?.scope === scope ? found.result : null;
  const [failed, setFailed] = useState<string | null>(null);
  const settled = useSettled(query);
  const ownId = useId();
  const inputId = id ?? ownId;
  const listId = useId();
  const hintId = useId();
  const anchor = useRef<HTMLDivElement>(null);

  const tooShort = settled.trim().length < minLength;
  useEffect(() => {
    if (!open || value || tooShort) {
      return;
    }
    let current = true;
    search(settled).then(
      (next) => {
        if (current) {
          setFound({ scope, result: next });
          setFailed(null);
        }
      },
      (problem: unknown) =>
        current &&
        setFailed(
          errorText(
            problem,
            problem instanceof Error && problem.message
              ? problem.message
              : "Die Suche hat nicht geklappt.",
          ),
        ),
    );
    return () => {
      current = false;
    };
  }, [search, scope, settled, open, value, tooShort]);

  const items = tooShort ? [] : (result?.items ?? []).filter((item) => !exclude.includes(item.id));
  const typed = query.trim();
  // Erst wenn die Suche zur Eingabe fertig ist, sonst stünde es kurz bei jedem Zeichen da
  const offer =
    create &&
    typed &&
    result &&
    settled === query &&
    !items.some((item) => item.label.toLocaleLowerCase("de") === typed.toLocaleLowerCase("de"))
      ? create
      : null;
  const count = items.length + (offer ? 1 : 0);
  const selected = active < 0 ? -1 : Math.min(active, Math.max(count - 1, 0));
  const optionId = (index: number) => `${listId}-${index}`;
  const floating = useFloating(anchor, open && !value);

  const choose = (item: T) => {
    onChange(item);
    setOpen(false);
    if (!freeText) {
      setQuery("");
    }
  };
  const createNew = () => {
    setOpen(false);
    offer?.onCreate(typed);
  };
  const onKey = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "ArrowDown") {
      event.preventDefault();
      setOpen(true);
      setActive(count ? (selected + 1) % count : start);
    } else if (event.key === "ArrowUp" && count) {
      event.preventDefault();
      setActive(selected < 0 ? count - 1 : (selected - 1 + count) % count);
    } else if (event.key === "Enter" && open) {
      event.preventDefault();
      const item = selected >= 0 ? items[selected] : undefined;
      if (item) {
        choose(item);
      } else if (offer && selected === items.length) {
        createNew();
      } else {
        setOpen(false);
      }
    } else if (event.key === "Escape" && open) {
      event.preventDefault();
      // Nur die Trefferliste schließen, nicht auch den Dialog darum herum
      event.stopPropagation();
      setOpen(false);
    } else if (event.key === "Escape" && onEscape) {
      event.preventDefault();
      onEscape();
    }
  };

  const describedBy = error || hint ? hintId : undefined;
  const marker = required ? (
    <span className="field-required" aria-hidden="true">
      {" "}
      *
    </span>
  ) : null;

  if (value) {
    return (
      <div className="field combo">
        <span className="field-label">
          {label}
          {marker}
        </span>
        <div className="combo-chosen">
          <span className="combo-text">
            <strong>{value.label}</strong>
            {value.detail && <span className="small">{value.detail}</span>}
          </span>
          <button
            id={inputId}
            type="button"
            className="button button-ghost button-dense"
            aria-label={`${label} ändern: ${value.label}`}
            onClick={() => {
              onChange(null);
              // Sonst wäre markiert, was zuvor an dieser Stelle stand, vielleicht außer Sicht
              setActive(start);
              setOpen(true);
              window.setTimeout(() => document.getElementById(inputId)?.focus(), 0);
            }}
          >
            Ändern
          </button>
        </div>
        {error ? (
          <p id={hintId} role="alert" className="field-error">
            {error}
          </p>
        ) : (
          hint && (
            <p id={hintId} className="field-hint">
              {hint}
            </p>
          )
        )}
      </div>
    );
  }

  const status = tooShort
    ? minLength > 1
      ? `Tippe mindestens ${minLength} Zeichen.`
      : "Tippe zum Suchen."
    : failed && settled === query
      ? failed
      : !result || settled !== query
        ? "Wird gesucht …"
        : result.status && (items.length > 0 || result.items.length === 0)
          ? result.status
          : items.length === 0
            ? (nothingFound?.(query.trim()) ?? `Nichts gefunden für „${query.trim()}“.`)
            : !settled.trim() && unit
              ? `${result.total} ${unit} · tippe zum Eingrenzen`
              : result.total > result.items.length
                ? `${result.items.length} von ${result.total} Treffern – tippe weiter`
                : result.total === 1
                  ? "1 Treffer"
                  : `${result.total} Treffer`;

  const option = (item: T, index: number) => (
    <li
      key={item.id}
      id={optionId(index)}
      data-value={String(item.id)}
      role="option"
      aria-selected={index === selected}
      onMouseEnter={() => setActive(index)}
      onClick={() => choose(item)}
    >
      {renderItem ? (
        renderItem(item)
      ) : (
        <>
          <span className="floating-main">{item.label}</span>
          {item.detail && <span className="small">{item.detail}</span>}
        </>
      )}
    </li>
  );

  return (
    <div className="field combo">
      <label htmlFor={inputId} className="field-label">
        {label}
        {marker}
      </label>
      <div className="combo-input" ref={anchor}>
        <input
          id={inputId}
          className="field-control"
          type="search"
          role="combobox"
          aria-autocomplete="list"
          aria-expanded={open}
          aria-controls={listId}
          aria-activedescendant={open && selected >= 0 && count ? optionId(selected) : undefined}
          aria-required={required || undefined}
          aria-invalid={error ? true : undefined}
          aria-describedby={describedBy}
          autoComplete="off"
          maxLength={freeText?.maxLength ?? 100}
          autoFocus={autoFocus}
          placeholder={placeholder}
          value={query}
          onChange={(event) => {
            setQuery(event.target.value);
            setOpen(true);
            setActive(start);
          }}
          onFocus={() => setOpen(true)}
          onClick={() => setOpen(true)}
          onBlur={() => window.setTimeout(() => setOpen(false), 150)}
          onKeyDown={onKey}
        />
      </div>
      {/* Schwebend über dem Inhalt; ein Klick hinein (auch auf die Scrollleiste) lässt den
          Fokus im Feld, sonst schlösse sich das Fenster vor der Wahl. */}
      <div
        className="floating combo-panel"
        style={floating}
        onMouseDown={(event) => event.preventDefault()}
      >
        <p className="floating-status small" role="status">
          {status}
        </p>
        <ul id={listId} role="listbox" aria-label={label} className="floating-list">
          {groupsOf(items).map((group) =>
            group.name ? (
              <li key={group.name} role="group" aria-label={group.name} className="floating-group">
                <p className="floating-group-head small" aria-hidden="true">
                  {group.name}
                </p>
                <ul role="presentation">
                  {group.items.map(({ item, index }) => option(item, index))}
                </ul>
              </li>
            ) : (
              group.items.map(({ item, index }) => option(item, index))
            ),
          )}
          {offer && (
            <li
              id={optionId(items.length)}
              role="option"
              aria-selected={selected === items.length}
              onMouseEnter={() => setActive(items.length)}
              onClick={createNew}
            >
              <span className="floating-main">{offer.label(typed)}</span>
            </li>
          )}
        </ul>
      </div>
      {failed && (
        <p role="alert" className="hint-box hint-bad">
          {failed}
        </p>
      )}
      {error ? (
        <p id={hintId} role="alert" className="field-error">
          {error}
        </p>
      ) : (
        hint && (
          <p id={hintId} className="field-hint">
            {hint}
          </p>
        )
      )}
    </div>
  );
}
