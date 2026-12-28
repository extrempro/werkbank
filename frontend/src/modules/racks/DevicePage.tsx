import { useEffect, useState, type ReactNode } from "react";
import { ApiError, errorText } from "../../api";
import { BackLink } from "../../components/BackLink";
import { useConfirm } from "../../components/ConfirmDialog";
import { Feedback, type FeedbackMessage } from "../../components/Feedback";
import { Icon } from "../../components/Icon";
import { InfoTip } from "../../components/InfoTip";
import { Link } from "../../components/Link";
import { PersonName } from "../../components/PersonName";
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
  type RacksData,
  type Side,
} from "./api";
import { DeviceAddresses } from "./DeviceAddresses";
import { DeviceForm, InfoForm, LabelForm, MoveForm, pluggedPorts, PortsForm } from "./DeviceForms";
import { DevicePower } from "./DevicePower";
import { DeviceStack } from "./DeviceStack";
import { placeText } from "./DevicesPage";
import { Responsible } from "../network/Responsible";
import { SIDE_NAMES } from "./ModelPhotos";
import { Hints, roomLabel, roomPlace } from "./parts";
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
  onPort: (port: Port) => void;
}) {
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
                    const name = [
                      `${group.kind_text} ${port.name}`,
                      port.label,
                      port.access_point && `Access Point ${port.access_point}`,
                      poeText(port),
                      port.connected ? `verbunden mit ${port.connected}` : "frei",
                      port.run && `hinten Strecke ${port.run.name}`,
                    ]
                      .filter(Boolean)
                      .join(", ");
                    return (
                      <button
                        key={port.id}
                        type="button"
                        className="port-tile"
                        data-art={group.kind}
                        data-belegt={port.connected ? true : undefined}
                        data-beschriftet={port.label || port.access_point ? true : undefined}
                        aria-label={`${name}, Weg zeigen`}
                        aria-pressed={port.id === selected}
                        title={name}
                        onClick={() => onPort(port)}
                      >
                        {port.number}
                        {port.poe && <Icon name="blitz" small filled={port.poe === "liefert"} />}
                      </button>
                    );
                  })}
                </li>
              ))}
            </ul>
            {named.length > 0 && (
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
            <button
              type="button"
              className="button button-secondary"
              onClick={() => open("anschluesse")}
            >
              Anschlüsse ändern
            </button>
          )}
        </div>
        {detail.ports.length === 0 ? (
          <p>Keine Anschlüsse eingetragen.</p>
        ) : (
          <p className="small">
            Klick einen Anschluss an, dann siehst du, wohin er führt. Gefüllt: Hier steckt ein
            Kabel.
          </p>
        )}
        {(["vorn", "hinten"] as const).map((side) => (
          <PortPanel
            key={side}
            side={side}
            photo={detail.photos[side]}
            device={device.name}
            groups={detail.ports.filter((group) => group.side === side)}
            selected={shownPort}
            onPort={(entry) => replaceParams({ anschluss: String(entry.id) })}
          />
        ))}
      </section>
      {shownPort !== null && (
        <WayPanel
          key={shownPort}
          portId={shownPort}
          round={round}
          onClose={() => replaceParams({ anschluss: "" })}
          onLabel={() => open(`port-${shownPort}`)}
          onChanged={(text) => {
            setMessage({ kind: "status", text });
            setRound((current) => current + 1);
          }}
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
      {canEdit && port && (
        <LabelForm
          key={port.port.id}
          {...port}
          deviceKind={device.kind}
          onCancel={close}
          onSaved={saved("Der Anschluss ist gespeichert.")}
        />
      )}
      {confirmDialog}
      <Feedback message={message} onClose={() => setMessage(null)} />
    </div>
  );
}
