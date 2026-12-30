import { useState } from "react";
import { Field } from "../../../components/Field";
import { Icon } from "../../../components/Icon";
import { PORTS_MAX, type Plug, type Side } from "../api";
import { countOf, TextField } from "../parts";
import type { PortRow } from "../PortRows";
import { PLUGS } from "../plugs";
import { clickedAt, Handle } from "./Handle";
import { inOrder, type Hole, type HoleGroup, type Order } from "./holes";
import {
  allEntered,
  blockOf,
  enterGroups,
  fromKindKey,
  groupName,
  kindKey,
  rowName,
  targetsOf,
} from "./layout";
import type { Point } from "./pixels";

const ORDERS: [Order, string][] = [
  ["wechsel", "abwechselnd, oben zuerst"],
  ["unten", "abwechselnd, unten zuerst"],
  ["reihen", "Reihe für Reihe"],
];
const KINDS: [string, string][] = [
  ["kupfer", "Kupfer"],
  ["lwl", "LWL"],
  ...Object.keys(PLUGS).map((plug): [string, string] => [`strom:${plug}`, `Strom ${plug}`]),
  ["strom", "Strom, andere Form"],
];
const COLORS = 4;
/** So groß muss ein neuer Block mindestens sein, als Anteil des Bildes */
const FRAME_MIN = 0.01;

const place = (hole: Hole) => ({
  left: `${hole.x * 100}%`,
  top: `${hole.y * 100}%`,
  width: `${hole.w * 100}%`,
  height: `${hole.h * 100}%`,
});
const boxOf = ([a, b]: readonly [Point, Point]): Hole => ({
  x: Math.min(a[0], b[0]),
  y: Math.min(a[1], b[1]),
  w: Math.abs(a[0] - b[0]),
  h: Math.abs(a[1] - b[1]),
});

function Marks({ holes, color }: { holes: readonly Hole[]; color: number }) {
  return holes.map((hole, index) => (
    <span
      key={index}
      className="photo-port"
      data-color={color % COLORS}
      style={place(hole)}
      aria-hidden="true"
    >
      <span>{index + 1}</span>
    </span>
  ));
}

function KindSelect({
  value,
  about,
  onChange,
}: {
  value: { kind: string; plug: Plug };
  about?: string;
  onChange: (value: { kind: string; plug: Plug }) => void;
}) {
  const key = kindKey(value);
  return (
    <Field label="Art">
      {(control) => (
        <select
          {...control}
          aria-label={about && `Art von ${about}`}
          value={key}
          onChange={(event) => onChange(fromKindKey(event.target.value))}
        >
          {KINDS.map(([kind, text]) => (
            <option key={kind} value={kind}>
              {text}
            </option>
          ))}
          {/* Eigene Art aus einer Zeile, z. B. „Konsole“ */}
          {!KINDS.some(([kind]) => kind === key) && <option value={key}>{groupName(value)}</option>}
        </select>
      )}
    </Field>
  );
}

/** Einen Anschluss umnummerieren oder vom Bild nehmen */
function OnePort({
  group,
  number,
  onNumber,
  onChange,
}: {
  group: HoleGroup;
  /** ab 1 */
  number: number;
  onNumber: (number: number) => void;
  onChange: (holes: Hole[]) => void;
}) {
  const [target, setTarget] = useState("");
  const wanted = countOf(target, group.holes.length);
  const swap = () => {
    const holes = [...group.holes];
    [holes[number - 1], holes[wanted! - 1]] = [holes[wanted! - 1]!, holes[number - 1]!];
    onChange(holes);
    onNumber(wanted!);
    setTarget("");
  };
  return (
    <div className="photo-port-edit">
      <Field label="Anschluss" className="narrow">
        {(control) => (
          <select
            {...control}
            value={number}
            onChange={(event) => onNumber(Number(event.target.value))}
          >
            {group.holes.map((_, index) => (
              <option key={index} value={index + 1}>
                {groupName(group)} {index + 1}
              </option>
            ))}
          </select>
        )}
      </Field>
      <TextField label="Tauschen mit Nummer" numeric max={2} value={target} onChange={setTarget} />
      <div className="actions">
        <button
          type="button"
          className="button button-secondary"
          disabled={wanted === undefined || wanted === number}
          onClick={swap}
        >
          Tauschen
        </button>
        <button
          type="button"
          className="button button-secondary button-danger"
          onClick={() => {
            onNumber(Math.max(1, Math.min(number, group.holes.length - 1)));
            onChange(group.holes.filter((_, index) => index !== number - 1));
          }}
        >
          Vom Bild nehmen
        </button>
      </div>
    </div>
  );
}

function GroupRow({
  group,
  index,
  target,
  rows,
  onChange,
  onRemove,
}: {
  group: HoleGroup;
  index: number;
  /** Zeile unter „Anschlüsse“, zu der er gehört */
  target: PortRow | null;
  /** Zeilen dieser Seite */
  rows: readonly PortRow[];
  onChange: (group: HoleGroup) => void;
  onRemove: () => void;
}) {
  const about = `Block ${index + 1}`;
  return (
    <li>
      <p className="photo-group-head">
        <span className="photo-group-color" data-color={index % COLORS} aria-hidden="true" />
        <strong>
          {about}: {group.holes.length}-mal {groupName(group)}
        </strong>
      </p>
      <KindSelect
        value={group}
        about={about}
        onChange={(value) => onChange({ ...group, ...value, row: undefined })}
      />
      {group.rows === 2 && (
        <Field label="Zählt">
          {(control) => (
            <select
              {...control}
              aria-label={`Zählweise von ${about}`}
              value={group.order}
              onChange={(event) => {
                const order = event.target.value as Order;
                onChange({ ...group, order, holes: inOrder(group.holes, order) });
              }}
            >
              {ORDERS.map(([key, text]) => (
                <option key={key} value={key}>
                  {text}
                </option>
              ))}
              {group.order === "eigene" && <option value="eigene">wie eingestellt</option>}
            </select>
          )}
        </Field>
      )}
      <Field label="Gehört zu">
        {(control) => (
          <select
            {...control}
            aria-label={`Zeile von ${about}`}
            value={target?.key ?? ""}
            onChange={(event) =>
              onChange({ ...group, row: event.target.value ? Number(event.target.value) : null })
            }
          >
            <option value="">neue Zeile</option>
            {rows.map((row) => (
              <option key={row.key} value={row.key}>
                {rowName(row)}
              </option>
            ))}
          </select>
        )}
      </Field>
      <button
        type="button"
        className="button button-secondary"
        aria-label={`${about} vom Bild nehmen`}
        onClick={onRemove}
      >
        Entfernen
      </button>
      {target && Number(target.count) !== group.holes.length && (
        <p className="small photo-group-note">
          Im Bild sind es {group.holes.length}, in der Zeile stehen {target.count || "keine"}.
        </p>
      )}
    </li>
  );
}

/** Neuer Block: Rahmen über zwei Ecken, gezogen, geklickt oder mit den Pfeiltasten */
interface Adding {
  corners: [Point, Point];
  count: string;
  rows: number;
  kind: string;
  plug: Plug;
}
const START: [Point, Point] = [
  [0.3, 0.25],
  [0.6, 0.75],
];

function AddForm({
  value,
  onChange,
  onDone,
  onCancel,
}: {
  value: Adding;
  onChange: (value: Adding) => void;
  onDone: () => void;
  onCancel: () => void;
}) {
  const frame = boxOf(value.corners);
  return (
    <div className="photo-port-edit">
      <p className="field-hint">
        Zieh den Rahmen im Bild so, dass er alle gleichen Anschlüsse umschließt.
      </p>
      <TextField
        label="Anzahl"
        numeric
        max={2}
        value={value.count}
        onChange={(count) => onChange({ ...value, count })}
      />
      <KindSelect value={value} onChange={(kind) => onChange({ ...value, ...kind })} />
      <Field label="Reihen">
        {(control) => (
          <select
            {...control}
            value={value.rows}
            onChange={(event) => onChange({ ...value, rows: Number(event.target.value) })}
          >
            <option value={1}>eine</option>
            <option value={2}>zwei</option>
          </select>
        )}
      </Field>
      <div className="actions">
        <button
          type="button"
          className="button button-secondary"
          disabled={
            countOf(value.count, PORTS_MAX) === undefined || Math.min(frame.w, frame.h) < FRAME_MIN
          }
          onClick={onDone}
        >
          Block übernehmen
        </button>
        <button type="button" className="button button-ghost" onClick={onCancel}>
          Abbrechen
        </button>
      </div>
    </div>
  );
}

/** Anschlüsse auf dem Foto: welcher sitzt wo, und zu welcher Zeile gehören sie */
export function PhotoPorts({
  image,
  side,
  deviceKind,
  groups,
  rows,
  onChange,
  onRows,
}: {
  /** Adresse des Bildes */
  image: string;
  side: Side;
  deviceKind: string;
  groups: readonly HoleGroup[];
  rows: readonly PortRow[];
  onChange: (groups: HoleGroup[]) => void;
  onRows: (rows: PortRow[]) => void;
}) {
  /** Breite zu Höhe des Bildes */
  const [ratio, setRatio] = useState(10);
  const [adding, setAdding] = useState<Adding | null>(null);
  const [picked, setPicked] = useState<{ group: number; number: number } | null>(null);
  const targets = targetsOf(groups, rows, side);
  const change = (index: number, next: HoleGroup | null) =>
    onChange(groups.flatMap((group, at) => (at !== index ? [group] : next ? [next] : [])));
  const block = (value: Adding) =>
    blockOf(boxOf(value.corners), countOf(value.count, PORTS_MAX) ?? 1, value.rows, ratio);
  const corner = (index: number, point: Point) =>
    setAdding(
      (current) =>
        current && {
          ...current,
          corners: current.corners.map((old, at) => (at === index ? point : old)) as [Point, Point],
        },
    );
  const click = ([x, y]: Point) => {
    if (adding) {
      const far = adding.corners.map((point) => Math.hypot(point[0] - x, point[1] - y));
      corner(far[0]! < far[1]! ? 0 : 1, [x, y]);
      return;
    }
    groups.forEach((group, index) => {
      const at = group.holes.findIndex(
        (hole) => x >= hole.x && x <= hole.x + hole.w && y >= hole.y && y <= hole.y + hole.h,
      );
      if (at >= 0) {
        setPicked({ group: index, number: at + 1 });
      }
    });
  };
  const chosen = picked ? groups[picked.group] : undefined;
  const selected = picked ? chosen?.holes[picked.number - 1] : undefined;
  return (
    <section className="photo-ports" aria-label="Anschlüsse auf dem Bild">
      <p className="form-label">Anschlüsse auf dem Bild</p>
      <p className="form-hint">
        {groups.length > 0
          ? "Die Nummern zeigen, welcher Anschluss wo sitzt. Klick auf einen, um seine Nummer zu ändern."
          : "Noch keine. Füg sie als Block hinzu, oder lass das Bild ohne Anschlüsse."}
      </p>
      <div className="photo-stage" onClick={(event) => click(clickedAt(event))}>
        <img
          src={image}
          alt=""
          draggable={false}
          onLoad={({ currentTarget: { naturalWidth, naturalHeight } }) =>
            setRatio(naturalWidth / Math.max(1, naturalHeight))
          }
        />
        {groups.map((group, index) => (
          <Marks key={index} holes={group.holes} color={index} />
        ))}
        {selected && !adding && (
          <span className="photo-port-picked" style={place(selected)} aria-hidden="true" />
        )}
        {adding && (
          <>
            <span
              className="photo-port-frame"
              style={place(boxOf(adding.corners))}
              aria-hidden="true"
            />
            <Marks holes={block(adding)} color={groups.length} />
            {adding.corners.map((point, index) => (
              <Handle
                key={index}
                label={index === 0 ? "Rahmen, erste Ecke" : "Rahmen, zweite Ecke"}
                point={point}
                low={index === 1}
                step={[0.002, 0.01]}
                onMove={(next) => corner(index, next)}
              />
            ))}
          </>
        )}
      </div>
      {picked && chosen && selected && !adding && (
        <OnePort
          group={chosen}
          number={picked.number}
          onNumber={(number) => setPicked({ ...picked, number })}
          onChange={(holes) =>
            change(picked.group, holes.length > 0 ? { ...chosen, holes, order: "eigene" } : null)
          }
        />
      )}
      {groups.length > 0 && (
        <ul className="photo-groups">
          {groups.map((group, index) => (
            <GroupRow
              key={index}
              group={group}
              index={index}
              target={targets[index] ?? null}
              rows={rows.filter((row) => row.side === side)}
              onChange={(next) => change(index, next)}
              onRemove={() => {
                setPicked(null);
                change(index, null);
              }}
            />
          ))}
        </ul>
      )}
      {adding ? (
        <AddForm
          value={adding}
          onChange={setAdding}
          onCancel={() => setAdding(null)}
          onDone={() => {
            const { rows: lines, kind, plug } = adding;
            onChange([
              ...groups,
              { holes: block(adding), rows: lines, kind, plug, order: "wechsel" },
            ]);
            setAdding(null);
          }}
        />
      ) : (
        <div className="actions">
          <button
            type="button"
            className="button button-secondary with-icon"
            onClick={() => {
              setPicked(null);
              setAdding({
                corners: START,
                count: "8",
                rows: 2,
                ...fromKindKey(side === "hinten" ? "strom:C13" : "kupfer"),
              });
            }}
          >
            <Icon name="plus" small />
            Block hinzufügen
          </button>
          {groups.length > 0 && !allEntered(groups, rows, side) && (
            <button
              type="button"
              className="button button-secondary"
              onClick={() => {
                const next = enterGroups(groups, rows, side, deviceKind);
                onRows(next.rows);
                onChange(next.groups);
              }}
            >
              Bei den Anschlüssen eintragen
            </button>
          )}
        </div>
      )}
      {groups.length > 0 && (
        <p className="small" role="status">
          {allEntered(groups, rows, side)
            ? "Alle Blöcke stehen oben unter „Anschlüsse“."
            : "Noch nicht alle Blöcke passen zu den Zeilen oben unter „Anschlüsse“. Nur passende werden mitgespeichert."}
        </p>
      )}
    </section>
  );
}
