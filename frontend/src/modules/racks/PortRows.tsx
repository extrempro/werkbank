import { useEffect, useRef, useState } from "react";
import { Field, type Problem } from "../../components/Field";
import { Icon } from "../../components/Icon";
import { IconButton } from "../../components/IconButton";
import { InfoTip } from "../../components/InfoTip";
import {
  GROUPS_MAX,
  PORT_KINDS,
  PORTS_MAX,
  type Flow,
  type PoeStandard,
  type Plug,
  type PortGroupInput,
  type Side,
} from "./api";
import { PoeFields } from "./PoeFields";
import { canHavePoe, numbersValid, PATCH, type PoeChoice } from "./poe";
import { countOf, TextField } from "./parts";
import { PlugField } from "./PlugField";
import { FLOW_OF, plugOf } from "./plugs";
import { moved } from "./rackOrder";
import { useOrderDrag } from "./useOrderDrag";

const OWN = "eigene";
/** Verteilen Strom, wie der Server */
const SPREADERS = ["leiste", "usv"];

/** Eine Gruppe gleicher Anschlüsse in der Maske; Zahlen als Text, bis gespeichert wird */
export interface PortRow {
  key: number;
  id: number | null;
  /** kupfer, lwl, strom oder „eigene“ mit `custom` */
  kind: string;
  custom: string;
  prefix: string;
  count: string;
  side: Side;
  rows: number;
  poe: PoeChoice;
  poeStandard: PoeStandard;
  /** „1-24, 40“; leer: alle */
  poePorts: string;
  flow: Flow;
  plug: Plug;
}

type Group = Omit<PortGroupInput, "poe"> & {
  poe: { role: PoeChoice; standard: PoeStandard; ports: string } | null;
};

/** „Stacking“ gab es früher nur als eigene Art, damals mit der Schreibweise von Hand */
export function rowKind(kind: string) {
  const known = kind.toLowerCase();
  return Object.hasOwn(PORT_KINDS, known)
    ? { kind: known, custom: "" }
    : { kind: OWN, custom: kind };
}
/** Schlüssel für eine neue Zeile. Nie ein gebrauchter: Sonst bekäme sie, was auf dem Foto noch zu
 * einer gelöschten gehört. Gespeicherte Zeilen zählen ab 0. */
let lastKey = 1000;
export function newKey() {
  lastKey += 1;
  return lastKey;
}
export const portRows = (groups: readonly Group[]): PortRow[] =>
  groups.map((group, index) => ({
    key: index,
    id: group.id,
    ...rowKind(group.kind),
    prefix: group.prefix,
    count: String(group.count),
    side: group.side,
    rows: group.rows,
    poe: group.poe?.role ?? "",
    poeStandard: group.poe?.standard ?? "",
    poePorts: group.poe?.ports ?? "",
    flow: group.flow ?? "",
    plug: group.plug ?? "",
  }));

/** Nach einem Wechsel zum Patchfeld gibt es „liefert“ nicht mehr. */
const roleOf = (row: PortRow, deviceKind: string): PoeChoice =>
  !canHavePoe(row.kind) || (deviceKind === PATCH && row.poe === "liefert") ? "" : row.poe;

function poeInput(row: PortRow, deviceKind: string): PortGroupInput["poe"] {
  const role = roleOf(row, deviceKind);
  if (role === "gemischt") {
    return null;
  }
  return role
    ? { role, standard: row.poeStandard, ports: row.poePorts.trim() }
    : { role: "", standard: "", ports: "" };
}

export const portInput = (rows: readonly PortRow[], deviceKind: string): PortGroupInput[] =>
  rows.map((row) => ({
    id: row.id,
    kind: row.kind === OWN ? row.custom.trim() : row.kind,
    prefix: row.prefix.trim(),
    count: countOf(row.count, PORTS_MAX) ?? 0,
    side: row.side,
    rows: row.rows,
    poe: poeInput(row, deviceKind),
    flow: row.kind === "strom" ? FLOW_OF[plugOf(row)] || row.flow : "",
    plug: plugOf(row),
  }));

export function portProblems(rows: readonly PortRow[], deviceKind: string): Problem[] {
  const seen = new Set<string>();
  return rows.flatMap((row, index) => {
    const found: Problem[] = [];
    // Ohne Nummer: Nach dem Umstellen zeigte sie auf eine andere Zeile
    const label = row.prefix.trim()
      ? `Anschlüsse „${row.prefix.trim()}“`
      : "Anschlüsse ohne Bezeichnung";
    if (row.kind === OWN && row.custom.trim() === "") {
      found.push({ id: `port-art-${row.key}`, label, text: "Gib der eigenen Art einen Namen." });
    }
    if (countOf(row.count, PORTS_MAX) === undefined) {
      found.push({
        id: `port-zahl-${row.key}`,
        label,
        text: `Trag eine Anzahl von 1 bis ${PORTS_MAX} ein.`,
      });
    }
    const count = countOf(row.count, PORTS_MAX);
    if (count !== undefined && roleOf(row, deviceKind) && !numbersValid(row.poePorts, count)) {
      found.push({
        id: `port-poe-${row.key}`,
        label,
        text: `Trag für PoE Nummern von 1 bis ${count} ein, zum Beispiel 1-24, 40.`,
      });
    }
    if (index === GROUPS_MAX) {
      found.push({
        id: `port-name-${row.key}`,
        label,
        text: `Mehr als ${GROUPS_MAX} Zeilen gehen nicht. Nimm welche weg oder fass gleiche zusammen.`,
      });
    }
    const name = row.prefix.trim().toLocaleLowerCase("de");
    if (seen.has(name)) {
      found.push({
        id: `port-name-${row.key}`,
        label,
        text: name
          ? "Diese Bezeichnung gibt es schon, sonst hießen zwei Anschlüsse gleich."
          : "Nur eine Gruppe darf ohne Bezeichnung sein, sonst hießen zwei Anschlüsse gleich.",
      });
    }
    seen.add(name);
    return found;
  });
}

/** Nur Leiste und USV haben beides; bei allen anderen ist ein Stromanschluss sonst ein Eingang. */
function FlowField({
  value,
  deviceKind,
  info,
  onChange,
}: {
  value: Flow;
  deviceKind: string;
  /** Info-Symbol nur an der ersten Stromgruppe */
  info: boolean;
  onChange: (flow: Flow) => void;
}) {
  const open = SPREADERS.includes(deviceKind);
  return (
    <Field label="Stromrichtung" info={info && <InfoTip term="racks.stromrichtung" />}>
      {(control) => (
        <select
          {...control}
          value={open || value === "ausgang" ? value : ""}
          onChange={(event) => onChange(event.target.value as Flow)}
        >
          <option value="">{open ? "ohne Angabe" : "Eingang"}</option>
          {open && <option value="eingang">Eingang</option>}
          <option value="ausgang">Ausgang</option>
        </select>
      )}
    </Field>
  );
}

/** Reihenfolge der Zeilen ändern, per Griff oder Pfeil; der Fokus bleibt beim Pfeil. */
function useRowOrder(rows: PortRow[], onChange: (rows: PortRow[]) => void) {
  const list = useRef<HTMLDivElement>(null);
  const refocus = useRef<{ key: number; by: -1 | 1 } | null>(null);
  const [said, setSaid] = useState("");
  const keys = rows.map((row) => row.key);
  const order = (next: readonly number[]) =>
    onChange([
      ...next.flatMap((key) => rows.find((row) => row.key === key) ?? []),
      // Während des Ziehens dazugekommen, z. B. mit einem zweiten Finger
      ...rows.filter((row) => !next.includes(row.key)),
    ]);
  const say = (key: number, next: readonly number[]) => {
    const row = rows.find((entry) => entry.key === key);
    const name = row?.prefix.trim() || "ohne Bezeichnung";
    setSaid(
      `Anschlüsse „${name}“ stehen jetzt auf Platz ${next.indexOf(key) + 1} von ${next.length}.`,
    );
  };
  const { dragged, start } = useOrderDrag(keys, order, say, { lines: true });
  // Beim Umhängen im Dokument verliert der Knopf den Fokus; am Rand ist er gesperrt
  useEffect(() => {
    const wanted = refocus.current;
    if (wanted) {
      refocus.current = null;
      const [up, down] =
        list.current?.querySelectorAll<HTMLButtonElement>(
          `[data-ordnen="${wanted.key}"] [data-schritt]`,
        ) ?? [];
      const [first, second] = wanted.by < 0 ? [up, down] : [down, up];
      (first?.disabled ? second : first)?.focus();
    }
  }, [rows]);
  const step = (key: number, by: -1 | 1) => {
    const next = moved(keys, key, keys.indexOf(key) + by);
    refocus.current = { key, by };
    order(next);
    say(key, next);
  };
  return { list, said, dragged, start, step };
}

/** Anschlüsse eines Modells oder Geräts: je Gruppe Art, Bezeichnung, Anzahl, Seite, Reihen. */
export function PortRows({
  rows,
  deviceKind,
  problems,
  onChange,
}: {
  rows: PortRow[];
  /** Art des Geräts oder Modells: Ein Patchfeld liefert kein PoE */
  deviceKind: string;
  problems: Problem[];
  onChange: (rows: PortRow[]) => void;
}) {
  const { list, said, dragged, start, step } = useRowOrder(rows, onChange);
  const several = rows.length > 1;
  // Info-Symbole nur an der ersten Gruppe, die das Feld hat
  const firstPlug = rows.findIndex((row) => row.kind === "strom" || row.kind === "lwl");
  const firstPower = rows.findIndex((row) => row.kind === "strom");
  const change = (key: number, values: Partial<PortRow>) =>
    onChange(rows.map((row) => (row.key === key ? { ...row, ...values } : row)));
  const add = () => {
    onChange([
      ...rows,
      {
        key: newKey(),
        id: null,
        kind: rows.length === 0 ? "kupfer" : "strom",
        custom: "",
        prefix: rows.length === 0 ? "" : "Netzteil",
        count: "1",
        side: rows.length === 0 ? "vorn" : "hinten",
        rows: 1,
        poe: "",
        poeStandard: "",
        poePorts: "",
        flow: "",
        plug: "",
      },
    ]);
  };
  const remove = (key: number) => {
    onChange(rows.filter((row) => row.key !== key));
    // Der Knopf verschwindet mit der Zeile; der Fokus bleibt in der Liste
    window.setTimeout(() => list.current?.querySelector<HTMLElement>("button:last-child")?.focus());
  };
  return (
    <section className="field-wide port-rows" aria-labelledby="port-titel">
      <h3 id="port-titel">Anschlüsse</h3>
      {rows.length === 0 && <p className="small">Keine Anschlüsse.</p>}
      <div ref={list} className="port-rows-list">
        {rows.map((row, index) => (
          <fieldset
            key={row.key}
            className="port-row"
            data-ordnen={row.key}
            data-gezogen={dragged === row.key || undefined}
            onPointerDown={(event) => several && start(event, row.key)}
          >
            <legend className="visually-hidden">Anschlüsse {index + 1}</legend>
            <div className="port-row-head">
              {several && (
                <span className="rack-grip" aria-hidden="true">
                  <Icon name="griff" />
                </span>
              )}
              <span className="port-row-place" aria-hidden="true">
                {index + 1}
              </span>
              <div className="row-actions">
                {several && (
                  <>
                    <IconButton
                      icon="pfeil-hoch"
                      variant="ghost"
                      small
                      data-schritt="hoch"
                      label={`Anschlüsse ${index + 1} nach oben`}
                      disabled={index === 0}
                      onClick={() => step(row.key, -1)}
                    />
                    <IconButton
                      icon="pfeil-runter"
                      variant="ghost"
                      small
                      data-schritt="runter"
                      label={`Anschlüsse ${index + 1} nach unten`}
                      disabled={index === rows.length - 1}
                      onClick={() => step(row.key, 1)}
                    />
                  </>
                )}
                <IconButton
                  icon="loeschen"
                  variant="ghost"
                  small
                  label={`Anschlüsse ${index + 1} entfernen`}
                  onClick={() => remove(row.key)}
                />
              </div>
            </div>
            <Field label="Art">
              {(control) => (
                <select
                  {...control}
                  value={row.kind}
                  onChange={(event) => change(row.key, { kind: event.target.value })}
                >
                  {Object.entries(PORT_KINDS).map(([key, name]) => (
                    <option key={key} value={key}>
                      {name}
                    </option>
                  ))}
                  <option value={OWN}>eigene Art …</option>
                </select>
              )}
            </Field>
            {row.kind === OWN && (
              <TextField
                label="Name der Art"
                id={`port-art-${row.key}`}
                required
                max={30}
                value={row.custom}
                onChange={(custom) => change(row.key, { custom })}
                problems={problems}
              />
            )}
            <TextField
              label="Anzahl"
              id={`port-zahl-${row.key}`}
              numeric
              required
              max={2}
              value={row.count}
              onChange={(count) => change(row.key, { count })}
              problems={problems}
            />
            <TextField
              label="Bezeichnung"
              id={`port-name-${row.key}`}
              max={20}
              value={row.prefix}
              onChange={(prefix) => change(row.key, { prefix })}
              problems={problems}
            />
            <Field label="Seite">
              {(control) => (
                <select
                  {...control}
                  value={row.side}
                  onChange={(event) => change(row.key, { side: event.target.value as Side })}
                >
                  <option value="vorn">vorn</option>
                  <option value="hinten">hinten</option>
                </select>
              )}
            </Field>
            <Field label="Reihen">
              {(control) => (
                <select
                  {...control}
                  value={String(row.rows)}
                  onChange={(event) => change(row.key, { rows: Number(event.target.value) })}
                >
                  <option value="1">eine</option>
                  <option value="2">zwei</option>
                </select>
              )}
            </Field>
            {(row.kind === "strom" || row.kind === "lwl") && (
              <PlugField
                // Eine aufgeklappte Auswahl gehört zur alten Art
                key={row.kind}
                kind={row.kind}
                plug={plugOf(row)}
                info={firstPlug === index}
                onChange={(plug) => change(row.key, { plug, flow: FLOW_OF[plug] || row.flow })}
              />
            )}
            {/* Mit der Steckerform steht die Richtung fest */}
            {row.kind === "strom" && !plugOf(row) && (
              <FlowField
                value={row.flow}
                deviceKind={deviceKind}
                info={firstPower === index}
                onChange={(flow) => change(row.key, { flow })}
              />
            )}
            {canHavePoe(row.kind) && (
              <PoeFields
                role={roleOf(row, deviceKind)}
                standard={row.poeStandard}
                deviceKind={deviceKind}
                info={index === 0}
                onChange={({ role = row.poe, standard = row.poeStandard }) =>
                  change(row.key, { poe: role, poeStandard: standard })
                }
              />
            )}
            {["liefert", "braucht"].includes(roleOf(row, deviceKind)) && (
              <TextField
                label="Nur Nummern"
                id={`port-poe-${row.key}`}
                max={300}
                value={row.poePorts}
                onChange={(poePorts) => change(row.key, { poePorts })}
                problems={problems}
              />
            )}
          </fieldset>
        ))}
        {rows.length < GROUPS_MAX && (
          <button type="button" className="button button-secondary with-icon" onClick={add}>
            <Icon name="plus" small />
            Anschlüsse hinzufügen
          </button>
        )}
      </div>
      <p role="status" className="visually-hidden">
        {said}
      </p>
      <p className="field-hint">
        {several &&
          "In dieser Reihenfolge stehen die Anschlüsse am Gerät, vorn und hinten für sich. Zieh am Griff oder nimm die Pfeile. "}
        Mit der Bezeichnung heißen die Anschlüsse z. B. „SFP 1“, ohne nur „1“. Zwei Reihen zählen
        wie bei Switches abwechselnd oben und unten. „Nur Nummern“ sagt, welche Anschlüsse PoE
        haben, z. B. „1-24, 40“; leer sind es alle.
      </p>
    </section>
  );
}
