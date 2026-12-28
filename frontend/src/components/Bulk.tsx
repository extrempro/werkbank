import { useCallback, useMemo, useState, type ReactNode } from "react";
import { errorText } from "../api";
import type { ConfirmOptions } from "./ConfirmDialog";
import type { FeedbackMessage } from "./Feedback";
import { Icon } from "./Icon";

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

/** Kennung einer Zeile: meist die ID, bei Personen die Objekt-ID. */
type RowId = number | string;

export interface Selection<K extends RowId = number> {
  picked: ReadonlySet<K>;
  /** Gewählte unter den Treffern (Filter kann gewählte ausblenden) */
  count: number;
  ids: K[];
  has: (id: K) => boolean;
  toggle: (id: K, on: boolean) => void;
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
export function useSelection<K extends RowId = number>(
  visible: readonly K[],
  matching: readonly K[],
  /** Treffer für „Alle N Treffer wählen“, wenn die Liste daneben noch weitere Zeilen zeigt */
  hits: readonly K[] = matching,
): Selection<K> {
  const [picked, setPicked] = useState<ReadonlySet<K>>(new Set());
  const ids = useMemo(() => matching.filter((id) => picked.has(id)), [matching, picked]);
  const allVisible = visible.length > 0 && visible.every((id) => picked.has(id));
  const someVisible = visible.some((id) => picked.has(id));
  const toggle = useCallback(
    (id: K, on: boolean) =>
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
    canSelectAll: allVisible && hits.some((id) => !picked.has(id)),
    selectAll: () => setPicked(new Set([...ids, ...hits])),
    clear: () => setPicked(new Set()),
  };
}

/** Leiste unter der Liste, sobald etwas gewählt ist: Zahl, Aktionen, „Auswahl aufheben“. */
export function SelectionBar<K extends RowId>({
  selection,
  total,
  noun,
  children,
}: {
  selection: Selection<K>;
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
        <button type="button" className="button button-ghost" onClick={selection.selectAll}>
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
  /** Was danach gilt, z. B. „Danach sind 41 von 50 vergeben.“ */
  note?: string;
  /** Worauf man vor dem Bestätigen achten soll */
  warning?: string;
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
  showAll = false,
}: {
  preview: BulkPreview;
  /** false beim Löschen: nur die Namen, ohne vorher → nachher */
  showChange?: boolean;
  /** Alle Einträge der Vorschau zeigen, wenn der Server sie vollständig liefert */
  showAll?: boolean;
}) {
  const shown = showAll ? preview.samples.length : SHOWN_SAMPLES;
  const rest = preview.affected - Math.min(preview.samples.length, shown);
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
            {preview.samples.slice(0, shown).map((sample) => (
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
      {preview.note && <p>{preview.note}</p>}
      {preview.warning && <p className="hint-box hint-bad">{preview.warning}</p>}
    </div>
  );
}

/** Ergebnis einer Mehrfachaktion vom Server. */
export interface BulkDone {
  affected: number;
  unchanged: number;
  skipped: number;
  /** Läuft im Hintergrund (ab BULK_BACKGROUND_FROM); das Ergebnis meldet die Glocke */
  queued?: boolean;
}

/** Auswahl „leeren“ in „Mehrere bearbeiten“: eigener Wert, damit nichts ungewählt schon leert. */
export const BULK_CLEAR = "leeren";

/** Wert für den Server: „leeren“ wird leer. */
export function bulkValueOf(value: string): string {
  return value === BULK_CLEAR ? "" : value;
}

/** Rückmeldung nach dem Ausführen, z. B. „3 Stellen geändert, 1 übersprungen.“ */
export function bulkDoneText(
  done: BulkDone,
  noun: (count: number) => string,
  verb: string,
): string {
  if (done.queued) {
    return `${noun(done.affected)} ${BULK_QUEUED}`;
  }
  const skipped = done.skipped > 0 ? `, ${done.skipped} übersprungen` : "";
  return `${noun(done.affected)} ${verb}${skipped}.`;
}

/**
 * Mehrfachaktion ohne Eingaben, z. B. Löschen (mit Feldern: `BulkDialog`): Vorschau vom Server holen, Bestätigungsdialog mit
 * Zusammenfassung zeigen (beim Löschen ab BULK_TYPE_LIMIT die Zahl eintippen), ausführen und
 * die Rückmeldung geben. `ask` kommt aus `useConfirm`.
 */
export function useBulkRun<B extends { ids: RowId[] }>({
  preview,
  apply,
  noun,
  ask,
  onMessage,
  onDone,
  onExport,
  failText,
}: {
  preview: (body: B) => Promise<BulkPreview>;
  apply: (body: B) => Promise<BulkDone>;
  /** z. B. (3) → „3 Stellen“ */
  noun: (count: number) => string;
  ask: (options: ConfirmOptions, run: () => unknown) => void;
  onMessage: (message: FeedbackMessage) => void;
  /** Nach dem Ausführen (auch im Hintergrund): Auswahl aufheben, Liste neu laden */
  onDone: (done: BulkDone) => void;
  /** „Ganze Liste als Excel“ im Dialog */
  onExport: (ids: B["ids"]) => void;
  failText: string;
}) {
  const [busy, setBusy] = useState(false);
  const run = (
    body: B,
    {
      title,
      action,
      verb,
      danger = false,
    }: {
      title: string;
      /** Knopf, „{n}“ wird durch die Zahl ersetzt, z. B. „{n} löschen“ */
      action: string;
      /** Rückmeldung danach, z. B. „gelöscht“ */
      verb: string;
      danger?: boolean;
    },
  ) => {
    setBusy(true);
    preview(body)
      .then((result) => {
        const many = danger && result.affected >= BULK_TYPE_LIMIT;
        ask(
          {
            title,
            action:
              result.affected === 0 ? "Schließen" : action.replace("{n}", noun(result.affected)),
            danger: danger && result.affected > 0,
            typeToConfirm: many ? String(result.affected) : undefined,
            text: (
              <>
                <BulkSummary preview={result} showChange={!danger} />
                <p>
                  <button
                    type="button"
                    className="button button-ghost with-icon"
                    onClick={() => onExport(body.ids)}
                  >
                    <Icon name="herunterladen" small />
                    Ganze Liste als Excel
                  </button>
                </p>
              </>
            ),
          },
          () =>
            result.affected === 0
              ? undefined
              : apply(body).then(
                  (done) => {
                    onDone(done);
                    onMessage({ kind: "status", text: bulkDoneText(done, noun, verb) });
                  },
                  (problem: unknown) =>
                    onMessage({ kind: "alert", text: errorText(problem, failText) }),
                ),
        );
      })
      .catch((problem: unknown) =>
        onMessage({ kind: "alert", text: errorText(problem, "Die Vorschau ist fehlgeschlagen.") }),
      )
      .finally(() => setBusy(false));
  };
  return { busy, run };
}
