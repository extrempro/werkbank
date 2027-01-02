import { useEffect, useRef, useState } from "react";
import { Icon } from "../../components/Icon";
import { IconButton } from "../../components/IconButton";
import { InfoTip } from "../../components/InfoTip";
import { Link } from "../../components/Link";
import { SearchField } from "../../components/SearchField";
import { roomAt, type Position } from "../racks/accessPoints";
import { Facts } from "./AccessPointPanel";
import { nudge } from "./AccessPointPins";
import { locationPath, type Floor } from "./api";
import { DeviceKey } from "./DevicePins";
import { keyOf, pathOf, roomName, type FloorDevice } from "./floorDevices";

const SOURCE = { bestand: "IT-Bestand", infrastruktur: "Infrastruktur, ohne Rack" };
const IN_ROOM = 10;
const TO_SET = 50;

function Row({
  device,
  note,
  pressed,
  onClick,
}: {
  device: FloorDevice;
  note: string;
  pressed?: boolean;
  onClick: () => void;
}) {
  return (
    <li>
      <button type="button" className="dev-row" aria-pressed={pressed} onClick={onClick}>
        <DeviceKey device={device} />
        <span>
          <strong>{device.name}</strong>
          <span className="small">{note}</span>
        </span>
      </button>
    </li>
  );
}

function More({ rest, onMore }: { rest: number; onMore: () => void }) {
  return rest > 0 ? (
    <button type="button" className="button button-ghost" onClick={onMore}>
      Weitere {rest} anzeigen
    </button>
  ) : null;
}

/** Geräte im gewählten Raum, auch die nicht eingezeichneten */
export function RoomDevices({
  devices,
  hasPlan,
  onOpen,
}: {
  devices: FloorDevice[];
  hasPlan: boolean;
  onOpen: (device: FloorDevice) => void;
}) {
  const [all, setAll] = useState(false);
  if (devices.length === 0) {
    return null;
  }
  const shown = all ? devices : devices.slice(0, IN_ROOM);
  return (
    <div className="dev-room">
      <h4>
        Geräte im Raum <InfoTip term="bestand.geraet-platz" />
      </h4>
      <ul className="dev-list">
        {shown.map((device) => (
          <Row
            key={keyOf(device)}
            device={device}
            note={[device.kind, device.spot, hasPlan && device.x === null && "nicht eingezeichnet"]
              .filter(Boolean)
              .join(" · ")}
            onClick={() => onOpen(device)}
          />
        ))}
      </ul>
      <More rest={devices.length - shown.length} onMore={() => setAll(true)} />
    </div>
  );
}

/** Gewähltes Gerät neben dem Grundriss */
export function DevicePanel({
  device,
  floor,
  busy,
  onBack,
  onSet,
  onMove,
  onRemove,
}: {
  device: FloorDevice;
  floor: Floor;
  busy: boolean;
  onBack: () => void;
  onSet: () => void;
  onMove: () => void;
  onRemove: () => void;
}) {
  const heading = useRef<HTMLHeadingElement>(null);
  // Aus der Liste im Raum geöffnet: Der Knopf mit dem Fokus ist weg
  useEffect(() => {
    if (document.activeElement === document.body) {
      heading.current?.focus({ preventScroll: true });
    }
  }, []);
  return (
    <section className="room-side" aria-labelledby="geraet-titel">
      <button
        type="button"
        className="button button-ghost button-dense with-icon room-back"
        onClick={onBack}
      >
        <Icon name="zurueck" small />
        Alle Räume
      </button>
      <h3 id="geraet-titel" ref={heading} tabIndex={-1} className="dev-title">
        <DeviceKey device={device} />
        {device.name}
      </h3>
      <Facts
        rows={[
          ["Art", device.kind],
          ["Modell", device.model],
          [
            "Raum",
            <Link key="raum" to={locationPath(floor.id, device.room_id)}>
              {roomName(floor, device.room_id)}
            </Link>,
          ],
          ["Wo im Raum", device.spot],
          ["Gepflegt unter", SOURCE[device.source]],
        ]}
      />
      {device.x === null && floor.plan && <p className="small">Noch nicht eingezeichnet.</p>}
      <div className="actions">
        <Link to={pathOf(device)} className="button button-secondary">
          Gerät öffnen
        </Link>
        {device.can_edit &&
          floor.plan &&
          (device.x === null ? (
            <button type="button" className="button button-primary" onClick={onSet}>
              Auf den Grundriss setzen
            </button>
          ) : (
            <>
              <button type="button" className="button button-secondary" onClick={onMove}>
                Verschieben
              </button>
              <button
                type="button"
                className="button button-secondary"
                disabled={busy}
                onClick={onRemove}
              >
                Vom Grundriss nehmen
              </button>
            </>
          ))}
      </div>
    </section>
  );
}

const STEPS = [
  ["zurueck", "Nach links", "ArrowLeft"],
  ["pfeil-hoch", "Nach oben", "ArrowUp"],
  ["pfeil-runter", "Nach unten", "ArrowDown"],
  ["pfeil-rechts", "Nach rechts", "ArrowRight"],
] as const;

/** Verschieben: Symbol ziehen, tippen oder mit den Pfeilen in kleinen Schritten */
export function MoveDevice({
  device,
  floor,
  at,
  busy,
  onPoint,
  onSave,
  onCancel,
}: {
  device: FloorDevice;
  floor: Floor;
  at: Position;
  busy: boolean;
  onPoint: (at: Position) => void;
  onSave: () => void;
  onCancel: () => void;
}) {
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => heading.current?.focus({ preventScroll: true }), []);
  const room = roomAt(floor, at);
  const same = room?.id === device.room_id;
  return (
    <section className="room-side" aria-labelledby="geraet-titel">
      <h3 id="geraet-titel" ref={heading} tabIndex={-1}>
        {device.name} verschieben
      </h3>
      <p>Zieh das Symbol oder tipp auf die neue Stelle. Für kleine Schritte gibt es die Pfeile.</p>
      <p role="status" className={same ? "small" : "hint-box"}>
        {!room
          ? "Hier ist kein Raum eingezeichnet."
          : same
            ? `Raum: ${roomTitleOf(floor, device)}, bleibt`
            : `Neuer Raum: ${roomName(floor, room.id)}, bisher ${roomTitleOf(floor, device)}. Er wird am Gerät mit geändert.`}
      </p>
      <div className="ap-steps" role="group" aria-label="In kleinen Schritten verschieben">
        {STEPS.map(([icon, label, key]) => (
          <IconButton
            key={key}
            icon={icon}
            label={label}
            onClick={() => onPoint(nudge(at, key, floor.plan?.rotation ?? 0))}
          />
        ))}
      </div>
      <div className="actions">
        <button
          type="button"
          className="button button-primary"
          disabled={busy || !room}
          onClick={onSave}
        >
          Hier lassen
        </button>
        <button type="button" className="button button-secondary" onClick={onCancel}>
          Abbrechen
        </button>
      </div>
    </section>
  );
}

const roomTitleOf = (floor: Floor, device: FloorDevice) => roomName(floor, device.room_id);

/**
 * Geräte setzen: eins aus der Liste wählen, dann auf die Stelle tippen. „In den Raum setzen“ geht
 * ohne Zeiger. Wird es eng, klappt die Liste zu, sobald eins gewählt ist.
 */
export function SetDevices({
  floor,
  open,
  chosen,
  busy,
  onChoose,
  onInside,
  onDone,
}: {
  floor: Floor;
  /** noch nicht eingezeichnet und zu ändern */
  open: FloorDevice[];
  chosen: FloorDevice | null;
  busy: boolean;
  onChoose: (device: FloorDevice | null) => void;
  onInside: (device: FloorDevice) => void;
  onDone: () => void;
}) {
  const [search, setSearch] = useState("");
  const [limit, setLimit] = useState(TO_SET);
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    heading.current?.scrollIntoView?.({ block: "nearest" });
  }, []);
  // Nach jedem Setzen: Der Knopf mit dem Fokus ist verschwunden
  useEffect(() => {
    heading.current?.focus({ preventScroll: true });
  }, [open.length]);
  const needle = search.trim().toLocaleLowerCase("de");
  const found = open.filter((device) =>
    [device.name, device.kind, device.model, roomName(floor, device.room_id)].some((text) =>
      text.toLocaleLowerCase("de").includes(needle),
    ),
  );
  const shown = found.slice(0, limit);
  return (
    <section
      className="room-side ap-draw"
      aria-labelledby="geraete-setzen"
      data-gewaehlt={chosen ? true : undefined}
    >
      <div className="ap-draw-head">
        <h3 id="geraete-setzen" ref={heading} tabIndex={-1}>
          Geräte setzen <InfoTip term="bestand.geraet-platz" />
        </h3>
        <button type="button" className="button button-secondary" onClick={onDone}>
          Fertig
        </button>
      </div>
      <div role="status">
        {chosen && (
          <div className="hint-box ap-draw-chosen">
            <p>
              <strong>{chosen.name}</strong> ist gewählt. Tipp auf die Stelle im Grundriss.
              Eingetragen ist {roomTitleOf(floor, chosen)}.
            </p>
          </div>
        )}
      </div>
      {chosen && (
        <div className="actions">
          <button
            type="button"
            className="button button-secondary"
            disabled={busy}
            onClick={() => onInside(chosen)}
          >
            In den Raum setzen
          </button>
          <button
            type="button"
            className="button button-secondary ap-draw-again"
            onClick={() => onChoose(null)}
          >
            Anderes wählen
          </button>
        </div>
      )}
      <div className="ap-draw-list">
        {open.length === 0 ? (
          <p>Alle Geräte auf der Etage {floor.name} sind eingezeichnet.</p>
        ) : (
          !chosen && <p>Wähl ein Gerät, dann tippst du auf seine Stelle im Grundriss.</p>
        )}
        {open.length > 5 && (
          <SearchField
            noPanel
            placeholder="Name, Art, Raum …"
            value={search}
            onChange={setSearch}
          />
        )}
        {open.length > 0 && found.length === 0 && <p>Kein Gerät passt zur Suche.</p>}
        <ul className="dev-list">
          {shown.map((device) => (
            <Row
              key={keyOf(device)}
              device={device}
              pressed={device === chosen}
              note={`${device.kind} · ${roomTitleOf(floor, device)}`}
              onClick={() => onChoose(device === chosen ? null : device)}
            />
          ))}
        </ul>
        <More rest={found.length - shown.length} onMore={() => setLimit(found.length)} />
        <p className="small">
          Hier stehen Geräte, die direkt in einem Raum stehen. PC und Monitor an einem Arbeitsplatz
          gehören zu dessen Punkt.
        </p>
      </div>
    </section>
  );
}
