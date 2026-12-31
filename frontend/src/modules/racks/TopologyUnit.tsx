import { useEffect, useRef, useState, type ReactNode } from "react";
import { formatDateTime } from "../../api";
import { CopyButton } from "../../components/CopyButton";
import { Icon } from "../../components/Icon";
import { IconButton } from "../../components/IconButton";
import { InfoTip } from "../../components/InfoTip";
import { SearchField } from "../../components/SearchField";
import { tabIds, Tabs } from "../../components/Tabs";
import { Responsible } from "../network/Responsible";
import { fetchDevice, type DeviceDetail } from "./api";
import { mainPorts } from "./portVlans";
import { DeviceLinks } from "./TopologyFacts";
import {
  exitName,
  exitText,
  assumedText,
  blindText,
  counted,
  isMerged,
  issueText,
  kindText,
  membersIn,
  oldText,
  outagesOf,
  placeText,
  type LinkStatus,
  type Net,
  type NetUnit,
  type Outage,
  type Seen,
} from "./topology";

export type UnitTab = "ueberblick" | "verbindungen" | "vpn" | "geraet";

type Details = Record<number, DeviceDetail | "fehlt">;

/** Angaben, die der Plan nicht mitbringt: Adresse, Zuständige, Anschlüsse; je Mitglied eines Verbunds */
export function useDetails(unit: NetUnit): Details {
  const [found, setFound] = useState<Details>({});
  const ids = devicesOf(unit)
    .map(({ id }) => id)
    .join(",");
  useEffect(() => {
    let active = true;
    for (const id of ids.split(",").map(Number)) {
      const put = (value: DeviceDetail | "fehlt") =>
        active && setFound((known) => ({ ...known, [id]: value }));
      fetchDevice(id).then(put, () => put("fehlt"));
    }
    return () => {
      active = false;
    };
  }, [ids]);
  return found;
}

/** Rack-Geräte, für die dieses Gerät im Plan steht */
const devicesOf = (unit: NetUnit) =>
  isMerged(unit)
    ? membersIn(unit).map(({ device_id, name }) => ({ id: device_id, name }))
    : [{ id: unit.device_id, name: unit.name }];

const addressOf = (detail: DeviceDetail) =>
  detail.addresses.find((entry) => entry.management) ?? detail.addresses[0];

/** Ohne das Recht „Netz“ und nach einem Fehler gibt es zur Adresse nichts zu sagen */
const addressKnown = (detail: Details[number] | undefined) =>
  !detail || (detail !== "fehlt" && detail.can_see_addresses);

function Address({
  detail,
  member = false,
}: {
  detail: Details[number] | undefined;
  /** Adresse eines Mitglieds statt des ganzen Stacks: Das steht dabei */
  member?: boolean;
}) {
  if (!detail) {
    return <span className="budget-muted">Adresse wird geladen …</span>;
  }
  const main = detail === "fehlt" ? undefined : addressOf(detail);
  return main ? (
    <span className="unit-address">
      <span className="mono dns-wrap">{main.address}</span>
      <CopyButton value={main.address} label={`${main.address} kopieren`} />
      {member && detail !== "fehlt" && <span className="dns-wrap">{detail.device.name}</span>}
    </span>
  ) : (
    <span className="budget-muted">
      {detail !== "fehlt" && detail.can_see_addresses ? "keine IP-Adresse eingetragen" : "–"}
    </span>
  );
}

/** Nur was vom Normalfall abweicht, bekommt ein Schild */
const PILL: Partial<Record<LinkStatus, { text: string; tone: string }>> = {
  gelesen: { text: "kein Kabel eingetragen", tone: "pill-neutral" },
  unbestaetigt: { text: "nicht bestätigt", tone: "pill-neutral" },
  anders: { text: "weicht ab", tone: "pill-warn" },
};

function Neighbor({
  seen: { link, other, ends },
  note,
  room = true,
  onUnit,
}: {
  seen: Seen;
  note?: string;
  room?: boolean;
  onUnit: (id: number) => void;
}) {
  // Mehrere Kabel, aber nicht alle im selben Zustand: Das Schild steht am einzelnen
  const mixed = new Set(ends.map(({ status }) => status)).size > 1;
  const sign = (status: LinkStatus) => {
    const pill = PILL[status];
    return pill && <span className={`pill ${pill.tone}`}>{pill.text}</span>;
  };
  return (
    <li className="unit-row">
      <div className="unit-row-head">
        <button
          type="button"
          className="button-link link-title dns-wrap"
          onClick={() => onUnit(other.id)}
        >
          {other.name}
        </button>
        {note && <span className="small unit-note">{note}</span>}
      </div>
      {ends.map((end, index) => (
        <div key={index} className="cell-sub">
          {[
            end.own ? `Anschluss ${end.own}` : "Anschluss unbekannt",
            end.far && `dort ${end.far}`,
            index === 0 && room && other.room?.name,
          ]
            .filter(Boolean)
            .join(", ")}{" "}
          {mixed && sign(end.status)}
        </div>
      ))}
      {!mixed && sign(link.status)}
    </li>
  );
}

const byName = (a: NetUnit, b: NetUnit) => a.name.localeCompare(b.name, "de", { numeric: true });

interface RoomGroup<T> {
  /** 0: ohne Raum */
  id: number;
  name: string;
  rows: T[];
}

/** Nach Räumen, in der Reihenfolge der Namen; gleichnamige Räume mit ihrem Ort */
function byRoom<T>(rows: readonly T[], unitOf: (row: T) => NetUnit): RoomGroup<T>[] {
  const groups = new Map<number, { room: NetUnit["room"]; rows: T[] }>();
  for (const row of [...rows].sort((a, b) => byName(unitOf(a), unitOf(b)))) {
    const { room } = unitOf(row);
    const group = groups.get(room?.id ?? 0) ?? { room, rows: [] };
    group.rows.push(row);
    groups.set(room?.id ?? 0, group);
  }
  const rooms = [...groups.values()].map(({ room }) => room?.name);
  return [...groups]
    .map(([id, { room, rows: own }]) => ({
      id,
      name: !room
        ? "Ohne Raum"
        : rooms.filter((name) => name === room.name).length > 1
          ? `${room.name} (${placeText(room)})`
          : room.name,
      rows: own,
    }))
    .sort((a, b) => a.name.localeCompare(b.name, "de", { numeric: true }));
}

/** „in Lager“, „in 3 Räumen“; Geräte ohne Raum zählen nicht als Raum */
function whereText(groups: readonly RoomGroup<unknown>[]) {
  const rooms = groups.filter(({ id }) => id !== 0);
  if (rooms.length === 0) {
    return "";
  }
  const text = rooms.length === 1 ? `in ${rooms[0]?.name}` : `in ${rooms.length} Räumen`;
  return rooms.length < groups.length ? `${text}, teils ohne Raum` : text;
}

function OutageCase({ entry, onUnit }: { entry: Outage; onUnit: (id: number) => void }) {
  const { title, lost, calm, direct, unsure } = entry;
  const clear = !direct && !unsure;
  const rooms = byRoom(lost, (unit) => unit);
  return (
    <div className="unit-case" data-ton={lost.length > 0 ? "aus" : clear ? "gut" : "teils"}>
      {title && <div className="small unit-case-title">{title}</div>}
      {lost.length === 0 ? (
        <p className="unit-verdict">
          {clear && <Icon name="haken" />} {calm}
        </p>
      ) : (
        <>
          <p className="unit-verdict">
            <Icon name="warnung" />
            <span>
              {counted(lost.length, "Gerät", "Geräte")} ohne Netz
              <span className="small unit-where"> {whereText(rooms)}</span>
            </span>
          </p>
          <details className="topo-links">
            <summary>Betroffene ansehen</summary>
            <ul>
              {rooms.map(({ id, name, rows }) => (
                <li key={id}>
                  <div className="small unit-group">{name}</div>
                  {rows.map((one) => (
                    <div key={one.id} className="unit-name">
                      <button
                        type="button"
                        className="button-link link-title dns-wrap"
                        onClick={() => onUnit(one.id)}
                      >
                        {one.name}
                      </button>
                    </div>
                  ))}
                </li>
              ))}
            </ul>
          </details>
        </>
      )}
      {direct && <p className="small">Direkt daran: {direct}</p>}
    </div>
  );
}

function Up({ net, unit, onUnit }: { net: Net; unit: NetUnit; onUnit: (id: number) => void }) {
  const up = net.up(unit);
  const peers = net.peers(unit);
  const top = up.length === 0;
  return (
    <section>
      <h3>Hängt an</h3>
      {unit.depth === null ? (
        <p>
          {net.all(unit).length > 0
            ? "Kein Weg zur Firewall bekannt. Bekannte Verbindungen stehen unter „Leitungen“."
            : "Nicht bekannt. Es ist kein Kabel eingetragen, und kein Switch meldet das Gerät."}
        </p>
      ) : top ? (
        <p>
          {unit.kind === "firewall"
            ? "Steht oben im Plan."
            : "Steht oben im Plan, weil keine Firewall mit Verbindungen eingetragen ist."}
        </p>
      ) : (
        <>
          <ul className="unit-rows">
            {up.map((seen, index) => (
              <Neighbor
                key={seen.link.id}
                seen={seen}
                note={index === 0 ? (up.length > 1 ? "Hauptweg" : undefined) : "weiterer Weg"}
                onUnit={onUnit}
              />
            ))}
            {peers.map((seen) => (
              <Neighbor key={seen.link.id} seen={seen} note="gleiche Ebene" onUnit={onUnit} />
            ))}
          </ul>
          {up.length + peers.length === 1 && (
            <p className="unit-single">
              <Icon name="warnung" /> Kein zweiter Weg
            </p>
          )}
        </>
      )}
    </section>
  );
}

function Exits({ unit }: { unit: NetUnit }) {
  if (!exitText(unit)) {
    return null;
  }
  return (
    <section>
      <h3>
        Internet <InfoTip term="racks.netzplan-internet" />
      </h3>
      {unit.exits === null ? (
        <p>Angenommen, die Werkbank erkennt es hier nicht.</p>
      ) : unit.exits.length === 0 ? (
        <p>Kein eigener Ausgang: Keine Standardroute führt hier direkt ins Internet.</p>
      ) : (
        <ul className="unit-rows">
          {unit.exits.map((exit) => (
            <li key={exit.interface} className="unit-row dns-wrap">
              {exitName(exit)}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

/** Geräte, die über dieses Gerät ins Netz gehen */
const below = (net: Net, unit: NetUnit) => {
  const known = new Set([...net.up(unit), ...net.peers(unit)].map(({ link }) => link.id));
  return net.all(unit).filter(({ link }) => !known.has(link.id));
};

function Overview({
  net,
  unit,
  onUnit,
  onRoom,
}: {
  net: Net;
  unit: NetUnit;
  onUnit: (id: number) => void;
  onRoom: (id: number) => void;
}) {
  const assumed = assumedText(net, unit);
  return (
    <>
      <section>
        <h3>
          {unit.members > 0 ? "Wenn der ganze Stack ausfällt" : "Wenn es ausfällt"}{" "}
          <InfoTip term={unit.ha ? "racks.netzplan-ha" : "racks.netzplan-ausfall"} />
        </h3>
        {unit.ha?.old && <p className="small">{oldText(unit.ha)}</p>}
        {unit.depth === null ? (
          <p>Lässt sich nicht sagen, weil kein Weg zur Firewall bekannt ist.</p>
        ) : (
          <div className="unit-cases">
            {outagesOf(net, unit).map((entry) => (
              <OutageCase key={entry.title} entry={entry} onUnit={onUnit} />
            ))}
          </div>
        )}
        {unit.ha && blindText(unit.ha) && <p className="small">{blindText(unit.ha)}</p>}
      </section>
      <Up net={net} unit={unit} onUnit={onUnit} />
      <Exits unit={unit} />
      <section className="unit-more">
        {unit.depth !== null && assumed && (
          <details className="topo-links small">
            <summary>So ist gerechnet</summary>
            <p>{assumed}</p>
          </details>
        )}
        {unit.room && (
          <button
            type="button"
            className="button button-ghost button-dense unit-room"
            onClick={() => onRoom(unit.room?.id ?? 0)}
          >
            Ausfall von {unit.room.name} zeigen
          </button>
        )}
      </section>
    </>
  );
}

/** Ab so vielen Verbindungen gibt es eine Suche, und die Räume sind zugeklappt */
const MANY = 12;

function Connections({
  net,
  unit,
  onUnit,
}: {
  net: Net;
  unit: NetUnit;
  onUnit: (id: number) => void;
}) {
  const [search, setSearch] = useState("");
  const all = net.all(unit);
  const needle = search.trim().toLocaleLowerCase("de");
  const fits = ({ other, ends }: Seen) =>
    [other.name, other.room?.name, ...ends.map(({ own }) => `Anschluss ${own}`)].some((value) =>
      value?.toLocaleLowerCase("de").includes(needle),
    );
  const down = below(net, unit).filter(fits);
  const top = [...net.up(unit), ...net.peers(unit)].filter(fits);
  const hits = down.length + top.length;
  if (all.length === 0) {
    return <p>Noch ist keine Verbindung bekannt.</p>;
  }
  return (
    <>
      {all.length > MANY && (
        <SearchField
          label="Verbindung suchen"
          value={search}
          onChange={setSearch}
          placeholder="Name, Raum, Anschluss …"
        />
      )}
      {hits === 0 && <p>Keine Treffer.</p>}
      {top.length > 0 && (
        <section>
          <h3>Hängt an</h3>
          <ul className="unit-rows">
            {top.map((seen) => (
              <Neighbor key={seen.link.id} seen={seen} onUnit={onUnit} />
            ))}
          </ul>
        </section>
      )}
      {down.length > 0 && (
        <section>
          <h3>{unit.depth === null ? "Verbunden mit" : "Direkt daran"}</h3>
          {byRoom(down, ({ other }) => other).map(({ id, name, rows }) => (
            <details
              key={`${id}-${needle ? "offen" : ""}`}
              className="unit-fold"
              open={all.length <= MANY || needle !== ""}
            >
              <summary>
                {name} <span className="small">{rows.length}</span>
              </summary>
              <ul className="unit-rows">
                {rows.map((seen) => (
                  <Neighbor key={seen.link.id} seen={seen} room={false} onUnit={onUnit} />
                ))}
              </ul>
            </details>
          ))}
        </section>
      )}
    </>
  );
}

function Tunnels({
  net,
  unit,
  onUnit,
  onTunnels,
}: {
  net: Net;
  unit: NetUnit;
  onUnit: (id: number) => void;
  onTunnels?: () => void;
}) {
  const known = net.tunnels(unit);
  return (
    <>
      {known.length === 0 && <p>Zu keinem Tunnel ist die Gegenseite im Plan bekannt.</p>}
      <ul className="unit-rows">
        {known.map(({ other, name, own, far, way, kind }) => (
          <li key={`${other.id}-${kind}`} className="unit-row">
            <button
              type="button"
              className="button-link link-title dns-wrap"
              onClick={() => onUnit(other.id)}
            >
              {name}
            </button>
            <div className="cell-sub">
              {[
                other.room?.site,
                way && `über ${way}`,
                own.length > 0 && `Tunnel ${own.join(", ")}`,
                far.length > 0 && `dort ${far.join(", ")}`,
              ]
                .filter(Boolean)
                .join(", ")}
            </div>
          </li>
        ))}
      </ul>
      <p className="small">
        Aus der Konfiguration. Ob ein Tunnel gerade steht, zeigt der Plan nicht.
      </p>
      {onTunnels && (
        <button
          type="button"
          className="button button-secondary"
          aria-haspopup="dialog"
          onClick={onTunnels}
        >
          Tunnel und Gegenseiten
        </button>
      )}
    </>
  );
}

function PortUse({ detail }: { detail: DeviceDetail }) {
  const ports = mainPorts(detail.ports);
  const used = ports.filter((port) => port.connected).length;
  return (
    <>
      <div>
        {used} von {ports.length} belegt
      </div>
      <meter className="unit-meter" min={0} max={ports.length} value={used} aria-hidden="true" />
    </>
  );
}

function DeviceFacts({
  net,
  unit,
  details,
  onUnit,
}: {
  net: Net;
  unit: NetUnit;
  details: Details;
  onUnit: (id: number) => void;
}) {
  const devices = devicesOf(unit);
  // Ohne Leserecht oder bei alten Angaben ist keins aktiv: Dann lässt sich nichts dazu sagen
  const known = unit.ha?.members.some(({ active }) => active) ?? false;
  const partners = net.partners(unit);
  return (
    <>
      {devices.map(({ id, name }) => {
        const detail = details[id];
        const ready = detail && detail !== "fehlt" ? detail : null;
        const active = unit.ha?.members.find(({ device_id }) => device_id === id)?.active;
        return (
          <section key={id}>
            {devices.length > 1 && <h3 className="dns-wrap">{name}</h3>}
            {unit.members > 0 && ready && (
              <p className="small">Angaben des Mitglieds {ready.device.name}</p>
            )}
            <dl className="topo-facts">
              {known && (
                <>
                  <dt>HA</dt>
                  <dd>{active ? "aktiv beim letzten Abruf" : "wartet, beim letzten Abruf"}</dd>
                </>
              )}
              {partners.length > 0 && (
                <>
                  <dt>Verbund mit</dt>
                  <dd>
                    {partners.map((one) => (
                      <div key={one.id} className="unit-name">
                        <button
                          type="button"
                          className="button-link link-title dns-wrap"
                          onClick={() => onUnit(one.id)}
                        >
                          {one.name}
                        </button>
                        <div className="cell-sub">{one.room?.name ?? "ohne Raum"}</div>
                      </div>
                    ))}
                  </dd>
                </>
              )}
              <dt>Ort</dt>
              <dd>{unit.room ? `${placeText(unit.room)}, ${unit.room.name}` : "ohne Raum"}</dd>
              <dt>Modell</dt>
              <dd>{ready?.device.model || unit.model || "–"}</dd>
              <dt>Adresse</dt>
              <dd>
                <Address detail={detail} />
              </dd>
              {ready?.device.place && (
                <>
                  <dt>Rack</dt>
                  <dd>
                    {ready.device.place.rack}
                    {ready.device.place.unit !== null && `, HE ${ready.device.place.unit}`}
                  </dd>
                </>
              )}
              {ready?.device.standing?.spot && (
                <>
                  <dt>Wo im Raum</dt>
                  <dd>{ready.device.standing.spot}</dd>
                </>
              )}
              {ready && (
                <>
                  <dt>Zuständig</dt>
                  <dd>
                    <Responsible value={ready.device.responsible} links />
                  </dd>
                  {ready.ports.length > 0 && (
                    <>
                      <dt>Anschlüsse</dt>
                      <dd>
                        <PortUse detail={ready} />
                      </dd>
                    </>
                  )}
                  {ready.firmware && (
                    <>
                      <dt>Firmware</dt>
                      <dd>{ready.firmware}</dd>
                    </>
                  )}
                </>
              )}
              {unit.read_at && (
                <>
                  <dt>Gelesen</dt>
                  <dd>{formatDateTime(unit.read_at)}</dd>
                </>
              )}
            </dl>
            {detail === "fehlt" && (
              <p className="small">Weitere Angaben konnten nicht geladen werden.</p>
            )}
          </section>
        );
      })}
    </>
  );
}

/** Angaben zu einem Switch oder einer Firewall in Reitern, am Netzplan, in 3D und im Blatt der Liste */
export function UnitBody({
  net,
  unit,
  tab,
  details,
  onTab,
  onUnit,
  onRoom,
  onTunnels,
  onReview,
}: {
  net: Net;
  unit: NetUnit;
  tab: UnitTab;
  details: Details;
  onTab: (tab: UnitTab) => void;
  onUnit: (id: number) => void;
  onRoom: (id: number) => void;
  onTunnels?: () => void;
  onReview?: (key: string) => void;
}) {
  const body = useRef<HTMLDivElement>(null);
  const links = net.all(unit).length;
  const tunnels = net.tunnels(unit).length;
  const tabs: { id: UnitTab; label: string }[] = [
    { id: "ueberblick", label: "Überblick" },
    { id: "verbindungen", label: links > 0 ? `Leitungen (${links})` : "Leitungen" },
    // Auch ohne bekannte Gegenseite: Dort geht es zu allen Tunneln
    ...(unit.tunnels > 0
      ? [{ id: "vpn" as const, label: tunnels > 0 ? `VPN (${tunnels})` : "VPN" }]
      : []),
    { id: "geraet", label: "Gerät" },
  ];
  // Von einer Firewall zu einem Switch: Den Reiter „VPN“ gibt es dort nicht
  const shown = tabs.some(({ id }) => id === tab) ? tab : "ueberblick";
  const ids = tabIds("netz", shown);
  const issues = net.issues(unit);
  const [first] = issues;
  useEffect(() => {
    if (body.current) {
      body.current.scrollTop = 0;
    }
  }, [shown, unit.id]);
  const before = useRef(unit.id);
  useEffect(() => {
    // Im Blatt der Liste: Der angeklickte Nachbar ist weg, der Fokus soll im Blatt bleiben
    if (before.current !== unit.id && document.activeElement === document.body) {
      body.current?.focus({ preventScroll: true });
    }
    before.current = unit.id;
  }, [unit.id]);
  return (
    <>
      <Tabs label="Angaben zum Gerät" prefix="netz" tabs={tabs} value={shown} onChange={onTab} />
      <div
        ref={body}
        id={ids.panel}
        role="tabpanel"
        aria-labelledby={ids.tab}
        tabIndex={0}
        className="unit-body"
      >
        {shown === "ueberblick" && (
          <>
            {first && (
              <div className="hint-box hint-warn unit-issue">
                <p>{issueText(first)}</p>
                {issues.length > 1 && <p className="small">+ {issues.length - 1} weitere</p>}
                {onReview && (
                  <button
                    type="button"
                    className="button button-secondary"
                    onClick={() => onReview(first.key)}
                  >
                    Klären
                  </button>
                )}
              </div>
            )}
            <Overview net={net} unit={unit} onUnit={onUnit} onRoom={onRoom} />
          </>
        )}
        {shown === "verbindungen" && (
          <Connections key={unit.id} net={net} unit={unit} onUnit={onUnit} />
        )}
        {shown === "vpn" && <Tunnels net={net} unit={unit} onUnit={onUnit} onTunnels={onTunnels} />}
        {shown === "geraet" && (
          <DeviceFacts net={net} unit={unit} details={details} onUnit={onUnit} />
        )}
      </div>
    </>
  );
}

/** Karte über dem Plan: Kopf, Reiter und Knöpfe bleiben stehen, nur der Inhalt scrollt */
export function UnitCard({
  onClose,
  move,
  ...props
}: Omit<Parameters<typeof UnitBody>[0], "details"> & { onClose: () => void; move: ReactNode }) {
  const { unit } = props;
  const heading = useRef<HTMLHeadingElement>(null);
  const details = useDetails(unit);
  useEffect(() => heading.current?.focus({ preventScroll: true }), []);
  const single = !isMerged(unit);
  return (
    <section className="topo-card unit-card" aria-label={unit.name}>
      <header>
        <div>
          <p className="small unit-kind">
            {[kindText(unit), unit.room?.name ?? "ohne Raum"].join(", ")}
          </p>
          <h2 ref={heading} tabIndex={-1} className="dns-wrap">
            {unit.name}
          </h2>
          {single && addressKnown(details[unit.device_id]) && (
            <p className="small unit-line">
              <Address detail={details[unit.device_id]} member={unit.members > 0} />
            </p>
          )}
        </div>
        <div className="unit-actions">
          <IconButton icon="schliessen" variant="ghost" label="Schließen" onClick={onClose} />
          {single && <DeviceLinks unit={unit} dense />}
        </div>
      </header>
      {!single && (
        <div className="actions unit-links">
          <DeviceLinks unit={unit} dense />
        </div>
      )}
      <UnitBody {...props} details={details} />
      {move && <footer className="actions">{move}</footer>}
    </section>
  );
}
