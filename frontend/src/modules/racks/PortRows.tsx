import { useRef } from "react";
import { Field, type Problem } from "../../components/Field";
import { Icon } from "../../components/Icon";
import { IconButton } from "../../components/IconButton";
import { GROUPS_MAX, PORT_KINDS, PORTS_MAX, type PortGroupInput, type Side } from "./api";
import { countOf, TextField } from "./parts";

const OWN = "eigene";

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
}

export const portRows = (groups: readonly PortGroupInput[]): PortRow[] =>
  groups.map((group, index) => ({
    key: index,
    id: group.id,
    kind: group.kind in PORT_KINDS ? group.kind : OWN,
    custom: group.kind in PORT_KINDS ? "" : group.kind,
    prefix: group.prefix,
    count: String(group.count),
    side: group.side,
    rows: group.rows,
  }));

export const portInput = (rows: readonly PortRow[]): PortGroupInput[] =>
  rows.map((row) => ({
    id: row.id,
    kind: row.kind === OWN ? row.custom.trim() : row.kind,
    prefix: row.prefix.trim(),
    count: countOf(row.count, PORTS_MAX) ?? 0,
    side: row.side,
    rows: row.rows,
  }));

export function portProblems(rows: readonly PortRow[]): Problem[] {
  const seen = new Set<string>();
  return rows.flatMap((row, index) => {
    const found: Problem[] = [];
    const label = `Anschlüsse ${index + 1}`;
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

/** Anschlüsse eines Modells oder Geräts: je Gruppe Art, Bezeichnung, Anzahl, Seite, Reihen. */
export function PortRows({
  rows,
  problems,
  onChange,
}: {
  rows: PortRow[];
  problems: Problem[];
  onChange: (rows: PortRow[]) => void;
}) {
  const list = useRef<HTMLDivElement>(null);
  const change = (key: number, values: Partial<PortRow>) =>
    onChange(rows.map((row) => (row.key === key ? { ...row, ...values } : row)));
  const add = () => {
    const key = Math.max(-1, ...rows.map((row) => row.key)) + 1;
    onChange([
      ...rows,
      {
        key,
        id: null,
        kind: rows.length === 0 ? "kupfer" : "strom",
        custom: "",
        prefix: rows.length === 0 ? "" : "Netzteil",
        count: "1",
        side: rows.length === 0 ? "vorn" : "hinten",
        rows: 1,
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
          <fieldset key={row.key} className="port-row">
            <legend className="visually-hidden">Anschlüsse {index + 1}</legend>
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
            <IconButton
              icon="loeschen"
              variant="ghost"
              small
              label={`Anschlüsse ${index + 1} entfernen`}
              onClick={() => remove(row.key)}
            />
          </fieldset>
        ))}
        {rows.length < GROUPS_MAX && (
          <button type="button" className="button button-secondary with-icon" onClick={add}>
            <Icon name="plus" small />
            Anschlüsse hinzufügen
          </button>
        )}
      </div>
      <p className="field-hint">
        Mit der Bezeichnung heißen die Anschlüsse z. B. „SFP 1“, ohne nur „1“. Zwei Reihen zählen
        wie bei Switches abwechselnd oben und unten.
      </p>
    </section>
  );
}
