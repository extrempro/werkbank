import { useEffect, useRef, useState } from "react";
import { errorText } from "../../api";
import { useConfirm } from "../../components/ConfirmDialog";
import type { FeedbackMessage } from "../../components/Feedback";
import { navigate, useSearchParam } from "../../router";
import { roomAt, type Position } from "../racks/accessPoints";
import { locationPath, type Floor } from "./api";
import { DevicePanel, MoveDevice, RoomDevices, SetDevices } from "./DevicePanel";
import { DeviceKey, DevicePins } from "./DevicePins";
import {
  fetchFloorDevices,
  fetchLeaving,
  insideOf,
  keyOf,
  placeFloorDevice,
  roomName,
  type FloorDevice,
} from "./floorDevices";

const DEVICE_PARAM = "geraet";
const SET_PARAM = "setzen";
/** Setzen ohne gewähltes Gerät */
const ANY = "ja";

/**
 * Geräte auf der Seite „Standorte“: lädt sie je Etage und führt durch Setzen, Verschieben und
 * Wegnehmen. Die Seite setzt die Teile an ihre Stelle neben und auf den Grundriss.
 *
 * Bleibt zusammen, obwohl lang: Jeder Schritt braucht denselben Stand (gewählt, in Bewegung,
 * beim Speichern), aufgeteilt ginge er durch viele Hände.
 */
export function useFloorDevices({
  floor,
  allowed,
  shown,
  blocked,
  onMessage,
  onMoved,
}: {
  floor: Floor | null;
  allowed: boolean;
  /** „Geräte“ unter „Anzeigen“ */
  shown: boolean;
  /** Gerade wird ein Access Point gesetzt oder verschoben */
  blocked: boolean;
  onMessage: (message: FeedbackMessage | null) => void;
  /** Ein Gerät steht jetzt in einem anderen Raum: Zahlen der Räume neu laden */
  onMoved: () => void;
}) {
  const [data, setData] = useState<{ floorId: number; devices: FloorDevice[] } | null>(null);
  const [failed, setFailed] = useState(false);
  const [round, setRound] = useState(0);
  const [move, setMove] = useState<{ key: string; at: Position } | null>(null);
  const [busy, setBusy] = useState(false);
  const saving = useRef(false);
  const [ask, dialog] = useConfirm();
  const wanted = useSearchParam(DEVICE_PARAM);
  const setting = useSearchParam(SET_PARAM);

  // Auch nach dem Ändern der Räume: Die Punkte wandern mit, das Gerät kann woanders stehen
  useEffect(() => {
    if (!allowed || !floor) {
      return;
    }
    let active = true;
    fetchFloorDevices(floor.id).then(
      (devices) => {
        if (active) {
          setData({ floorId: floor.id, devices });
          setFailed(false);
        }
      },
      () => active && setFailed(true),
    );
    return () => {
      active = false;
    };
  }, [allowed, floor, round]);

  const devices = floor && data?.floorId === floor.id ? data.devices : [];
  const hasPlan = Boolean(floor?.plan);
  const open = devices.filter((device) => device.x === null && device.can_edit);
  const drawing =
    Boolean(setting) && hasPlan && !blocked && devices.some((entry) => entry.can_edit);
  const chosen = (drawing && open.find((device) => keyOf(device) === setting)) || null;
  const selected = drawing ? null : (devices.find((device) => keyOf(device) === wanted) ?? null);
  const moving = move && selected && move.key === keyOf(selected) && !blocked ? move : null;

  const go = (query = "") => {
    setMove(null);
    if (floor) {
      navigate(locationPath(floor.id) + query);
    }
  };
  const draw = (device: FloorDevice | null) => go(`?${SET_PARAM}=${device ? keyOf(device) : ANY}`);

  /** Speichern und neu laden; `cables`: so viele Kabel gehen dabei, schon bestätigt */
  const save = async (
    device: FloorDevice,
    roomId: number,
    at: Position | null,
    cables = 0,
    spot = "",
  ): Promise<boolean> => {
    if (saving.current) {
      return false;
    }
    saving.current = true;
    setBusy(true);
    try {
      await placeFloorDevice(device, {
        room_id: roomId,
        before_room_id: device.room_id,
        x: at?.x ?? null,
        y: at?.y ?? null,
        ...(device.source === "infrastruktur" && { cables, spot }),
      });
      return true;
    } catch (problem) {
      onMessage({
        kind: "alert",
        text: errorText(problem, "Der Platz des Geräts ließ sich nicht speichern."),
      });
      return false;
    } finally {
      saving.current = false;
      setBusy(false);
      // Auch nach einem Fehler: Vielleicht hat es inzwischen jemand anders umgestellt
      if (roomId === device.room_id) {
        setRound((current) => current + 1);
      } else {
        onMoved();
      }
    }
  };

  const store = async (device: FloorDevice, roomId: number, at: Position | null, cables = 0) => {
    if (!floor || !(await save(device, roomId, at, cables))) {
      return;
    }
    const old = roomName(floor, device.room_id);
    const now = roomName(floor, roomId);
    const text =
      at === null
        ? `${device.name} ist vom Grundriss genommen. Der Raum bleibt: ${old}.`
        : roomId === device.room_id
          ? `${device.name} ist eingezeichnet: ${now}.`
          : `${device.name} steht jetzt hier: ${now}. Vorher war ${old} eingetragen.`;
    const before = device.x === null || device.y === null ? null : { x: device.x, y: device.y };
    const undo = () =>
      void save({ ...device, room_id: roomId }, device.room_id, before, 0, device.spot).then(
        (done) =>
          done && onMessage({ kind: "status", text: `${device.name} steht wieder wie vorher.` }),
      );
    onMessage({
      kind: "status",
      text: cables > 0 ? `${text} ${cableText(cables)} gelöst.` : text,
      // Gelöste Kabel kämen so nicht zurück, deshalb dann ohne
      action: cables > 0 ? undefined : { label: "Rückgängig", onClick: undo },
    });
    if (drawing) {
      draw(null);
    } else {
      setMove(null);
    }
  };

  const settle = async (device: FloorDevice, at: Position) => {
    const room = floor && roomAt(floor, at);
    if (!floor || !room) {
      onMessage({
        kind: "alert",
        text: "Hier ist kein Raum eingezeichnet. Ein Gerät steht immer in einem Raum oder Flur.",
      });
      return;
    }
    if (device.source === "infrastruktur" && room.id !== device.room_id) {
      let cables: number;
      try {
        cables = (await fetchLeaving(device, room.id)).cables;
      } catch (problem) {
        onMessage({
          kind: "alert",
          text: errorText(problem, "Der Platz des Geräts ließ sich nicht speichern."),
        });
        return;
      }
      if (cables > 0) {
        ask(
          {
            title: `${device.name} in einen anderen Raum stellen?`,
            text: `Neuer Raum: ${roomName(floor, room.id)}. ${cableText(cables)} dabei gelöst, denn von dort reichen sie nicht mehr.`,
            action: "Umstellen und lösen",
            danger: true,
          },
          () => store(device, room.id, at, cables),
        );
        return;
      }
    }
    await store(device, room.id, at);
  };

  const onPoint = (at: Position) => {
    if (moving) {
      setMove({ ...moving, at });
    } else if (chosen) {
      void settle(chosen, at);
    } else if (drawing) {
      onMessage({ kind: "status", text: "Wähl zuerst ein Gerät aus der Liste." });
    }
  };

  const visible = devices.filter(
    (device) => device.x !== null && (shown || drawing || device === selected),
  );
  const pins = floor && hasPlan && (
    <DevicePins
      floor={floor}
      devices={visible}
      selected={selected && keyOf(selected)}
      moving={moving?.at ?? null}
      catching={drawing || moving !== null}
      onSelect={(device) => go(device === selected ? "" : `?${DEVICE_PARAM}=${keyOf(device)}`)}
      onPoint={onPoint}
    />
  );

  const begin = (device: FloorDevice | null) => {
    onMessage(null);
    draw(device);
  };
  const tools = hasPlan && !drawing && !moving && devices.some((entry) => entry.can_edit) && (
    <button type="button" className="button button-secondary" onClick={() => begin(null)}>
      Geräte setzen{open.length > 0 && ` (${open.length})`}
    </button>
  );

  const side =
    blocked || !floor ? null : drawing ? (
      <SetDevices
        key={floor.id}
        floor={floor}
        open={open}
        chosen={chosen}
        busy={busy}
        onChoose={draw}
        onInside={(device) => {
          const at = insideOf(floor, device.room_id);
          if (at) {
            void settle(device, at);
          }
        }}
        onDone={() => go()}
      />
    ) : selected && moving ? (
      <MoveDevice
        device={selected}
        floor={floor}
        at={moving.at}
        busy={busy}
        onPoint={onPoint}
        onSave={() => void settle(selected, moving.at)}
        onCancel={() => setMove(null)}
      />
    ) : selected ? (
      <DevicePanel
        key={keyOf(selected)}
        device={selected}
        floor={floor}
        busy={busy}
        onBack={() => go()}
        onSet={() => begin(selected)}
        onMove={() => {
          onMessage(null);
          setMove({ key: keyOf(selected), at: { x: selected.x ?? 50, y: selected.y ?? 50 } });
        }}
        onRemove={() => void store(selected, selected.room_id, null)}
      />
    ) : null;

  return {
    pins,
    tools,
    side,
    dialog,
    drawn: devices.some((device) => device.x !== null),
    inRoom: (roomId: number) => (
      <RoomDevices
        devices={devices.filter((device) => device.room_id === roomId)}
        hasPlan={hasPlan}
        onOpen={(device) => go(`?${DEVICE_PARAM}=${keyOf(device)}`)}
      />
    ),
    legend: visible.length > 0 && (
      <span className="plan-kind">
        <DeviceKey /> Gerät im Raum
      </span>
    ),
    failure: failed && (
      <p className="small" role="alert">
        Die Geräte in den Räumen konnten nicht geladen werden.
      </p>
    ),
    /** Setzen oder Verschieben läuft: Der Grundriss nimmt nur die Stelle entgegen */
    active: drawing || moving !== null,
  };
}

const cableText = (count: number) => (count === 1 ? "1 Kabel wird" : `${count} Kabel werden`);
