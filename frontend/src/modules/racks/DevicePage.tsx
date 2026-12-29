import { useEffect, useMemo, useState, type ReactNode } from "react";
import { ApiError, errorText } from "../../api";
import { BackLink } from "../../components/BackLink";
import { SelectionBar, useSelection } from "../../components/Bulk";
import { useConfirm } from "../../components/ConfirmDialog";
import { Feedback, type FeedbackMessage } from "../../components/Feedback";
import { PHONE_QUERY, useMediaQuery } from "../../components/FilterBar";
import { Icon } from "../../components/Icon";
import { InfoTip } from "../../components/InfoTip";
import { Link } from "../../components/Link";
import { PersonName } from "../../components/PersonName";
import { useReviewSelection } from "../../components/ReviewSheet";
import { RACK_DEVICES_PATH } from "../../navigation";
import { leaveMessage } from "../../components/nextMessage";
import { navigate, setLeaveGuard, useSearchParam } from "../../router";
import { formatDay } from "../inventory/api";
import { replaceParams } from "../monitoring/fortigate/params";
import { HistoryList } from "../network/HistoryList";
import {
  deleteDevice,
  fetchCatalog,
  fetchDevice,
  fetchDeviceHistory,
  fetchRacks,
  roomPath,
  type Catalog,
  type DeviceDetail,
  type Photo,
  type Port,
  type PortGroup,
  type PortVlan,
  type RacksData,
  type Side,
} from "./api";
import { DeviceAddresses } from "./DeviceAddresses";
import { DeviceForm, InfoForm, LabelForm, MoveForm, pluggedPorts, PortsForm } from "./DeviceForms";
import { DevicePower } from "./DevicePower";
import { DeviceStack } from "./DeviceStack";
import { placeText } from "./DevicesPage";
import { Responsible } from "../network/Responsible";
import { vlans as vlanCount } from "../network/VlanForms";
import { SIDE_NAMES } from "./ModelPhotos";
import { Hints, roomLabel, roomPlace } from "./parts";
import { DeviationPanel, PortNet, TileNet, VlanLegend } from "./PortNet";
import { PortVlansForm } from "./PortVlans";
import { carries, hasVlans, portSpan, tileParts, vlanPorts, vlanWords } from "./portVlans";
import { fetchSwitchVlans, type Deviation, type SwitchVlansDetail } from "./vlanCheckApi";
import { DeviationDialog, MissingVlans } from "./VlanDeviation";
import { VlanOverview } from "./VlanOverview";
import { DeviceVlanSource } from "./VlanSource";
import { RoleTag } from "./RoleTag";
import { WayPanel } from "./WayPanel";
import { heText } from "./layout";
import { poeSummary, poeText } from "./poe";

const FLOW_NAMES = { eingang: "Eingang", ausgang: "Ausgang" };

/** Paare übereinander: 1 oben, 2 darunter, wie bei Switches mit zwei Reihen */
function columnsOf(group: PortGroup): Port[][] {
  const size = Math.max(1, group.rows);
  const out: Port[][] = [];
  for (let index = 0; index < group.ports.length; index += size) {
    out.push(group.ports.slice(index, index + size));
  }
  return out;
}

/** Anschlüsse einer Seite als Kacheln; ein Klick zeigt den Weg. Was steckt oder beschriftet ist,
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
  onPort,
}: {
  side: Side;
  /** Freiwilliges Foto des Modells; anklicken lassen sich nur die gezeichneten Anschlüsse */
  photo: Photo | null;
  /** Name des Geräts, für den Bildtext */
  device: string;
  groups: PortGroup[];
  /** Anschluss, dessen Weg gerade zu sehen ist */
  selected: number | null;
  /** An mindestens einem Anschluss ist ein VLAN eingetragen; sonst zeigen die Kacheln nichts dazu */
  withVlans: boolean;
  /** VLANs, die am Gerät einzeln vorkommen; „alle“ zählt hier nicht */
  vlans: readonly PortVlan[];
  /** VLAN, dessen Anschlüsse hervorgehoben sind */
  highlight: number | null;
  /** Gewählte Anschlüsse, solange mehrere gewählt werden; null: Ein Klick zeigt den Weg */
  picks: ReadonlySet<number> | null;
  /** Anschlüsse, an denen der Switch anders eingestellt ist als eingetragen */
  differs: ReadonlySet<number>;
  onPort: (port: Port) => void;
}) {
  const phone = useMediaQuery(PHONE_QUERY);
  if (groups.length === 0 && !photo) {
    return null;
  }
  return (
    <section aria-labelledby={`ports-${side}`}>
      <h3 id={`ports-${side}`}>{SIDE_NAMES[side]}</h3>
      {photo && (
        <img
          className="device-photo"
          src={photo.url}
          width={photo.width}
          height={photo.height}
          alt={`Foto des Modells von ${device}, ${SIDE_NAMES[side]}`}
        />
      )}
      {groups.map((group) => {
        const flow = group.flow && FLOW_NAMES[group.flow];
        const extra = [group.prefix, flow !== group.prefix && flow].filter(Boolean).join(", ");
        const title = `${group.kind_text}${extra ? ` (${extra})` : ""}`;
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
                    const more = [
                      port.label,
                      port.access_point && `Access Point ${port.access_point}`,
                      poeText(port),
                      port.connected ? `verbunden mit ${port.connected}` : "frei",
                      port.run && `hinten Strecke ${port.run.name}`,
                      picks ? "wählen" : "Weg zeigen",
                    ].filter(Boolean);
                    const strom = group.kind === "strom";
                    const off = differs.has(port.id);
                    const net = vlanWords(port, vlans);
                    // Beginnt mit dem Text der Kachel, wie er zu sehen ist (WCAG 2.5.3)
                    const spoken = [title, ...(strom ? [] : tileParts(port, vlans, highlight))]
                      .filter(Boolean)
                      .join(" ");
                    const differing = off && "am Switch anders gelesen";
                    const hover = [title, net, differing, ...more.slice(0, -1)];
                    return (
                      <button
                        key={port.id}
                        type="button"
                        className={withVlans && !strom ? "port-tile port-tile-vlan" : "port-tile"}
                        data-art={group.kind}
                        data-belegt={port.connected ? true : undefined}
                        data-beschriftet={port.label || port.access_point ? true : undefined}
                        data-abweichung={off ? true : undefined}
                        data-vlan={
                          !strom && highlight !== null && carries(port, highlight)
                            ? true
                            : undefined
                        }
                        aria-label={[spoken, net, differing, ...more].filter(Boolean).join(", ")}
                        aria-pressed={picks ? picks.has(port.id) : port.id === selected}
                        disabled={picks !== null && strom}
                        title={hover.filter(Boolean).join(", ")}
                        onClick={() => onPort(port)}
                      >
                        <span className="port-tile-number">
                          {port.number}
                          {port.poe && <Icon name="blitz" small filled={port.poe === "liefert"} />}
                          {off && <Icon name="warnung" small />}
                        </span>{" "}
                        {withVlans && !strom && (
                          <TileNet port={port} vlans={vlans} highlight={highlight} />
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

function Fact({ label, info, children }: { label: string; info?: ReactNode; children: ReactNode }) {
  return children === null || children === "" ? null : (
    <div>
      <dt>
        {label} {info}
      </dt>
      <dd>{children}</dd>
    </div>
  );
}

const day = (value: string | null) => (value ? formatDay(value) : null);

/** Offene Abweichung in der Adresse (`?auswahl=`), neben den übrigen Fenstern der Seite */
const deviationKey = (row: Deviation) => `abweichung-${row.id}`;

/** IT-Bestand › Racks › ein Gerät: Anschlüsse, Geräteinfos und Platz. */
export function DevicePage({ id }: { id: number }) {
  const [detail, setDetail] = useState<DeviceDetail | null>(null);
  const [lists, setLists] = useState<{ racks: RacksData; catalog: Catalog } | null>(null);
  const [failed, setFailed] = useState<"fehlt" | "fehler" | null>(null);
  const [round, setRound] = useState(0);
  const [message, setMessage] = useState<FeedbackMessage | null>(null);
  const [ask, confirmDialog] = useConfirm();
  const selected = useSearchParam("auswahl");
  const shownPort = Number(useSearchParam("anschluss")) || null;
  const wantedVlan = Number(useSearchParam("vlan")) || null;
  /** „Mehrere wählen“ ist an; `vlanEdit`: Anschlüsse, deren VLANs gerade im Fenster offen sind */
  const [picking, setPicking] = useState(false);
  const [vlanEdit, setVlanEdit] = useState<Port[] | null>(null);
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
  const openDeviations = deviations.filter((row) => row.kept === null);
  // Bewusst Gelassenes öffnet sich nur vom Anschluss aus und zählt beim Blättern nicht mit
  const keptOne = deviations.filter((row) => row.kept !== null && deviationKey(row) === selected);
  const review = useReviewSelection(keptOne.length > 0 ? keptOne : openDeviations, deviationKey);

  const canEdit = detail?.device.can_edit ?? false;
  const needsLists = canEdit && (selected === "bearbeiten" || selected === "platz");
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
  }, [needsLists]);

  if (failed || !detail) {
    return (
      <div className="page">
        <BackLink to={RACK_DEVICES_PATH}>Rack-Geräte</BackLink>
        {failed ? (
          <p role="alert" className="panel panel-empty">
            {failed === "fehlt"
              ? "Dieses Gerät gibt es nicht mehr."
              : "Das Gerät konnte nicht geladen werden."}
          </p>
        ) : (
          <p role="status">Wird geladen …</p>
        )}
      </div>
    );
  }

  const { device, hardware } = detail;
  const { place } = device;
  const open = (value: string) => replaceParams({ auswahl: value });
  const close = () => replaceParams({ auswahl: "" });
  const saved = (text: string) => () => {
    close();
    setLists(null);
    setMessage({ kind: "status", text });
    setRound((current) => current + 1);
  };
  const cables = pluggedPorts(detail);
  const parts = cables > 0 ? "Anschlüssen, Kabeln" : "Anschlüssen";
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
            navigate(RACK_DEVICES_PATH);
          },
          (problem: unknown) =>
            setMessage({
              kind: "alert",
              text: errorText(problem, "Das Gerät ließ sich nicht löschen."),
            }),
        ),
    );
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
  const shownEntry = vlanPorts(detail.ports).find((entry) => entry.id === shownPort);
  const highlight = detail.vlans.some((vlan) => vlan.id === wantedVlan) ? wantedVlan : null;
  const setHighlight = (vlan: number | null) =>
    replaceParams({ vlan: vlan === null ? "" : String(vlan) });
  const withVlans = vlanPorts(detail.ports).some(hasVlans);
  /** Klick auf Kachel oder Zeile: den Weg zeigen, bei „Mehrere wählen“ an- und abwählen */
  const onPort = (entry: Port) =>
    picking
      ? selection.toggle(entry.id, !selection.has(entry.id))
      : replaceParams({ anschluss: String(entry.id) });
  const decide = (row: Deviation) => review.open(deviationKey(row));
  const refresh = (text: string) => {
    setMessage({ kind: "status", text });
    setRound((current) => current + 1);
  };
  const fail = (text: string) => setMessage({ kind: "alert", text });

  return (
    <div className="page page-wide">
      <BackLink to={RACK_DEVICES_PATH}>Rack-Geräte</BackLink>
      <header className="page-head project-head">
        <div>
          <p className="module-label">IT-Bestand · {device.kind_text}</p>
          <h1 className="dns-wrap">{device.name}</h1>
          <p className="page-sub">
            {[
              device.role?.name,
              device.model,
              place ? placeText(place) : "nicht eingebaut",
              device.stack &&
                `${device.stack.name}, Mitglied ${device.stack.number}${device.stack.master ? " (Master)" : ""}`,
            ]
              .filter(Boolean)
              .join(" · ")}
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
                {place ? "Umsetzen" : "Einbauen"}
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
      <DeviceStack
        detail={detail}
        selected={selected}
        onOpen={open}
        onClose={close}
        onSaved={(text) => saved(text)()}
        onMessage={setMessage}
      />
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
              ? "Klick alle Anschlüsse an, die dieselben VLANs bekommen sollen."
              : "Klick einen Anschluss an, dann siehst du, wohin er führt. Gefüllt: Hier steckt ein Kabel."}
          </p>
        )}
        {detail.vlans.length > 0 && (
          <VlanLegend detail={detail} value={highlight} onChange={setHighlight} />
        )}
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
            <button
              type="button"
              className="button button-primary"
              onClick={() => editVlans(picked)}
            >
              VLANs eintragen
            </button>
            {selection.count < pickable.length && (
              <button type="button" className="button button-ghost" onClick={selection.selectAll}>
                Alle {pickable.length} wählen
              </button>
            )}
          </SelectionBar>
        )}
      </section>
      {shownPort !== null && (
        <WayPanel
          key={shownPort}
          portId={shownPort}
          round={round}
          onClose={() => replaceParams({ anschluss: "" })}
          onLabel={() => open(`port-${shownPort}`)}
          onVlans={canSetVlans && shownEntry ? () => editVlans([shownEntry]) : undefined}
          net={
            shownEntry &&
            (withVlans || deviations.length > 0) && (
              <PortNet port={shownEntry} vlans={detail.vlans} read={read} onDecide={decide} />
            )
          }
          onChanged={refresh}
        />
      )}
      <VlanOverview
        detail={detail}
        highlight={highlight}
        deviations={openDeviations}
        onPort={onPort}
        onEdit={editVlans}
        onHighlight={setHighlight}
      />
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
      <DevicePower detail={detail} round={round} onPorts={() => open("anschluesse")} />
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
      <section aria-labelledby="geraet-infos">
        <div className="rack-head">
          <h2 id="geraet-infos">Geräteinfos</h2>
          {canEdit && (
            <button type="button" className="button button-secondary" onClick={() => open("infos")}>
              Infos ändern
            </button>
          )}
        </div>
        <dl className="facts facts-dense">
          <Fact label="Raum">
            {place ? `${roomLabel(place.room)}, ${roomPlace(place.room)}` : "–"}
          </Fact>
          <Fact label="Rolle" info={<InfoTip term="racks.rolle" />}>
            {device.role ? <RoleTag role={device.role} /> : "–"}
          </Fact>
          <Fact label="Größe" info={<InfoTip term="racks.he" />}>
            {place?.edge
              ? "senkrecht, ohne Höheneinheit"
              : `${heText(device.units)} HE, ${device.half_depth ? "halbe" : "ganze"} Tiefe`}
          </Fact>
          <Fact label="Zuständig">
            <Responsible value={device.responsible} links />
          </Fact>
          <Fact label="Bereich" info={<InfoTip term="racks.bereich" />}>
            {device.area?.name ?? "–"}
          </Fact>
          <Fact label="Seriennummer">{(hardware ? hardware.serial : detail.serial) || "–"}</Fact>
          {hardware && (
            <>
              <Fact label="Im IT-Bestand">
                {hardware.link ? <Link to={hardware.link}>{hardware.label}</Link> : hardware.label}
              </Fact>
              <Fact label="Hersteller und Modell">{hardware.maker_model}</Fact>
              <Fact label="Betriebssystem">{hardware.os}</Fact>
              <Fact label="Garantie bis">{day(hardware.warranty_until)}</Fact>
              <Fact label="Inventarnummer">{hardware.inventory_no}</Fact>
              <Fact label="Angeschafft am">{day(hardware.purchased_on)}</Fact>
              <Fact label="Notiz im IT-Bestand">{hardware.note}</Fact>
            </>
          )}
          {detail.active && (
            <>
              <Fact label="Firmware">
                {detail.firmware
                  ? `${detail.firmware}${detail.firmware_on ? `, eingetragen am ${formatDay(detail.firmware_on)}` : ""}`
                  : "–"}
              </Fact>
              <Fact label="Wartung bis">{day(device.maintenance_until) ?? "–"}</Fact>
            </>
          )}
          {detail.fields.map((field) => (
            <Fact key={field.id} label={field.name}>
              {(field.type === "datum" ? day(field.value || null) : field.value) || "–"}
            </Fact>
          ))}
          {detail.note && (
            <Fact label="Notiz">
              <span className="net-note">{detail.note}</span>
            </Fact>
          )}
          {device.updated_by && (
            <Fact label="Zuletzt geändert">
              <PersonName name={device.updated_by} oid={device.updated_by_oid} />
            </Fact>
          )}
        </dl>
      </section>
      <HistoryList key={`${id}-${round}`} id="geraet-verlauf" load={() => fetchDeviceHistory(id)} />
      {needsLists && lists && selected === "bearbeiten" && (
        <DeviceForm
          {...formProps}
          catalog={lists.catalog}
          racks={lists.racks}
          onDelete={remove}
          onSaved={saved("Das Gerät ist gespeichert.")}
        />
      )}
      {needsLists && lists && selected === "platz" && (
        <MoveForm
          {...formProps}
          racks={lists.racks}
          onSaved={saved("Der Platz ist gespeichert.")}
        />
      )}
      {canEdit && selected === "infos" && (
        <InfoForm {...formProps} onSaved={saved("Die Geräteinfos sind gespeichert.")} />
      )}
      {canEdit && selected === "anschluesse" && (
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
