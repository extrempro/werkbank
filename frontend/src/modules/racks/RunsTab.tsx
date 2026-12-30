import { errorText } from "../../api";
import { SelectionBar, useBulkRun, type useSelection } from "../../components/Bulk";
import { useConfirm } from "../../components/ConfirmDialog";
import type { FeedbackMessage } from "../../components/Feedback";
import {
  applyRunBulk,
  exportRuns,
  previewRunBulk,
  runPath,
  type Cables,
  type Run,
  type RunBulk,
  type RunEnd,
} from "./api";
import { placePicks } from "./placePicks";
import { GroupedList, type GroupDef, type SortDef } from "./GroupedList";
import { roomLabel, roomPlace } from "./parts";

type Sort = "name" | "belegung" | "eingetragen";
type Group = "keine" | "art" | "raeume";

const leitungen = (count: number) => (count === 1 ? "1 feste Leitung" : `${count} feste Leitungen`);
const roomName = (end: RunEnd) => (end.room ? roomLabel(end.room) : "Ohne Raum");
const SORTS: SortDef<Run, Sort>[] = [
  {
    key: "name",
    label: "Name",
    up: "A bis Z",
    down: "Z bis A",
    compare: (left, right) => left.name.localeCompare(right.name, "de", { numeric: true }),
  },
  {
    key: "belegung",
    label: "Belegung",
    up: "leerste zuerst",
    down: "vollste zuerst",
    compare: (left, right) => left.used / left.count - right.used / right.count,
  },
  {
    key: "eingetragen",
    label: "Eingetragen",
    up: "älteste zuerst",
    down: "neueste zuerst",
    compare: (left, right) => left.created_at.localeCompare(right.created_at),
  },
];
const GROUPS: GroupDef<Run, Group>[] = [
  { key: "keine", label: "nicht gruppieren" },
  { key: "art", label: "nach Art", of: (run) => run.kind_text },
  {
    key: "raeume",
    label: "nach Räumen",
    of: (run) => [roomName(run.a), roomName(run.b)].sort().join(" und "),
  },
];

/** Kürzester freier Name „S1“, „S2“ … als Vorschlag */
export function nextName(runs: readonly Run[]): string {
  const taken = new Set(runs.map((run) => run.name.toLocaleLowerCase("de")));
  let number = 1;
  while (taken.has(`s${number}`)) {
    number += 1;
  }
  return `S${number}`;
}

function RunBulkBar({
  selection,
  total,
  onExport,
  onMessage,
  onDone,
}: {
  selection: ReturnType<typeof useSelection<number>>;
  total: number;
  onExport: (ids: number[]) => void;
  onMessage: (message: FeedbackMessage) => void;
  onDone: () => void;
}) {
  const [ask, confirmDialog] = useConfirm();
  const { ids } = selection;
  const bulk = useBulkRun<RunBulk>({
    preview: previewRunBulk,
    apply: applyRunBulk,
    noun: leitungen,
    onMessage,
    onDone: () => {
      selection.clear();
      onDone();
    },
    onExport: () => onExport(ids),
    failText: "Die festen Leitungen ließen sich nicht löschen.",
    ask,
  });
  return (
    <>
      <SelectionBar selection={selection} total={total} noun={["feste Leitung", "feste Leitungen"]}>
        <button type="button" className="button button-secondary" onClick={() => onExport(ids)}>
          Auswahl exportieren
        </button>
        <button
          type="button"
          className="button button-secondary button-danger"
          disabled={bulk.busy}
          onClick={() =>
            bulk.run(
              { ids, action: "loeschen" },
              {
                title: `${leitungen(selection.count)} löschen?`,
                action: "{n} löschen",
                verb: "gelöscht",
                danger: true,
              },
            )
          }
        >
          Löschen
        </button>
      </SelectionBar>
      {confirmDialog}
    </>
  );
}

const End = ({ end }: { end: RunEnd }) => (
  <>
    {roomName(end)}
    <div className="cell-sub dns-wrap">
      {end.device}, {end.place}
    </div>
  </>
);

/** Womit die Suche eine feste Leitung findet */
export const runTexts = (run: Run) => [
  run.name,
  run.kind_text,
  ...[run.a, run.b].flatMap((end) => [
    end.device,
    end.place,
    end.room?.name,
    end.room && roomPlace(end.room),
  ]),
];

/** Reiter „Feste Leitungen“ der Seite „Kabel“: fest verlegt zwischen Patchfeldern. */
export function RunsTab({
  runs,
  areas,
  search,
  onMessage,
  onReload,
}: {
  runs: readonly Run[];
  /** Bereiche zum Filtern */
  areas: Pick<Cables, "areas" | "own_areas">;
  search: readonly [string, (value: string) => void];
  onMessage: (message: FeedbackMessage) => void;
  onReload: () => void;
}) {
  const exportRows = (ids: number[] | null) =>
    void exportRuns(ids).catch((problem: unknown) =>
      onMessage({
        kind: "alert",
        text: errorText(problem, "Der Excel-Export ist fehlgeschlagen."),
      }),
    );

  if (runs.length === 0) {
    return (
      <p className="panel panel-empty">
        Es ist noch keine feste Leitung eingetragen. Sie verbindet zwei Patchfelder in verschiedenen
        Räumen, danach siehst du den Weg eines Kabels durch beide hindurch.
      </p>
    );
  }
  return (
    <GroupedList<Run, Sort, Group>
      rows={runs}
      noun={["feste Leitung", "feste Leitungen", "festen Leitungen"]}
      storageKey="werkbank-strecken-ansicht"
      placeholder="Name, Raum, Patchfeld …"
      search={search}
      searchIn={runTexts}
      filters={[
        { value: "alle", label: "Alle", test: () => true },
        { value: "frei", label: "Noch frei", test: (run) => run.used < run.count },
      ]}
      picks={placePicks<Run>(
        areas,
        runs,
        (run) => [run.a.room, run.b.room],
        (run) => run.areas,
      )}
      sorts={SORTS}
      groups={GROUPS}
      start={{ sort: { key: "name", up: true }, group: "keine" }}
      title={{ label: "Name", sort: "name" }}
      sub={(run) => <div className="cell-sub">{run.kind_text}</div>}
      target={(run) => ({ to: runPath(run.id) })}
      columns={[
        { label: "Von", cell: (run) => <End end={run.a} /> },
        { label: "Nach", cell: (run) => <End end={run.b} /> },
        {
          label: "Belegt",
          sort: "belegung",
          cell: (run) => `${run.used} von ${run.count}`,
        },
      ]}
      canPick={(run) => run.can_edit}
      onExport={exportRows}
      selectionBar={(selection, total) => (
        <RunBulkBar
          selection={selection}
          total={total}
          onExport={exportRows}
          onMessage={onMessage}
          onDone={onReload}
        />
      )}
    />
  );
}
