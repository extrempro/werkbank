import {
  mergeAttributes,
  Node,
  NodeViewWrapper,
  ReactNodeViewRenderer,
  type ReactNodeViewProps,
} from "@tiptap/react";
import { useState, type FormEvent } from "react";
import { Field } from "../../components/Field";
import { BlockDialog } from "./BlockDialog";
import { useHeadings } from "./DokuToc";
import { goToHeading } from "./toc";

export interface TocAttrs {
  levels: 1 | 2 | 3;
  numbered: boolean;
}

function TocForm({
  initial,
  onSubmit,
  onCancel,
}: {
  initial: TocAttrs;
  onSubmit: (next: TocAttrs) => void;
  onCancel: () => void;
}) {
  const [levels, setLevels] = useState(initial.levels);
  const [numbered, setNumbered] = useState(initial.numbered);
  const submit = (event: FormEvent) => {
    event.preventDefault();
    onSubmit({ levels, numbered });
  };
  return (
    <form className="settings-form doku-toc-form" onSubmit={submit}>
      <Field label="Überschriften bis Ebene">
        {(control) => (
          <select
            {...control}
            className="field-control"
            value={levels}
            onChange={(event) => setLevels(Number(event.target.value) as 1 | 2 | 3)}
          >
            <option value={1}>1</option>
            <option value={2}>2</option>
            <option value={3}>3</option>
          </select>
        )}
      </Field>
      <label className="check-label">
        <input
          type="checkbox"
          className="check"
          checked={numbered}
          onChange={(event) => setNumbered(event.target.checked)}
        />{" "}
        Nummeriert
      </label>
      <p className="small">
        Das Verzeichnis aktualisiert sich selbst, wenn Überschriften dazukommen oder sich ändern. Es
        erscheint auch im Druck.
      </p>
      <div className="confirm-actions">
        <button type="button" className="button button-secondary" onClick={onCancel}>
          Abbrechen
        </button>
        <button type="submit" className="button button-primary">
          Übernehmen
        </button>
      </div>
    </form>
  );
}

function TocView({ node, editor, updateAttributes, deleteNode }: ReactNodeViewProps) {
  const attrs = node.attrs as TocAttrs;
  const headings = useHeadings(editor, attrs.levels);
  const [editing, setEditing] = useState(false);
  const List = attrs.numbered ? "ol" : "ul";
  return (
    <NodeViewWrapper className="doku-tocblock" data-drag-handle="">
      <nav aria-label="Inhaltsverzeichnis" contentEditable={false}>
        <p className="doku-tocblock-title">Inhalt</p>
        {headings.length === 0 ? (
          <p className="small">Noch keine Überschriften.</p>
        ) : (
          <List className={attrs.numbered ? "doku-tocblock-list numbered" : "doku-tocblock-list"}>
            {headings.map((heading) => (
              <li
                key={`${heading.pos}-${heading.text}`}
                className={`doku-toc-level-${heading.level}`}
              >
                <a
                  href={`#${heading.number}`}
                  onClick={(event) => {
                    event.preventDefault();
                    goToHeading(editor, heading);
                  }}
                >
                  {attrs.numbered && <span className="doku-tocblock-nr">{heading.number} </span>}
                  {heading.text}
                </a>
              </li>
            ))}
          </List>
        )}
      </nav>
      {editor.isEditable && !editing && (
        <div className="doku-live-tools" contentEditable={false}>
          <button
            type="button"
            className="button button-secondary"
            onClick={() => setEditing(true)}
          >
            Einstellungen
          </button>
          <button type="button" className="button button-secondary" onClick={() => deleteNode()}>
            Baustein entfernen
          </button>
        </div>
      )}
      {editing && (
        <BlockDialog label="Inhaltsverzeichnis einstellen" onClose={() => setEditing(false)}>
          <TocForm
            initial={attrs}
            onSubmit={(next) => {
              updateAttributes(next);
              setEditing(false);
            }}
            onCancel={() => setEditing(false)}
          />
        </BlockDialog>
      )}
    </NodeViewWrapper>
  );
}

/** Baustein „Inhaltsverzeichnis“ (/inh): Überschriften der Seite, wahlweise nummeriert. */
export const TocBlock = Node.create({
  name: "toc",
  group: "block",
  atom: true,
  selectable: true,
  draggable: false,
  addAttributes() {
    return {
      levels: { default: 2 },
      numbered: { default: false },
    };
  },
  parseHTML() {
    return [{ tag: "nav[data-toc]" }];
  },
  renderHTML({ HTMLAttributes }) {
    return ["nav", mergeAttributes(HTMLAttributes, { "data-toc": "" })];
  },
  renderText() {
    return "[Inhaltsverzeichnis]";
  },
  addNodeView() {
    return ReactNodeViewRenderer(TocView);
  },
});
