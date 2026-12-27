import { useEffect, useState } from "react";
import { errorText } from "../../api";
import { SelectionBar, useBulkRun, type useSelection } from "../../components/Bulk";
import { useConfirm } from "../../components/ConfirmDialog";
import { Feedback, type FeedbackMessage } from "../../components/Feedback";
import { InfoTip } from "../../components/InfoTip";
import { Link } from "../../components/Link";
import { usePageMessage } from "../../components/nextMessage";
import { RACK_DEVICES_PATH } from "../../navigation";
import { useSearchParam } from "../../router";
import { replaceParams } from "../monitoring/fortigate/params";
import {
  applyRunBulk,
  exportRuns,
  fetchRuns,
  previewRunBulk,
  runPath,
  type Run,
  type RunBulk,
  type RunEnd,
} from "./api";
import { RunForm } from "./CableForms";
import { GroupedList, type GroupDef, type SortDef } from "./GroupedList";
import { roomLabel, roomPlace } from "./parts";

type Sort = "name" | "belegung" | "eingetragen";
type Group = "keine" | "art" | "raeume";

const strecken = (count: number) => (count === 1 ? "1 Strecke" : `${count} Strecken`);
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
    noun: strecken,
    onMessage,
    onDone: () => {
      selection.clear();
      onDone();
    },
    onExport: () => onExport(ids),
    failText: "Die Strecken ließen sich nicht löschen.",
    ask,
  });
  return (
    <>
      <SelectionBar selection={selection} total={total} noun={["Strecke", "Strecken"]}>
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
                title: `${strecken(selection.count)} löschen?`,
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

/** IT-Bestand › Racks › Strecken: fest verlegte Leitungen zwischen Patchfeldern. */
export function RunsPage() {
  const [data, setData] = useState<{ runs: Run[]; can_create: boolean } | null>(null);
  const [failed, setFailed] = useState(false);
  const [round, setRound] = useState(0);
  const [message, setMessage] = usePageMessage();
  const selected = useSearchParam("auswahl");

  useEffect(() => {
    let active = true;
    fetchRuns().then(
      (result) => {
        if (active) {
          setData(result);
          setFailed(false);
        }
      },
      () => active && setFailed(true),
    );
    return () => {
      active = false;
    };
  }, [round]);

  const reload = () => setRound((current) => current + 1);
  const close = () => replaceParams({ auswahl: "" });
  const exportRows = (ids: number[] | null) =>
    void exportRuns(ids).catch((problem: unknown) =>
      setMessage({
        kind: "alert",
        text: errorText(problem, "Der Excel-Export ist fehlgeschlagen."),
      }),
    );

  return (
    <div className="page page-wide">
      <header className="page-head project-head">
        <div>
          <p className="module-label">IT-Bestand · Racks &amp; Kabel</p>
          <h1>
            Strecken <InfoTip term="racks.strecke" />
          </h1>
          <p className="page-sub">
            Fest verlegte Leitungen zwischen Räumen. Einzelne Kabel steckst du am Anschluss unter{" "}
            <Link to={RACK_DEVICES_PATH}>Rack-Geräte</Link>.
          </p>
        </div>
        {data?.can_create && (
          <button
            type="button"
            className="button button-primary"
            onClick={() => replaceParams({ auswahl: "neu" })}
          >
            Strecke anlegen
          </button>
        )}
      </header>
      {failed && (
        <p role="alert" className="panel panel-empty">
          Die Strecken konnten nicht geladen werden.
        </p>
      )}
      {!failed && !data && <p role="status">Wird geladen …</p>}
      {data && data.runs.length === 0 && (
        <p className="panel panel-empty">
          Es ist noch keine Strecke eingetragen. Sie verbindet zwei Patchfelder in verschiedenen
          Räumen, danach siehst du den Weg eines Kabels durch beide hindurch.
        </p>
      )}
      {data && data.runs.length > 0 && (
        <GroupedList<Run, Sort, Group>
          rows={data.runs}
          noun={["Strecke", "Strecken"]}
          storageKey="werkbank-strecken-ansicht"
          placeholder="Name, Raum, Patchfeld …"
          searchIn={(run) => [
            run.name,
            run.kind_text,
            ...[run.a, run.b].flatMap((end) => [
              end.device,
              end.place,
              end.room?.name,
              end.room && roomPlace(end.room),
            ]),
          ]}
          filters={[
            { value: "alle", label: "Alle", test: () => true },
            { value: "frei", label: "Noch frei", test: (run) => run.used < run.count },
          ]}
          sorts={SORTS}
          groups={GROUPS}
          start={{ sort: { key: "name", up: true }, group: "keine" }}
          title={{ label: "Strecke", sort: "name" }}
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
              onMessage={setMessage}
              onDone={reload}
            />
          )}
        />
      )}
      {data?.can_create && selected === "neu" && (
        <RunForm
          suggestion={nextName(data.runs)}
          onCancel={close}
          onSaved={() => {
            close();
            setMessage({ kind: "status", text: "Die Strecke ist angelegt." });
            reload();
          }}
        />
      )}
      <Feedback message={message} onClose={() => setMessage(null)} />
    </div>
  );
}
