import { useEffect, useRef, useState, type ReactNode } from "react";
import { errorText } from "../../api";
import type { FeedbackMessage } from "../../components/Feedback";
import { InfoTip } from "../../components/InfoTip";
import { navigate, useSearchParam } from "../../router";
import { replaceParams } from "../monitoring/fortigate/params";
import { proposedArea } from "../network/ownArea";
import {
  accessPointPath,
  createAccessPoint,
  deleteAccessPoint,
  fetchAccessPoints,
  moveAccessPoint,
  roomAt,
  swapDevice,
  type AccessPoint,
  type AccessPointDetail,
  type AccessPoints,
  type NewDevice,
  type Position,
} from "../racks/accessPoints";
import { AccessPointForm, nameFrom, SwapForm } from "./AccessPointForms";
import { AccessPointList, AccessPointPanel, MovePanel } from "./AccessPointPanel";
import { AccessPointLegend, AccessPointPins } from "./AccessPointPins";
import { locationPath, type Floor, type FloorHit, type Locations } from "./api";
import { DRAW_ANY, DRAW_PARAM, DrawBox, DrawPanel, hasOpen } from "./DrawAccessPoints";

type Open =
  | { kind: "neu"; position: Position | null }
  | { kind: "bearbeiten"; detail: AccessPointDetail; toPort: boolean }
  | { kind: "tauschen"; place: AccessPoint };

const CENTER: Position = { x: 50, y: 50 };
const AREA_KEY = "werkbank-access-point-bereich";

/** Zuletzt gewählter Bereich, damit man ihn nicht auf jeder Etage neu wählt */
function readArea(): string {
  try {
    return window.localStorage.getItem(AREA_KEY) ?? "";
  } catch {
    return "";
  }
}

function saveArea(area: string) {
  try {
    window.localStorage.setItem(AREA_KEY, area);
  } catch {
    // ohne Speicher eben nicht gemerkt
  }
}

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

const sitesOf = (tree: Locations) =>
  tree.cities.flatMap((city) => city.sites.map((site) => site.id));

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
  roomOpen = false,
  onMessage,
}: {
  floor: Floor | null;
  /** Mit „Standorte“ allein sind Access Points nicht zu sehen */
  allowed: boolean;
  /** „Access Points zeigen“ */
  shown: boolean;
  stock: boolean;
  wires: boolean;
  /** Neben dem Grundriss steht ein Raum, dort fehlt der Hinweis auf neue Geräte */
  roomOpen?: boolean;
  onMessage: (message: FeedbackMessage | null) => void;
}) {
  const [data, setData] = useState<AccessPoints | null>(null);
  const [failed, setFailed] = useState(false);
  const [round, setRound] = useState(0);
  // Setzen gilt für eine Etage; beim Wechsel der Etage ist es von selbst vorbei
  const [setting, setSetting] = useState<number | null>(null);
  // Beim Einzeichnen auf dieser Etage gewähltes Gerät; ohne Angabe das aus der Adresse
  const [picked, setPicked] = useState<{ floorId: number; id: number | null } | null>(null);
  const [area, setArea] = useState(readArea);
  const [areaMissing, setAreaMissing] = useState(false);
  const [move, setMove] = useState<{ id: number; at: Position } | null>(null);
  const [open, setOpen] = useState<Open | null>(null);
  const [busy, setBusy] = useState(false);
  const saving = useRef(false);
  const wanted = Number(useSearchParam("ap")) || null;
  const drawParam = useSearchParam(DRAW_PARAM);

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
  const drawing = Boolean(drawParam && data?.can_create && floor && !selected);
  const placing = setting !== null && setting === floor?.id;
  const chosenId = picked && picked.floorId === floor?.id ? picked.id : Number(drawParam);
  const chosen = (drawing && data?.new_devices.find((device) => device.id === chosenId)) || null;
  const ownAreas = data?.own_areas ?? [];
  const areaId =
    ownAreas.length > 1 && ownAreas.some((entry) => String(entry.id) === area)
      ? area
      : proposedArea(ownAreas);
  const moving = move && move.id === selected?.id ? move : null;
  const hasPlan = Boolean(floor?.plan);

  const changed = (text: string) => {
    setOpen(null);
    setMove(null);
    setRound((current) => current + 1);
    onMessage({ kind: "status", text });
  };
  const pick = (id: number | null) => floor && setPicked({ floorId: floor.id, id });
  const back = () => floor && navigate(locationPath(floor.id));
  /** Von Hand oder ohne Gerät: Stelle antippen, dann das Fenster */
  const begin = () => {
    if (!floor) {
      return;
    }
    onMessage(null);
    setMove(null);
    if (selected) {
      back();
    } else if (drawParam) {
      stopDrawing();
    }
    if (hasPlan) {
      setSetting(floor.id);
    } else {
      setOpen({ kind: "neu", position: null });
    }
  };
  const startDrawing = () => {
    onMessage(null);
    setSetting(null);
    setMove(null);
    pick(null);
    if (floor) {
      navigate(`${locationPath(floor.id)}?${DRAW_PARAM}=${DRAW_ANY}`);
    }
  };
  const stopDrawing = () => {
    setPicked(null);
    setAreaMissing(false);
    replaceParams({ [DRAW_PARAM]: "" });
  };
  const fail = (problem: unknown, text: string) => {
    onMessage({ kind: "alert", text: errorText(problem, text) });
    // Vielleicht hat es inzwischen jemand anders eingezeichnet
    setRound((current) => current + 1);
  };
  /** Erst nach dem Neuladen geht es weiter: Sonst wäre der nächste freie Name noch der alte */
  const reload = () => fetchAccessPoints().then(setData, () => setFailed(true));
  const run = (step: () => Promise<void>) => {
    if (saving.current) {
      return;
    }
    saving.current = true;
    setBusy(true);
    void step().finally(() => {
      saving.current = false;
      setBusy(false);
    });
  };
  const undo = (id: number, name: string, device: NewDevice) =>
    run(async () => {
      try {
        await deleteAccessPoint(id);
      } catch (problem) {
        fail(problem, "Das ließ sich nicht zurücknehmen.");
        return;
      }
      await reload();
      pick(device.id);
      onMessage({ kind: "status", text: `${name} ist wieder ohne Platz.` });
    });
  const draw = (at: Position | null) => {
    if (!floor || !data) {
      return;
    }
    if (!chosen) {
      onMessage({ kind: "status", text: "Wähl zuerst einen Access Point aus der Liste." });
      return;
    }
    if (!areaId && data.areas.length > 0) {
      setAreaMissing(true);
      onMessage({ kind: "alert", text: "Wähl zuerst den Bereich." });
      document.getElementById("ap-einzeichnen-bereich")?.focus();
      return;
    }
    const name = nameFrom(chosen, data);
    const room = at && roomAt(floor, at);
    const where = [
      room ? `Raum ${room.name}` : at && "außerhalb der Räume",
      floor.site,
      floor.name,
    ].filter(Boolean);
    run(async () => {
      let saved: { id: number };
      try {
        saved = await createAccessPoint({
          name,
          area_id: areaId ? Number(areaId) : null,
          port_id: null,
          needs_poe: true,
          note: null,
          floor_id: floor.id,
          position: at,
          device: { source: "fortigate", device_id: chosen.id },
        });
      } catch (problem) {
        fail(problem, "Der Access Point ließ sich nicht speichern.");
        return;
      }
      await reload();
      pick(null);
      onMessage({
        kind: "status",
        text: `${name} ist eingezeichnet: ${where.join(", ")}.`,
        action: { label: "Rückgängig", onClick: () => undo(saved.id, name, chosen) },
      });
    });
  };
  const onPoint = (at: Position) => {
    if (moving) {
      setMove({ ...moving, at });
    } else if (drawing) {
      draw(at);
    } else if (placing) {
      setOpen({ kind: "neu", position: at });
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
      () => {
        pick(null);
        changed(`${device.serial} hängt jetzt bei ${place.name}.`);
      },
      (problem: unknown) =>
        onMessage({
          kind: "alert",
          text: errorText(problem, "Der Tausch ließ sich nicht speichern."),
        }),
    );

  const pinned = points
    .filter((entry) => hasPlan && (entry.x !== null || entry.id === moving?.id))
    .filter((entry) => shown || placing || drawing || entry.id === selected?.id);

  const pins = floor && hasPlan && (
    <AccessPointPins
      floor={floor}
      points={pinned}
      selectedId={selected?.id ?? null}
      moving={moving?.at ?? null}
      catching={placing || drawing || moving !== null}
      onSelect={(point) =>
        navigate(point.id === selected?.id ? locationPath(floor.id) : accessPointPath(point))
      }
      onPoint={onPoint}
    />
  );

  const fresh = (data?.new_devices.length ?? 0) > 0;
  // Den Knopf zum Einzeichnen hat sonst der Hinweis neben dem Grundriss
  const boxShown =
    data !== null && floor && hasOpen(data, [floor.site_id]) && !selected && !roomOpen;
  const tools: ReactNode = data?.can_create &&
    floor &&
    !moving &&
    !drawing &&
    (placing || !boxShown) && (
      <div className="ap-tools">
        {placing ? (
          <>
            <p role="status">
              Tipp auf die Stelle, an der der Access Point hängt, auch außerhalb der Räume.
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
              aria-haspopup={hasPlan || fresh ? undefined : "dialog"}
              onClick={fresh ? startDrawing : begin}
            >
              {fresh
                ? "Access Points einzeichnen"
                : hasPlan
                  ? "Access Point setzen"
                  : "Access Point eintragen"}
            </button>
            <InfoTip term="racks.ap-platz" />
          </>
        )}
      </div>
    );

  const side = !selected ? (
    drawing &&
    data &&
    floor && (
      <DrawPanel
        key={floor.id}
        data={data}
        floor={floor}
        chosen={chosen}
        area={areaId}
        areaMissing={areaMissing}
        busy={busy}
        onChoose={pick}
        onArea={(value) => {
          setArea(value);
          saveArea(value);
        }}
        onPlace={() => draw(hasPlan ? CENTER : null)}
        onTake={(device, place) => void take(device, place)}
        onOther={begin}
        onAssigned={changed}
        onDone={stopDrawing}
      />
    )
  ) : moving && floor ? (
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

  /** `tree`: keine Etage gewählt, dann stehen ihre Etagen zur Wahl */
  const news = (tree: Locations | null = null) =>
    data && (
      <DrawBox
        data={data}
        siteIds={tree ? sitesOf(tree) : floor ? [floor.site_id] : []}
        tree={tree}
        onStart={tree ? undefined : startDrawing}
        onAssigned={changed}
      />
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
          onCancel={() => setOpen(null)}
          onSaved={(saved, next) => {
            const added = open.kind === "neu";
            changed(`${saved.name} ist ${added ? "eingetragen" : "gespeichert"}.`);
            if (added) {
              setSetting(next ? floor.id : null);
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
    active: placing || drawing || moving !== null,
  };
}
