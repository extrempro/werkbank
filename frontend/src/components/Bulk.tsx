import { useCallback, useMemo, useState, type ReactNode } from "react";

/* Mehrfachbearbeitung (design.md „Mehrfachbearbeitung und Export“): Auswahl per Kästchen,
   „alle N Treffer wählen“, Aktionsleiste und die Zusammenfassung für den Bestätigungsdialog.
   Die Folgen berechnet der Server (Vorschau); diese Bausteine zeigen sie nur an. */

/** Ab so vielen Einträgen muss beim Löschen die Zahl eingetippt werden. */
export const BULK_TYPE_LIMIT = 50;
/** Ab so vielen Einträgen, die sich ändern, läuft die Aktion im Hintergrund (Server). */
export const BULK_BACKGROUND_FROM = 500;
/** Meldung, wenn die Aktion im Hintergrund läuft (nach „N Einträge“). */
export const BULK_QUEUED =
  "werden im Hintergrund bearbeitet. Die Glocke meldet, wenn es fertig ist.";
/** So viele Beispiele zeigt die Zusammenfassung; der Rest steht als „+ N weitere“ da. */
const SHOWN_SAMPLES = 5;

export interface Selection {
  picked: ReadonlySet<number>;
  /** Gewählte unter den Treffern (Filter kann gewählte ausblenden) */
  count: number;
  ids: number[];
  has: (id: number) => boolean;
  toggle: (id: number, on: boolean) => void;
  /** Kopf: alle sichtbaren an oder aus */
  allVisible: boolean;
  someVisible: boolean;
  toggleVisible: (on: boolean) => void;
  /** Alle sichtbaren gewählt, es gibt aber mehr Treffer */
  canSelectAll: boolean;
  selectAll: () => void;
  clear: () => void;
}

/** Auswahl über `visible` (gezeigte Zeilen) und `matching` (alle Treffer des Filters). */
export function useSelection(visible: readonly number[], matching: readonly number[]): Selection {
  const [picked, setPicked] = useState<ReadonlySet<number>>(new Set());
  const ids = useMemo(() => matching.filter((id) => picked.has(id)), [matching, picked]);
  const allVisible = visible.length > 0 && visible.every((id) => picked.has(id));
  const someVisible = visible.some((id) => picked.has(id));
  const toggle = useCallback(
    (id: number, on: boolean) =>
      setPicked((current) => {
        const next = new Set(current);
        if (on) {
          next.add(id);
        } else {
          next.delete(id);
        }
        return next;
      }),
    [],
  );
  return {
    picked,
    count: ids.length,
    ids,
    has: (id) => picked.has(id),
    toggle,
    allVisible,
    someVisible,
    toggleVisible: (on) =>
      setPicked((current) => {
        const next = new Set(current);
        for (const id of visible) {
          if (on) {
            next.add(id);
          } else {
            next.delete(id);
          }
        }
        return next;
      }),
    canSelectAll: allVisible && ids.length < matching.length,
    selectAll: () => setPicked(new Set(matching)),
    clear: () => setPicked(new Set()),
  };
}

/** Leiste unter der Liste, sobald etwas gewählt ist: Zahl, Aktionen, „Auswahl aufheben“. */
export function SelectionBar({
  selection,
  total,
  noun,
  children,
}: {
  selection: Selection;
  total: number;
  /** z. B. ["Stelle", "Stellen"] */
  noun: [string, string];
  children: ReactNode;
}) {
  if (selection.count === 0) {
    return null;
  }
  return (
    <div className="selection-bar" role="region" aria-label="Auswahl">
      <span className="selection-count" role="status">
        {selection.count} {selection.count === 1 ? noun[0] : noun[1]} ausgewählt
      </span>
      {selection.canSelectAll && (
        <button type="button" className="button-link" onClick={selection.selectAll}>
          Alle {total} Treffer wählen
        </button>
      )}
      <span className="selection-actions">{children}</span>
      <button type="button" className="button button-secondary" onClick={selection.clear}>
        Auswahl aufheben
      </button>
    </div>
  );
}

export interface BulkGroup {
  /** aendern, gleich, nicht_moeglich, loeschen */
  kind: string;
  count: number;
  reason: string;
}

export interface BulkPreview {
  total: number;
  affected: number;
  groups: BulkGroup[];
  samples: { id: number; title: string; before: string; after: string }[];
}

const GROUP_TEXT: Record<string, { text: string; tone: string }> = {
  aendern: { text: "werden geändert", tone: "ok" },
  gleich: { text: "sind schon so und bleiben unverändert", tone: "neutral" },
  nicht_moeglich: { text: "gehen nicht", tone: "todo" },
  loeschen: { text: "werden gelöscht", tone: "bad" },
};

/** Inhalt des Bestätigungsdialogs: Folgen mit Zahl, erste Einträge vorher → nachher. */
export function BulkSummary({
  preview,
  showChange = true,
}: {
  preview: BulkPreview;
  /** false beim Löschen: nur die Namen, ohne vorher → nachher */
  showChange?: boolean;
}) {
  const rest = preview.affected - Math.min(preview.samples.length, SHOWN_SAMPLES);
  return (
    <div className="bulk-summary">
      <ul className="bulk-groups">
        {preview.groups
          .filter((group) => group.count > 0)
          .map((group) => {
            const info = GROUP_TEXT[group.kind] ?? { text: group.kind, tone: "neutral" };
            return (
              <li key={`${group.kind}-${group.reason}`}>
                <span className={`pill pill-${info.tone}`}>{group.count}</span> {info.text}
                {group.reason ? `: ${group.reason}` : ""}
              </li>
            );
          })}
      </ul>
      {preview.samples.length > 0 && showChange && (
        <table className="bulk-samples">
          <caption className="visually-hidden">Erste Einträge vorher und nachher</caption>
          <thead>
            <tr>
              <th scope="col">Eintrag</th>
              <th scope="col">vorher</th>
              <th scope="col">nachher</th>
            </tr>
          </thead>
          <tbody>
            {preview.samples.slice(0, SHOWN_SAMPLES).map((sample) => (
              <tr key={sample.id}>
                <th scope="row">{sample.title}</th>
                <td>{sample.before}</td>
                <td>{sample.after}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {preview.samples.length > 0 && !showChange && (
        <p>
          {preview.samples
            .slice(0, SHOWN_SAMPLES)
            .map((sample) => sample.title)
            .join(", ")}
        </p>
      )}
      {rest > 0 && <p className="small">+ {rest} weitere</p>}
    </div>
  );
}
