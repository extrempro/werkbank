import { useEffect, useRef, useState, type Dispatch, type SetStateAction } from "react";
import { deleteJson, errorText, getJson, postJson, putJson } from "../api";
import { setLeaveGuard } from "../router";
import { useConfirm } from "./ConfirmDialog";
import { DropButton } from "./DropButton";
import type { FeedbackMessage } from "./Feedback";
import { Field } from "./Field";
import { FormDialog } from "./FormDialog";
import { Icon } from "./Icon";
import { IconButton } from "./IconButton";
import type { SortGroup } from "./SortGroup";

/*
 * Gespeicherte Filter (docs/design.md, Abschnitt „Gespeicherte Filter“): Eine Person speichert
 * Suche, Filter, Sortierung und Gruppierung einer Liste unter einem eigenen Namen und wählt sie
 * später bewusst aus. Nie automatisch: Ein gemerkter Filter ließe unbemerkt Einträge fehlen.
 *
 * Der Server (`core/filters.py`) deutet die Werte nicht. Deshalb prüft `text` jedes Feldes, ob es
 * einen Wert noch gibt; was es nicht mehr gibt, bleibt beim Anwenden weg, mit Meldung.
 */

const BASE = "/api/filter";
export const FILTER_NAME_MAX = 60;

type Values = Record<string, string>;

export interface SavedFilter {
  id: number;
  name: string;
  werte: Values;
}

export interface SavedField {
  /** Kleinbuchstaben; bleibt für immer gleich, sonst passen gespeicherte Filter nicht mehr */
  key: string;
  /** Name des Felds, wie er über ihm steht */
  label: string;
  value: string;
  /** Wert ohne Filter; „Filter aufheben“ stellt ihn her */
  standard: string;
  set: (value: string) => void;
  /** Wert in Worten; null: gibt es (hier) nicht; undefined: noch nicht geladen */
  text: (value: string) => string | null | undefined;
}

/** `text` für ein Feld mit festen Werten. */
export const optionLabel =
  (options: readonly { value: string; label: string }[], prefix = "") =>
  (value: string): string | null => {
    const found = options.find((option) => option.value === value);
    return found ? `${prefix}${found.label}` : null;
  };

const SORT = "sortierung";
const GROUP = "gruppe";

/** Höchstlänge eines Werts, wie sie der Server annimmt */
const VALUE_MAX = 200;

/**
 * Text, wie der Server ihn annimmt: ohne Umbrüche, geschützte Leerzeichen und unsichtbare Zeichen,
 * wie sie beim Einfügen aus der Zwischenablage mitkommen.
 */
const cleanText = (text: string) =>
  [...text.replace(/\s+/g, " ").replace(/\p{C}/gu, "").trim()].slice(0, VALUE_MAX).join("").trim();

/** Antwort des Servers; Unlesbares fällt weg */
function parseList(answer: unknown): SavedFilter[] {
  const entries = (answer as { filter?: unknown } | null)?.filter;
  if (!Array.isArray(entries)) {
    throw new Error("Unerwartete Antwort");
  }
  return entries as SavedFilter[];
}

function NameDialog({
  item,
  parts,
  onSave,
  onClose,
}: {
  /** null: neuer Filter */
  item: SavedFilter | null;
  /** Was gespeichert wird, in Worten */
  parts: string[];
  /** Fehlertext oder null, wenn gespeichert ist */
  onSave: (name: string) => Promise<string | null>;
  onClose: () => void;
}) {
  const [name, setName] = useState(item?.name ?? "");
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const save = async () => {
    const text = cleanText(name);
    if (!text) {
      setProblem("Gib dem Filter einen Namen.");
      return;
    }
    setBusy(true);
    const failed = await onSave(text);
    if (failed) {
      setBusy(false);
      setProblem(failed);
    }
  };
  return (
    <FormDialog
      narrow
      title={item ? "Filter umbenennen" : "Filter speichern"}
      sub={item ? undefined : "Nur du siehst ihn, auf jedem Gerät, auf dem du angemeldet bist."}
      dirty={name !== (item?.name ?? "")}
      busy={busy}
      actions={
        <button type="submit" className="button button-primary" disabled={busy}>
          Speichern
        </button>
      }
      onSubmit={(event) => {
        event.preventDefault();
        void save();
      }}
      onClose={onClose}
    >
      <Field label="Name" required error={problem} hint="So steht er unter „Gespeicherte Filter“.">
        {(control) => (
          <input
            {...control}
            value={name}
            maxLength={FILTER_NAME_MAX}
            onChange={(event) => {
              setName(event.target.value);
              setProblem(null);
            }}
          />
        )}
      </Field>
      {!item && (
        <div className="saved-parts">
          <p className="field-label">Das wird gespeichert</p>
          <ul>
            {parts.map((part) => (
              <li key={part}>{part}</li>
            ))}
          </ul>
        </div>
      )}
    </FormDialog>
  );
}

/** Inhalt der Fläche; lädt die Filter beim ersten Öffnen. */
function SavedPanel({
  list,
  failed,
  active,
  changed,
  filtered,
  describe,
  onLoad,
  onPick,
  onRename,
  onRemove,
  onOverwrite,
  onNew,
}: {
  list: SavedFilter[] | null;
  failed: string | null;
  active: SavedFilter | undefined;
  /** Der aktive Filter ist seit der Auswahl verändert */
  changed: boolean;
  filtered: boolean;
  describe: (values: Values) => string[];
  onLoad: () => void;
  onPick: (item: SavedFilter) => void;
  onRename: (item: SavedFilter) => void;
  onRemove: (item: SavedFilter) => void;
  onOverwrite: (item: SavedFilter) => void;
  onNew: () => void;
}) {
  // Bei jedem Öffnen: An einem anderen Gerät kann etwas dazugekommen sein
  useEffect(onLoad, []); // eslint-disable-line react-hooks/exhaustive-deps
  if (failed && !list) {
    return (
      <p role="alert" className="hint-box hint-bad">
        {failed}
      </p>
    );
  }
  if (!list) {
    return (
      <p role="status" className="saved-foot">
        Wird geladen …
      </p>
    );
  }
  const sorted = [...list].sort((left, right) => left.name.localeCompare(right.name, "de"));
  return (
    <div className="saved-panel">
      {sorted.length > 0 && (
        <ul className="saved-list">
          {sorted.map((item) => (
            <li key={item.id} data-active={item === active || undefined}>
              <button
                type="button"
                className="saved-item"
                aria-current={item === active || undefined}
                onClick={() => onPick(item)}
              >
                <span className="saved-name">
                  {item.name}
                  {item === active && <Icon name="haken" />}
                </span>
                <span className="saved-sub">{describe(item.werte).join(" · ")}</span>
              </button>
              <div className="row-actions">
                <IconButton
                  icon="bearbeiten"
                  variant="ghost"
                  label={`„${item.name}“ umbenennen`}
                  onClick={() => onRename(item)}
                />
                <IconButton
                  icon="loeschen"
                  variant="ghost"
                  label={`„${item.name}“ löschen`}
                  onClick={() => onRemove(item)}
                />
              </div>
            </li>
          ))}
        </ul>
      )}
      <div className="saved-foot">
        {sorted.length === 0 && <p>Du hast hier noch keine Filter gespeichert.</p>}
        {!filtered && (
          <p className="small">
            Stell Suche und Filter ein, dann kannst du sie hier unter einem Namen speichern.
          </p>
        )}
        {active && !changed && <p className="small">„{active.name}“ ist gerade eingestellt.</p>}
        {active && changed && (
          <button
            type="button"
            className="button button-secondary"
            onClick={() => onOverwrite(active)}
          >
            „{active.name}“ ändern
          </button>
        )}
        {filtered && (!active || changed) && (
          <button
            type="button"
            className={changed ? "button button-secondary" : "button button-primary"}
            onClick={onNew}
          >
            {changed ? "Als neuen Filter speichern" : "Aktuellen Filter speichern"}
          </button>
        )}
      </div>
    </div>
  );
}

/**
 * Knopf „Gespeicherte Filter“ für die Filterleiste (`FilterBar`, `saved`). Zu den Feldern gehört
 * alles, was „Filter aufheben“ zurücksetzt; Sortierung und Gruppierung kommen von selbst dazu.
 */
export function SavedFilters<S extends string, G extends string>({
  list: listKey,
  fields,
  sortGroup,
  onMessage,
}: {
  /** Kennung der Liste, z. B. „hardware“; bleibt für immer gleich */
  list: string;
  fields: readonly SavedField[];
  sortGroup: SortGroup<S, G>;
  /** Setzt die Meldung der Seite (`useState`) */
  onMessage: Dispatch<SetStateAction<FeedbackMessage | null>>;
}) {
  const [list, setList] = useState<SavedFilter[] | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [chosen, setChosen] = useState<number | null>(null);
  /** Angewendet, bevor alle Werte geprüft werden konnten */
  const unchecked = useRef<SavedFilter | null>(null);
  /** Zählt Änderungen an der Liste: Eine ältere Antwort des Servers gilt danach nicht mehr */
  const changes = useRef(0);
  const warning = useRef<FeedbackMessage | null>(null);
  const [dialog, setDialog] = useState<{ item: SavedFilter | null } | null>(null);
  const [ask, confirmDialog] = useConfirm();

  const { standard } = sortGroup;
  const standards: Values = {
    ...Object.fromEntries(fields.map((field) => [field.key, field.standard])),
    [SORT]: standard.sort,
    [GROUP]: standard.group,
  };
  const current: Values = {
    ...Object.fromEntries(fields.map((field) => [field.key, cleanText(field.value)])),
    [SORT]: `${sortGroup.sort.key}-${sortGroup.sort.up ? "auf" : "ab"}`,
    [GROUP]: sortGroup.group,
  };
  const valueOf = (values: Values, key: string) => values[key] ?? standards[key] ?? "";
  const same = (left: Values, right: Values) =>
    Object.keys(standards).every((key) => valueOf(left, key) === valueOf(right, key));

  const describe = (values: Values): string[] => {
    const parts = fields.flatMap((field) => {
      const value = valueOf(values, field.key);
      if (value === field.standard) {
        return [];
      }
      const text = field.text(value);
      return [text === null ? `${field.label}: nicht mehr vorhanden` : (text ?? field.label)];
    });
    const group = valueOf(values, GROUP);
    if (group !== standard.group) {
      parts.push(...sortGroup.groups.filter((option) => option.key === group).map((o) => o.label));
    }
    const sort = valueOf(values, SORT);
    const option = sortGroup.sorts.find((entry) => sort.startsWith(`${entry.key}-`));
    if (option && sort !== standard.sort) {
      parts.push(`sortiert: ${option.label}, ${sort.endsWith("-auf") ? option.up : option.down}`);
    }
    return parts;
  };

  // Aktiv ist, was genau passt; sonst der zuletzt gewählte, solange noch etwas gefiltert ist
  const filtered = !same(current, standards);
  if (!filtered && chosen !== null) {
    // Filter aufgehoben: Was danach eingestellt wird, hat mit dem gewählten nichts mehr zu tun
    setChosen(null);
  }
  const candidates = filtered ? (list ?? []) : [];
  const exact =
    candidates.find((item) => item.id === chosen && same(item.werte, current)) ??
    candidates.find((item) => same(item.werte, current));
  const active = exact ?? candidates.find((item) => item.id === chosen);
  const changed = active !== undefined && exact === undefined;

  const done = (text: string) => onMessage({ kind: "status", text });
  const load = () => {
    const before = changes.current;
    void getJson<unknown>(`${BASE}?liste=${listKey}`).then(
      (answer) => {
        if (before !== changes.current) {
          return;
        }
        try {
          setList(parseList(answer));
          setFailed(null);
        } catch {
          setFailed("Die gespeicherten Filter konnten nicht geladen werden.");
        }
      },
      (error: unknown) =>
        setFailed(errorText(error, "Die gespeicherten Filter konnten nicht geladen werden.")),
    );
  };
  const change = (edit: (items: SavedFilter[]) => SavedFilter[]) => {
    changes.current += 1;
    setList((before) => edit(before ?? []));
  };
  const replace = (next: SavedFilter) =>
    change((items) => items.map((item) => (item.id === next.id ? next : item)));

  /** Felder, deren gespeicherten Wert es nicht (oder: noch nicht geladen) gibt */
  const fieldsWith = (item: SavedFilter, text: null | undefined) =>
    fields.filter((field) => {
      const value = valueOf(item.werte, field.key);
      return value !== field.standard && field.text(value) === text;
    });
  const warn = (item: SavedFilter, gone: readonly SavedField[]) => {
    const message: FeedbackMessage = {
      kind: "alert",
      text: `„${item.name}“ passt nicht mehr ganz: Den Wert für ${gone.map((field) => field.label).join(" und ")} gibt es hier nicht. Die Liste zeigt deshalb mehr als gedacht.`,
    };
    warning.current = message;
    onMessage(message);
  };
  const apply = (item: SavedFilter) => {
    const gone = fieldsWith(item, null);
    for (const field of fields) {
      field.set(gone.includes(field) ? field.standard : valueOf(item.werte, field.key));
    }
    sortGroup.choose(valueOf(item.werte, SORT), valueOf(item.werte, GROUP));
    setChosen(item.id);
    unchecked.current = fieldsWith(item, undefined).length > 0 ? item : null;
    if (gone.length > 0) {
      warn(item, gone);
    } else if (warning.current) {
      // Die Warnung zum Filter davor gilt nicht mehr; andere Meldungen bleiben
      const old = warning.current;
      warning.current = null;
      onMessage((shown) => (shown === old ? null : shown));
    }
  };
  // Vor dem Laden der Auswahl angewendet: nachholen, sobald sich die Werte prüfen lassen
  useEffect(() => {
    const item = unchecked.current;
    if (!item || fieldsWith(item, undefined).length > 0) {
      return;
    }
    unchecked.current = null;
    // Inzwischen von Hand Geändertes bleibt
    const gone = fieldsWith(item, null).filter(
      (field) => field.value === valueOf(item.werte, field.key),
    );
    if (gone.length > 0) {
      gone.forEach((field) => field.set(field.standard));
      warn(item, gone);
    }
  });

  const save = async (item: SavedFilter | null, name: string): Promise<string | null> => {
    try {
      if (item) {
        replace(await putJson<SavedFilter>(`${BASE}/${item.id}`, { name }, { quiet: true }));
        done(`Der Filter heißt jetzt „${name}“.`);
      } else {
        const body = { liste: listKey, name, werte: current };
        const created = await postJson<SavedFilter>(BASE, body, { quiet: true });
        change((items) => [...items, created]);
        setChosen(created.id);
        done(`„${name}“ ist gespeichert.`);
      }
    } catch (error) {
      return errorText(error, "Der Filter konnte nicht gespeichert werden.");
    }
    // Gespeichert: Der Dialog soll beim Schließen nicht nach den Eingaben fragen
    setLeaveGuard(null);
    setDialog(null);
    return null;
  };
  const fail = (error: unknown, fallback: string) =>
    onMessage({ kind: "alert", text: errorText(error, fallback) });
  const overwrite = (item: SavedFilter) =>
    ask(
      {
        title: `„${item.name}“ ändern?`,
        text: (
          <>
            Bisher: {describe(item.werte).join(" · ")}
            <br />
            Neu: {describe(current).join(" · ")}
          </>
        ),
        action: "Ändern",
      },
      () =>
        putJson<SavedFilter>(`${BASE}/${item.id}`, { werte: current }, { quiet: true }).then(
          (next) => {
            replace(next);
            setChosen(next.id);
            done(`„${item.name}“ ist geändert.`);
          },
          (error: unknown) => fail(error, "Der Filter konnte nicht geändert werden."),
        ),
    );
  const remove = (item: SavedFilter) =>
    ask(
      {
        title: `„${item.name}“ löschen?`,
        text: "Nur der gespeicherte Filter verschwindet. An den Einträgen der Liste ändert sich nichts.",
        action: "Löschen",
        danger: true,
      },
      () =>
        deleteJson<unknown>(`${BASE}/${item.id}`, { quiet: true }).then(
          () => {
            change((items) => items.filter((entry) => entry.id !== item.id));
            done(`„${item.name}“ ist gelöscht.`);
          },
          (error: unknown) => fail(error, "Der Filter konnte nicht gelöscht werden."),
        ),
    );

  return (
    <>
      <DropButton
        className="saved-filters"
        sheet="Gespeicherte Filter"
        name={
          active
            ? `${active.name}${changed ? " geändert" : ""}, Gespeicherte Filter`
            : "Gespeicherte Filter"
        }
        label={
          <span className="with-icon">
            <Icon name="stern" />
            <span className="saved-label">{active ? active.name : "Gespeicherte Filter"}</span>
            {changed && " "}
            {changed && <span className="saved-changed">geändert</span>}
            <Icon name="pfeil-unten" />
          </span>
        }
      >
        {(close) => {
          // Erst schließen: Der Fokus liegt dann am Knopf und kehrt nach einem Dialog dorthin zurück
          const then =
            <T,>(run: (value: T) => void) =>
            (value: T) => {
              close();
              run(value);
            };
          return (
            <SavedPanel
              list={list}
              failed={failed}
              active={active}
              changed={changed}
              filtered={filtered}
              describe={describe}
              onLoad={load}
              onPick={then(apply)}
              onRename={then((item) => setDialog({ item }))}
              onRemove={then(remove)}
              onOverwrite={then(overwrite)}
              onNew={() => {
                close();
                setDialog({ item: null });
              }}
            />
          );
        }}
      </DropButton>
      {dialog && (
        <NameDialog
          item={dialog.item}
          parts={describe(current)}
          onSave={(name) => save(dialog.item, name)}
          onClose={() => setDialog(null)}
        />
      )}
      {confirmDialog}
    </>
  );
}
