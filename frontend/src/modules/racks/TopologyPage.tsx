import { lazy, Suspense, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { errorText } from "../../api";
import { Feedback, type FeedbackMessage } from "../../components/Feedback";
import { Segmented } from "../../components/Field";
import { IconButton } from "../../components/IconButton";
import { InfoTip } from "../../components/InfoTip";
import { Link } from "../../components/Link";
import { SearchField } from "../../components/SearchField";
import { TodoPanel } from "../../components/TodoPanel";
import { RACK_DEVICES_PATH, RACK_FOUND_PATH } from "../../navigation";
import { useSearchParam } from "../../router";
import { replaceParams } from "../monitoring/fortigate/params";
import { devicePath } from "./api";
import type { NetStageProps } from "./scene/NetStage";
import { SceneLost } from "./scene/SceneLost";
import { TopologyFacts } from "./TopologyFacts";
import { TopologyList } from "./TopologyList";
import { TopologyPlan } from "./TopologyPlan";
import {
  carries,
  counted,
  exportTopology,
  fetchTopology,
  issueText,
  kindText,
  Net,
  type NetIssue,
  type NetUnit,
  type Topology,
} from "./topology";

function SceneMissing({ onFlat }: NetStageProps) {
  return (
    <SceneLost button="Netzplan ansehen" onFlat={onFlat}>
      Die 3D-Ansicht konnte nicht geladen werden. Lade die Seite neu und versuch es noch einmal.
    </SceneLost>
  );
}

// three.js ist groß und wird erst geladen, wenn jemand 3D öffnet
const NetStage = lazy(() => import("./scene/NetStage").catch(() => ({ default: SceneMissing })));

const text = (value: string) => value.toLocaleLowerCase("de");

function useTopology() {
  const [data, setData] = useState<Topology | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let active = true;
    fetchTopology().then(
      (found) => active && setData(found),
      () => active && setFailed(true),
    );
    return () => {
      active = false;
    };
  }, []);
  return { data, failed };
}

/** Karte über dem Netzplan; der Fokus geht beim Öffnen auf die Überschrift */
function Card({
  title,
  kind,
  onClose,
  children,
}: {
  title: string;
  kind?: string;
  onClose: () => void;
  children: ReactNode;
}) {
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => heading.current?.focus({ preventScroll: true }), []);
  return (
    <section className="topo-card" aria-label={title}>
      <header>
        <div>
          <h2 ref={heading} tabIndex={-1} className="dns-wrap">
            {title}
          </h2>
          {kind && <p className="small">{kind}</p>}
        </div>
        <IconButton icon="schliessen" variant="ghost" label="Schließen" onClick={onClose} />
      </header>
      {children}
    </section>
  );
}

/** So viele Punkte auf einmal */
const ISSUES = 20;

function Issues({
  issues,
  nameOf,
  onSelect,
}: {
  issues: readonly NetIssue[];
  nameOf: (id: number) => string;
  onSelect: (id: number) => void;
}) {
  const [shown, setShown] = useState(ISSUES);
  const more = Math.min(ISSUES, issues.length - shown);
  return (
    <>
      <ul className="topo-todo">
        {issues.slice(0, shown).map((issue, index) => (
          <li key={index}>
            <button
              type="button"
              className="button-link link-title dns-wrap"
              onClick={() => onSelect(issue.unit_id)}
            >
              {nameOf(issue.unit_id)}
            </button>
            <p className="small">{issueText(issue)}</p>
          </li>
        ))}
      </ul>
      {more > 0 && (
        <button
          type="button"
          className="button button-ghost"
          onClick={() => setShown(shown + ISSUES)}
        >
          Weitere {more} anzeigen
        </button>
      )}
    </>
  );
}

/** Was das IT-Monitoring kennt, der Plan aber nicht */
function Missing({ count }: { count: number }) {
  return (
    <div className="hint-box">
      <p>
        {count === 1
          ? "1 Gerät aus dem IT-Monitoring fehlt im Plan, weil es noch kein Rack-Gerät ist."
          : `${count} Geräte aus dem IT-Monitoring fehlen im Plan, weil sie noch keine Rack-Geräte sind.`}
      </p>
      <Link to={RACK_FOUND_PATH} className="button button-secondary">
        Gefundene Geräte ansehen
      </Link>
    </div>
  );
}

/** Hinweise, solange der Plan noch lückenhaft ist */
function Gaps({ data }: { data: Topology }) {
  return (
    <>
      {data.links.length === 0 && (
        <p className="hint-box">
          Noch sind keine Verbindungen bekannt. Sie kommen aus eingetragenen Kabeln oder von den
          Switches selbst, wenn Zabbix oder die FortiGate ihre Nachbarn liest.
        </p>
      )}
      {data.missing === 0 && data.unplaced > 0 && (
        <p className="hint-box">
          {data.unplaced === 1
            ? "1 Switch meldet Nachbarn, gehört aber zu keinem Rack-Gerät."
            : `${data.unplaced} Switches melden Nachbarn, gehören aber zu keinem Rack-Gerät.`}{" "}
          Verknüpfe sie auf der Seite des Geräts bei „VLANs lesen aus“, dann fehlen sie nicht im
          Plan.
        </p>
      )}
    </>
  );
}

/** Netzplan mit Switches, Routern und Firewalls, als Zeichnung und als Liste */
export function TopologyPage() {
  const { data, failed } = useTopology();
  const net = useMemo(() => data && new Net(data), [data]);
  const shown = useSearchParam("darstellung");
  const view = shown === "liste" || shown === "3d" ? shown : "plan";
  const list = view === "liste";
  const chosen = Number(useSearchParam("auswahl"));
  const selected = net?.units.get(chosen) ?? null;
  const vlanText = useSearchParam("vlan");
  const vlan = data?.vlans.some(({ number }) => String(number) === vlanText)
    ? Number(vlanText)
    : null;
  const [search, setSearch] = useState("");
  const [todo, setTodo] = useState(false);
  const [message, setMessage] = useState<FeedbackMessage | null>(null);
  const select = (id: number | null) => {
    setTodo(false);
    replaceParams({ auswahl: id === null ? "" : String(id) });
  };
  const withVlan = useMemo(
    () =>
      data && vlan !== null
        ? new Set(data.links.filter((link) => carries(link, vlan)).flatMap(({ a, b }) => [a, b]))
        : null,
    [data, vlan],
  );

  const needle = text(search.trim());
  const hits = needle
    ? (data?.units ?? []).filter((unit) =>
        [unit.name, unit.model, unit.room?.name].some(
          (value) => value && text(value).includes(needle),
        ),
      )
    : [];
  const issues = data?.issues ?? [];
  const nameOf = (id: number) => net?.units.get(id)?.name ?? "";

  const unitCard = (unit: NetUnit, move: ReactNode) => (
    <Card key={unit.id} title={unit.name} kind={kindText(unit)} onClose={() => select(null)}>
      {net && <TopologyFacts net={net} unit={unit} />}
      <div className="actions">
        <Link to={devicePath(unit.device_id)} className="button button-secondary">
          Gerät öffnen
        </Link>
        {move}
      </div>
    </Card>
  );
  const todoCard = (
    <Card key="klaeren" title="Zu klären" onClose={() => setTodo(false)}>
      <Issues issues={issues} nameOf={nameOf} onSelect={select} />
    </Card>
  );

  return (
    <div className="page page-wide">
      <header className="page-head">
        <p className="module-label">IT-Bestand · Racks &amp; Kabel</p>
        <h1>
          Topologie <InfoTip term="racks.netzplan" />
        </h1>
        <p className="page-sub">
          Wie Switches und Firewalls zusammenhängen, laut eingetragenen Kabeln und den Switches
          selbst.
        </p>
      </header>
      {failed && (
        <p role="alert" className="panel panel-empty">
          Die Topologie konnte nicht geladen werden.
        </p>
      )}
      {!failed && !data && <p role="status">Wird geladen …</p>}
      {data && data.missing > 0 && <Missing count={data.missing} />}
      {data?.units.length === 0 && (
        <p className="panel panel-empty">
          Es ist noch kein Switch und keine Firewall eingetragen. Du legst sie unter{" "}
          <Link to={RACK_DEVICES_PATH}>Rack-Geräte</Link> an.
        </p>
      )}
      {net && data && data.units.length > 0 && (
        <>
          <Gaps data={data} />
          <div className="topo-bar">
            <Segmented
              compact
              label="Darstellung"
              value={view}
              options={[
                { value: "plan", label: "Netzplan" },
                { value: "3d", label: "3D" },
                { value: "liste", label: "Liste" },
              ]}
              onChange={(value) => replaceParams({ darstellung: value === "plan" ? "" : value })}
            />
            {!list && (
              <SearchField
                label="Gerät suchen"
                value={search}
                onChange={setSearch}
                placeholder="Name, Raum, Modell …"
                total={hits.length}
                hits={hits.map((unit) => ({
                  key: unit.id,
                  title: unit.name,
                  extra: [kindText(unit), unit.room?.name].filter(Boolean).join(", "),
                  onOpen: () => {
                    setSearch("");
                    select(unit.id);
                  },
                }))}
              />
            )}
            {data.vlans.length > 0 && (
              <label className="filter-field">
                VLAN
                <select
                  value={vlan ?? ""}
                  onChange={(event) => replaceParams({ vlan: event.target.value, auswahl: "" })}
                >
                  <option value="">alle</option>
                  {data.vlans.map(({ number, name }) => (
                    <option key={number} value={number}>
                      {number} {name}
                    </option>
                  ))}
                </select>
              </label>
            )}
            {!list && issues.length > 0 && (
              <button
                type="button"
                className="button button-secondary"
                aria-expanded={todo}
                onClick={() => {
                  select(null);
                  setTodo(!todo);
                }}
              >
                {counted(issues.length, "Punkt", "Punkte")} zu klären
              </button>
            )}
          </div>
          {list ? (
            <>
              <TodoPanel
                items={issues.map((issue) => ({
                  key: `${issue.device_id}-${issue.port}-${issue.kind}`,
                  what: nameOf(issue.unit_id),
                  text: issueText(issue),
                  action: "Ansehen",
                  run: () => select(issue.unit_id),
                }))}
              />
              <TopologyList
                net={net}
                vlan={withVlan}
                selected={selected}
                onSelect={select}
                onPlan={() => replaceParams({ darstellung: "" })}
                onExport={(ids) =>
                  void exportTopology(ids).catch((problem: unknown) =>
                    setMessage({
                      kind: "alert",
                      text: errorText(problem, "Der Excel-Export ist fehlgeschlagen."),
                    }),
                  )
                }
              />
            </>
          ) : view === "3d" ? (
            <Suspense fallback={<p role="status">3D-Ansicht wird geladen …</p>}>
              <NetStage
                net={net}
                selected={selected}
                vlan={vlan}
                onSelect={select}
                card={selected ? unitCard(selected, null) : todo ? todoCard : null}
                onFlat={() => replaceParams({ darstellung: "" })}
              />
            </Suspense>
          ) : (
            <TopologyPlan
              net={net}
              selected={selected}
              vlan={vlan}
              onSelect={select}
              card={(move) => (selected ? unitCard(selected, move) : todo ? todoCard : null)}
            />
          )}
        </>
      )}
      <Feedback message={message} onClose={() => setMessage(null)} />
    </div>
  );
}
