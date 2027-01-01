import { useEffect, useState } from "react";
import { ApiError, errorText } from "../../api";
import { BackLink } from "../../components/BackLink";
import { useConfirm } from "../../components/ConfirmDialog";
import { Feedback, type FeedbackMessage } from "../../components/Feedback";
import { Link } from "../../components/Link";
import { Loading } from "../../components/Loading";
import { leaveMessage } from "../../components/nextMessage";
import { PersonName } from "../../components/PersonName";
import { RACK_RUNS_PATH } from "../../navigation";
import { navigate } from "../../router";
import { formatDay } from "../inventory/api";
import {
  anyRoomPath,
  deleteRun,
  devicePath,
  fetchRun,
  type RunDetail,
  type RunEnd,
  type RunPort,
  type RunTest,
} from "./api";
import { RunEditForm } from "./CableForms";
import { fiberText } from "./fiber";
import { RunPlug } from "./kindIcons";
import { portTitle, roomLabel, roomPlace } from "./parts";
import { oddOf, passedFor, worstText } from "./readings";
import { ReachPill, RunReach } from "./ReachPanel";
import { ResultPill } from "./ResultPill";
import { RunTests, testedText, testOf } from "./RunTests";

function EndFact({ label, end, kind }: { label: string; end: RunEnd; kind: string }) {
  return (
    <div>
      <dt>{label}</dt>
      <dd>
        <Link to={devicePath(end.device_id)}>{end.device}</Link>, {end.place}
        {end.room && (
          <div className="cell-sub">
            <Link to={anyRoomPath(end.room, { device: end.device_id })}>{roomLabel(end.room)}</Link>
            , {roomPlace(end.room)}
          </div>
        )}
        <RunPlug end={end} kind={kind} />
      </dd>
    </div>
  );
}

/** Anschluss am Patchfeld und was vorn steckt; der Link zeigt den ganzen Weg. */
function PortCell({ port, device }: { port: RunPort | null; device: RunEnd }) {
  if (!port) {
    return <span className="budget-muted">–</span>;
  }
  return (
    <>
      <Link to={devicePath(device.device_id, port.port_id)}>{portTitle("", port.name)}</Link>
      <div className="cell-sub dns-wrap">
        {port.connected || "frei"}
        {port.label && ` · ${port.label}`}
      </div>
    </>
  );
}

/** Das jüngste Prüfprotokoll zu einer Nummer, mit den Werten ihrer Fasern */
function Tested({ test, no }: { test: RunTest | undefined; no: number }) {
  if (!test) {
    return <span className="budget-muted">ohne Prüfprotokoll</span>;
  }
  const fibers = test.readings?.fibers ?? [];
  const own = fibers.filter((entry) => entry.no === no);
  const odd = oddOf(fibers);
  return (
    <>
      <span className="run-tested">
        {formatDay(test.measured_on)} <ResultPill passed={passedFor(test, no)} />
        {own.some((entry) => entry.passed !== false && odd.has(entry.fiber)) && (
          <span className="pill pill-todo">auffällig</span>
        )}
      </span>
      {own.length > 0 && (
        <div className="cell-sub">
          {worstText(own)}
          {own
            .filter((entry) => entry.hint)
            .map((entry) => (
              <div key={entry.fiber}>
                Faser {entry.fiber}: {entry.hint}
              </div>
            ))}
        </div>
      )}
    </>
  );
}

/** IT-Bestand › Racks › Kabel › eine feste Leitung: beide Enden und jede Nummer. */
export function RunPage({ id }: { id: number }) {
  const [detail, setDetail] = useState<RunDetail | null>(null);
  const [failed, setFailed] = useState<"fehlt" | "fehler" | null>(null);
  const [round, setRound] = useState(0);
  const [editing, setEditing] = useState(false);
  const [message, setMessage] = useState<FeedbackMessage | null>(null);
  const [ask, confirmDialog] = useConfirm();

  useEffect(() => {
    let active = true;
    fetchRun(id).then(
      (result) => {
        if (active) {
          setDetail(result);
          setFailed(null);
        }
      },
      (problem: unknown) =>
        active &&
        setFailed(problem instanceof ApiError && problem.status === 404 ? "fehlt" : "fehler"),
    );
    return () => {
      active = false;
    };
  }, [id, round]);

  if (failed || !detail) {
    return (
      <div className="page">
        <BackLink toOrigin to={RACK_RUNS_PATH}>
          Feste Leitungen
        </BackLink>
        {failed ? (
          <p role="alert" className="panel panel-empty">
            {failed === "fehlt"
              ? "Diese feste Leitung gibt es nicht mehr."
              : "Die feste Leitung konnte nicht geladen werden."}
          </p>
        ) : (
          <Loading page />
        )}
      </div>
    );
  }

  const { run, lines, tests, reaches } = detail;
  const remove = () =>
    ask(
      {
        title: `Feste Leitung ${run.name} löschen?`,
        text: `Wege über diese feste Leitung enden danach am Patchfeld. Kabel vorn an den Patchfeldern bleiben stecken.${run.tests > 0 ? ` Ihre Prüfprotokolle (${run.tests}) werden mit gelöscht.` : ""}`,
        action: "Löschen",
        danger: true,
      },
      () =>
        deleteRun(run.id).then(
          () => {
            leaveMessage(`Feste Leitung ${run.name} ist gelöscht.`);
            navigate(RACK_RUNS_PATH);
          },
          (problem: unknown) =>
            setMessage({
              kind: "alert",
              text: errorText(problem, "Die feste Leitung ließ sich nicht löschen."),
            }),
        ),
    );
  return (
    <div className="page page-wide">
      <BackLink toOrigin to={RACK_RUNS_PATH}>
        Feste Leitungen
      </BackLink>
      <header className="page-head project-head">
        <div>
          <p className="module-label">IT-Bestand · Feste Leitung</p>
          <h1 className="dns-wrap">{run.name}</h1>
          <p className="page-sub">
            {[run.kind_text, fiberText(run.fiber)].filter(Boolean).join(" ")}, {run.used} von{" "}
            {run.count} belegt, {testedText(run)}
          </p>
        </div>
        {run.can_edit && (
          <div className="actions">
            <button
              type="button"
              className="button button-secondary"
              onClick={() => setEditing(true)}
            >
              Bearbeiten
            </button>
            <button
              type="button"
              className="button button-secondary button-danger"
              onClick={remove}
            >
              Löschen
            </button>
          </div>
        )}
      </header>
      <dl className="facts facts-dense">
        <EndFact label="Von" end={run.a} kind={run.kind} />
        <EndFact label="Nach" end={run.b} kind={run.kind} />
        {run.updated_by && (
          <div>
            <dt>Zuletzt geändert</dt>
            <dd>
              <PersonName name={run.updated_by} oid={run.updated_by_oid} />
            </dd>
          </div>
        )}
      </dl>
      <RunReach detail={detail} onEdit={() => setEditing(true)} />
      <RunTests
        run={run}
        tests={tests}
        onMessage={setMessage}
        onChanged={(text) => {
          setMessage({ kind: "status", text });
          setRound((current) => current + 1);
        }}
      />
      <h2>Belegung</h2>
      <div
        className="table-wrap card-wrap table-sticky table-adapt"
        tabIndex={0}
        role="region"
        aria-label="Belegung"
      >
        <table className="table-cards run-lines">
          <caption className="visually-hidden">Belegung der festen Leitung {run.name}</caption>
          <thead>
            <tr>
              <th scope="col">Nr.</th>
              <th scope="col">{run.a.device}</th>
              <th scope="col">{run.b.device}</th>
              {tests.length > 0 && <th scope="col">Geprüft</th>}
              {reaches.length > 0 && <th scope="col">Voraussichtlich möglich</th>}
            </tr>
          </thead>
          <tbody>
            {lines.map((line) => (
              <tr key={line.no}>
                <th scope="row">{line.no}</th>
                <td data-label={run.a.device}>
                  <PortCell port={line.a} device={run.a} />
                </td>
                <td data-label={run.b.device}>
                  <PortCell port={line.b} device={run.b} />
                </td>
                {tests.length > 0 && (
                  <td data-label="Geprüft">
                    <Tested test={testOf(tests, line.no)} no={line.no} />
                  </td>
                )}
                {reaches[line.no - 1] && (
                  <td data-label="Voraussichtlich möglich">
                    <ReachPill short reach={reaches[line.no - 1]!} />
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {editing && (
        <RunEditForm
          run={run}
          onCancel={() => setEditing(false)}
          onSaved={() => {
            setEditing(false);
            setMessage({ kind: "status", text: "Die feste Leitung ist gespeichert." });
            setRound((current) => current + 1);
          }}
        />
      )}
      {confirmDialog}
      <Feedback message={message} onClose={() => setMessage(null)} />
    </div>
  );
}
