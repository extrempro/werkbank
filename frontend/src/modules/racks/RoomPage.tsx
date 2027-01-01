import { isTech } from "../inventory/roomKinds";
import { useEffect, useRef, useState, type CSSProperties } from "react";
import { ApiError, errorText } from "../../api";
import { BackLink } from "../../components/BackLink";
import { useConfirm } from "../../components/ConfirmDialog";
import { Feedback, type FeedbackMessage } from "../../components/Feedback";
import { Loading } from "../../components/Loading";
import { leaveMessage, usePageMessage } from "../../components/nextMessage";
import { Segmented } from "../../components/Field";
import { PHONE_QUERY, useMediaQuery } from "../../components/FilterBar";
import { Icon } from "../../components/Icon";
import { IconButton } from "../../components/IconButton";
import { InfoTip } from "../../components/InfoTip";
import { Link } from "../../components/Link";
import { MenuButton } from "../../components/MenuButton";
import { useModal } from "../../components/nav/useModal";
import { INVENTORY_LOCATIONS_PATH, RACKS_PATH } from "../../navigation";
import { navigate, setLeaveGuard, useSearchParam } from "../../router";
import { readView, saveView } from "../../views";
import { locationPath, type Floor } from "../inventory/api";
import { PlanView } from "../inventory/PlanView";
import { replaceParams } from "../monitoring/fortigate/params";
import { HistoryList } from "../network/HistoryList";
import type { Chosen } from "../network/ownArea";
import {
  deleteRack,
  devicePath,
  fetchOpenFloor,
  fetchRackHistory,
  fetchRacks,
  fetchRoom,
  FROM_LOCATIONS,
  moveDevice,
  roomPath,
  runPath,
  type Rack,
  type RacksData,
  type RoomData,
  type Side,
} from "./api";
import { CableView } from "./CableView";
import { DeviceCreateForm, type Preset } from "./DeviceCreateForm";
import { PlaceForm } from "./PlaceForm";
import { fittedIn, heText, seenFrom } from "./layout";
import { Responsible } from "../network/Responsible";
import { racks, roomLabel, roomPlace } from "./parts";
import { DragLabel, RackDrawing } from "./RackDrawing";
import { useDeviceMove } from "./deviceMove";
import { useFullScreen } from "./fullScreen";
import { SIZES, storedSize, storeSize, useRackSize, type Size } from "./rackSize";
import { deviceFromRoom, isOne, useRemoved, type Removed } from "./rackReturn";
import { NamesToggle } from "./RackLabels";
import { RackForm } from "./RackForm";
import { RoomSwitch, type Display } from "./RoomPicker";
import { RackOrderDialog } from "./RackOrderDialog";

/** Grundriss der Etage nur mit den Technikräumen; ein Raum darin führt zu seinen Racks. */
function RoomPlan({
  floorId,
  roomId,
  from,
}: {
  floorId: number;
  roomId: number;
  from?: typeof FROM_LOCATIONS;
}) {
  const [data, setData] = useState<{ floor: Floor; racks: Rack[] } | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let active = true;
    Promise.all([fetchOpenFloor(floorId), fetchRacks()]).then(
      ([floor, lists]) => active && setData({ floor, racks: lists.racks }),
      () => active && setFailed(true),
    );
    return () => {
      active = false;
    };
  }, [floorId]);
  if (!data) {
    return failed ? (
      <p className="small">Der Grundriss konnte nicht geladen werden.</p>
    ) : (
      <Loading />
    );
  }
  return (
    <PlanView
      floor={{ ...data.floor, rooms: data.floor.rooms.filter((room) => isTech(room.kind)) }}
      selectedId={roomId}
      byKind
      label={`Technikräume auf ${data.floor.name}`}
      roomText={(room) => racks(data.racks.filter((rack) => rack.room.id === room.id).length)}
      onSelect={(room) => navigate(roomPath(room.id, { from }))}
    />
  );
}

type Look = "fotos" | "schema";
const LOOK_KEY = "werkbank-rack-darstellung";
const storedLook = (): Look => (readView(LOOK_KEY) === "schema" ? "schema" : "fotos");
const storeLook = (value: Look) => saveView(LOOK_KEY, value);

/**
 * Kopf in einer Zeile, damit die Racks früh beginnen; seltene Aktionen hinter „mehr“. Der Name des
 * Raums öffnet die Auswahl der anderen Räume.
 */
function RoomHead({
  data,
  from,
  display,
  onOpen,
}: {
  data: RoomData;
  from?: typeof FROM_LOCATIONS;
  /** bleibt beim Wechsel des Raums */
  display: Display;
  onOpen: (value: string) => void;
}) {
  const { room } = data;
  const filled = data.racks.length > 0;
  const place = [room.description, roomPlace(room), filled && racks(data.racks.length)]
    .filter(Boolean)
    .join(" · ");
  return (
    <header className="rack-top">
      <BackLink
        compact
        toOrigin
        exact={from !== undefined}
        to={from ? locationPath(room.floor_id, room.id) : RACKS_PATH}
      >
        {from ? "Standorte" : "Racks"}
      </BackLink>
      <div className="rack-title" data-herkunft={`Racks in ${roomLabel(room)}`}>
        <RoomSwitch own={room} from={from} display={display} />
        <p className="page-sub" title={place}>
          {place}
        </p>
      </div>
      {data.can_create && (
        <div className="rack-top-actions">
          {filled ? (
            <>
              <button
                type="button"
                className="button button-primary with-icon"
                aria-label="Gerät anlegen"
                onClick={() => onOpen("geraet")}
              >
                <Icon name="plus" />
                <span>Gerät anlegen</span>
              </button>
              <MenuButton
                actions={[
                  { label: "Rack anlegen", icon: "plus", run: () => onOpen("neu") },
                  ...(data.can_order
                    ? [
                        {
                          label: "Racks ordnen",
                          icon: "sortieren" as const,
                          run: () => onOpen("ordnen"),
                        },
                      ]
                    : []),
                ]}
              />
            </>
          ) : (
            <button type="button" className="button button-primary" onClick={() => onOpen("neu")}>
              Rack anlegen
            </button>
          )}
        </div>
      )}
    </header>
  );
}

/** Kopf einer Rack-Karte: Name und Belegung, darunter eine Zeile mit den übrigen Angaben */
function RackHead({ rack, onEdit }: { rack: Rack; onEdit: () => void }) {
  return (
    <>
      <div className="rack-card-head">
        <h2 id={`rack-${rack.id}`} tabIndex={-1}>
          <span className="visually-hidden">Rack </span>
          {rack.name}
        </h2>
        <span className="small">
          {heText(rack.used)} von {rack.units} HE belegt
        </span>
        {rack.can_edit && (
          <IconButton
            icon="bearbeiten"
            variant="ghost"
            label={`Rack ${rack.name} bearbeiten`}
            onClick={onEdit}
          />
        )}
      </div>
      <div className="small rack-facts">
        {rack.area && <span>Bereich {rack.area.name}</span>}
        {rack.responsible && (
          <span>
            <Responsible value={rack.responsible} links small />
          </span>
        )}
        {rack.note && <span title={rack.note}>{rack.note}</span>}
      </div>
    </>
  );
}

/** Nur von einer Seite, von der das Gerät zu sehen war: Auf der anderen kann eins davor sitzen */
const freedIn = (removed: Removed | null, rack: number, seen: Side) =>
  removed &&
  removed.place.rack_id === rack &&
  removed.place.unit !== null &&
  (removed.place.side === seen || !removed.half_depth)
    ? { unit: removed.place.unit, units: removed.units }
    : null;

/** Nach dem Ausbauen: was frei wurde, was getrennt ist und wo das Gerät jetzt steht */
const removedMessage = (removed: Removed): FeedbackMessage => ({
  kind: "status",
  text: `${removed.name} ist ausgebaut. Frei ist jetzt ${removed.where}.${
    removed.lost &&
    ` ${removed.lost} ${isOne(removed.lost) ? "ist getrennt und kommt" : "sind getrennt und kommen"} beim Wiedereinbauen nicht zurück.`
  }`,
  link: { label: "Gerät öffnen", to: devicePath(removed.id) },
});

/** IT-Bestand › Racks › ein Raum: seine Racks von vorn oder hinten. */
export function RoomPage({ id }: { id: number }) {
  const [data, setData] = useState<RoomData | null>(null);
  const [lists, setLists] = useState<RacksData | null>(null);
  const [failed, setFailed] = useState<"fehlt" | "fehler" | null>(null);
  const [round, setRound] = useState(0);
  const [removed, setRemoved] = useRemoved();
  const [picked, setPicked] = useState<Side | null>(removed?.place.side ?? null);
  const [look, setLook] = useState<Look>(storedLook);
  const [size, setSize] = useState<Size>(storedSize);
  const [slot, setSlot] = useState<HTMLDivElement | null>(null);
  const [full, setFull] = useFullScreen();
  const stage = useRef<HTMLDivElement>(null);
  const fullButton = useRef<HTMLButtonElement>(null);
  const phone = useMediaQuery(PHONE_QUERY);
  const [preset, setPreset] = useState<Preset | null>(null);
  const [message, setMessage] = usePageMessage();
  const [created, setCreated] = useState<{ round: number; notice: string | null; kept?: Chosen }>({
    round: 0,
    notice: null,
  });
  const [ask, confirmDialog] = useConfirm();
  const selected = useSearchParam("auswahl");
  const device = Number(useSearchParam("geraet")) || null;
  const focusRack = Number(useSearchParam("rack")) || null;
  const asked = useSearchParam("ansicht");
  const display: Display = asked === "kabel" || asked === "3d" ? asked : "racks";
  const cables = display !== "racks";
  const others = useSearchParam("raeume");
  const port = Number(useSearchParam("anschluss")) || null;
  const from = useSearchParam("von") === FROM_LOCATIONS ? FROM_LOCATIONS : undefined;
  const view = useRef<HTMLDivElement>(null);
  // Bleibt für den ganzen Besuch, damit beim Schließen der Meldung nichts springt
  const [fromRemoval] = useState(removed !== null);
  const shownHere = useRef(false);
  useEffect(() => {
    shownHere.current = true;
    return () => {
      shownHere.current = false;
    };
  }, []);
  const reload = () => {
    // Der frei gewordene Platz kann danach belegt sein
    setRemoved(null);
    setRound((current) => current + 1);
  };
  const { drag, start } = useDeviceMove(data?.racks ?? [], view, setMessage, reload);

  useEffect(() => {
    let active = true;
    fetchRoom(id).then(
      (result) => {
        if (active) {
          setData(result);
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

  // Räume und Bereiche brauchen nur die Fenster für das Rack
  const rackForm = selected === "neu" || selected.startsWith("rack-");
  useEffect(() => {
    if (!rackForm) {
      return;
    }
    let active = true;
    fetchRacks().then(
      (result) => active && setLists(result),
      (problem: unknown) =>
        active &&
        setMessage({
          kind: "alert",
          text: errorText(problem, "Räume und Bereiche konnten nicht geladen werden."),
        }),
    );
    return () => {
      active = false;
    };
  }, [rackForm, setMessage]);

  // Aus „Im Rack zeigen“ und der Liste: hinscrollen, sobald die Racks da sind
  const loaded = data !== null;
  const shown = data?.racks.some((entry) => fittedIn(entry).some((row) => row.id === device));
  useEffect(() => {
    // In der Ansicht mit Kabeln steht das gewählte Gerät schon in der Zeichnung
    if (!loaded || cables) {
      return;
    }
    const target = device
      ? view.current?.querySelector<HTMLElement>(`[data-geraet="${device}"] a`)
      : focusRack
        ? document.getElementById(`rack-${focusRack}`)
        : null;
    // Nach dem Ausbauen zählt der frei gewordene Platz, in hohen Racks weit unter dem Namen
    const freed = device ? null : view.current?.querySelector<HTMLElement>(".rack-freed");
    target?.focus({ preventScroll: true });
    (freed ?? target)?.scrollIntoView?.({
      block: device || freed ? "center" : "start",
      inline: "center",
    });
  }, [loaded, shown, device, focusRack, cables]);

  const wanted = data?.racks.flatMap(fittedIn).find((entry) => entry.id === device);
  // Mit Kabeln bleibt die Seite beim Wählen stehen, sonst spränge die Zeichnung unter dem Zeiger um
  const side: Side = picked ?? (!cables && wanted && !seenFrom(wanted, "vorn") ? "hinten" : "vorn");
  const { unit, height, strips } = useRackSize(
    view,
    data?.racks ?? [],
    side,
    size,
    `${display}-${full}`,
  );
  useModal(stage, full, () => setFull(false), fullButton);

  const close = () => {
    setPreset(null);
    setCreated({ round: 0, notice: null });
    replaceParams({ auswahl: "" });
  };
  /** Im Raum bleiben und das Gerät an seinem Platz zeigen */
  const showDevice = (shownId: number, text: string) => {
    close();
    setPicked(null);
    replaceParams({ geraet: String(shownId), rack: "" });
    setMessage({ kind: "status", text });
  };
  const putBack = ({ id: back, name, place, where }: Removed) => {
    // „Wieder einbauen“ verschwindet mit der Meldung: Der Fokus soll nicht verloren gehen
    (document.getElementById(`rack-${place.rack_id}`) ?? document.getElementById("inhalt"))?.focus({
      preventScroll: true,
    });
    setRemoved(null);
    // Ausdrücklich „war nicht eingebaut“: Hat es inzwischen jemand eingebaut, bleibt das so
    void moveDevice(back, place, null).then(
      () => {
        // Inzwischen eine andere Seite offen? Deren Adresse bleibt, wie sie ist
        if (!shownHere.current) {
          return;
        }
        showDevice(back, `${name} sitzt wieder in ${where}.`);
        reload();
      },
      (problem: unknown) => {
        const text = errorText(problem, `${name} ließ sich nicht wieder einbauen.`);
        if (!shownHere.current) {
          leaveMessage(text, "alert");
          return;
        }
        setMessage({ kind: "alert", text });
        reload();
      },
    );
  };
  const feedback = (
    <Feedback
      message={
        message ??
        (removed && {
          ...removedMessage(removed),
          action: { label: "Wieder einbauen", onClick: () => putBack(removed) },
        })
      }
      onClose={() => {
        setMessage(null);
        setRemoved(null);
      }}
    />
  );

  if (failed || !data) {
    return (
      <div className="page">
        {from ? (
          <BackLink to={INVENTORY_LOCATIONS_PATH}>Standorte</BackLink>
        ) : (
          <BackLink to={RACKS_PATH}>Racks</BackLink>
        )}
        {failed ? (
          <p role="alert" className="panel panel-empty">
            {failed === "fehlt"
              ? "Diesen Raum gibt es nicht mehr, oder er ist kein Technikraum."
              : "Der Raum konnte nicht geladen werden."}
          </p>
        ) : (
          <Loading page />
        )}
        {failed && feedback}
      </div>
    );
  }

  const { room } = data;
  const hasPhotos = data.racks.some((entry) =>
    entry.devices.some((row) => row.photos.vorn ?? row.photos.hinten),
  );
  const open = (value: string) => replaceParams({ auswahl: value });
  const deviceCreated = (saved: number, name: string, next: boolean) => {
    reload();
    if (next) {
      setCreated({ round: created.round + 1, notice: `${name} ist angelegt.` });
      return;
    }
    showDevice(saved, `${name} ist angelegt.`);
  };
  const edited =
    data.racks.find((entry) => `rack-${entry.rack.id}` === selected && entry.rack.can_edit)?.rack ??
    null;
  const remove = (rack: Rack) =>
    ask(
      {
        title: `Rack ${rack.name} löschen?`,
        text: "Das Rack wird samt Verlauf aus der Werkbank entfernt.",
        action: "Löschen",
        danger: true,
      },
      () =>
        deleteRack(rack.id).then(
          () => {
            setLeaveGuard(null);
            close();
            setMessage({ kind: "status", text: `Rack ${rack.name} ist gelöscht.` });
            reload();
          },
          (problem: unknown) =>
            setMessage({
              kind: "alert",
              text: errorText(problem, "Das Rack ließ sich nicht löschen."),
            }),
        ),
    );

  return (
    <div className="page page-wide rack-room" data-ausgebaut={fromRemoval || undefined}>
      <RoomHead data={data} from={from} display={display} onOpen={open} />
      {data.racks.length === 0 ? (
        <p className="panel panel-empty">In diesem Raum steht noch kein Rack.</p>
      ) : (
        <div
          ref={stage}
          className="rack-stage"
          data-voll={full || undefined}
          role={full ? "dialog" : undefined}
          aria-modal={full || undefined}
          aria-label={full ? `Racks in ${roomLabel(room)}` : undefined}
        >
          <div className="rack-bar">
            <Segmented<Display>
              compact
              label="Darstellung"
              value={display}
              options={[
                { value: "racks", label: "Racks" },
                { value: "kabel", label: "Kabel" },
                { value: "3d", label: "3D" },
              ]}
              onChange={(value) => {
                setFull(false);
                replaceParams(
                  value === "racks" ? { ansicht: "", anschluss: "" } : { ansicht: value },
                );
              }}
            />
            {/* Was zur Darstellung gehört; „Vorn“ und „Hinten“ behalten so immer ihren Platz */}
            <div ref={setSlot} className="rack-bar-slot">
              {!cables && (
                <>
                  <NamesToggle />
                  {hasPhotos && (
                    <button
                      type="button"
                      className="chip chip-filter"
                      aria-pressed={look === "fotos"}
                      onClick={() => {
                        const next = look === "fotos" ? "schema" : "fotos";
                        setLook(next);
                        storeLook(next);
                      }}
                    >
                      Fotos
                    </button>
                  )}
                  <select
                    className="field-control rack-size"
                    aria-label="Größe der Racks"
                    value={size}
                    onChange={(event) => {
                      const next = event.target.value as Size;
                      setSize(next);
                      storeSize(next);
                    }}
                  >
                    {Object.entries(SIZES).map(([value, label]) => (
                      <option key={value} value={value}>
                        Größe: {label}
                      </option>
                    ))}
                  </select>
                  <button
                    ref={fullButton}
                    type="button"
                    className="chip chip-filter rack-full"
                    aria-pressed={full}
                    onClick={() => setFull(!full)}
                  >
                    Vollbild
                  </button>
                  <InfoTip term="racks.raumansicht" />
                </>
              )}
            </div>
            {display !== "3d" && (
              <Segmented<Side>
                compact
                label="Ansicht"
                value={side}
                options={[
                  { value: "vorn", label: "Vorn" },
                  { value: "hinten", label: "Hinten" },
                ]}
                onChange={setPicked}
              />
            )}
          </div>
          {cables ? (
            <CableView
              key={id}
              slot={slot}
              data={data}
              side={side}
              solid={display === "3d"}
              others={others}
              choice={{ device, port }}
              round={round}
              from={from}
              onChoose={(choice) =>
                replaceParams({
                  geraet: choice.device ? String(choice.device) : "",
                  anschluss: choice.port ? String(choice.port) : "",
                  rack: "",
                })
              }
              onRooms={(rooms) => replaceParams({ raeume: rooms.join(",") })}
              onFlat={() => replaceParams({ ansicht: "kabel" })}
              onChanged={(text) => {
                setMessage({ kind: "status", text });
                reload();
              }}
            />
          ) : (
            <div
              ref={view}
              className="rack-row"
              data-groesse={size}
              style={
                {
                  "--rack-he": `${unit}px`,
                  "--rack-raum": `${height}px`,
                  "--rack-leisten": strips,
                  "--rack-zahl": data.racks.length,
                } as CSSProperties
              }
              // Rollt in sich, darum auch mit der Tastatur erreichbar (WCAG 2.1.1)
              {...(size === "kompakt" || phone
                ? {}
                : { tabIndex: 0, role: "region", "aria-label": "Racks nebeneinander" })}
            >
              {data.racks.map((entry) => {
                const { rack } = entry;
                return (
                  <section
                    key={rack.id}
                    className="panel rack-card"
                    aria-labelledby={`rack-${rack.id}`}
                  >
                    <RackHead rack={rack} onEdit={() => open(`rack-${rack.id}`)} />
                    <RackDrawing
                      view={entry}
                      side={side}
                      highlighted={device}
                      photos={look === "fotos"}
                      freed={freedIn(removed, rack.id, side)}
                      linkTo={(entry) => deviceFromRoom(entry, { from })}
                      drag={drag}
                      onGrab={(event, moved) => start(event, moved, rack.id)}
                      onFree={
                        data.can_create
                          ? (unit) => {
                              setPreset({ rack: rack.id, unit, side });
                              open("geraet");
                            }
                          : undefined
                      }
                    />
                  </section>
                );
              })}
            </div>
          )}
        </div>
      )}
      {data.loose.length > 0 && (
        <section className="panel rack-section" aria-labelledby="raum-ohne-rack">
          <h2 id="raum-ohne-rack">
            Ohne Rack in diesem Raum <InfoTip term="racks.ohneRack" />
          </h2>
          <ul className="rack-room-list">
            {data.loose.map((entry) => (
              <li key={entry.id}>
                <Link to={devicePath(entry.id)}>{entry.name}</Link>
                <span className="small">
                  {[entry.kind_text, entry.model, entry.spot].filter(Boolean).join(", ")}
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}
      {data.runs.length > 0 && (
        <section className="panel rack-section" aria-labelledby="raum-leitungen">
          <h2 id="raum-leitungen">Feste Leitungen ab hier</h2>
          <ul className="rack-room-list">
            {data.runs.map((run) => {
              const far = run.a.room?.id === id ? run.b : run.a;
              return (
                <li key={run.id}>
                  <Link to={runPath(run.id)}>{run.name}</Link>
                  <span className="small">
                    nach {far.room ? roomLabel(far.room) : "unbekannt"} ({far.device}),{" "}
                    {run.kind_text}, {run.used} von {run.count} belegt
                  </span>
                </li>
              );
            })}
          </ul>
        </section>
      )}
      {data.has_plan && (
        <details className="panel net-map">
          <summary>Raum im Grundriss</summary>
          <RoomPlan key={room.floor_id} floorId={room.floor_id} roomId={room.id} from={from} />
        </details>
      )}
      {edited && (
        <HistoryList
          key={`${edited.id}-${round}`}
          id="rack-verlauf"
          load={() => fetchRackHistory(edited.id)}
        />
      )}
      {data.can_order && selected === "ordnen" && (
        <RackOrderDialog
          room={id}
          racks={data.racks.map((entry) => entry.rack)}
          onFailed={reload}
          onCancel={close}
          onSaved={() => {
            close();
            setMessage({ kind: "status", text: "Die Reihenfolge der Racks ist gespeichert." });
            reload();
          }}
        />
      )}
      {lists && data.can_create && selected === "neu" && (
        <RackForm
          key={created.round}
          rack={null}
          rooms={lists.rooms}
          rights={lists}
          room={id}
          notice={created.notice}
          kept={created.kept}
          onCancel={close}
          onSaved={(saved, next, kept) => {
            const done = `Rack ${saved.name} ist angelegt.`;
            if (next) {
              setCreated({ round: created.round + 1, notice: done, kept });
            } else {
              close();
              setMessage({ kind: "status", text: done });
            }
            reload();
          }}
        />
      )}
      {lists && edited && (
        <RackForm
          key={`bearbeiten-${edited.id}`}
          rack={edited}
          rooms={lists.rooms}
          rights={lists}
          onCancel={close}
          onDelete={() => remove(edited)}
          onSaved={(saved) => {
            close();
            setMessage({ kind: "status", text: `Rack ${saved.name} ist gespeichert.` });
            if (saved.room === id) {
              reload();
            } else {
              navigate(roomPath(saved.room, { rack: saved.id, from }));
            }
          }}
        />
      )}
      {data.can_create && selected === "geraet" && preset && (
        <PlaceForm
          preset={preset}
          onChanged={reload}
          onDone={(shownId, text) => {
            showDevice(shownId, text);
            reload();
          }}
          onCancel={close}
        />
      )}
      {data.can_create && selected === "geraet" && !preset && (
        <DeviceCreateForm
          key={`geraet-${created.round}`}
          preset={data.racks[0] ? { rack: data.racks[0].rack.id, side } : null}
          notice={created.notice}
          onCancel={close}
          onSaved={deviceCreated}
        />
      )}
      {drag && <DragLabel drag={drag} racks={data.racks} />}
      {confirmDialog}
      {feedback}
    </div>
  );
}
