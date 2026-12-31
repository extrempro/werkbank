import { useEffect, useState } from "react";
import { errorText } from "../../api";
import { Feedback, type FeedbackMessage } from "../../components/Feedback";
import { Icon } from "../../components/Icon";
import { IconButton } from "../../components/IconButton";
import { InfoTip } from "../../components/InfoTip";
import { Link } from "../../components/Link";
import { Loading } from "../../components/Loading";
import { AREA_PARAM, areaPicks, NO_SITE, OWN_AREAS, SITE_PARAM } from "../../components/PickFilter";
import { SiteTag } from "../../components/SiteTag";
import { TodoGroups, type TodoGroupItem } from "../../components/TodoGroups";
import { INVENTORY_LOCATIONS_PATH } from "../../navigation";
import { navigate, useSearchParam } from "../../router";
import { FloorDialog } from "../inventory/DrawAccessPoints";
import { replaceParams } from "../monitoring/fortigate/params";
import { AccessPointSign, StateLine, StateSum } from "./AccessPointState";
import { AccessPointSheet } from "./AccessPointSheet";
import {
  exportAccessPoints,
  fetchAccessPointList,
  floorOf,
  missingText,
  planPath,
  roomText,
  siteOf,
  STATE_TEXT,
  stateOf,
  type ListedPoint,
  type MarkedSite,
  type PinState,
} from "./accessPoints";
import { GateSitesDialog } from "./GateSites";
import { GroupedList, type GroupDef, type SortDef } from "./GroupedList";

type Sort = "name" | "ort" | "geraet" | "firmware" | "status" | "firewall";
type Group = "keine" | "firewall" | "standort" | "etage" | "firmware";

/** Abschnitt und Etage; den Standort nennt daneben schon die Marke */
const inSite = (point: ListedPoint) => [point.section, point.floor].filter(Boolean).join(", ");
const UNPLACED = "Noch nicht eingezeichnet";
const firewallOf = (point: ListedPoint) => point.device?.firewall ?? "";
const firmwareOf = (point: ListedPoint) => point.device?.firmware ?? "";
const placed = (point: ListedPoint) => point.floor_id !== null;
const stateSum = (points: readonly ListedPoint[]) => <StateSum points={points} />;
/** Kopf einer Gruppe nach Ort: Marke des Standorts, dahinter Abschnitt und Etage */
const placeHead = (point: ListedPoint, detail: string) => (
  <span className="ap-group">
    <SiteTag site={placed(point) ? (point.sites[0] ?? null) : null} none={UNPLACED} />
    {detail}
  </span>
);
/** Probleme zuerst */
const RANK: Record<PinState, number> = {
  fehlt: 0,
  offline: 1,
  unbekannt: 2,
  leer: 3,
  "": 4,
  online: 5,
};

/** Vergleicht Texte; wer keinen hat, steht hinten */
const byText = (textOf: (point: ListedPoint) => string) => (a: ListedPoint, b: ListedPoint) => {
  const [left, right] = [textOf(a), textOf(b)];
  return left && right
    ? left.localeCompare(right, "de", { numeric: true })
    : Number(!left) - Number(!right);
};
const letters = { up: "A bis Z", down: "Z bis A" };
const SORTS: SortDef<ListedPoint, Sort>[] = [
  { key: "name", label: "Name", ...letters, compare: byText((point) => point.name) },
  {
    key: "ort",
    label: "Ort",
    ...letters,
    compare: byText((point) =>
      placed(point) ? `${floorOf(point)}, ${point.room?.name ?? ""}` : "",
    ),
  },
  {
    key: "geraet",
    label: "Gerät",
    ...letters,
    compare: byText((point) => point.device?.model ?? ""),
  },
  {
    key: "firmware",
    label: "Firmware",
    up: "älteste zuerst",
    down: "neueste zuerst",
    compare: byText(firmwareOf),
  },
  {
    key: "status",
    label: "Status",
    up: "Probleme zuerst",
    down: "Probleme zuletzt",
    compare: (left, right) => RANK[stateOf(left)] - RANK[stateOf(right)],
  },
  { key: "firewall", label: "Firewall", ...letters, compare: byText(firewallOf) },
];
const GROUPS: GroupDef<ListedPoint, Group>[] = [
  {
    key: "firewall",
    label: "nach Firewall",
    of: (point) => firewallOf(point) || "Ohne Firewall",
    sum: stateSum,
  },
  {
    key: "standort",
    label: "nach Standort",
    of: (point) => siteOf(point) || UNPLACED,
    head: (point) => placeHead(point, point.section),
    sum: stateSum,
  },
  {
    key: "etage",
    label: "nach Etage",
    of: (point) => (placed(point) ? floorOf(point) : UNPLACED),
    head: (point) => placeHead(point, inSite(point)),
    sum: stateSum,
  },
  {
    key: "firmware",
    label: "nach Firmware",
    of: (point) => firmwareOf(point) || "Ohne Firmware",
    sum: stateSum,
  },
  { key: "keine", label: "nicht gruppieren" },
];
const NAMES_SHOWN = 3;

interface SiteCount extends MarkedSite {
  open: number;
}

/** Alle Standorte der Liste mit der Zahl der Access Points, die dort noch einzuzeichnen sind */
export function openBySite(points: readonly ListedPoint[]): SiteCount[] {
  const found = new Map<number, SiteCount>();
  for (const point of points) {
    for (const site of point.sites) {
      const entry = found.get(site.id) ?? { ...site, open: 0 };
      found.set(site.id, { ...entry, open: entry.open + Number(!placed(point)) });
    }
  }
  return [...found.values()].sort((a, b) => a.name.localeCompare(b.name, "de", { numeric: true }));
}

/** Alle Bereiche der Liste, nach Namen */
function areasOf(points: readonly ListedPoint[]) {
  const found = new Map(points.flatMap(({ area }) => (area ? [[area.id, area] as const] : [])));
  return [...found.values()].sort((a, b) => a.name.localeCompare(b.name, "de", { numeric: true }));
}

const FILTERS = [
  { value: "alle", label: "Alle", test: () => true },
  { value: "online", label: "Online", test: (point: ListedPoint) => stateOf(point) === "online" },
  {
    value: "offline",
    label: "Offline oder fehlt",
    test: (point: ListedPoint) => ["offline", "fehlt"].includes(stateOf(point)),
  },
  {
    value: "ohne-status",
    label: "Ohne Status",
    test: (point: ListedPoint) => !["online", "offline", "fehlt"].includes(stateOf(point)),
    ifAny: true,
  },
  {
    value: "ohne-anschluss",
    label: "Ohne Anschluss",
    test: (point: ListedPoint) => placed(point) && !point.port,
  },
  {
    value: "vlan-fehlt",
    label: "VLAN fehlt",
    test: (point: ListedPoint) => missingText(point) !== "",
  },
  { value: "neu", label: "Nicht eingezeichnet", test: (point: ListedPoint) => !placed(point) },
  {
    value: "ohne-geraet",
    label: "Platz ohne Gerät",
    test: (point: ListedPoint) => !point.device,
  },
];

/** Filter, deren Treffer jemand klären muss, mit ihrer Zeile im Kasten */
const TODO = [
  { value: "offline", label: "Offline oder fehlt in der FortiGate" },
  { value: "vlan-fehlt", label: "VLAN fehlt am Switch-Anschluss" },
  { value: "ohne-anschluss", label: "Ohne Anschluss" },
  { value: "neu", label: "Noch einzuzeichnen" },
];
const testOf = (value: string) => FILTERS.find((entry) => entry.value === value)?.test;
const needsWork = (point: ListedPoint) => TODO.some(({ value }) => testOf(value)?.(point));
const LIST_KEY = "werkbank-access-points-ansicht";

/** Was noch einzuzeichnen ist, je Standort */
function OpenSites({
  points,
  sites,
}: {
  points: readonly ListedPoint[];
  sites: readonly SiteCount[];
}) {
  const loose = points.filter((point) => point.sites.length === 0).length;
  return (
    <>
      <span className="ap-open-sites">
        {sites
          .filter((site) => site.open > 0)
          .map((site) => (
            <span key={site.id} className="ap-line">
              <SiteTag site={site} small /> {site.open}
            </span>
          ))}
        {loose > 0 && <span>ohne Standort {loose}</span>}
        <InfoTip term="racks.ap-standort" />
      </span>
      {points.some((point) => point.sites.length > 1) &&
        "Versorgt eine Firewall mehrere Standorte, zählen ihre Access Points bei jedem mit."}
    </>
  );
}

/** „N Access Points zu klären“: gleiche Gründe in einer Zeile, der Knopf filtert die Liste */
function Todo({
  points,
  sites,
  filter,
  showOnly,
}: {
  points: readonly ListedPoint[];
  sites: readonly SiteCount[];
  filter: string;
  showOnly: (value: string) => void;
}) {
  const groups: TodoGroupItem[] = TODO.flatMap(({ value, label }) => {
    const found = points.filter(testOf(value) ?? (() => false));
    if (found.length === 0) {
      return [];
    }
    const rest = found.length - NAMES_SHOWN;
    const names = found.slice(0, NAMES_SHOWN).map((point) => point.name);
    const note =
      value === "neu" ? (
        <OpenSites points={found} sites={sites} />
      ) : (
        names.join(", ") + (rest > 0 ? ` + ${rest} weitere` : "")
      );
    return [{ reason: value, label, count: found.length, note }];
  });
  return (
    <TodoGroups
      total={points.filter(needsWork).length}
      noun={["Access Point", "Access Points"]}
      groups={groups}
      reason={groups.some(({ reason }) => reason === filter) ? filter : ""}
      onReason={showOnly}
      listId={`${LIST_KEY}-kopf`}
      hint="Trifft auf einen Access Point mehreres zu, zählt er in jeder Zeile mit."
    />
  );
}

/** Ohne Platz: wo er vermutlich hängt, weil seine Firewall dort steht */
function NearSites({ point }: { point: ListedPoint }) {
  return (
    point.sites.length > 0 && (
      <div className="ap-near">
        vermutlich
        {point.sites.slice(0, NAMES_SHOWN).map((site) => (
          <SiteTag key={site.id} site={site} small />
        ))}
        {point.sites.length > NAMES_SHOWN && `+ ${point.sites.length - NAMES_SHOWN} weitere`}
      </div>
    )
  );
}

function Place({ point, onPlace }: { point: ListedPoint; onPlace: () => void }) {
  if (point.can_place) {
    const button = (
      <button
        type="button"
        className="button button-secondary button-dense"
        aria-haspopup="dialog"
        aria-label={`Platz wählen für ${point.name}`}
        onClick={onPlace}
      >
        Platz wählen
      </button>
    );
    return point.sites.length > 0 ? (
      <div className="ap-cell">
        {button}
        <NearSites point={point} />
      </div>
    ) : (
      button
    );
  }
  if (!placed(point)) {
    return (
      <>
        <span className="budget-muted">noch nicht eingezeichnet</span>
        <NearSites point={point} />
      </>
    );
  }
  return (
    <div className="ap-place">
      <div className="ap-cell">
        <SiteTag site={point.sites[0] ?? { name: point.site }} />
        <span>
          {inSite(point)} · <span className="budget-muted">{roomText(point)}</span>
        </span>
      </div>
      <IconButton
        icon="standort"
        variant="ghost"
        small
        label={`${point.name} im Grundriss zeigen`}
        title="Im Grundriss zeigen"
        onClick={() => navigate(planPath(point))}
      />
    </div>
  );
}

/** Bleibt in einer Zeile; nur von Hand eingetragene können so lang sein, dass sie umbrechen */
const Serial = ({ text }: { text: string }) => (
  <div className={`cell-sub mono${text.length <= 20 ? " nowrap" : ""}`}>{text}</div>
);

function Uplink({ point }: { point: ListedPoint }) {
  if (!point.port) {
    return placed(point) ? <span className="budget-muted">kein Anschluss gewählt</span> : "–";
  }
  return (
    <div className="ap-cell">
      <span className="ap-line">
        <Icon name="netzwerk" small />
        {point.uplink?.title ?? <span className="budget-muted">kein Switch</span>}
      </span>
      <span className="ap-line cell-sub">
        <Icon name="rack" small />
        {point.uplink ? "über" : "aufgelegt an"} {point.port.title}
      </span>
      {missingText(point) && <span className="pill pill-bad pill-wrap">{missingText(point)}</span>}
    </div>
  );
}

/** Alle Access Points über alle Standorte; Einzelheiten und Ändern im Blatt von rechts. */
export function AccessPointsPage() {
  const [points, setPoints] = useState<ListedPoint[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [assigning, setAssigning] = useState(false);
  const [placing, setPlacing] = useState<ListedPoint | null>(null);
  const [message, setMessage] = useState<FeedbackMessage | null>(null);
  // Zählt hoch, wenn sich etwas geändert hat
  const [round, setRound] = useState(0);
  const selected = Number(useSearchParam("auswahl"));
  const select = (id: number | null) => replaceParams({ auswahl: id === null ? "" : String(id) });

  useEffect(() => {
    let active = true;
    fetchAccessPointList().then(
      (found) => active && setPoints(found),
      () => active && setFailed(true),
    );
    return () => {
      active = false;
    };
  }, [round]);

  const current = points?.find((point) => point.id === selected);
  const sheet = (rows: readonly ListedPoint[]) => {
    if (!current) {
      return null;
    }
    const at = rows.findIndex((point) => point.id === selected);
    const stepTo = (index: number) => {
      const next = at < 0 ? undefined : rows[index];
      return next ? () => select(next.id) : null;
    };
    return (
      <AccessPointSheet
        point={current}
        round={round}
        paging={{
          position: at + 1,
          total: rows.length,
          onPrev: stepTo(at - 1),
          onNext: stepTo(at + 1),
        }}
        onPlace={() => setPlacing(current)}
        onChanged={(text) => {
          setMessage({ kind: "status", text });
          setRound((value) => value + 1);
        }}
        onFailed={(text) => setMessage({ kind: "alert", text })}
        onClose={() => select(null)}
      />
    );
  };

  // Ohne das Recht „FortiGate“ nennt der Server keine Firewall; dann gibt es auch nichts zu zeigen
  const firewalls = points?.some((point) => firewallOf(point) !== "") ?? false;
  const unplaced = points?.some((point) => !placed(point)) ?? false;
  const sites = openBySite(points ?? []);
  const areas = areasOf(points ?? []);
  const mayAssign = points?.some((point) => point.can_place && firewallOf(point) !== "") ?? false;
  const checksVlans = points?.some((point) => point.vlans !== null) ?? false;
  const known = <T extends { key: string }>(entry: T) => firewalls || entry.key !== "firewall";

  return (
    <div className="page page-wide">
      <header className="page-head project-head ap-head">
        <div>
          <p className="module-label">IT-Bestand · Racks &amp; Kabel</p>
          <h1>Access Points</h1>
          <p className="page-sub">
            Alle Access Points an allen Standorten: wo sie hängen, ob sie laufen und an welchem
            Switch sie stecken. Ein Klick zeigt alle Angaben zu einem Access Point.
          </p>
        </div>
        {mayAssign && (
          <button
            type="button"
            className="button button-secondary"
            aria-haspopup="dialog"
            onClick={() => setAssigning(true)}
          >
            Standorte der Firewalls
          </button>
        )}
      </header>
      {failed && (
        <p role="alert" className="panel panel-empty">
          Die Access Points konnten nicht geladen werden.
        </p>
      )}
      {!failed && !points && <Loading page />}
      {points?.length === 0 && (
        <p className="panel panel-empty">
          Es ist noch kein Access Point eingetragen. Du zeichnest sie unter{" "}
          <Link to={INVENTORY_LOCATIONS_PATH}>Standorte</Link> auf dem Grundriss einer Etage ein.
        </p>
      )}
      {points && selected !== 0 && !current && (
        <p role="alert" className="panel panel-empty">
          Diesen Access Point gibt es nicht mehr, oder du darfst ihn nicht sehen.
        </p>
      )}
      {points && points.length > 0 && (
        <GroupedList<ListedPoint, Sort, Group>
          rows={points}
          noun={["Access Point", "Access Points"]}
          storageKey={LIST_KEY}
          placeholder="Name, Ort, Modell, Switch …"
          searchIn={(point) => [
            point.name,
            point.site,
            ...point.sites.map((site) => site.name),
            point.section,
            point.floor,
            point.room?.name,
            point.area?.name,
            point.device?.name,
            point.device?.model,
            point.device?.serial,
            firmwareOf(point),
            firewallOf(point),
            STATE_TEXT[stateOf(point)],
            point.port?.title,
            point.uplink?.title,
          ]}
          filters={FILTERS.filter(
            ({ value }) => (unplaced || value !== "neu") && (checksVlans || value !== "vlan-fehlt"),
          )}
          picks={[
            {
              param: SITE_PARAM,
              label: "Standort",
              options: [
                ...sites.map(({ id, name, open }) => ({
                  value: String(id),
                  label: open > 0 ? `${name} (${open} ohne Platz)` : name,
                })),
                ...(points.some((point) => point.sites.length === 0)
                  ? [{ value: NO_SITE, label: "Ohne Standort" }]
                  : []),
              ],
              test: (point, value) =>
                value === NO_SITE
                  ? point.sites.length === 0
                  : point.sites.some((site) => String(site.id) === value),
            },
            {
              param: AREA_PARAM,
              label: "Bereich",
              options: areaPicks(
                areas,
                points.some((point) => point.own_area),
              ),
              test: (point, value) =>
                value === OWN_AREAS ? point.own_area : String(point.area?.id) === value,
            },
          ]}
          sorts={SORTS.filter(known)}
          groups={GROUPS.filter(known)}
          start={{
            sort: { key: "name", up: true },
            group: firewalls ? "firewall" : "standort",
          }}
          title={{ label: "Access Point", sort: "name" }}
          lead={(point) => <AccessPointSign point={point} />}
          marked={needsWork}
          todo={(filter, showOnly) => (
            <Todo points={points} sites={sites} filter={filter} showOnly={showOnly} />
          )}
          sub={(point, _, group) => (
            <>
              <StateLine point={point} />
              {group !== "firewall" && firewallOf(point) && (
                <div className="when-narrow cell-sub">Firewall {firewallOf(point)}</div>
              )}
            </>
          )}
          target={(point) => ({
            open: () => select(point.id),
            current: point.id === selected,
          })}
          sheet={sheet}
          columns={[
            {
              label: "Ort",
              sort: "ort",
              cell: (point) => <Place point={point} onPlace={() => setPlacing(point)} />,
            },
            {
              label: "Gerät",
              sort: "geraet",
              cell: ({ device }) =>
                device ? (
                  <>
                    <span className="ap-line">
                      {device.model || "Modell unbekannt"}
                      {device.firmware && (
                        <span className="ap-firmware">
                          <span className="visually-hidden">Firmware </span>
                          {device.firmware}
                        </span>
                      )}
                    </span>
                    <Serial text={device.serial} />
                  </>
                ) : (
                  "–"
                ),
            },
            ...(firewalls
              ? [
                  {
                    label: "Firewall",
                    sort: "firewall" as const,
                    wide: true,
                    notBy: "firewall",
                    cell: (point: ListedPoint) => firewallOf(point) || "–",
                  },
                ]
              : []),
            {
              label: "Switch-Anschluss",
              info: <InfoTip term="racks.ap-switch" />,
              cell: (point) => <Uplink point={point} />,
            },
          ]}
          onExport={(ids) =>
            void exportAccessPoints(ids).catch((problem: unknown) =>
              setMessage({
                kind: "alert",
                text: errorText(problem, "Der Excel-Export ist fehlgeschlagen."),
              }),
            )
          }
        />
      )}
      {placing && (
        <FloorDialog
          name={placing.name}
          deviceId={-placing.id}
          firewall={firewallOf(placing)}
          nearSites={placing.sites.map((site) => site.id)}
          fromList
          onClose={() => setPlacing(null)}
        />
      )}
      {assigning && (
        <GateSitesDialog
          onSaved={(text) => {
            setAssigning(false);
            setMessage({ kind: "status", text });
            setRound((value) => value + 1);
          }}
          onClose={() => setAssigning(false)}
        />
      )}
      <Feedback message={message} onClose={() => setMessage(null)} />
    </div>
  );
}
