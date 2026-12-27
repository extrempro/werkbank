import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { errorText } from "../../api";
import { FormDialog } from "../../components/FormDialog";
import { Icon } from "../../components/Icon";
import { IconButton } from "../../components/IconButton";
import { setLeaveGuard } from "../../router";
import { orderRacks, type Rack } from "./api";
import { moved, sameOrder } from "./rackOrder";

/** So weit bewegt sich der Zeiger, bis aus dem Drücken ein Ziehen wird */
const THRESHOLD = 5;

/** Kachel unter dem Zeiger */
const rackAt = (x: number, y: number) =>
  Number(document.elementFromPoint(x, y)?.closest<HTMLElement>("[data-ordnen]")?.dataset.ordnen) ||
  null;

/**
 * Kacheln ziehen: mit der Maus überall, mit Finger und Stift am Griff, sonst ließe sich die Liste
 * nicht rollen. Die übrigen Kacheln rücken schon beim Ziehen nach; Esc stellt den Stand davor her.
 */
function useTileDrag(
  ids: readonly number[],
  onOrder: (ids: number[]) => void,
  onDrop: (id: number, ids: readonly number[]) => void,
) {
  const [dragged, setDragged] = useState<number | null>(null);
  const cancel = useRef<(() => void) | null>(null);
  const latest = useRef({ onOrder, onDrop });
  useEffect(() => {
    latest.current = { onOrder, onDrop };
  });
  useEffect(() => () => cancel.current?.(), []);

  const start = (event: ReactPointerEvent<HTMLElement>, id: number) => {
    const target = event.target instanceof Element ? event.target : null;
    const allowed = event.pointerType === "mouse" || target?.closest(".rack-grip");
    if (event.button !== 0 || !event.isPrimary || !allowed || target?.closest("button")) {
      return;
    }
    cancel.current?.();
    const { pointerId, clientX, clientY } = event;
    const before = [...ids];
    let current = before;
    let active = false;

    const move = (next: PointerEvent) => {
      if (next.pointerId !== pointerId) {
        return;
      }
      if (!active) {
        if (Math.hypot(next.clientX - clientX, next.clientY - clientY) < THRESHOLD) {
          return;
        }
        active = true;
        document.body.classList.add("rack-zieht");
        setDragged(id);
      }
      const over = rackAt(next.clientX, next.clientY);
      if (over !== null && over !== id && current.includes(over)) {
        current = moved(current, id, current.indexOf(over));
        latest.current.onOrder(current);
      }
    };
    const stop = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", abort);
      window.removeEventListener("blur", abort);
      window.removeEventListener("keydown", key, true);
      document.body.classList.remove("rack-zieht");
      cancel.current = null;
      setDragged(null);
    };
    const up = (released: PointerEvent) => {
      if (released.pointerId === pointerId) {
        stop();
        if (!sameOrder(current, before)) {
          latest.current.onDrop(id, current);
        }
      }
    };
    const abort = () => {
      stop();
      latest.current.onOrder(before);
    };
    const key = (pressed: KeyboardEvent) => {
      if (pressed.key === "Escape" && active) {
        // Nur das Ziehen abbrechen, nicht den Dialog schließen
        pressed.preventDefault();
        pressed.stopPropagation();
        abort();
      }
    };
    cancel.current = stop;
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", abort);
    window.addEventListener("blur", abort);
    window.addEventListener("keydown", key, true);
  };
  return { dragged, start };
}

/** „Racks ordnen“: Platz der Racks im Raum von links nach rechts, gilt für alle. */
export function RackOrderDialog({
  room,
  racks,
  onSaved,
  onFailed,
  onCancel,
}: {
  room: number;
  racks: readonly Rack[];
  onSaved: () => void;
  /** Meist hat inzwischen jemand anderes geordnet: Die Seite lädt neu, bevor der Dialog aufgeht */
  onFailed: () => void;
  onCancel: () => void;
}) {
  // Stand beim Öffnen: Lädt die Seite dahinter neu, merkt der Server den Unterschied
  const [before] = useState(() => racks.map((rack) => rack.id));
  const [shown] = useState(() => new Map(racks.map((rack) => [rack.id, rack])));
  const [ids, setIds] = useState(before);
  const [said, setSaid] = useState("");
  const [failure, setFailure] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const list = useRef<HTMLOListElement>(null);
  const refocus = useRef<{ id: number; by: -1 | 1 } | null>(null);
  const dirty = !sameOrder(ids, before);

  const say = (id: number, order: readonly number[]) =>
    setSaid(
      `Rack ${shown.get(id)?.name} steht jetzt auf Platz ${order.indexOf(id) + 1} von ${order.length}.`,
    );
  const { dragged, start } = useTileDrag(ids, setIds, say);

  // Beim Umhängen im Dokument verliert der Knopf den Fokus; am Rand ist er gesperrt
  useEffect(() => {
    const wanted = refocus.current;
    if (wanted) {
      refocus.current = null;
      const buttons = list.current?.querySelectorAll<HTMLButtonElement>(
        `[data-ordnen="${wanted.id}"] button`,
      );
      const [left, right] = buttons ?? [];
      const [first, second] = wanted.by < 0 ? [left, right] : [right, left];
      (first?.disabled ? second : first)?.focus();
    }
  }, [ids]);

  const step = (id: number, by: -1 | 1) => {
    const next = moved(ids, id, ids.indexOf(id) + by);
    refocus.current = { id, by };
    setIds(next);
    say(id, next);
  };
  const save = () => {
    // Ohne festen Platz gilt noch der Name; auch die gezeigte Folge lässt sich so festhalten
    if (!dirty && racks.every((rack) => rack.position !== null)) {
      onCancel();
      return;
    }
    setBusy(true);
    setFailure(null);
    orderRacks(room, ids, before).then(
      () => {
        setLeaveGuard(null);
        onSaved();
      },
      (problem: unknown) => {
        setFailure(errorText(problem, "Die Reihenfolge ließ sich nicht speichern."));
        setBusy(false);
        onFailed();
      },
    );
  };

  return (
    <FormDialog
      title="Racks ordnen"
      sub="Von links nach rechts, von vorn gesehen. Die Reihenfolge gilt für alle."
      dirty={dirty}
      busy={busy}
      error={failure}
      onClose={onCancel}
      onSubmit={(event) => {
        event.preventDefault();
        save();
      }}
      actions={
        <button type="submit" className="button button-primary" disabled={busy}>
          Reihenfolge speichern
        </button>
      }
    >
      <p className="small">Zieh ein Rack an seinen Platz oder nimm die Pfeile.</p>
      <ol ref={list} className="rack-order">
        {ids.map((id, index) => {
          const rack = shown.get(id);
          return (
            rack && (
              <li
                key={id}
                data-ordnen={id}
                data-gezogen={dragged === id || undefined}
                onPointerDown={(event) => !busy && start(event, id)}
              >
                <div className="rack-order-head">
                  <span className="rack-grip" aria-hidden="true">
                    <Icon name="griff" />
                  </span>
                  <span className="rack-order-place">{index + 1}</span>
                </div>
                <span className="rack-order-name">{rack.name}</span>
                <span className="small">{rack.units} HE</span>
                <div className="row-actions">
                  <IconButton
                    icon="zurueck"
                    label={`Rack ${rack.name} nach links`}
                    disabled={busy || index === 0}
                    onClick={() => step(id, -1)}
                  />
                  <IconButton
                    icon="weiter"
                    label={`Rack ${rack.name} nach rechts`}
                    disabled={busy || index === ids.length - 1}
                    onClick={() => step(id, 1)}
                  />
                </div>
              </li>
            )
          );
        })}
      </ol>
      <p role="status" className="small rack-order-said">
        {said}
      </p>
    </FormDialog>
  );
}
