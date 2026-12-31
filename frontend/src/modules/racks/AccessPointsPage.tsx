import { useEffect, useState } from "react";
import { errorText } from "../../api";
import { Feedback, type FeedbackMessage } from "../../components/Feedback";
import { IconButton } from "../../components/IconButton";
import { InfoTip } from "../../components/InfoTip";
import { Link } from "../../components/Link";
import { Loading } from "../../components/Loading";
import { AREA_PARAM, areaPicks, NO_SITE, OWN_AREAS, SITE_PARAM } from "../../components/PickFilter";
import { INVENTORY_LOCATIONS_PATH } from "../../navigation";
import { navigate, useSearchParam } from "../../router";
import { StateBadge } from "../inventory/AccessPointPins";
import { FloorDialog } from "../inventory/DrawAccessPoints";
import { replaceParams } from "../monitoring/fortigate/params";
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
  type PinState,
} from "./accessPoints";
import { GateSitesDialog } from "./GateSites";
import { GroupedList, type GroupDef, type SortDef } from "./GroupedList";

type Sort = "name" | "ort" | "geraet" | "firmware" | "status" | "firewall";
type Group = "keine" | "firewall" | "standort" | "etage" | "firmware";

const UNPLACED = "Noch nicht eingezeichnet";
const firewallOf = (point: ListedPoint) => point.device?.firewall ?? "";
const firmwareOf = (point: ListedPoint) => point.device?.firmware ?? "";
const placed = (point: ListedPoint) => point.floor_id !== null;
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
  { key: "firewall", label: "nach Firewall", of: (point) => firewallOf(point) || "Ohne Firewall" },
  { key: "standort", label: "nach Standort", of: (point) => siteOf(point) || UNPLACED },
  {
    key: "etage",
    label: "nach Etage",
    of: (point) => (placed(point) ? floorOf(point) : UNPLACED),
  },
  {
    key: "firmware",
    label: "nach Firmware",
    of: (point) => firmwareOf(point) || "Ohne Firmware",
  },
  { key: "keine", label: "nicht gruppieren" },
];
/** Die ersten drei, der Rest als Zahl */
const namesText = (names: readonly string[]) =>
  names.slice(0, 3).join(", ") + (names.length > 3 ? ` + ${names.length - 3} weitere` : "");

interface SiteCount {
  id: number;
  name: string;
  open: number;
}

/** Alle Standorte der Liste mit der Zahl der Access Points, die dort noch einzuzeichnen sind */
export function openBySite(points: readonly ListedPoint[]): SiteCount[] {
  const found = new Map<number, SiteCount>();
  for (const point of points) {
    for (const { id, name } of point.sites) {
      const entry = found.get(id) ?? { id, name, open: 0 };
      found.set(id, { ...entry, open: entry.open + Number(!placed(point)) });
    }
  }
  return [...found.values()].sort((a, b) => a.name.localeCompare(b.name, "de", { numeric: true }));
}

/** Alle Bereiche der Liste, nach Namen */
function areasOf(points: readonly ListedPoint[]) {
  const found = new Map(points.flatMap(({ area }) => (area ? [[area.id, area] as const] : [])));
  return [...found.values()].sort((a, b) => a.name.localeCompare(b.name, "de", { numeric: true }));
}

/** Was noch einzuzeichnen ist, je Standort, und der Weg zur Zuordnung der Firewalls */
function OpenBox({
  points,
  sites,
  onAssign,
}: {
  points: readonly ListedPoint[];
  sites: readonly SiteCount[];
  /** ohne Angabe darf die Person die Firewalls nicht zuordnen */
  onAssign?: () => void;
}) {
  const open = points.filter((point) => !placed(point));
  if (open.length === 0) {
    return null;
  }
  const loose = open.filter((point) => point.sites.length === 0).length;
  const parts = [
    ...sites.filter((site) => site.open > 0).map((site) => `${site.name}: ${site.open}`),
    ...(loose > 0 ? [`ohne Standort: ${loose}`] : []),
  ];
  return (
    <section className="hint-box ap-open-box" aria-labelledby="ap-offen">
      <h2 id="ap-offen">
        {open.length} noch einzuzeichnen <InfoTip term="racks.ap-standort" />
      </h2>
      <ul className="ap-open-sites">
        {parts.map((part) => (
          <li key={part}>{part}</li>
        ))}
      </ul>
      {open.some((point) => point.sites.length > 1) && (
        <p className="small">
          Versorgt eine Firewall mehrere Standorte, zählen ihre Access Points bei jedem mit.
        </p>
      )}
      {onAssign && (
        <button
          type="button"
          className="button button-secondary"
          aria-haspopup="dialog"
          onClick={onAssign}
        >
          Standorte der Firewalls
        </button>
      )}
    </section>
  );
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

/** Ohne Platz: wo er vermutlich hängt, weil seine Firewall dort steht */
function NearSites({ point }: { point: ListedPoint }) {
  return (
    point.sites.length > 0 && (
      <div className="cell-sub">vermutlich {namesText(point.sites.map((site) => site.name))}</div>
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
      <div className="ap-unplaced">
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
      <div>
        {floorOf(point)}
        <div className="cell-sub">{roomText(point)}</div>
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
    <>
      {point.uplink?.title ?? <span className="budget-muted">kein Switch</span>}
      <div className="cell-sub">
        {point.uplink ? "über" : "aufgelegt an"} {point.port.title}
      </div>
      {missingText(point) && <span className="pill pill-bad pill-wrap">{missingText(point)}</span>}
    </>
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
  const side = (point: ListedPoint) =>
    [
      firmwareOf(point) && `Firmware ${firmwareOf(point)}`,
      firewallOf(point) && `Firewall ${firewallOf(point)}`,
    ].filter(Boolean);

  return (
    <div className="page page-wide">
      <header className="page-head">
        <p className="module-label">IT-Bestand · Racks &amp; Kabel</p>
        <h1>Access Points</h1>
        <p className="page-sub">
          Alle Access Points an allen Standorten: wo sie hängen, ob sie laufen und an welchem Switch
          sie stecken. Ein Klick zeigt alle Angaben zu einem Access Point.
        </p>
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
      {points && (
        <OpenBox
          points={points}
          sites={sites}
          onAssign={mayAssign ? () => setAssigning(true) : undefined}
        />
      )}
      {points && points.length > 0 && (
        <GroupedList<ListedPoint, Sort, Group>
          rows={points}
          noun={["Access Point", "Access Points"]}
          storageKey="werkbank-access-points-ansicht"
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
          title={{ label: "Name", sort: "name" }}
          sub={(point) =>
            side(point).length > 0 && (
              <div className="when-narrow cell-sub">{side(point).join(" · ")}</div>
            )
          }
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
                    {device.model || "Modell unbekannt"}
                    <Serial text={device.serial} />
                  </>
                ) : (
                  "–"
                ),
            },
            {
              label: "Firmware",
              sort: "firmware",
              wide: true,
              cell: (point) => firmwareOf(point) || "–",
            },
            {
              label: "Status",
              sort: "status",
              cell: (point) => (
                <span className="ap-state">
                  <StateBadge state={stateOf(point)} />
                  {STATE_TEXT[stateOf(point)]}
                </span>
              ),
            },
            ...(firewalls
              ? [
                  {
                    label: "Firewall",
                    sort: "firewall" as const,
                    wide: true,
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
