import { useEffect, useRef, useState, type ReactNode } from "react";
import { ApiError, errorText, formatDateTime } from "../../api";
import { useConfirm } from "../../components/ConfirmDialog";
import type { FeedbackMessage } from "../../components/Feedback";
import { Icon } from "../../components/Icon";
import { IconButton } from "../../components/IconButton";
import { InfoTip } from "../../components/InfoTip";
import { Link } from "../../components/Link";
import { INVENTORY_HARDWARE_PATH } from "../../navigation";
import { HistoryList } from "../network/HistoryList";
import {
  accessPointPath,
  deleteAccessPoint,
  fetchAccessPoint,
  heirOf,
  roomAt,
  STATE_TEXT,
  stateOf,
  swapDevice,
  type AccessPoint,
  type AccessPointDetail,
  type AccessPoints,
  type NewDevice,
  type Position,
} from "../racks/accessPoints";
import { fetchWay, type Way } from "../racks/api";
import { POE_WAY_OUT } from "../racks/poe";
import { StopLink, Via } from "../racks/WayStations";
import { afterwards } from "./AccessPointForms";
import { AccessPointKey, nudge, StateBadge } from "./AccessPointPins";
import type { Floor } from "./api";

const HINTS: Partial<Record<ReturnType<typeof stateOf>, string>> = {
  online: "Online",
  offline: "In der FortiGate offline.",
  fehlt: "In der FortiGate nicht mehr vorhanden. Der Platz bleibt, bis du entscheidest.",
  unbekannt: "Die FortiGate ließ sich zuletzt nicht lesen, der Status ist gerade unbekannt.",
  "": "Von Hand gepflegt, die FortiGate kennt es nicht.",
};

function Facts({ rows }: { rows: [string, ReactNode][] }) {
  return (
    <dl className="ap-facts">
      {rows
        .filter(([, value]) => value)
        .map(([label, value]) => (
          <div key={label}>
            <dt>{label}</dt>
            <dd>{value}</dd>
          </div>
        ))}
    </dl>
  );
}

/** Vom Anschluss am Patchfeld bis zum Switch, von oben nach unten */
function WayToSwitch({ portId, round }: { portId: number; round: number }) {
  const [way, setWay] = useState<Way | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let active = true;
    fetchWay(portId).then(
      (found) => {
        if (active) {
          setWay(found);
          setFailed(false);
        }
      },
      () => active && setFailed(true),
    );
    return () => {
      active = false;
    };
  }, [portId, round]);
  if (failed) {
    return <p role="alert">Der Weg konnte nicht geladen werden.</p>;
  }
  if (!way) {
    return <p role="status">Wird geladen …</p>;
  }
  return (
    <>
      <ol className="way-stops">
        {way.stops.map((stop) => (
          <li key={stop.port_id}>
            <Via stop={stop} />
            <StopLink stop={stop} />
          </li>
        ))}
      </ol>
      {way.stops.length === 1 && (
        <p className="small">An diesem Anschluss steckt noch kein Kabel zum Switch.</p>
      )}
      {way.poe_hint && (
        <p className="hint-box hint-warn">
          {way.poe_hint} {POE_WAY_OUT}
        </p>
      )}
    </>
  );
}

/** Verschieben: Symbol ziehen, tippen oder mit den Pfeilen in kleinen Schritten */
export function MovePanel({
  point,
  floor,
  at,
  busy,
  onMove,
  onSave,
  onCancel,
}: {
  point: AccessPoint;
  floor: Floor;
  at: Position;
  busy: boolean;
  onMove: (at: Position) => void;
  onSave: () => void;
  onCancel: () => void;
}) {
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => heading.current?.focus({ preventScroll: true }), []);
  const rotation = floor.plan?.rotation ?? 0;
  const room = roomAt(floor, at);
  const step = (key: string) => () => onMove(nudge(at, key, rotation));
  return (
    <section className="room-side" aria-labelledby="ap-titel">
      <h3 id="ap-titel" ref={heading} tabIndex={-1}>
        {point.name} verschieben
      </h3>
      <p>Zieh das Symbol oder tipp auf die neue Stelle. Für kleine Schritte gibt es die Pfeile.</p>
      <p className="small" role="status">
        Jetzt: {room ? `Raum ${room.name}` : "außerhalb der Räume"}
      </p>
      <div className="ap-steps" role="group" aria-label="In kleinen Schritten verschieben">
        <IconButton icon="zurueck" label="Nach links" onClick={step("ArrowLeft")} />
        <IconButton icon="pfeil-hoch" label="Nach oben" onClick={step("ArrowUp")} />
        <IconButton icon="pfeil-runter" label="Nach unten" onClick={step("ArrowDown")} />
        <IconButton icon="pfeil-rechts" label="Nach rechts" onClick={step("ArrowRight")} />
      </div>
      <div className="actions">
        <button type="button" className="button button-primary" disabled={busy} onClick={onSave}>
          Hier lassen
        </button>
        <button
          type="button"
          className="button button-secondary"
          disabled={busy}
          onClick={onCancel}
        >
          Abbrechen
        </button>
      </div>
    </section>
  );
}

/** Ein Access Point neben dem Grundriss: Gerät, Weg zum Switch und Verlauf. */
export function AccessPointPanel({
  point,
  data,
  round,
  wires,
  hasPlan,
  onBack,
  onEdit,
  onMove,
  onSwap,
  onChanged,
  onMessage,
}: {
  point: AccessPoint;
  data: AccessPoints;
  /** zählt hoch, wenn sich etwas geändert hat */
  round: number;
  /** Recht „Racks & Kabel“: Patchfeld und Weg sind zu sehen */
  wires: boolean;
  hasPlan: boolean;
  onBack: () => void;
  /** `toPort`: gleich zum Patchfeld springen */
  onEdit: (detail: AccessPointDetail, toPort?: boolean) => void;
  onMove: () => void;
  onSwap: () => void;
  onChanged: (message: string, gone?: boolean) => void;
  onMessage: (message: FeedbackMessage) => void;
}) {
  const [detail, setDetail] = useState<AccessPointDetail | null>(null);
  const [ask, confirmDialog] = useConfirm();
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    let active = true;
    fetchAccessPoint(point.id).then(
      (found) => active && setDetail(found),
      (problem: unknown) =>
        active &&
        onMessage({
          kind: "alert",
          text:
            problem instanceof ApiError && problem.status === 404
              ? "Diesen Access Point gibt es nicht mehr."
              : errorText(problem, "Der Access Point konnte nicht geladen werden."),
        }),
    );
    return () => {
      active = false;
    };
    // onMessage ist bei jedem Rendern neu und ändert nichts am Laden
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [point.id, round]);
  useEffect(() => {
    heading.current?.focus({ preventScroll: true });
    heading.current?.scrollIntoView?.({ block: "nearest" });
  }, []);

  const { device } = point;
  const state = stateOf(point);
  const heir = point.can_edit ? heirOf(data, point.id) : null;
  const fail = (text: string) => (problem: unknown) =>
    onMessage({ kind: "alert", text: errorText(problem, text) });
  const take = (next: NewDevice) =>
    swapDevice(point.id, { source: "fortigate", device_id: next.id }).then(
      () => onChanged(`${next.serial} hängt jetzt bei ${point.name}.`),
      fail("Der Tausch ließ sich nicht speichern."),
    );
  const remove = () =>
    device &&
    swapDevice(point.id, { source: "ohne" }).then(
      () => onChanged(`Herausgenommen. ${afterwards(device)}`),
      fail("Das Gerät ließ sich nicht herausnehmen."),
    );
  const askDelete = () =>
    ask(
      {
        title: `Platz ${point.name} löschen?`,
        text: [
          "Der Platz verschwindet mit seinem Verlauf vom Grundriss.",
          point.port && `${point.port.title} ist danach wieder frei.`,
          device &&
            (device.by_hand
              ? "Das von Hand eingetragene Gerät ist damit auch weg."
              : device.state !== "fehlt" && afterwards(device)),
          detail?.hardware && "Im IT-Bestand bleibt das Gerät unverändert.",
        ]
          .filter(Boolean)
          .join(" "),
        action: "Platz löschen",
        danger: true,
      },
      () =>
        deleteAccessPoint(point.id).then(
          () => onChanged(`Der Platz ${point.name} ist gelöscht.`, true),
          fail("Der Platz ließ sich nicht löschen."),
        ),
    );

  return (
    <section className="room-side ap-side" aria-labelledby="ap-titel">
      <button
        type="button"
        className="button button-ghost button-dense with-icon room-back"
        onClick={onBack}
      >
        <Icon name="zurueck" small />
        Alle Räume
      </button>
      <h3 id="ap-titel" ref={heading} tabIndex={-1}>
        {point.name}
      </h3>
      <p className="room-description">
        {[
          "Access Point",
          point.x === null
            ? "noch ohne Lage im Grundriss"
            : point.room
              ? `Raum ${point.room.name}`
              : "außerhalb der Räume",
          point.area && `Bereich ${point.area.name}`,
        ]
          .filter(Boolean)
          .join(" · ")}
      </p>
      {detail?.note && <p className="ap-note">{detail.note}</p>}
      {point.can_edit ? (
        <div className="actions">
          <button
            type="button"
            className="button button-secondary"
            aria-haspopup="dialog"
            disabled={!detail}
            onClick={() => detail && onEdit(detail)}
          >
            Bearbeiten
          </button>
          {hasPlan && (
            <button type="button" className="button button-secondary" onClick={onMove}>
              {point.x === null ? "Einzeichnen" : "Verschieben"}
            </button>
          )}
          <button
            type="button"
            className="button button-secondary button-danger"
            aria-haspopup="dialog"
            onClick={askDelete}
          >
            Platz löschen
          </button>
        </div>
      ) : (
        <p className="small">
          Nur zum Lesen
          {point.area ? `: Ändern darf ihn, wer den Bereich ${point.area.name} pflegt.` : "."}
        </p>
      )}

      <h4>
        Gerät <InfoTip term="racks.ap-geraet" />
      </h4>
      {device ? (
        <>
          <p className="ap-state">
            <StateBadge state={state} />
            <span>{HINTS[state]}</span>
          </p>
          <Facts
            rows={[
              ["Modell", device.model],
              ["Seriennummer", device.serial],
              ["Firmware", device.firmware],
              ["Firewall", device.firewall],
              ["Name dort", device.name !== point.name ? device.name : ""],
              ["Zuletzt gelesen", device.seen_at ? formatDateTime(device.seen_at) : ""],
              [
                "Im IT-Bestand",
                detail?.hardware && (
                  <Link to={`${INVENTORY_HARDWARE_PATH}/${detail.hardware.id}`}>
                    {detail.hardware.label}
                  </Link>
                ),
              ],
            ]}
          />
        </>
      ) : (
        <p className="small">An diesem Platz ist gerade kein Gerät.</p>
      )}
      {heir && (
        <div className="hint-box ap-hint">
          <span>
            Die FortiGate kennt ein neues Gerät mit demselben Namen:{" "}
            {[heir.model, heir.serial, heir.firewall].filter(Boolean).join(", ")}.
          </span>
          <button
            type="button"
            className="button button-primary button-dense"
            onClick={() => void take(heir)}
          >
            {device ? "Dagegen tauschen" : "Hier einsetzen"}
          </button>
        </div>
      )}
      {point.can_edit && (
        <div className="actions">
          <button
            type="button"
            className="button button-secondary"
            aria-haspopup="dialog"
            onClick={onSwap}
          >
            {device ? "Gerät tauschen" : "Gerät einsetzen"}
          </button>
          {device && (
            <button type="button" className="button button-secondary" onClick={() => void remove()}>
              Gerät herausnehmen
            </button>
          )}
        </div>
      )}

      {wires && (
        <>
          <h4>
            Weg zum Switch <InfoTip term="racks.weg" />
          </h4>
          {point.port ? (
            <WayToSwitch portId={point.port.id} round={round} />
          ) : (
            <>
              <p className="small">Noch kein Anschluss am Patchfeld eingetragen.</p>
              {point.can_edit && (
                <div className="actions">
                  <button
                    type="button"
                    className="button button-secondary"
                    aria-haspopup="dialog"
                    disabled={!detail}
                    onClick={() => detail && onEdit(detail, true)}
                  >
                    Anschluss wählen
                  </button>
                </div>
              )}
            </>
          )}
        </>
      )}
      {detail && (
        <HistoryList
          key={`${detail.id}-${detail.updated_at}-${detail.history.length}`}
          id="ap-verlauf"
          load={() => Promise.resolve(detail.history)}
        />
      )}
      {confirmDialog}
    </section>
  );
}

/** Liste der Access Points einer Etage oder eines Standorts */
export function AccessPointList({
  points,
  withFloor = false,
  title = "Access Points",
}: {
  points: AccessPoint[];
  withFloor?: boolean;
  title?: string;
}) {
  if (points.length === 0) {
    return null;
  }
  return (
    <section aria-label={title}>
      <h3 className="room-part">
        <AccessPointKey />
        {title} <span className="small">{points.length}</span>
      </h3>
      <ul className="room-rows">
        {points.map((point) => {
          const state = stateOf(point);
          return (
            <li key={point.id}>
              <Link to={accessPointPath(point)} className="room-row ap-row">
                <span className="room-row-main">
                  <span className="room-row-name">{point.name}</span>
                  <span className="small room-row-line">
                    {[
                      withFloor && `${point.site} › ${point.floor}`,
                      point.room
                        ? `Raum ${point.room.name}`
                        : point.x === null
                          ? ""
                          : "außerhalb der Räume",
                      point.device?.model,
                      point.device?.firewall,
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                  </span>
                </span>
                <span className="small room-row-count ap-state">
                  <StateBadge state={state} />
                  {STATE_TEXT[state]}
                </span>
              </Link>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

/** Geräte aus der FortiGate ohne Platz; nur für die IT */
export function NewDevices({
  data,
  hasPlan,
  onDraw,
  onTake,
}: {
  data: AccessPoints;
  /** null: keine Etage gewählt, dann lässt sich nichts einzeichnen */
  hasPlan: boolean | null;
  onDraw: (device: NewDevice) => void;
  onTake: (device: NewDevice, place: AccessPoint) => void;
}) {
  if (data.new_devices.length === 0) {
    return null;
  }
  const unknown = data.new_devices.some((device) => device.state === "unbekannt");
  const seen = data.new_devices
    .map((device) => device.seen_at ?? "")
    .sort()
    .at(-1);
  return (
    <section aria-labelledby="ap-neu">
      <h3 id="ap-neu" className="room-part">
        Noch nicht eingezeichnet <span className="small">{data.new_devices.length}</span>
        <InfoTip term="racks.ap-neu" />
      </h3>
      <p className="small">
        Aus der FortiGate{seen && `, zuletzt gelesen ${formatDateTime(seen)}`}.
        {unknown && " Der letzte Abruf hat nicht geklappt, geändert wurde dabei nichts."}
      </p>
      <ul className="ap-new">
        {data.new_devices.map((device) => {
          const place = data.places.find(
            (entry) => entry.id === device.swap_place_id && entry.can_edit,
          );
          return (
            <li key={device.id}>
              <span>
                <strong>{device.name || device.serial}</strong>
                <span className="small">
                  {[
                    device.model,
                    device.name && device.serial,
                    device.firewall,
                    STATE_TEXT[device.state],
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                </span>
                {place && (
                  <span className="small">
                    Gleicher Name wie der Platz {place.name}, dort: {STATE_TEXT[stateOf(place)]}.
                  </span>
                )}
              </span>
              {data.can_create && (place || hasPlan !== null) && (
                <span className="actions">
                  {place && (
                    <button
                      type="button"
                      className="button button-primary button-dense"
                      onClick={() => onTake(device, place)}
                    >
                      Bei {place.name} tauschen
                    </button>
                  )}
                  {hasPlan !== null && (
                    <button
                      type="button"
                      className="button button-secondary button-dense"
                      aria-label={`${device.name || device.serial} ${hasPlan ? "einzeichnen" : "hier eintragen"}`}
                      onClick={() => onDraw(device)}
                    >
                      {hasPlan ? "Einzeichnen" : "Hier eintragen"}
                    </button>
                  )}
                </span>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
