import { lazy, Suspense, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { errorText } from "../../api";
import { Feedback, type FeedbackMessage } from "../../components/Feedback";
import { Segmented } from "../../components/Field";
import { IconButton } from "../../components/IconButton";
import { InfoTip } from "../../components/InfoTip";
import { Link } from "../../components/Link";
import { Loading } from "../../components/Loading";
import { useReviewSelection } from "../../components/ReviewSheet";
import { SearchField } from "../../components/SearchField";
import { TodoPanel } from "../../components/TodoPanel";
import { RACK_DEVICES_PATH, RACK_FOUND_PATH } from "../../navigation";
import { useSearchParam, useKept } from "../../router";
import { replaceParams } from "../monitoring/fortigate/params";
import { DeviceCreateForm } from "./DeviceCreateForm";
import type { NetStageProps } from "./scene/NetStage";
import { SceneLost } from "./scene/SceneLost";
import { CablesDialog } from "./TopologyCables";
import { RoomFacts } from "./TopologyFacts";
import { UnitCard, type UnitTab } from "./TopologyUnit";
import { TopologyList } from "./TopologyList";
import { TopologyPlan } from "./TopologyPlan";
import { PointDialog } from "./TopologyPoint";
import { TunnelsDialog } from "./TopologyTunnels";
import {
  carries,
  counted,
  exportTopology,
  fetchTopology,
  issueText,
  kindText,
  Net,
  placeText,
  type NetIssue,
  type NetRoom,
  type NetUnit,
  type Topology,
} from "./topology";
import { useMoves } from "./topologyMoves";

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
  const [round, setRound] = useState(0);
  useEffect(() => {
    let active = true;
    fetchTopology().then(
      (found) => active && setData(found),
      () => active && setFailed(true),
    );
    return () => {
      active = false;
    };
  }, [round]);
  return { data, failed, reload: () => setRound((value) => value + 1) };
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
  onOpen,
}: {
  issues: readonly NetIssue[];
  nameOf: (id: number) => string;
  onOpen: (key: string) => void;
}) {
  const [shown, setShown] = useState(ISSUES);
  const more = Math.min(ISSUES, issues.length - shown);
  return (
    <>
      <ul className="topo-todo">
        {issues.slice(0, shown).map((issue) => (
          <li key={issue.key}>
            <button
              type="button"
              className="button-link link-title dns-wrap"
              onClick={() => onOpen(issue.key)}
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
          ? "1 Gerät aus dem IT-Monitoring fehlt im Plan, weil es noch nicht unter „Infrastruktur“ steht."
          : `${count} Geräte aus dem IT-Monitoring fehlen im Plan, weil sie noch nicht unter „Infrastruktur“ stehen.`}
      </p>
      <Link to={RACK_FOUND_PATH} className="button button-secondary">
        Gefundene Geräte ansehen
      </Link>
    </div>
  );
}

const DIRECT = "Direkte Leitungen";
const LEFT = "Bewusst so gelassen";

/** Entschiedenes, zugeklappt: Dort steht der Grund, und es lässt sich wieder öffnen */
function Kept({ issues, ...props }: Parameters<typeof Issues>[0]) {
  const direct = issues.filter((issue) => issue.kept?.direct);
  const left = issues.filter((issue) => !issue.kept?.direct);
  return [
    { title: DIRECT, rows: direct },
    { title: LEFT, rows: left },
  ].map(
    ({ title, rows }) =>
      rows.length > 0 && (
        <details key={title} className="topo-links">
          <summary>
            {title} ({rows.length})
          </summary>
          <Issues issues={rows} {...props} />
        </details>
      ),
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
            ? "1 Switch meldet Nachbarn, gehört aber zu keinem Gerät unter „Infrastruktur“."
            : `${data.unplaced} Switches melden Nachbarn, gehören aber zu keinem Gerät unter „Infrastruktur“.`}{" "}
          Verknüpfe sie auf der Seite des Geräts bei „VLANs lesen aus“, dann fehlen sie nicht im
          Plan.
        </p>
      )}
    </>
  );
}

/** Netzplan mit Switches, Routern und Firewalls, als Zeichnung und als Liste */
export function TopologyPage() {
  const { data, failed, reload } = useTopology();
  const net = useMemo(() => data && new Net(data), [data]);
  const shown = useSearchParam("darstellung");
  const view = shown === "liste" || shown === "3d" ? shown : "plan";
  const list = view === "liste";
  const chosen = Number(useSearchParam("auswahl"));
  // Eine gemerkte Adresse kann ein Mitglied nennen, das inzwischen im Verbund aufgeht
  const selected = net?.units.get(chosen) ?? net?.merged(chosen) ?? null;
  const roomId = Number(useSearchParam("raum"));
  const room = selected ? null : (net?.rooms.get(roomId) ?? null);
  const vlanText = useSearchParam("vlan");
  const vlan = data?.vlans.some(({ number }) => String(number) === vlanText)
    ? Number(vlanText)
    : null;
  const [search, setSearch] = useKept("suche");
  const [todo, setTodo] = useState(false);
  /** bleibt beim Wechsel zum nächsten Gerät */
  const [tab, setTab] = useState<UnitTab>("ueberblick");
  const [message, setMessage] = useState<FeedbackMessage | null>(null);
  const [cables, setCables] = useState(false);
  /** VPN-Tunnel ansehen: einer Firewall oder alle */
  const [tunnels, setTunnels] = useState<number | "alle" | null>(null);
  // Gerät anlegen: vorgeschlagener Name; jede Runde beginnt mit einer leeren Maske
  const [creating, setCreating] = useState<{
    name: string;
    round: number;
    notice: string | null;
  } | null>(null);
  const fail = (problem: unknown) =>
    setMessage({ kind: "alert", text: errorText(problem, "Das ließ sich nicht speichern.") });
  const places = useMoves(data, fail);
  const select = (id: number | null) => {
    setTodo(false);
    replaceParams({ auswahl: id === null ? "" : String(id), raum: "" });
  };
  const selectRoom = (id: number) => {
    setTodo(false);
    replaceParams({ raum: String(id), auswahl: "" });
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
  const roomHits = needle
    ? [...(net?.rooms.values() ?? [])].filter((entry) => text(entry.room.name).includes(needle))
    : [];
  const issues = net?.open ?? [];
  const kept = (data?.issues ?? []).filter((issue) => issue.kept);
  const wanted = useSearchParam("klaeren");
  const review = useReviewSelection(
    kept.some(({ key }) => key === wanted) ? kept : issues,
    ({ key }) => key,
    "klaeren",
  );
  const nameOf = (id: number) => net?.units.get(id)?.name ?? "";

  const unitCard = (unit: NetUnit, move: ReactNode) =>
    net && (
      <UnitCard
        key={unit.id}
        net={net}
        unit={unit}
        tab={tab}
        onTab={setTab}
        onUnit={select}
        onRoom={selectRoom}
        onTunnels={() => setTunnels(unit.id)}
        onReview={review.open}
        onClose={() => select(null)}
        move={move}
      />
    );
  const roomCard = (entry: NetRoom) => (
    <Card
      key={`raum-${entry.id}`}
      title={entry.room.name}
      kind={`Raum, ${placeText(entry.room)}`}
      onClose={() => select(null)}
    >
      {net && <RoomFacts net={net} room={entry} onUnit={select} />}
    </Card>
  );
  const cardOf = (move: ReactNode) =>
    selected ? unitCard(selected, move) : room ? roomCard(room) : todo ? todoCard : null;
  const todoCard = (
    <Card key="klaeren" title="Zu klären" onClose={() => setTodo(false)}>
      {issues.length === 0 && <p>Nichts offen.</p>}
      <Issues issues={issues} nameOf={nameOf} onOpen={review.open} />
      <Kept issues={kept} nameOf={nameOf} onOpen={review.open} />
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
      {!failed && !data && <Loading page />}
      {data && data.missing > 0 && <Missing count={data.missing} />}
      {data?.units.length === 0 && (
        <p className="panel panel-empty">
          Es ist noch kein Switch und keine Firewall eingetragen. Du legst sie unter{" "}
          <Link to={RACK_DEVICES_PATH}>Infrastruktur</Link> an.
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
                label="Gerät oder Raum suchen"
                value={search}
                onChange={setSearch}
                placeholder="Name, Raum, Modell …"
                total={hits.length + roomHits.length}
                hits={[
                  ...roomHits.map((entry) => ({
                    key: `raum-${entry.id}`,
                    title: entry.room.name,
                    extra: `Raum, ${placeText(entry.room)}`,
                    onOpen: () => {
                      setSearch("");
                      selectRoom(entry.id);
                    },
                  })),
                  ...hits.map((unit) => ({
                    key: unit.id,
                    title: unit.name,
                    extra: [kindText(unit), unit.room?.name].filter(Boolean).join(", "),
                    onOpen: () => {
                      setSearch("");
                      select(unit.id);
                    },
                  })),
                ]}
              />
            )}
            {data.vlans.length > 0 && (
              <label className="filter-field">
                VLAN
                <select
                  value={vlan ?? ""}
                  onChange={(event) =>
                    replaceParams({ vlan: event.target.value, auswahl: "", raum: "" })
                  }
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
            {!list && data.issues.length > 0 && (
              <button
                type="button"
                className="button button-secondary"
                aria-expanded={todo}
                onClick={() => {
                  select(null);
                  setTodo(!todo);
                }}
              >
                {issues.length > 0
                  ? `${counted(issues.length, "Punkt", "Punkte")} zu klären`
                  : kept.every((issue) => issue.kept?.direct)
                    ? DIRECT
                    : LEFT}
              </button>
            )}
            {data.can_edit && data.tunnels_open > 0 && (
              <button
                type="button"
                className="button button-secondary"
                aria-haspopup="dialog"
                onClick={() => setTunnels("alle")}
              >
                VPN zuordnen
              </button>
            )}
            {data.can_edit && data.without_cable > 0 && (
              <button
                type="button"
                className="button button-secondary"
                aria-haspopup="dialog"
                onClick={() => setCables(true)}
              >
                Als Kabel übernehmen
              </button>
            )}
          </div>
          {list ? (
            <>
              <TodoPanel
                items={issues.map((issue) => ({
                  key: issue.key,
                  what: nameOf(issue.unit_id),
                  text: issueText(issue),
                  action: issue.can_edit ? "Klären" : "Ansehen",
                  run: () => review.open(issue.key),
                }))}
              />
              <Kept issues={kept} nameOf={nameOf} onOpen={review.open} />
              <TopologyList
                net={net}
                vlan={withVlan}
                selected={selected}
                room={room}
                onSelect={select}
                onRoom={selectRoom}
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
            <Suspense fallback={<Loading text="3D-Ansicht wird geladen …" />}>
              <NetStage
                net={net}
                selected={selected}
                room={room}
                vlan={vlan}
                onSelect={select}
                onRoom={selectRoom}
                card={cardOf(null)}
                onFlat={() => replaceParams({ darstellung: "" })}
              />
            </Suspense>
          ) : (
            <TopologyPlan
              net={net}
              selected={selected}
              room={room}
              vlan={vlan}
              onSelect={select}
              onRoom={selectRoom}
              places={places}
              onError={fail}
              card={cardOf}
            />
          )}
        </>
      )}
      {net && review.current && (
        <PointDialog
          key={review.current.key}
          issue={review.current}
          net={net}
          review={review}
          onCreate={(name) => {
            review.close();
            setCreating({ name, round: 0, notice: null });
          }}
          onDone={(done, both) => {
            const { unit_id: here, found_id: there } = review.current ?? {};
            review.advancePast((next) => both && next.unit_id === there && next.found_id === here);
            setMessage({ kind: "status", text: done });
            reload();
          }}
          onError={(problem) => setMessage({ kind: "alert", text: problem })}
        />
      )}
      {cables && (
        <CablesDialog
          onClose={() => setCables(false)}
          onDone={(count, skipped) => {
            setCables(false);
            setMessage({
              kind: "status",
              text: `${count.toLocaleString("de")} Kabel eingetragen.${skipped > 0 ? ` ${skipped.toLocaleString("de")} gingen nicht mehr, dort hat sich etwas geändert.` : ""}`,
            });
            reload();
          }}
        />
      )}
      {net && tunnels !== null && (
        <TunnelsDialog
          net={net}
          unitId={tunnels === "alle" ? null : tunnels}
          onClose={() => setTunnels(null)}
          onDone={() => {
            setTunnels(null);
            setMessage({ kind: "status", text: "Die Angaben zu den Tunneln sind gespeichert." });
            reload();
          }}
        />
      )}
      {creating !== null && (
        <DeviceCreateForm
          key={creating.round}
          name={creating.name}
          notice={creating.notice}
          // Hier melden sich fast immer Switches
          modelKind="switch"
          onCancel={() => setCreating(null)}
          onSaved={(_, name, next) => {
            const text = `${name} ist angelegt.`;
            if (next) {
              setCreating({ name: "", round: creating.round + 1, notice: text });
            } else {
              setCreating(null);
              setMessage({ kind: "status", text });
            }
            reload();
          }}
        />
      )}
      <Feedback message={message} onClose={() => setMessage(null)} />
    </div>
  );
}
