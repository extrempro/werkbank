import { useEffect, useState, type ReactNode } from "react";
import { errorText } from "../../api";
import type { FeedbackMessage } from "../../components/Feedback";
import { InfoTip } from "../../components/InfoTip";
import { navigate, useSearchParam } from "../../router";
import {
  accessPointPath,
  fetchAccessPoints,
  moveAccessPoint,
  swapDevice,
  type AccessPoint,
  type AccessPointDetail,
  type AccessPoints,
  type NewDevice,
  type Position,
} from "../racks/accessPoints";
import { AccessPointForm, SwapForm } from "./AccessPointForms";
import { AccessPointList, AccessPointPanel, MovePanel, NewDevices } from "./AccessPointPanel";
import { AccessPointLegend, AccessPointPins } from "./AccessPointPins";
import { locationPath, type Floor, type FloorHit } from "./api";

type Open =
  | { kind: "neu"; position: Position | null; device: NewDevice | null }
  | { kind: "bearbeiten"; detail: AccessPointDetail; toPort: boolean }
  | { kind: "tauschen"; place: AccessPoint };

const CENTER: Position = { x: 50, y: 50 };

/** Treffer der Suche im Standortbaum */
export function accessPointHits(places: AccessPoint[], query: string): FloorHit[] {
  const needle = query.trim().toLocaleLowerCase("de");
  return !needle
    ? []
    : places
        .filter((place) =>
          [place.name, place.device?.serial ?? "", place.device?.model ?? ""].some((value) =>
            value.toLocaleLowerCase("de").includes(needle),
          ),
        )
        .slice(0, 6)
        .map((place) => ({
          kind: "Access Point",
          name: place.name,
          path: [place.room && `Raum ${place.room.name}`, place.site, place.floor]
            .filter(Boolean)
            .join(", "),
          href: accessPointPath(place),
        }));
}

/**
 * Access Points auf der Seite „Standorte“: lädt die Plätze und führt durch Setzen, Verschieben,
 * Bearbeiten und Tauschen. Die Seite setzt die Teile an ihre Stelle neben und auf den Grundriss.
 */
export function useFloorPoints({
  floor,
  allowed,
  shown,
  stock,
  wires,
  onMessage,
}: {
  floor: Floor | null;
  /** Mit „Standorte“ allein sind Access Points nicht zu sehen */
  allowed: boolean;
  /** „Access Points zeigen“ */
  shown: boolean;
  stock: boolean;
  wires: boolean;
  onMessage: (message: FeedbackMessage | null) => void;
}) {
  const [data, setData] = useState<AccessPoints | null>(null);
  const [failed, setFailed] = useState(false);
  const [round, setRound] = useState(0);
  // Setzen gilt für eine Etage; beim Wechsel der Etage ist es von selbst vorbei
  const [setting, setSetting] = useState<{ floorId: number; device: NewDevice | null } | null>(
    null,
  );
  const [move, setMove] = useState<{ id: number; at: Position } | null>(null);
  const [open, setOpen] = useState<Open | null>(null);
  const [busy, setBusy] = useState(false);
  const wanted = Number(useSearchParam("ap")) || null;

  useEffect(() => {
    if (!allowed) {
      return;
    }
    let active = true;
    fetchAccessPoints().then(
      (found) => {
        if (active) {
          setData(found);
          setFailed(false);
        }
      },
      () => active && setFailed(true),
    );
    return () => {
      active = false;
    };
  }, [allowed, round]);

  const points = data && floor ? data.places.filter((entry) => entry.floor_id === floor.id) : [];
  const selected = points.find((entry) => entry.id === wanted) ?? null;
  const placing = setting !== null && setting.floorId === floor?.id ? setting : null;
  const moving = move && move.id === selected?.id ? move : null;
  const hasPlan = Boolean(floor?.plan);

  const changed = (text: string) => {
    setOpen(null);
    setMove(null);
    setRound((current) => current + 1);
    onMessage({ kind: "status", text });
  };
  const back = () => floor && navigate(locationPath(floor.id));
  const begin = (device: NewDevice | null) => {
    if (!floor) {
      return;
    }
    onMessage(null);
    setMove(null);
    if (!hasPlan) {
      setOpen({ kind: "neu", position: null, device });
      return;
    }
    if (selected) {
      back();
    }
    setSetting({ floorId: floor.id, device });
  };
  const onPoint = (at: Position) => {
    if (moving) {
      setMove({ ...moving, at });
    } else if (placing) {
      setOpen({ kind: "neu", position: at, device: placing.device });
    }
  };
  const saveMove = () => {
    if (!moving || !selected) {
      return;
    }
    setBusy(true);
    moveAccessPoint(selected.id, moving.at)
      .then(
        () => changed(`Die Lage von ${selected.name} ist gespeichert.`),
        (problem: unknown) =>
          onMessage({
            kind: "alert",
            text: errorText(problem, "Die neue Lage ließ sich nicht speichern."),
          }),
      )
      .finally(() => setBusy(false));
  };
  const take = (device: NewDevice, place: AccessPoint) =>
    void swapDevice(place.id, { source: "fortigate", device_id: device.id }).then(
      () => changed(`${device.serial} hängt jetzt bei ${place.name}.`),
      (problem: unknown) =>
        onMessage({
          kind: "alert",
          text: errorText(problem, "Der Tausch ließ sich nicht speichern."),
        }),
    );

  const pinned = points
    .filter((entry) => hasPlan && (entry.x !== null || entry.id === moving?.id))
    .filter((entry) => shown || placing !== null || entry.id === selected?.id);

  const pins = floor && hasPlan && (
    <AccessPointPins
      floor={floor}
      points={pinned}
      selectedId={selected?.id ?? null}
      moving={moving?.at ?? null}
      catching={placing !== null || moving !== null}
      onSelect={(point) =>
        navigate(point.id === selected?.id ? locationPath(floor.id) : accessPointPath(point))
      }
      onPoint={onPoint}
    />
  );

  const tools: ReactNode = data?.can_create && floor && !moving && (
    <div className="ap-tools">
      {placing ? (
        <>
          <p role="status">
            {placing.device
              ? `Tipp auf die Stelle, an der ${placing.device.name || placing.device.serial} hängt.`
              : "Tipp auf die Stelle, an der der Access Point hängt, auch außerhalb der Räume."}
          </p>
          <div className="actions">
            <button
              type="button"
              className="button button-secondary"
              aria-haspopup="dialog"
              onClick={() => onPoint(CENTER)}
            >
              In die Mitte setzen
            </button>
            <button
              type="button"
              className="button button-secondary"
              onClick={() => setSetting(null)}
            >
              Setzen beenden
            </button>
          </div>
        </>
      ) : (
        <>
          <button
            type="button"
            className="button button-secondary"
            aria-haspopup={hasPlan ? undefined : "dialog"}
            onClick={() => begin(null)}
          >
            {hasPlan ? "Access Point setzen" : "Access Point eintragen"}
          </button>
          <InfoTip term="racks.ap-platz" />
        </>
      )}
    </div>
  );

  const side = !selected ? null : moving && floor ? (
    <MovePanel
      point={selected}
      floor={floor}
      at={moving.at}
      busy={busy}
      onMove={onPoint}
      onSave={saveMove}
      onCancel={() => setMove(null)}
    />
  ) : (
    data && (
      <AccessPointPanel
        key={selected.id}
        point={selected}
        data={data}
        round={round}
        wires={wires}
        hasPlan={hasPlan}
        onBack={() => void back()}
        onEdit={(detail, toPort = false) => setOpen({ kind: "bearbeiten", detail, toPort })}
        onMove={() => {
          onMessage(null);
          setSetting(null);
          setMove({
            id: selected.id,
            at: { x: selected.x ?? CENTER.x, y: selected.y ?? CENTER.y },
          });
        }}
        onSwap={() => setOpen({ kind: "tauschen", place: selected })}
        onChanged={(text, gone) => {
          if (gone) {
            back();
          }
          changed(text);
        }}
        onMessage={onMessage}
      />
    )
  );

  const news = data && (
    <NewDevices data={data} hasPlan={floor && hasPlan} onDraw={begin} onTake={take} />
  );

  const dialogs = data && open && (
    <>
      {open.kind === "tauschen" && (
        <SwapForm place={open.place} data={data} onSaved={changed} onCancel={() => setOpen(null)} />
      )}
      {open.kind !== "tauschen" && floor && (
        <AccessPointForm
          floor={floor}
          data={data}
          stock={stock}
          place={open.kind === "bearbeiten" ? open.detail : null}
          toPort={open.kind === "bearbeiten" && open.toPort}
          position={open.kind === "neu" ? open.position : null}
          device={open.kind === "neu" ? open.device : null}
          onCancel={() => setOpen(null)}
          onSaved={(saved, next) => {
            const added = open.kind === "neu";
            changed(`${saved.name} ist ${added ? "eingetragen" : "gespeichert"}.`);
            if (added) {
              setSetting(next ? { floorId: floor.id, device: null } : null);
              if (!next) {
                navigate(accessPointPath({ id: saved.id, floor_id: floor.id }));
              }
            }
          }}
        />
      )}
    </>
  );

  return {
    places: data?.places ?? [],
    points,
    selected,
    pins,
    tools,
    side,
    news,
    dialogs,
    list: <AccessPointList points={points} />,
    legend: pinned.length > 0 && <AccessPointLegend points={pinned} />,
    failure: failed && (
      <p className="small" role="alert">
        Die Access Points konnten nicht geladen werden.
      </p>
    ),
    /** Setzen oder Verschieben läuft: Der Grundriss nimmt nur die Stelle entgegen */
    active: placing !== null || moving !== null,
  };
}
