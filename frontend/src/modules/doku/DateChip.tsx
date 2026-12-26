import { useId, useState, type FormEvent } from "react";
import {
  mergeAttributes,
  Node,
  NodeViewWrapper,
  ReactNodeViewRenderer,
  type Editor,
  type ReactNodeViewProps,
} from "@tiptap/react";
import { Field } from "../../components/Field";
import { Icon } from "../../components/Icon";
import { BlockDialog } from "./BlockDialog";

/* Datum im Text: Im Dokument steht nur der Tag (JJJJ-MM-TT), angezeigt als TT.MM.JJJJ. */

/** Früheste und späteste Tage, wie der Server sie annimmt (content.py: `_valid_day`). */
const DAY_MIN = "1900-01-01";
const DAY_MAX = "2999-12-31";

/** Tag des Kalenders in der Zeitzone der Person, `offset` Tage ab heute. */
export function dayFromToday(offset = 0): string {
  const now = new Date();
  const day = new Date(Date.UTC(now.getFullYear(), now.getMonth(), now.getDate() + offset));
  return day.toISOString().slice(0, 10);
}

/**
 * Gibt es den Tag (JJJJ-MM-TT) im Kalender? Muss so streng sein wie der Server: Lehnt er einen
 * Wert ab, lässt sich die ganze Seite nicht mehr speichern.
 */
export function validDay(value: unknown): value is string {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    return false;
  }
  const day = new Date(`${value}T00:00:00Z`);
  return (
    !Number.isNaN(day.getTime()) &&
    day.toISOString().slice(0, 10) === value &&
    value >= DAY_MIN &&
    value <= DAY_MAX
  );
}

/** „26.12.2026“; ohne gültigen Tag „Datum fehlt“. */
export function dayText(value: unknown): string {
  return validDay(value) ? value.split("-").reverse().join(".") : "Datum fehlt";
}

const weekday = new Intl.DateTimeFormat("de-DE", { weekday: "long", timeZone: "UTC" });

function dayTitle(value: unknown): string | undefined {
  return validDay(value) ? weekday.format(new Date(`${value}T00:00:00Z`)) : undefined;
}

const SHORTCUTS = [
  { label: "Heute", offset: 0 },
  { label: "Morgen", offset: 1 },
  { label: "In einer Woche", offset: 7 },
] as const;

/** Tag im Kalender wählen (neu oder ändern). */
export function DateForm({
  initial,
  onSubmit,
  onCancel,
  onRemove,
}: {
  initial: string | null;
  onSubmit: (day: string) => void;
  onCancel: () => void;
  onRemove?: () => void;
}) {
  const [day, setDay] = useState(validDay(initial) ? initial : dayFromToday());
  const [error, setError] = useState<string | null>(null);
  const id = useId();
  const choose = (value: string) => {
    setDay(value);
    setError(null);
  };
  const submit = (event: FormEvent) => {
    event.preventDefault();
    // Das Fenster hängt per Portal im Editor: Das Formular darf dort nichts weiter auslösen
    event.stopPropagation();
    if (!validDay(day)) {
      setError("Wähle einen Tag zwischen 01.01.1900 und 31.12.2999.");
      return;
    }
    onSubmit(day);
  };
  return (
    <form className="doku-picker" onSubmit={submit} noValidate aria-labelledby={`${id}-titel`}>
      <h2 id={`${id}-titel`} className="doku-picker-title">
        {onRemove ? "Datum ändern" : "Datum einfügen"}
      </h2>
      <Field label="Tag" error={error}>
        {(control) => (
          <input
            {...control}
            type="date"
            min={DAY_MIN}
            max={DAY_MAX}
            value={day}
            autoFocus
            onChange={(event) => choose(event.target.value)}
          />
        )}
      </Field>
      <div className="actions" role="group" aria-label="Schnellauswahl">
        {SHORTCUTS.map(({ label, offset }) => (
          <button
            key={label}
            type="button"
            className="button button-ghost"
            onClick={() => choose(dayFromToday(offset))}
          >
            {label}
          </button>
        ))}
      </div>
      <div className="doku-picker-actions">
        <button type="submit" className="button button-primary">
          {onRemove ? "Übernehmen" : "Einfügen"}
        </button>
        {onRemove && (
          <button type="button" className="button button-secondary" onClick={onRemove}>
            Entfernen
          </button>
        )}
        <button type="button" className="button button-secondary" onClick={onCancel}>
          Abbrechen
        </button>
      </div>
    </form>
  );
}

/** Datum an der Schreibmarke einfügen, dahinter ein Leerzeichen zum Weiterschreiben. */
export function insertDay(editor: Editor, day: string): void {
  editor
    .chain()
    .focus()
    .insertContent([
      { type: "date", attrs: { day } },
      { type: "text", text: " " },
    ])
    .run();
}

function DateView({ node, editor, getPos, updateAttributes, deleteNode }: ReactNodeViewProps) {
  const [editing, setEditing] = useState(false);
  const day: unknown = node.attrs.day;
  const text = dayText(day);
  const time = (
    <time dateTime={validDay(day) ? day : undefined} title={dayTitle(day)}>
      {text}
    </time>
  );
  // Schreibmarke hinter das Datum, damit man dort weiterschreibt
  const close = () => {
    setEditing(false);
    const pos = getPos();
    if (typeof pos === "number") {
      editor.commands.focus(pos + node.nodeSize);
    }
  };
  if (!editor.isEditable) {
    return (
      <NodeViewWrapper as="span" className="doku-date-wrap">
        <span className="doku-date">
          <Icon name="kalender" />
          {time}
        </span>
      </NodeViewWrapper>
    );
  }
  return (
    <NodeViewWrapper as="span" className="doku-date-wrap">
      <button
        type="button"
        className="doku-date"
        aria-label={`Datum ändern: ${text}`}
        onClick={() => setEditing(true)}
      >
        <Icon name="kalender" />
        {time}
      </button>
      {editing && (
        <BlockDialog label="Datum ändern" onClose={close}>
          <DateForm
            initial={validDay(day) ? day : null}
            onSubmit={(next) => {
              updateAttributes({ day: next });
              close();
            }}
            onCancel={close}
            onRemove={() => {
              setEditing(false);
              deleteNode();
              editor.commands.focus();
            }}
          />
        </BlockDialog>
      )}
    </NodeViewWrapper>
  );
}

/** Datum mitten im Text; ein Klick beim Bearbeiten öffnet den Kalender. */
export const DateChip = Node.create({
  name: "date",
  group: "inline",
  inline: true,
  atom: true,
  selectable: true,
  draggable: false,
  addAttributes() {
    return { day: { default: null, rendered: false } };
  },
  parseHTML() {
    return [
      {
        tag: "time[data-doku-day]",
        getAttrs: (element: HTMLElement) => {
          const day = element.getAttribute("data-doku-day");
          return validDay(day) ? { day } : false;
        },
      },
    ];
  },
  renderHTML({ node, HTMLAttributes }) {
    return [
      "time",
      mergeAttributes(HTMLAttributes, {
        "data-doku-day": node.attrs.day,
        datetime: node.attrs.day,
      }),
      dayText(node.attrs.day),
    ];
  },
  renderText({ node }) {
    return dayText(node.attrs.day);
  },
  // Zählt als Text: für „Auf dieser Seite“, Aufgaben (Screenreader) und Zitate in Kommentaren
  extendNodeSchema(extension) {
    return extension.name === "date"
      ? { leafText: (node: { attrs: Record<string, unknown> }) => dayText(node.attrs.day) }
      : {};
  },
  addNodeView() {
    return ReactNodeViewRenderer(DateView);
  },
});
