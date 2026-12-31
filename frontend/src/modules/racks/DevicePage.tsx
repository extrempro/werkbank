import { useEffect, useMemo, useState } from "react";
import { ApiError, errorText } from "../../api";
import { BackLink } from "../../components/BackLink";
import { SelectionBar, useSelection } from "../../components/Bulk";
import { useConfirm } from "../../components/ConfirmDialog";
import { Feedback } from "../../components/Feedback";
import { PHONE_QUERY, useMediaQuery } from "../../components/FilterBar";
import { Icon } from "../../components/Icon";
import { Link } from "../../components/Link";
import { DetailSheet } from "../../components/DetailSheet";
import { Loading } from "../../components/Loading";
import { useReviewSelection } from "../../components/ReviewSheet";
import { tabIds, Tabs, type TabItem } from "../../components/Tabs";
import { RACK_DEVICES_PATH } from "../../navigation";
import { leaveMessage, usePageMessage } from "../../components/nextMessage";
import { navigate, setLeaveGuard, useSearchParam } from "../../router";
import { replaceParams } from "../monitoring/fortigate/params";
import {
  deleteDevice,
  fetchCatalog,
  fetchDevice,
  fetchRacks,
  keepPorts,
  roomPath,
  type Catalog,
  type Device,
  type DeviceDetail,
  type Photo,
  type Port,
  type PortGroup,
  type PortVlan,
  type RacksData,
  type Side,
} from "./api";
import { CassettePanel, useFrame } from "./CassettePanel";
import { countText, FRAME } from "./cassettes";
import { DeviceAddresses } from "./DeviceAddresses";
import { DeviceForm, InfoForm, LabelForm, MoveForm, cableCount, PortsForm } from "./DeviceForms";
import { DeviceHead } from "./DeviceHead";
import { DeviceHistory } from "./DeviceHistory";
import { DeviceInfos } from "./DeviceInfos";
import { DevicePower } from "./DevicePower";
import { DeviceStack } from "./DeviceStack";
import { whereText } from "./placeText";
import { UplinkTodo } from "./UplinkTodo";
import { vlans as vlanCount } from "../network/VlanForms";
import { columnsOf, edgeText, unitText } from "./layout";
import { SIDE_NAMES } from "./ModelPhotos";
import { missingOf, PhotoPanel } from "./PhotoPanel";
import { farEnd, PortBubble, type PortSource } from "./PortBubble";
import { Hints } from "./parts";
import { backToRack, leaveRemoved, useRoomOrigin } from "./rackReturn";
import { DeviationPanel, PortNet, TileNet, VlanLegend } from "./PortNet";
import { PortVlansForm } from "./PortVlans";
import {
  carries,
  hasVlans,
  portSpan,
  readParts,
  tileParts,
  vlanPorts,
  vlanWords,
} from "./portVlans";
import {
  decideVlan,
  fetchSwitchVlans,
  savePortOrigin,
  type Deviation,
  type OriginMode,
  type SwitchVlansDetail,
} from "./vlanCheckApi";
import { DeviationDialog, MissingVlans } from "./VlanDeviation";
import { historyPort, originOf } from "./vlanOrigin";
import { HoldForm, LastChange, OriginLegend, OriginSign, OriginTodos } from "./VlanOrigin";
import { VlanOverview } from "./VlanOverview";
import { overUplink, UPLINK_WORDS, UplinkHint, UplinkLegend } from "./VlanUplink";
import { StackHint, VlanHint, VlanOfferDialog } from "./VlanOffer";
import { sideText } from "./vlanSide";
import { ModelDevicesDialog } from "./ModelDevices";
import { fetchOffers, type CableOffer } from "./topology";
import { DeviceVlanSource } from "./VlanSource";
import { WayPanel } from "./WayPanel";
import { poeSummary, poeText } from "./poe";

/** Geräte, die im Netzplan stehen */
const NETWORK_KINDS: readonly string[] = ["switch", "router", "firewall"];

const FLOW_NAMES = { eingang: "Eingang", ausgang: "Ausgang" };

/** „LWL (A)“, „Strom (Netzteil, C14, Eingang)“ */
function titleOf(group: PortGroup) {
  const flow = group.flow && FLOW_NAMES[group.flow];
  const extra = [
    group.prefix,
    !group.prefix.split(/[^a-z0-9]+/i).includes(group.plug) && group.plug,
    flow !== group.prefix && flow,
  ]
    .filter(Boolean)
    .join(", ");
  return `${group.kind_text}${extra ? ` (${extra})` : ""}`;
}

/** Sagt, was auf dem Foto fehlt und warum, statt es stillschweigend wegzulassen */
function MissingOnPhoto({ photo, groups }: { photo: Photo; groups: readonly PortGroup[] }) {
  const missing = missingOf(photo, groups);
  if (missing.length === 0) {
    return null;
  }
  return (
    <p className="small">
      Nicht auf dem Foto markiert: {missing.map(titleOf).join(", ")}.{" "}
      {photo.unused
        ? "Am Modell heißen sie anders, oder Anzahl oder Art sind anders."
        : "Sie sind am Modell nicht eingezeichnet."}
    </p>
  );
}

/** Anschlüsse einer Seite als Kacheln; ein Klick öffnet die Blase daneben. Was steckt oder beschriftet ist,
 *  steht zusätzlich als Text darunter. */
function PortPanel({
  side,
  photo,
  device,
  groups,
  selected,
  withVlans,
  vlans,
  highlight,
  picks,
  differs,
  offers,
  neighbors,
  read,
  onPort,
}: {
  side: Side;
  /** Freiwilliges Foto des Modells */
  photo: Photo | null;
  /** Name des Geräts, für den Bildtext */
  device: string;
  groups: PortGroup[];
  /** Anschluss, dessen Blase gerade offen ist */
  selected: number | null;
  /** An mindestens einem Anschluss ist ein VLAN eingetragen; sonst zeigen die Kacheln nichts dazu */
  withVlans: boolean;
  /** VLANs, die am Gerät einzeln vorkommen; „alle“ zählt hier nicht */
  vlans: readonly PortVlan[];
  /** VLAN, dessen Anschlüsse hervorgehoben sind */
  highlight: number | null;
  /** Gewählte Anschlüsse, solange mehrere gewählt werden; null: Ein Klick öffnet die Blase */
  picks: ReadonlySet<number> | null;
  /** Anschlüsse, an denen der Switch anders eingestellt ist als eingetragen */
  differs: ReadonlySet<number>;
  /** Anschlüsse, an denen etwas gelesen, aber noch nichts eingetragen ist */
  offers: ReadonlyMap<number, Deviation>;
  /** Was der Switch an Anschlüssen ohne Kabel sieht */
  neighbors: ReadonlyMap<number, CableOffer>;
  read: SwitchVlansDetail | null;
  onPort: (port: Port, from: PortSource) => void;
}) {
  const phone = useMediaQuery(PHONE_QUERY);
  // Worauf die Maus zeigt, geht vor dem Fokus: Der bleibt nach einem Klick auf der Kachel stehen
  const [hovered, setHovered] = useState<number | null>(null);
  const [focused, setFocused] = useState<number | null>(null);
  const pointed = photo && !phone ? (hovered ?? focused) : null;
  if (groups.length === 0 && !photo) {
    return null;
  }
  return (
    <section aria-labelledby={`ports-${side}`}>
      <h3 id={`ports-${side}`}>{SIDE_NAMES[side]}</h3>
      {photo && (
        <PhotoPanel
          photo={photo}
          side={side}
          device={device}
          groups={groups}
          selected={selected}
          highlight={highlight}
          picks={picks}
          pointed={pointed}
          onPoint={setHovered}
          onPort={(port) => onPort(port, "bild")}
        />
      )}
      {photo && !phone && <MissingOnPhoto photo={photo} groups={groups} />}
      {groups.map((group) => {
        const title = titleOf(group);
        const power = poeSummary(group.ports);
        const named = group.ports.filter(
          (port) => port.label || port.connected || port.access_point,
        );
        // Mit VLANs steht das in der Liste darunter; am Handy beginnt die ohne „Steckt an“
        const listed = !withVlans || phone || group.kind === "strom";
        return (
          <div key={group.id} className="port-group">
            <p className="small">
              {title}, {group.ports.length}-mal
            </p>
            {power && (
              <p className="small port-power">
                <Icon name="blitz" small filled={!power.startsWith("braucht")} />
                {power}
              </p>
            )}
            <ul className="port-tiles" aria-label={title}>
              {columnsOf(group).map((column) => (
                <li key={column[0]?.id} className="port-column">
                  {column.map((port) => {
                    const title = `${group.kind_text} ${port.name}`;
                    const seen = port.connected ? undefined : neighbors.get(port.id);
                    const more = [
                      port.label,
                      port.access_point && `Access Point ${port.access_point}`,
                      poeText(port),
                      port.connected
                        ? `verbunden mit ${port.connected}`
                        : seen
                          ? `noch kein Kabel, der Switch sieht ${farEnd(seen, port.id)}`
                          : "frei",
                      port.run && `hinten feste Leitung ${port.run.name}`,
                      picks ? "wählen" : "Weg zeigen",
                    ].filter(Boolean);
                    const strom = group.kind === "strom";
                    const off = differs.has(port.id);
                    const offer = strom ? undefined : offers.get(port.id);
                    const net = offer
                      ? `am Switch gelesen: ${sideText(offer.found)}, noch nicht eingetragen`
                      : vlanWords(port, vlans);
                    const parts =
                      offer && highlight === null
                        ? readParts(offer.found)
                        : tileParts(port, vlans, highlight);
                    const origin = strom ? null : originOf(read, port.id);
                    // Beginnt mit dem Text der Kachel, wie er zu sehen ist (WCAG 2.5.3)
                    const spoken = [title, ...(strom ? [] : parts)].filter(Boolean).join(" ");
                    const differing = off && "am Switch anders gelesen";
                    const kept =
                      origin === "fest"
                        ? "festgehalten"
                        : origin === "radius" && "VLAN vergibt RADIUS";
                    const uplink = strom ? null : overUplink(read, port, vlans);
                    const behind = uplink && UPLINK_WORDS[uplink];
                    const facts = [net, behind, kept, differing].filter(Boolean);
                    const hover = [title, ...facts, ...more.slice(0, -1)];
                    return (
                      <button
                        key={port.id}
                        type="button"
                        className={withVlans && !strom ? "port-tile port-tile-vlan" : "port-tile"}
                        data-port={port.id}
                        data-art={group.kind}
                        data-belegt={port.connected ? true : undefined}
                        data-beschriftet={port.label || port.access_point ? true : undefined}
                        data-abweichung={off ? true : undefined}
                        data-gesehen={seen ? true : undefined}
                        data-gezeigt={port.id === pointed || undefined}
                        data-vlan={
                          !strom && highlight !== null && carries(port, highlight)
                            ? true
                            : undefined
                        }
                        aria-label={[spoken, ...facts, ...more].filter(Boolean).join(", ")}
                        aria-pressed={picks ? picks.has(port.id) : port.id === selected}
                        disabled={picks !== null && strom}
                        title={hover.join(", ")}
                        onMouseEnter={() => setHovered(port.id)}
                        onMouseLeave={() => setHovered(null)}
                        onFocus={() => setFocused(port.id)}
                        onBlur={() => setFocused(null)}
                        onClick={() => onPort(port, "kachel")}
                      >
                        <span className="port-tile-number">
                          {port.number}
                          {port.poe && <Icon name="blitz" small filled={port.poe === "liefert"} />}
                          {off ? <Icon name="warnung" small /> : <OriginSign origin={origin} />}
                          {uplink === "vlan1" && !off && <Icon name="pfeil-hoch" small />}
                        </span>{" "}
                        {withVlans && !strom && (
                          <TileNet port={port} vlans={vlans} highlight={highlight} offer={offer} />
                        )}
                      </button>
                    );
                  })}
                </li>
              ))}
            </ul>
            {listed && named.length > 0 && (
              <dl className="port-labels">
                {named.map((port) => (
                  <div key={port.id}>
                    <dt>{port.name}</dt>
                    <dd>
                      {[
                        port.connected,
                        port.label,
                        port.access_point && `Access Point ${port.access_point}`,
                      ]
                        .filter(Boolean)
                        .join(" · ")}
                    </dd>
                  </div>
                ))}
              </dl>
            )}
          </div>
        );
      })}
    </section>
  );
}

type Tab = "anschluesse" | "infos" | "verlauf";
const TABS: readonly TabItem<Tab>[] = [
  { id: "anschluesse", label: "Anschlüsse" },
  { id: "infos", label: "Geräteinfos" },
  { id: "verlauf", label: "Verlauf" },
];

/** Ein Kassettenrahmen hat Kassetten statt Anschlüsse */
const FRAME_TABS = TABS.map((entry) =>
  entry.id === "anschluesse" ? { ...entry, label: "Kassetten" } : entry,
);
const showSlot = (slot: number | null) =>
  replaceParams({ kassette: slot === null ? "" : String(slot) });

/** Reiter aus der Adresse; ein Link in ein Fenster der Geräteinfos öffnet auch diesen Reiter */
function tabOf(wanted: string, selected: string): Tab {
  const known = TABS.find((entry) => entry.id === wanted);
  if (known) {
    return known.id;
  }
  return /^(infos$|stack$|adresse-|vlan-)/.test(selected) ? "infos" : "anschluesse";
}

/** Offene Abweichung in der Adresse (`?auswahl=`), neben den übrigen Fenstern der Seite */
const deviationKey = (row: Deviation) => `abweichung-${row.id}`;

/** IT-Bestand › Racks › ein Gerät: Anschlüsse, Geräteinfos und Platz. */
export function DevicePage({ id }: { id: number }) {
  const [detail, setDetail] = useState<DeviceDetail | null>(null);
  const [lists, setLists] = useState<{ racks: RacksData; catalog: Catalog } | null>(null);
  const [failed, setFailed] = useState<"fehlt" | "fehler" | null>(null);
  const [round, setRound] = useState(0);
  const [message, setMessage] = usePageMessage();
  const [ask, confirmDialog] = useConfirm();
  const selected = useSearchParam("auswahl");
  const origin = useRoomOrigin();
  const tab = tabOf(useSearchParam("reiter"), selected);
  const shownPort = Number(useSearchParam("anschluss")) || null;
  const wantedVlan = Number(useSearchParam("vlan")) || null;
  /** „Mehrere wählen“ ist an; `vlanEdit`: Anschlüsse, deren VLANs gerade im Fenster offen sind */
  const [picking, setPicking] = useState(false);
  /** Wo der Anschluss gewählt ist: Dort steht die Blase */
  const [from, setFrom] = useState<PortSource>("kachel");
  /** Anschluss, dessen ganzer Weg als Blatt offen ist */
  const [wayOf, setWayOf] = useState<number | null>(null);
  const [taking, setTaking] = useState(false);
  const [vlanEdit, setVlanEdit] = useState<Port[] | null>(null);
  /** Anschlüsse, die gerade festgehalten werden sollen */
  const [holding, setHolding] = useState<Port[] | null>(null);
  const pickable = useMemo(
    () => (picking && detail ? vlanPorts(detail.ports).map((port) => port.id) : []),
    [picking, detail],
  );
  const selection = useSelection(pickable, pickable);

  useEffect(() => {
    let active = true;
    fetchDevice(id).then(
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

  /** Was am Switch gelesen wurde, samt Abweichungen; null: nichts, oder es fehlt das Recht */
  const [loaded, setLoaded] = useState<SwitchVlansDetail | null>(null);
  const [missing, setMissing] = useState<number[] | null>(null);
  const readable = detail?.device.kind === "switch" && detail.has_vlans;
  useEffect(() => {
    if (!readable) {
      return;
    }
    let active = true;
    // Nur eine Zugabe: Klappt es nicht, bleibt der Rest der Seite, wie er ist
    fetchSwitchVlans(id).then(
      (result) => active && setLoaded(result),
      () => active && setLoaded(null),
    );
    return () => {
      active = false;
    };
  }, [id, round, readable]);
  // Nach einem Wechsel der Art oder ohne Recht zählt der alte Stand nicht mehr
  const read = readable ? loaded : null;
  const deviations = read?.deviations ?? [];
  const offers = read?.offers ?? [];
  const openDeviations = deviations.filter((row) => row.kept === null);
  // Bewusst Gelassenes öffnet sich nur vom Anschluss aus und zählt beim Blättern nicht mit
  const keptOne = deviations.filter((row) => row.kept !== null && deviationKey(row) === selected);
  const review = useReviewSelection(keptOne.length > 0 ? keptOne : openDeviations, deviationKey);

  // Verbindungen, die ein Switch meldet und für die hier noch kein Kabel steht; auch eine Zugabe
  const [found, setFound] = useState<{ id: number; rows: CableOffer[] } | null>(null);
  const plugged =
    detail !== null && detail.device.can_edit && NETWORK_KINDS.includes(detail.device.kind);
  useEffect(() => {
    if (!plugged) {
      return;
    }
    let active = true;
    fetchOffers(id).then(
      (rows) => active && setFound({ id, rows }),
      () => active && setFound(null),
    );
    return () => {
      active = false;
    };
  }, [id, round, plugged]);
  const neighbors = useMemo(() => {
    const rows = plugged && found?.id === id ? found.rows : [];
    return new Map(
      rows.flatMap((row) =>
        [row.a_link, row.b_link].flatMap((end) =>
          end?.device_id === id ? [[end.port_id, row] as const] : [],
        ),
      ),
    );
  }, [plugged, found, id]);

  const isFrame = detail?.device.kind === FRAME;
  const { frame, failed: frameFailed } = useFrame(isFrame ? id : null, round);
  const shownSlot = Number(useSearchParam("kassette")) || null;

  const canEdit = detail?.device.can_edit ?? false;
  const placing = selected === "platz" || selected === "uplink";
  const needsLists = canEdit && (selected === "bearbeiten" || placing);
  useEffect(() => {
    if (!needsLists) {
      return;
    }
    let active = true;
    Promise.all([fetchRacks(), fetchCatalog()]).then(
      ([racks, catalog]) => active && setLists({ racks, catalog }),
      (problem: unknown) =>
        active &&
        setMessage({
          kind: "alert",
          text: errorText(problem, "Racks und Bereiche konnten nicht geladen werden."),
        }),
    );
    return () => {
      active = false;
    };
  }, [needsLists, setMessage]);

  if (failed || !detail) {
    return (
      <div className="page">
        <BackLink toOrigin to={RACK_DEVICES_PATH}>
          Rack-Geräte
        </BackLink>
        {failed ? (
          <p role="alert" className="panel panel-empty">
            {failed === "fehlt"
              ? "Dieses Gerät gibt es nicht mehr."
              : "Das Gerät konnte nicht geladen werden."}
          </p>
        ) : (
          <Loading page />
        )}
      </div>
    );
  }

  const { device } = detail;
  const { place } = device;
  const open = (value: string) => replaceParams({ auswahl: value });
  // Wer über einen Link direkt ins Fenster kam, bleibt danach auf dessen Reiter
  const close = () => replaceParams({ auswahl: "", reiter: tab === "anschluesse" ? "" : tab });
  const saved = (text: string) => () => {
    close();
    setLists(null);
    setMessage({ kind: "status", text });
    setRound((current) => current + 1);
  };
  const cables =
    cableCount(detail) + (frame?.cassettes ?? []).filter((entry) => entry.cable_id).length;
  const own = isFrame ? "Kassetten" : "Anschlüssen";
  const parts = cables > 0 ? `${own}, Kabeln` : own;
  const remove = () =>
    ask(
      {
        title: `${device.name} löschen?`,
        text: device.linked
          ? `Das Gerät verschwindet samt ${parts} und Verlauf aus den Racks. Im IT-Bestand bleibt es.`
          : `Das Gerät wird samt ${parts} und Verlauf aus der Werkbank entfernt.`,
        action: "Löschen",
        danger: true,
      },
      () =>
        deleteDevice(device.id).then(
          () => {
            setLeaveGuard(null);
            leaveMessage(`${device.name} ist gelöscht.`);
            navigate(
              origin && place
                ? roomPath(place.room.id, { rack: place.rack_id, from: origin.from })
                : RACK_DEVICES_PATH,
            );
          },
          (problem: unknown) =>
            setMessage({
              kind: "alert",
              text: errorText(problem, "Das Gerät ließ sich nicht löschen."),
            }),
        ),
    );
  /** Zurück zum Rack: Dort steht die Meldung mit „Wieder einbauen“ */
  const removed = ({ place: from }: Device, lost: string) => {
    if (!from) {
      // Stand ohne Rack: Es gibt kein Rack, zu dem es zurückgeht
      saved(`${device.name} hat keinen Platz mehr.${lost && ` Getrennt: ${lost}.`}`)();
      return;
    }
    close();
    const { rack_id, unit, side, edge } = from;
    const seat = unit === null ? edgeText(from) : unitText(unit, device.units);
    leaveRemoved({
      id: device.id,
      name: device.name,
      units: device.units,
      half_depth: device.half_depth,
      place: { rack_id, unit, side, edge },
      where: `Rack ${from.rack}, ${seat}`,
      lost,
    });
    navigate(roomPath(from.room.id, { rack: rack_id, from: origin?.from }));
  };
  const port = detail.ports
    .flatMap((group) => group.ports.map((entry) => ({ port: entry, group })))
    .find((entry) => `port-${entry.port.id}` === selected);
  const formProps = { detail, onCancel: close };
  const canSetVlans = canEdit && detail.has_vlans && vlanPorts(detail.ports).length > 0;
  const editVlans = (ports: readonly Port[]) => setVlanEdit([...ports]);
  const stopPicking = () => {
    selection.clear();
    setPicking(false);
  };
  const picked = vlanPorts(detail.ports).filter((entry) => selection.has(entry.id));
  const shownEntry = detail.ports
    .flatMap((group) => group.ports)
    .find((entry) => entry.id === shownPort);
  const netEntry = vlanPorts(detail.ports).find((entry) => entry.id === shownPort);
  const highlight = detail.vlans.some((vlan) => vlan.id === wantedVlan) ? wantedVlan : null;
  const setHighlight = (vlan: number | null) =>
    replaceParams({ vlan: vlan === null ? "" : String(vlan) });
  const withVlans = vlanPorts(detail.ports).some(hasVlans) || offers.length > 0;
  const closePort = () => {
    setWayOf(null);
    replaceParams({ anschluss: "" });
  };
  /** Klick auf Kachel, Foto oder Zeile: Blase auf und wieder zu, bei „Mehrere wählen“ an- und abwählen */
  const onPort = (entry: Port, source: PortSource) => {
    if (picking) {
      selection.toggle(entry.id, !selection.has(entry.id));
    } else if (entry.id === shownPort && source === from) {
      closePort();
    } else {
      setFrom(source);
      setWayOf(null);
      replaceParams({ anschluss: String(entry.id) });
    }
  };
  const showPort = (entry: Port) => {
    stopPicking();
    setFrom("kachel");
    setWayOf(null);
    replaceParams({ anschluss: String(entry.id), reiter: "" });
  };
  const decide = (row: Deviation) => review.open(deviationKey(row));
  const refresh = (text: string) => {
    setMessage({ kind: "status", text });
    setRound((current) => current + 1);
  };
  const fail = (text: string) => setMessage({ kind: "alert", text });
  const keep = () =>
    void keepPorts(device.id).then(
      () => refresh("Die Anschlüsse bleiben, auch bei späteren Änderungen am Modell."),
      (problem: unknown) => fail(errorText(problem, "Das ließ sich nicht speichern.")),
    );
  /** Einen Anschluss direkt; fehlt ein VLAN, hilft das Fenster weiter */
  const take = (row: Deviation) => {
    if (row.problem) {
      open("gelesenes");
      return;
    }
    setTaking(true);
    decideVlan(row, "uebernehmen")
      .then(
        () => refresh(`Anschluss ${row.port} hat jetzt seine VLANs.`),
        (problem: unknown) => fail(errorText(problem, "Das ließ sich nicht übernehmen.")),
      )
      .finally(() => setTaking(false));
  };
  const sendOrigin = (ports: readonly Port[], mode: OriginMode, text: string) => {
    setTaking(true);
    return savePortOrigin(
      device.id,
      ports.map((entry) => entry.id),
      mode,
    )
      .then(
        () => {
          stopPicking();
          refresh(text);
        },
        (problem: unknown) => fail(errorText(problem, "Das ließ sich nicht speichern.")),
      )
      .finally(() => setTaking(false));
  };
  /** Nur, wer Festgehaltenes loslässt, ersetzt einen Eintrag: Dann vorher fragen */
  const setOrigin = (ports: readonly Port[], mode: OriginMode) => {
    const span = `${ports.length === 1 ? "Anschluss" : "Anschlüsse"} ${portSpan(ports)}`;
    const text =
      mode === "radius"
        ? `${span}: Wechsel stehen nicht mehr im Verlauf.`
        : mode === "kein_radius"
          ? `${span}: Änderungen stehen weiter im Verlauf.`
          : `${span}: Die VLANs kommen wieder vom Switch.`;
    const held = ports.filter((entry) => originOf(read, entry.id) === "fest").length;
    if (held === 0) {
      void sendOrigin(ports, mode, text);
      return;
    }
    ask(
      {
        title: ports.length === 1 ? `${span} nicht mehr festhalten?` : "Nicht mehr festhalten?",
        text: `${ports.length === 1 ? "Der Anschluss bekommt" : `${held} der gewählten Anschlüsse ${held === 1 ? "ist" : "sind"} festgehalten. Sie bekommen`}, was am Switch gelesen ist${mode === "radius" ? "; vergeben wird es dort von RADIUS" : ""}. Am Switch ändert sich nichts.`,
        action: "Nicht mehr festhalten",
      },
      () => sendOrigin(ports, mode, text),
    );
  };
  const auto = read?.auto ?? false;
  const originButton = (label: string, run: () => void, dense = true) => (
    <button
      type="button"
      className={`button button-secondary ${dense ? "button-dense" : ""}`}
      disabled={taking}
      onClick={run}
    >
      {label}
    </button>
  );
  /** Unter den VLANs eines Anschlusses, wenn sie vom Switch kommen */
  const originPart = (entry: Port) => {
    const origin = originOf(read, entry.id);
    const at = historyPort(detail.ports, entry.id);
    if (!origin) {
      return null;
    }
    return (
      <>
        {at && origin !== "radius" && (
          <LastChange
            device={device.id}
            port={at}
            round={round}
            onHistory={() => replaceParams({ reiter: "verlauf", anschluss: String(entry.id) })}
          />
        )}
        {canSetVlans && origin !== "hand" && (
          <div className="actions origin-actions">
            {origin === "switch" && originButton("Festhalten", () => setHolding([entry]))}
            {origin === "switch" &&
              originButton("VLAN vergibt RADIUS", () => setOrigin([entry], "radius"))}
            {origin === "fest" && originButton("VLANs ändern", () => editVlans([entry]))}
            {origin === "fest" &&
              originButton("Nicht mehr festhalten", () => setOrigin([entry], "switch"))}
            {origin === "radius" && originButton("Kein RADIUS", () => setOrigin([entry], "switch"))}
          </div>
        )}
      </>
    );
  };
  /** Was die Blase und der ganze Weg gemeinsam haben */
  const wayProps = (id: number) => ({
    round,
    onLabel: () => open(`port-${id}`),
    onVlans:
      canSetVlans && netEntry && ["hand", null].includes(originOf(read, netEntry.id))
        ? () => editVlans([netEntry])
        : undefined,
    net: netEntry && (withVlans || auto || deviations.length > 0) && (
      <PortNet
        port={netEntry}
        vlans={detail.vlans}
        read={read}
        busy={taking}
        onDecide={decide}
        onTake={take}
      >
        {originPart(netEntry)}
      </PortNet>
    ),
    onChanged: refresh,
  });

  // Bei USV und Leiste ist der Strom die Hauptsache, sonst eine Angabe zum Gerät
  const showsPower = device.kind === "usv" || device.kind === "leiste";
  const power = <DevicePower detail={detail} round={round} onPorts={() => open("anschluesse")} />;

  return (
    <div className="page page-wide">
      {origin && place ? (
        <BackLink toOrigin exact to={backToRack(device.id, place, origin)}>
          Rack {place.rack}
        </BackLink>
      ) : (
        <BackLink toOrigin to={RACK_DEVICES_PATH}>
          Rack-Geräte
        </BackLink>
      )}
      <header className="page-head project-head">
        <div>
          <p className="module-label">
            IT-Bestand · {device.kind_text}
            {!device.active && " · passiv"}
          </p>
          <h1 className="dns-wrap">{device.name}</h1>
          <p className="page-sub">
            {[device.model, whereText(device)].filter(Boolean).join(" · ")}
          </p>
        </div>
        <div className="actions">
          {place && (
            <Link
              to={roomPath(place.room.id, { device: device.id })}
              className="button button-secondary"
            >
              Im Rack zeigen
            </Link>
          )}
          {canEdit && (
            <>
              <button
                type="button"
                className="button button-secondary"
                onClick={() => open("platz")}
              >
                {(place ?? device.standing) ? "Platz ändern" : "Einbauen"}
              </button>
              <button
                type="button"
                className="button button-secondary"
                onClick={() => open("bearbeiten")}
              >
                Bearbeiten
              </button>
            </>
          )}
        </div>
      </header>
      <DeviationPanel rows={openDeviations} onDecide={decide} />
      <Hints hints={device.hints} />
      <UplinkTodo
        detail={detail}
        onPlace={() => open("uplink")}
        onChanged={refresh}
        onError={fail}
      />
      {read && auto && (
        <OriginTodos
          read={read}
          ports={vlanPorts(detail.ports)}
          busy={taking}
          onCreate={(number) => setMissing([number])}
          onAnswer={setOrigin}
        />
      )}
      {read && <UplinkHint read={read} ports={vlanPorts(detail.ports)} onPort={showPort} />}
      {read && (
        <StackHint
          read={read}
          onOpen={() => replaceParams({ auswahl: "stack", reiter: "infos" })}
        />
      )}
      {read && <VlanHint read={read} onOpen={() => open("gelesenes")} />}
      {detail.outdated && (
        <div className="hint-box vlan-hint">
          <p>
            <strong>Das Modell hat inzwischen andere Anschlüsse.</strong> Am Gerät:{" "}
            {detail.outdated.before || "keine"}. Am Modell: {detail.outdated.after || "keine"}.
          </p>
          <div className="actions">
            <button
              type="button"
              className="button button-primary"
              onClick={() => open("anschluesse-modell")}
            >
              Anschlüsse anpassen
            </button>
            <button type="button" className="button button-ghost" onClick={keep}>
              So lassen
            </button>
          </div>
        </div>
      )}
      <DeviceHead detail={detail} read={read} cassettes={frame && countText(frame.cassettes)} />
      <Tabs<Tab>
        label={`Bereiche von ${device.name}`}
        prefix="geraet"
        tabs={isFrame ? FRAME_TABS : TABS}
        value={tab}
        onChange={(value) => {
          setWayOf(null);
          replaceParams({
            reiter: value === "anschluesse" ? "" : value,
            anschluss: "",
            kassette: "",
          });
        }}
      />
      <div
        id={tabIds("geraet", tab).panel}
        role="tabpanel"
        aria-labelledby={tabIds("geraet", tab).tab}
        className="device-tab"
        tabIndex={0}
      >
        {tab === "anschluesse" && isFrame && (
          <CassettePanel
            device={id}
            name={device.name}
            frame={frame}
            failed={frameFailed}
            seat={{ rack_id: place?.rack_id ?? null, unit: place?.unit ?? null }}
            slot={shownSlot}
            round={round}
            onSlot={showSlot}
            onChanged={refresh}
            onError={fail}
          />
        )}
        {tab === "anschluesse" && !isFrame && (
          <>
            <section className="panel rack-section" aria-labelledby="geraet-ports">
              <div className="rack-head">
                <h2 id="geraet-ports">Anschlüsse</h2>
                {canEdit && (
                  <div className="actions">
                    {canSetVlans && (
                      <button
                        type="button"
                        className="button button-secondary"
                        aria-pressed={picking}
                        onClick={() => {
                          if (picking) {
                            stopPicking();
                          } else {
                            replaceParams({ anschluss: "" });
                            setPicking(true);
                          }
                        }}
                      >
                        {picking ? "Auswahl beenden" : "Mehrere wählen"}
                      </button>
                    )}
                    <button
                      type="button"
                      className="button button-secondary"
                      onClick={() => open("anschluesse")}
                    >
                      Anschlüsse ändern
                    </button>
                  </div>
                )}
              </div>
              {detail.ports.length === 0 ? (
                <p>Keine Anschlüsse eingetragen.</p>
              ) : (
                <p className="small">
                  {picking
                    ? auto
                      ? "Klick alle Anschlüsse an, die du festhalten oder als RADIUS-Anschluss kennzeichnen willst."
                      : "Klick alle Anschlüsse an, die dieselben VLANs bekommen sollen."
                    : "Klick einen Anschluss an, dann siehst du, was dort steckt, und kannst verbinden. Gefüllt: Hier steckt ein Kabel."}
                  {!picking &&
                    neighbors.size > 0 &&
                    " Blauer Punkt: noch kein Kabel eingetragen, aber der Switch sieht dort ein Gerät."}
                </p>
              )}
              {detail.vlans.length > 0 && (
                <VlanLegend detail={detail} value={highlight} onChange={setHighlight} />
              )}
              {auto && <OriginLegend />}
              {read?.uplink?.state === "vlan1" && <UplinkLegend />}
              {(["vorn", "hinten"] as const).map((side) => (
                <PortPanel
                  key={side}
                  side={side}
                  photo={detail.photos[side]}
                  device={device.name}
                  groups={detail.ports.filter((group) => group.side === side)}
                  selected={shownPort}
                  withVlans={withVlans}
                  vlans={detail.vlans}
                  highlight={highlight}
                  offers={new Map(offers.map((row) => [row.id, row]))}
                  neighbors={neighbors}
                  read={read}
                  differs={new Set(openDeviations.map((row) => row.id))}
                  picks={picking ? new Set(selection.ids) : null}
                  onPort={onPort}
                />
              ))}
              {picking && (
                <SelectionBar
                  selection={selection}
                  total={pickable.length}
                  noun={["Anschluss", "Anschlüsse"]}
                >
                  {auto ? (
                    <>
                      <button
                        type="button"
                        className="button button-primary"
                        disabled={taking}
                        onClick={() => setHolding(picked)}
                      >
                        Festhalten
                      </button>
                      {originButton(
                        "VLAN vergibt RADIUS",
                        () => setOrigin(picked, "radius"),
                        false,
                      )}
                      {originButton("Wieder vom Switch", () => setOrigin(picked, "switch"), false)}
                    </>
                  ) : (
                    <button
                      type="button"
                      className="button button-primary"
                      onClick={() => editVlans(picked)}
                    >
                      VLANs eintragen
                    </button>
                  )}
                  {selection.count < pickable.length && (
                    <button
                      type="button"
                      className="button button-ghost"
                      onClick={selection.selectAll}
                    >
                      Alle {pickable.length} wählen
                    </button>
                  )}
                </SelectionBar>
              )}
            </section>
            {shownEntry && !picking && (
              <PortBubble
                key={`${shownEntry.id}-${from}`}
                port={shownEntry}
                device={device.name}
                from={from}
                {...wayProps(shownEntry.id)}
                offer={neighbors.get(shownEntry.id) ?? null}
                onClose={closePort}
                onWay={() => setWayOf(shownEntry.id)}
                onError={fail}
              />
            )}
            {shownEntry && wayOf === shownEntry.id && (
              <DetailSheet label="Ganzer Weg" onClose={() => setWayOf(null)}>
                <div className="detail-body">
                  <WayPanel portId={shownEntry.id} {...wayProps(shownEntry.id)} />
                </div>
              </DetailSheet>
            )}
            <VlanOverview
              detail={detail}
              highlight={highlight}
              deviations={openDeviations}
              offers={offers}
              read={read}
              onPort={(entry) => onPort(entry, "liste")}
              onEdit={editVlans}
              onHighlight={setHighlight}
            />
            {showsPower && power}
          </>
        )}
        {tab === "infos" && (
          <>
            <DeviceInfos detail={detail} onEdit={() => open("infos")} />
            {detail.can_see_addresses && (detail.has_addresses || detail.addresses.length > 0) && (
              <DeviceAddresses
                detail={detail}
                selected={selected}
                onOpen={open}
                onClose={close}
                onSaved={(text) => saved(text)()}
                onMessage={setMessage}
              />
            )}
            <div className="device-pair">
              <DeviceStack
                detail={detail}
                selected={selected}
                onOpen={open}
                onClose={close}
                onSaved={(text) => saved(text)()}
                onMessage={setMessage}
              />
              {!showsPower && power}
              {detail.has_vlans && (
                <DeviceVlanSource
                  detail={detail}
                  entry={read}
                  selected={selected}
                  onOpen={open}
                  onClose={close}
                  onSaved={(text) => saved(text)()}
                />
              )}
            </div>
          </>
        )}
        {tab === "verlauf" && (
          <DeviceHistory
            id={id}
            round={round}
            port={detail.has_vlans ? historyPort(detail.ports, shownPort) : null}
            onAllPorts={() => replaceParams({ anschluss: "" })}
          />
        )}
      </div>
      {needsLists && lists && selected === "bearbeiten" && (
        <DeviceForm
          {...formProps}
          catalog={lists.catalog}
          racks={lists.racks}
          onDelete={remove}
          onSaved={saved("Das Gerät ist gespeichert.")}
        />
      )}
      {/* Am Rahmen erst mit den Kassetten: Sonst fehlten deren Kabel in der Rückfrage */}
      {needsLists && lists && placing && (!isFrame || frame || frameFailed) && (
        <MoveForm
          {...formProps}
          cables={cables}
          uplink={selected === "uplink"}
          racks={lists.racks}
          onSaved={saved("Der Platz ist gespeichert.")}
          onRemoved={removed}
          onStale={() => setRound((current) => current + 1)}
        />
      )}
      {canEdit && selected === "infos" && (
        <InfoForm {...formProps} onSaved={saved("Die Geräteinfos sind gespeichert.")} />
      )}
      {canEdit && !isFrame && selected === "anschluesse" && (
        <PortsForm {...formProps} onSaved={saved("Die Anschlüsse sind gespeichert.")} />
      )}
      {canSetVlans && vlanEdit && (
        <PortVlansForm
          key={portSpan(vlanEdit)}
          detail={detail}
          ports={vlanEdit}
          onCancel={() => setVlanEdit(null)}
          onSaved={(text) => {
            setVlanEdit(null);
            stopPicking();
            refresh(text);
          }}
        />
      )}
      {canSetVlans && holding && (
        <HoldForm
          device={device.id}
          ports={holding}
          words={holding[0] ? vlanWords(holding[0], detail.vlans) : ""}
          onCancel={() => setHolding(null)}
          onSaved={(text) => {
            setHolding(null);
            stopPicking();
            refresh(text);
          }}
        />
      )}
      {canEdit && port && (
        <LabelForm
          key={port.port.id}
          {...port}
          deviceKind={device.kind}
          onCancel={close}
          onSaved={saved("Der Anschluss ist gespeichert.")}
        />
      )}
      {review.current && !missing && (
        <DeviationDialog
          key={review.key}
          row={review.current}
          review={review}
          source={read?.source ?? null}
          onMissing={read?.can_create ? () => setMissing(review.current?.missing ?? []) : null}
          onDone={(text) => {
            review.advance();
            refresh(text);
          }}
          onError={fail}
        />
      )}
      {read?.hint && selected === "gelesenes" && (
        <VlanOfferDialog
          device={device.id}
          reading={read.source ? null : (read.suggestion?.reading_id ?? null)}
          onCancel={close}
          onError={(text) => {
            close();
            fail(text);
          }}
          onSaved={(text) => {
            close();
            refresh(text);
          }}
        />
      )}
      {detail.outdated && selected === "anschluesse-modell" && (
        <ModelDevicesDialog
          model={detail.outdated.model_id}
          device={device.id}
          onClose={close}
          onDone={(text) => {
            close();
            refresh(text);
          }}
        />
      )}
      {missing && (
        <MissingVlans
          numbers={missing}
          site={read?.site?.id ?? null}
          onCancel={() => setMissing(null)}
          onError={(text) => {
            setMissing(null);
            fail(text);
          }}
          onDone={(count) => {
            setMissing(null);
            refresh(`${vlanCount(count)} ${count === 1 ? "ist" : "sind"} angelegt.`);
          }}
        />
      )}
      {confirmDialog}
      <Feedback message={message} onClose={() => setMessage(null)} />
    </div>
  );
}
