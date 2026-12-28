import { useEffect, useRef, useState } from "react";
import { ApiError, errorText } from "../../api";
import { BackLink } from "../../components/BackLink";
import { useConfirm } from "../../components/ConfirmDialog";
import { Feedback } from "../../components/Feedback";
import { usePageMessage } from "../../components/nextMessage";
import { Segmented } from "../../components/Field";
import { InfoTip } from "../../components/InfoTip";
import { Link } from "../../components/Link";
import { INVENTORY_LOCATIONS_PATH, RACKS_PATH } from "../../navigation";
import { navigate, setLeaveGuard, useSearchParam } from "../../router";
import { locationPath, type Floor } from "../inventory/api";
import { PlanView } from "../inventory/PlanView";
import { replaceParams } from "../monitoring/fortigate/params";
import { HistoryList } from "../network/HistoryList";
import {
  deleteRack,
  fetchOpenFloor,
  fetchRackHistory,
  fetchRacks,
  fetchRoom,
  FROM_LOCATIONS,
  ROOM_KINDS,
  roomPath,
  runPath,
  type Rack,
  type RacksData,
  type RoomData,
  type Side,
} from "./api";
import { CableView } from "./CableView";
import { DeviceCreateForm, type Preset } from "./DeviceCreateForm";
import { heText, visibleFrom } from "./layout";
import { Responsible } from "../network/Responsible";
import { racks, roomLabel, roomPlace } from "./parts";
import { DragLabel, RackDrawing } from "./RackDrawing";
import { useDeviceMove } from "./deviceMove";
import { RackForm } from "./RackForm";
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
      <p className="small">Wird geladen …</p>
    );
  }
  return (
    <PlanView
      floor={{ ...data.floor, rooms: data.floor.rooms.filter((room) => room.kind) }}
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
const storedLook = (): Look => {
  try {
    return window.localStorage.getItem(LOOK_KEY) === "schema" ? "schema" : "fotos";
  } catch {
    return "fotos";
  }
};

/** IT-Bestand › Racks › ein Raum: seine Racks von vorn oder hinten. */
export function RoomPage({ id }: { id: number }) {
  const [data, setData] = useState<RoomData | null>(null);
  const [lists, setLists] = useState<RacksData | null>(null);
  const [failed, setFailed] = useState<"fehlt" | "fehler" | null>(null);
  const [round, setRound] = useState(0);
  const [picked, setPicked] = useState<Side | null>(null);
  const [look, setLook] = useState<Look>(storedLook);
  const [preset, setPreset] = useState<Preset | null>(null);
  const [message, setMessage] = usePageMessage();
  const [created, setCreated] = useState<{ round: number; notice: string | null }>({
    round: 0,
    notice: null,
  });
  const [ask, confirmDialog] = useConfirm();
  const selected = useSearchParam("auswahl");
  const device = Number(useSearchParam("geraet")) || null;
  const focusRack = Number(useSearchParam("rack")) || null;
  const asked = useSearchParam("ansicht");
  const display = asked === "kabel" || asked === "3d" ? asked : "racks";
  const cables = display !== "racks";
  const others = useSearchParam("raeume");
  const port = Number(useSearchParam("anschluss")) || null;
  const from = useSearchParam("von") === FROM_LOCATIONS ? FROM_LOCATIONS : undefined;
  const view = useRef<HTMLDivElement>(null);
  const { drag, start } = useDeviceMove(data?.racks ?? [], view, setMessage, () =>
    setRound((current) => current + 1),
  );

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
  const shown = data?.racks.some((entry) => entry.devices.some((row) => row.id === device));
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
    target?.focus({ preventScroll: true });
    target?.scrollIntoView?.({ block: device ? "center" : "start", inline: "center" });
  }, [loaded, shown, device, focusRack, cables]);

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
          <p role="status">Wird geladen …</p>
        )}
      </div>
    );
  }

  const { room } = data;
  const wanted = data.racks.flatMap((entry) => entry.devices).find((entry) => entry.id === device);
  // Mit Kabeln bleibt die Seite beim Wählen stehen, sonst spränge die Zeichnung unter dem Zeiger um
  const side: Side =
    picked ?? (!cables && wanted && !visibleFrom(wanted, "vorn") ? "hinten" : "vorn");
  const hasPhotos = data.racks.some((entry) =>
    entry.devices.some((row) => row.photos.vorn ?? row.photos.hinten),
  );
  const reload = () => setRound((current) => current + 1);
  const open = (value: string) => replaceParams({ auswahl: value });
  const close = () => {
    setPreset(null);
    setCreated({ round: 0, notice: null });
    replaceParams({ auswahl: "" });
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
    <div className="page page-wide">
      {from ? (
        <BackLink to={locationPath(room.floor_id, room.id)}>Standorte</BackLink>
      ) : (
        <BackLink to={RACKS_PATH}>Racks</BackLink>
      )}
      <header className="page-head project-head">
        <div>
          <p className="module-label">IT-Bestand · {ROOM_KINDS[room.kind]}</p>
          <h1>{room.name}</h1>
          <p className="page-sub">
            {[room.description, roomPlace(room)].filter(Boolean).join(" · ")}
          </p>
        </div>
        {data.can_create && (
          <div className="actions">
            <button type="button" className="button button-secondary" onClick={() => open("neu")}>
              Rack anlegen
            </button>
            {data.can_order && (
              <button
                type="button"
                className="button button-secondary"
                onClick={() => open("ordnen")}
              >
                Racks ordnen
              </button>
            )}
            {data.racks.length > 0 && (
              <button
                type="button"
                className="button button-primary"
                onClick={() => open("geraet")}
              >
                Gerät anlegen
              </button>
            )}
          </div>
        )}
      </header>
      {data.racks.length === 0 ? (
        <p className="panel panel-empty">In diesem Raum steht noch kein Rack.</p>
      ) : (
        <>
          <div className="rack-tools">
            <Segmented<"racks" | "kabel" | "3d">
              label="Darstellung"
              value={display}
              options={[
                { value: "racks", label: "Racks" },
                { value: "kabel", label: "Kabel" },
                { value: "3d", label: "3D" },
              ]}
              onChange={(value) =>
                replaceParams(
                  value === "racks" ? { ansicht: "", anschluss: "" } : { ansicht: value },
                )
              }
            />
            {display !== "3d" && (
              <Segmented<Side>
                label="Ansicht"
                info={<InfoTip term="racks.he" />}
                value={side}
                options={[
                  { value: "vorn", label: "von vorn" },
                  { value: "hinten", label: "von hinten" },
                ]}
                onChange={setPicked}
              />
            )}
            {hasPhotos && !cables && (
              <Segmented<Look>
                label="Geräte"
                value={look}
                options={[
                  { value: "fotos", label: "mit Fotos" },
                  { value: "schema", label: "nur Schema" },
                ]}
                onChange={(value) => {
                  setLook(value);
                  try {
                    window.localStorage.setItem(LOOK_KEY, value);
                  } catch {
                    // Ohne Speicher gilt die Wahl bis zum Verlassen der Seite
                  }
                }}
              />
            )}
            {!cables && data.racks.some((entry) => entry.devices.some((row) => row.can_edit)) && (
              <p className="small">
                Zum Umsetzen ein Gerät ziehen, auch in ein anderes Rack hier im Raum.
              </p>
            )}
          </div>
          {cables ? (
            <CableView
              key={id}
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
            <div ref={view} className="rack-row">
              {data.racks.map((entry) => {
                const { rack } = entry;
                return (
                  <section
                    key={rack.id}
                    className="panel rack-card"
                    aria-labelledby={`rack-${rack.id}`}
                  >
                    <div className="rack-head">
                      <h2 id={`rack-${rack.id}`} tabIndex={-1}>
                        Rack {rack.name}
                      </h2>
                      {rack.can_edit && (
                        <button
                          type="button"
                          className="button button-ghost button-dense"
                          aria-label={`Rack ${rack.name} bearbeiten`}
                          onClick={() => open(`rack-${rack.id}`)}
                        >
                          Bearbeiten
                        </button>
                      )}
                    </div>
                    <p className="small">
                      {heText(rack.used)} von {rack.units} HE belegt
                      {rack.area && ` · Bereich ${rack.area.name}`}
                    </p>
                    {rack.responsible && (
                      <div className="rack-owner">
                        <Responsible value={rack.responsible} links />
                      </div>
                    )}
                    {rack.note && <p className="small net-note">{rack.note}</p>}
                    <RackDrawing
                      view={entry}
                      side={side}
                      highlighted={device}
                      photos={look === "fotos"}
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
        </>
      )}
      {data.runs.length > 0 && (
        <section className="panel rack-section" aria-labelledby="raum-strecken">
          <h2 id="raum-strecken">Strecken ab hier</h2>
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
          onCancel={close}
          onSaved={(saved, next) => {
            const done = `Rack ${saved.name} ist angelegt.`;
            if (next) {
              setCreated({ round: created.round + 1, notice: done });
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
      {data.can_create && selected === "geraet" && (
        <DeviceCreateForm
          key={`geraet-${created.round}`}
          preset={
            preset
              ? created.round > 0
                ? { ...preset, unit: undefined }
                : preset
              : data.racks[0]
                ? { rack: data.racks[0].rack.id, side }
                : null
          }
          notice={created.notice}
          onCancel={close}
          onSaved={(saved, name, next) => {
            reload();
            if (next) {
              setCreated({ round: created.round + 1, notice: `${name} ist angelegt.` });
              return;
            }
            // Im Raum bleiben und das neue Gerät an seinem Platz zeigen
            close();
            setPicked(null);
            replaceParams({ geraet: String(saved), rack: "" });
            setMessage({ kind: "status", text: `${name} ist angelegt.` });
          }}
        />
      )}
      {drag && <DragLabel drag={drag} racks={data.racks} />}
      {confirmDialog}
      <Feedback message={message} onClose={() => setMessage(null)} />
    </div>
  );
}
