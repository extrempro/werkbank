import { useState, type ReactNode } from "react";
import { errorText } from "../../api";
import { SelectionBar, useBulkRun, type useSelection } from "../../components/Bulk";
import { BulkDialog } from "../../components/BulkDialog";
import { useConfirm } from "../../components/ConfirmDialog";
import type { FeedbackMessage } from "../../components/Feedback";
import { Icon } from "../../components/Icon";
import { Link } from "../../components/Link";
import { siteById, SiteTag } from "../../components/SiteTag";
import { replaceParams } from "../monitoring/fortigate/params";
import {
  applyRunBulk,
  exportRuns,
  previewRunBulk,
  runPath,
  type Cables,
  type Connection,
  type Run,
  type RunBulk,
  type RunEnd,
} from "./api";
import { usedLines } from "./connections";
import { KindBar, kindPick } from "./KindBar";
import { CableIcon, roomIcon, RunPlug } from "./kindIcons";
import { FiberField } from "./FiberField";
import { fiberPick, fiberText, lookOf } from "./fiber";
import { ReachLine } from "./ReachPanel";
import { ResultPill } from "./ResultPill";
import { testedText } from "./RunTests";
import { placePicks } from "./placePicks";
import { GroupedList, type GroupDef, type SortDef } from "./GroupedList";
import { roomLabel, roomPlace } from "./parts";

type Sort = "name" | "belegung" | "geprueft" | "eingetragen";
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
    key: "geprueft",
    label: "Geprüft",
    up: "älteste zuerst",
    down: "neueste zuerst",
    compare: (left, right) => (left.tested_on ?? "").localeCompare(right.tested_on ?? ""),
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
  const [editing, setEditing] = useState(false);
  /** null: noch nichts gewählt */
  const [fiber, setFiber] = useState<string | null>(null);
  const close = () => {
    setEditing(false);
    setFiber(null);
  };
  const actions = {
    preview: previewRunBulk,
    apply: applyRunBulk,
    noun: leitungen,
    onMessage,
    onDone: () => {
      selection.clear();
      close();
      onDone();
    },
    onExport: () => onExport(ids),
    failText: "Die festen Leitungen ließen sich nicht ändern.",
  };
  const bulk = useBulkRun<RunBulk>({ ...actions, ask });
  return (
    <>
      <SelectionBar selection={selection} total={total} noun={["feste Leitung", "feste Leitungen"]}>
        <button
          type="button"
          className="button button-secondary"
          aria-haspopup="dialog"
          onClick={() => setEditing(true)}
        >
          Bearbeiten
        </button>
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
      {editing && selection.count > 0 && (
        <BulkDialog<RunBulk>
          {...actions}
          title={`${leitungen(selection.count)} bearbeiten`}
          dirty={fiber !== null}
          body={fiber === null ? null : { ids, action: "faser", fiber }}
          action="{n} ändern"
          verb="geändert"
          onClose={close}
        >
          <FiberField value={fiber} onChange={setFiber} />
        </BulkDialog>
      )}
      {confirmDialog}
    </>
  );
}

function End({ end, kind }: { end: RunEnd; kind: string }) {
  return (
    <div className="run-end">
      <strong>
        <Icon name={roomIcon(end.room ?? { kind: "" })} />
        {roomName(end)}
      </strong>
      {end.room && (
        <span className="cell-sub">
          {end.room.section}, {end.room.floor}
        </span>
      )}
      <span className="cell-sub dns-wrap">
        {end.device}, {end.place}
      </span>
      <RunPlug end={end} kind={kind} />
    </div>
  );
}

const ends = ({ stops }: Connection) =>
  [stops[0], stops.at(-1)].map((stop) => stop?.access_point || stop?.device).join(" nach ");

/** Jede Nummer der festen Leitung; belegte führen zur Verbindung */
function Numbers({ run, used }: { run: Run; used: ReadonlyMap<number, Connection> }) {
  return (
    <ol aria-label={`Nummern von ${run.name}`}>
      {Array.from({ length: run.count }, (_, index) => {
        const no = index + 1;
        const connection = used.get(no);
        return (
          <li key={no}>
            {connection ? (
              <button
                type="button"
                aria-haspopup="dialog"
                aria-label={`${no}, belegt: ${ends(connection)}`}
                title={ends(connection)}
                onClick={() => replaceParams({ weg: String(connection.id) })}
              >
                {no}
              </button>
            ) : (
              <span title="frei">
                {no}
                <span className="visually-hidden">, frei</span>
              </span>
            )}
          </li>
        );
      })}
    </ol>
  );
}

const LINES = new Map([
  ["lwl", "Faserpaare"],
  ["kupfer", "Verlegekabel"],
]);

/** Eine feste Leitung: links und rechts der Raum, dazwischen ihre Nummern */
function RunCard({
  run,
  data,
  pick,
}: {
  run: Run;
  data: Pick<Cables, "connections" | "sites">;
  pick: ReactNode;
}) {
  const sites = new Set([run.a, run.b].flatMap(({ room }) => (room ? [room.site_id] : [])));
  return (
    <article className="run-card">
      <header>
        {pick}
        <h4>
          <Link to={runPath(run.id)}>{run.name}</Link>
        </h4>
        <span className="run-kind">
          <CableIcon kind={run.kind} fiber={run.fiber} />
          {[run.kind_text, fiberText(run.fiber)].filter(Boolean).join(" ")}, {run.count}{" "}
          {LINES.get(run.kind) ?? "Nummern"}
        </span>
        {[...sites].map((id) => (
          <SiteTag key={id} site={siteById(data.sites, id)} small />
        ))}
        <span className="run-free">
          <strong>{run.count - run.used} frei</strong>, {run.used} von {run.count} belegt
          <span className="run-checked">
            {testedText(run)}
            {run.faults > 0 && <ResultPill passed={false} />}
          </span>
          <ReachLine run={run} />
        </span>
      </header>
      <div className="run-span" {...lookOf(run.kind, run.fiber)}>
        <End end={run.a} kind={run.kind} />
        <div className="run-trunk">
          <Numbers run={run} used={usedLines(run, data.connections)} />
        </div>
        <End end={run.b} kind={run.kind} />
      </div>
    </article>
  );
}

/** Womit die Suche eine feste Leitung findet */
export const runTexts = (run: Run) => [
  run.name,
  run.kind_text,
  fiberText(run.fiber),
  ...[run.a, run.b].flatMap((end) => [
    end.device,
    end.place,
    end.plug,
    end.room?.name,
    end.room && roomPlace(end.room),
  ]),
];

/** Reiter „Feste Leitungen“ der Seite „Kabel“: fest verlegt zwischen Patchfeldern. */
export function RunsTab({
  runs,
  data,
  search,
  onMessage,
  onReload,
}: {
  runs: readonly Run[];
  /** Bereiche zum Filtern, Verbindungen für die belegten Nummern */
  data: Pick<Cables, "areas" | "own_areas" | "connections" | "sites">;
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
        { value: "ungeprueft", label: "Nicht ganz geprüft", test: (run) => run.tested < run.count },
        { value: "maengel", label: "Mit Mängeln", test: (run) => run.faults > 0, ifAny: true },
      ]}
      picks={[
        kindPick<Run>(),
        ...placePicks<Run>(
          data,
          runs,
          (run) => [run.a.room, run.b.room],
          (run) => run.areas,
        ),
        {
          param: "schafft",
          label: "Schafft voraussichtlich",
          options: [10, 25, 100].map((speed) => ({
            value: String(speed),
            label: `mindestens ${speed} Gbit/s`,
          })),
          test: (run: Run, value: string) => (run.reach ?? 0) >= Number(value),
        },
        fiberPick<Run>(runs, (run) => (run.kind === "lwl" ? [run.fiber] : [])),
      ]}
      chips={<KindBar kinds={runs.map((row) => row.kind)} />}
      sorts={SORTS}
      groups={GROUPS}
      start={{ sort: { key: "name", up: true }, group: "keine" }}
      title={{ label: "Name", sort: "name" }}
      sub={() => null}
      target={(run) => ({ to: runPath(run.id) })}
      columns={[]}
      card={(run, pick) => <RunCard run={run} data={data} pick={pick} />}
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
