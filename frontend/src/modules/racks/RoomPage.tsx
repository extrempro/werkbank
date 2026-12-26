import { useEffect, useRef, useState } from "react";
import { ApiError, errorText } from "../../api";
import { BackLink } from "../../components/BackLink";
import { useConfirm } from "../../components/ConfirmDialog";
import { Feedback } from "../../components/Feedback";
import { usePageMessage } from "../../components/nextMessage";
import { Segmented } from "../../components/Field";
import { InfoTip } from "../../components/InfoTip";
import { Link } from "../../components/Link";
import { RACKS_PATH } from "../../navigation";
import { navigate, setLeaveGuard, useSearchParam } from "../../router";
import type { Floor } from "../inventory/api";
import { PlanView } from "../inventory/PlanView";
import { replaceParams } from "../monitoring/fortigate/params";
import { HistoryList } from "../network/HistoryList";
import {
  deleteRack,
  fetchFloor,
  fetchRackHistory,
  fetchRacks,
  fetchRoom,
  moveDevice,
  ROOM_KINDS,
  roomPath,
  runPath,
  type Mounted,
  type Rack,
  type RackFloor,
  type RacksData,
  type RoomData,
  type Side,
} from "./api";
import { DeviceCreateForm, type Preset } from "./DeviceCreateForm";
import { heText, unitText, visibleFrom } from "./layout";
import { racks, Responsible, roomLabel, roomPlace } from "./parts";
import { DragLabel, RackDrawing } from "./RackDrawing";
import { useRackDrag, type Target } from "./rackDrag";
import { RackForm } from "./RackForm";

/** Grundriss der Etage nur mit den Technikräumen; ein Raum darin führt zu seinen Racks. */
function RoomPlan({ floorId, roomId }: { floorId: number; roomId: number }) {
  const [floor, setFloor] = useState<RackFloor | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let active = true;
    fetchFloor(floorId).then(
      (result) => active && setFloor(result),
      () => active && setFailed(true),
    );
    return () => {
      active = false;
    };
  }, [floorId]);
  if (!floor) {
    return failed ? (
      <p className="small">Der Grundriss konnte nicht geladen werden.</p>
    ) : (
      <p className="small">Wird geladen …</p>
    );
  }
  const counts = new Map(floor.rooms.map((room) => [room.id, room]));
  // PlanView kennt die Etage aus „Standorte“; Personen und Arbeitsplätze fehlen hier absichtlich
  const plan: Floor = {
    id: floor.id,
    name: floor.name,
    position: 0,
    section_id: 0,
    section: floor.section,
    site_id: 0,
    site: floor.site,
    city_id: 0,
    city: "",
    plan: floor.plan,
    rooms: floor.rooms.map((room) => ({
      ...room,
      description: room.kind_text,
      hardware: 0,
      workplaces: 0,
      workplaces_free: 0,
      people: [],
    })),
    workplaces: [],
  };
  return (
    <PlanView
      floor={plan}
      selectedId={roomId}
      label={`Technikräume auf ${floor.name}`}
      roomText={(room) => racks(counts.get(room.id)?.racks ?? 0)}
      onSelect={(room) => navigate(roomPath(room.id))}
    />
  );
}

/** IT-Bestand › Racks › ein Raum: seine Racks von vorn oder hinten. */
export function RoomPage({ id }: { id: number }) {
  const [data, setData] = useState<RoomData | null>(null);
  const [lists, setLists] = useState<RacksData | null>(null);
  const [failed, setFailed] = useState<"fehlt" | "fehler" | null>(null);
  const [round, setRound] = useState(0);
  const [picked, setPicked] = useState<Side | null>(null);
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
  const view = useRef<HTMLDivElement>(null);
  const moving = useRef(false);
  const refocus = useRef<number | null>(null);

  /** Gezogenes Gerät umsetzen, danach „Rückgängig“ anbieten. Die Seite, vorn oder hinten, bleibt. */
  function move(moved: Mounted, from: Target, to: Target, undo = false) {
    if (moving.current) {
      return;
    }
    moving.current = true;
    const rack = data?.racks.find((entry) => entry.rack.id === to.rack)?.rack.name ?? "";
    const place = ({ rack: rack_id, unit }: Target) => ({ rack_id, unit, side: moved.side });
    moveDevice(moved.id, place(to), place(from))
      .then(
        () => {
          const where = `Rack ${rack}, ${unitText(to.unit, moved.units)}`;
          setMessage({
            kind: "status",
            text: `${moved.name} sitzt ${undo ? "wieder" : "jetzt"} in ${where}.`,
            action: undo
              ? undefined
              : { label: "Rückgängig", onClick: () => move(moved, to, from, true) },
          });
          // „Rückgängig“ verschwindet mit der Meldung: Der Fokus geht danach zum Gerät
          refocus.current = undo ? moved.id : null;
        },
        (problem: unknown) =>
          setMessage({
            kind: "alert",
            text: errorText(problem, `${moved.name} ließ sich nicht umsetzen.`),
          }),
      )
      .finally(() => {
        moving.current = false;
        setRound((current) => current + 1);
      });
  }
  const { drag, start } = useRackDrag(data?.racks ?? [], move);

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

  useEffect(() => {
    if (refocus.current !== null) {
      view.current
        ?.querySelector<HTMLElement>(`[data-geraet="${refocus.current}"] a`)
        ?.focus({ preventScroll: true });
      refocus.current = null;
    }
  }, [data]);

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
    if (!loaded) {
      return;
    }
    const target = device
      ? view.current?.querySelector<HTMLElement>(`[data-geraet="${device}"] a`)
      : focusRack
        ? document.getElementById(`rack-${focusRack}`)
        : null;
    target?.focus({ preventScroll: true });
    target?.scrollIntoView?.({ block: device ? "center" : "start", inline: "center" });
  }, [loaded, shown, device, focusRack]);

  if (failed || !data) {
    return (
      <div className="page">
        <BackLink to={RACKS_PATH}>Racks</BackLink>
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
  const side: Side = picked ?? (wanted && !visibleFrom(wanted, "vorn") ? "hinten" : "vorn");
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
      <BackLink to={RACKS_PATH}>Racks</BackLink>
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
            {data.racks.some((entry) => entry.devices.some((row) => row.can_edit)) && (
              <p className="small">
                Zum Umsetzen ein Gerät ziehen, auch in ein anderes Rack hier im Raum.
              </p>
            )}
          </div>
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
          <RoomPlan key={room.floor_id} floorId={room.floor_id} roomId={room.id} />
        </details>
      )}
      {edited && (
        <HistoryList
          key={`${edited.id}-${round}`}
          id="rack-verlauf"
          load={() => fetchRackHistory(edited.id)}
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
              navigate(roomPath(saved.room, { rack: saved.id }));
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
