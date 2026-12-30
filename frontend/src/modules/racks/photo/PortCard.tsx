import { useRef, useState } from "react";
import { Field, Segmented } from "../../../components/Field";
import { Icon } from "../../../components/Icon";
import { PORTS_MAX, type Plug } from "../api";
import { formName, formOf, type PortForm } from "../plugs";
import { PortDrawing, PortFormChoice } from "../PortForms";
import { inOrder, type Order } from "./holes";
import { blockOf, gapsOf, kindKey } from "./layout";
import { pairsOf, type Block } from "./search";

const ORDERS: [Order, string][] = [
  ["wechsel", "abwechselnd, oben zuerst"],
  ["unten", "abwechselnd, unten zuerst"],
  ["reihen", "Reihe für Reihe"],
];
/** Buchsen mit zwei Öffnungen je Anschluss, eine je Richtung */
const PAIRED: readonly Plug[] = ["LC", "SC", "ST", "E2000"];
const ROWS = [
  { value: "1", label: "eine" },
  { value: "2", label: "zwei" },
] as const;

/** Gleiche Anschlüsse auf dem Bild: aufgeklappt mit Art, Anzahl, Zählweise und einzelnen Nummern */
export function PortCard({
  block,
  color,
  open,
  number,
  ratio,
  onToggle,
  onNumber,
  onChange,
  onMore,
  onPart,
}: {
  block: Block;
  color: number;
  open: boolean;
  /** gewählter Anschluss, ab 1 */
  number: number | null;
  /** Breite zu Höhe des Bildes */
  ratio: number;
  onToggle: () => void;
  onNumber: (number: number | null) => void;
  /** null: alle vom Bild nehmen */
  onChange: (next: Partial<Block> | null) => void;
  /** weitere dieser Art einzeichnen */
  onMore: (form: PortForm) => void;
  /** in mehrere Blöcke teilen, jeweils nach so vielen Anschlüssen */
  onPart: (at: readonly number[]) => void;
}) {
  const head = useRef<HTMLButtonElement>(null);
  const [choosing, setChoosing] = useState(false);
  const form = formOf(block);
  const count = block.holes.length;
  const name = formName(block);
  const setKind = ({ kind, plug }: PortForm) => {
    const former = block.row ?? block.former;
    // Frisch gefunden sind es einzelne Öffnungen, bei LC und Co. ist erst das Paar ein Anschluss
    const fresh = former === undefined && block.rows === 1;
    const pairs = fresh && PAIRED.includes(plug) ? pairsOf(block.holes) : null;
    // Doch etwas anderes: Die Öffnungen zählen wieder einzeln
    const single = fresh && !PAIRED.includes(plug) ? block.openings : undefined;
    const holes = pairs ?? single;
    onChange({
      kind,
      plug,
      check: false,
      row: undefined,
      former,
      ...(holes && {
        holes,
        order: "wechsel",
        frame: undefined,
        openings: pairs ? block.holes : undefined,
      }),
    });
    if (holes) {
      onNumber(null);
    }
    setChoosing(false);
    // Die Auswahl verschwindet. Nach „Bitte prüfen“ geht es dagegen beim Nächsten weiter
    if (!block.check) {
      head.current?.focus();
    }
  };
  return (
    <li data-open={open || undefined} data-check={block.check || undefined}>
      <button
        ref={head}
        type="button"
        className="photo-card-head"
        aria-expanded={open}
        onClick={onToggle}
      >
        <span className="photo-group-color" data-color={color} aria-hidden="true" />
        <PortDrawing art={kindKey(block)} />
        <span className="photo-card-name">
          <strong>
            {count}-mal {name}
          </strong>{" "}
          <small>{block.check ? "Bitte prüfen" : form?.short}</small>
        </span>
        <Icon name="pfeil-unten" small />
      </button>
      {open && (
        <div className="photo-card-body">
          {block.check || choosing ? (
            <>
              {block.check && (
                <p>
                  <strong>Was sind diese {count} Anschlüsse?</strong> Auf der Rückseite sieht die
                  Werkbank nur die Öffnungen, nicht die Art.
                </p>
              )}
              <PortFormChoice
                only={block.check && !choosing ? ["kupfer", "lwl", "stacking"] : undefined}
                value={kindKey(block)}
                onPick={setKind}
              />
            </>
          ) : (
            <>
              {form && <p className="small">{form.text}</p>}
              <CountFields block={block} ratio={ratio} onChange={onChange} />
              <PartField block={block} onPart={onPart} />
              <OnePort
                block={block}
                number={number}
                onNumber={onNumber}
                onChange={onChange}
                onLast={() => head.current?.focus()}
              />
            </>
          )}
          <div className="actions">
            <button
              type="button"
              className="button button-secondary"
              onClick={() => setChoosing(!choosing)}
            >
              {choosing ? "Art behalten" : "Andere Art"}
            </button>
            {form && !choosing && !block.check && (
              <button
                type="button"
                className="button button-secondary"
                onClick={() => onMore(form)}
              >
                Weitere dazusetzen
              </button>
            )}
            {!choosing && (
              <button type="button" className="button button-ghost" onClick={() => onChange(null)}>
                {count === 1 ? "Vom Bild nehmen" : `Alle ${count} vom Bild nehmen`}
              </button>
            )}
          </div>
        </div>
      )}
    </li>
  );
}

/** Anzahl und Reihen, solange der Rahmen bekannt ist, und die Zählweise bei zwei Reihen */
function CountFields({
  block,
  ratio,
  onChange,
}: {
  block: Block;
  ratio: number;
  onChange: (next: Partial<Block>) => void;
}) {
  const count = block.holes.length;
  const { frame, rows } = block;
  const fill = (many: number, lines: number) =>
    onChange({ rows: lines, order: "wechsel", holes: blockOf(frame!, many, lines, ratio) });
  if (!frame && rows === 1) {
    return null;
  }
  return (
    <div className="photo-card-fields">
      {frame && (
        <>
          <div className="photo-count" role="group" aria-label="Anzahl">
            <span className="field-label">Anzahl</span>
            <span>
              <button
                type="button"
                aria-label="Weniger Anschlüsse"
                disabled={count <= rows}
                onClick={() => fill(count - rows, rows)}
              >
                <Icon name="minus" small />
              </button>
              <output>{count}</output>
              <button
                type="button"
                aria-label="Mehr Anschlüsse"
                disabled={count + rows > PORTS_MAX}
                onClick={() => fill(count + rows, rows)}
              >
                <Icon name="plus" small />
              </button>
            </span>
          </div>
          <Segmented
            label="Reihen"
            value={rows === 2 ? "2" : "1"}
            options={ROWS}
            onChange={(value) => fill(value === "2" ? count + (count % 2) : count, Number(value))}
          />
        </>
      )}
      {rows === 2 && (
        <Field label="Zählt">
          {(control) => (
            <select
              {...control}
              value={block.order}
              onChange={(event) => {
                const order = event.target.value as Order;
                onChange({ order, holes: inOrder(block.holes, order) });
              }}
            >
              {ORDERS.map(([key, text]) => (
                <option key={key} value={key}>
                  {text}
                </option>
              ))}
              {block.order === "eigene" && <option value="eigene">wie eingestellt</option>}
            </select>
          )}
        </Field>
      )}
    </div>
  );
}

/** Module nebeneinander findet die Werkbank als eine Reihe; an den Geräten sind es oft mehrere */
function PartField({ block, onPart }: { block: Block; onPart: (at: readonly number[]) => void }) {
  const at = gapsOf(block);
  if (at.length === 0) {
    return null;
  }
  const count = block.holes.length;
  const sizes = [...at, count].map((end, index) => end - (at[index - 1] ?? 0));
  return (
    <div className="photo-card-fields">
      <button type="button" className="button button-secondary" onClick={() => onPart(at)}>
        Teilen in {sizes.join(" + ")}
      </button>
      <p className="small">
        Zwischen den Anschlüssen ist eine große Lücke. Sind es einzelne Module, die jeweils wieder
        ab 1 zählen, dann teil sie.
      </p>
    </div>
  );
}

/** Einen Anschluss umnummerieren oder vom Bild nehmen */
function OnePort({
  block,
  number,
  onNumber,
  onChange,
  onLast,
}: {
  block: Block;
  number: number | null;
  onNumber: (number: number | null) => void;
  onChange: (next: Partial<Block>) => void;
  /** Nur einer ist übrig: Die Felder hier verschwinden */
  onLast: () => void;
}) {
  const count = block.holes.length;
  if (count < 2) {
    return null;
  }
  const numbers = block.holes.map((_, index) => (
    <option key={index} value={index + 1}>
      {index + 1}
    </option>
  ));
  const swap = (wanted: number) => {
    const holes = [...block.holes];
    [holes[number! - 1], holes[wanted - 1]] = [holes[wanted - 1]!, holes[number! - 1]!];
    // Der Rahmen zählt neu durch und nähme den Tausch zurück
    onChange({ holes, order: "eigene", frame: undefined });
    onNumber(wanted);
  };
  return (
    <div className="photo-card-fields">
      <Field label="Einzelner Anschluss" hint="Oder klick ihn im Bild an.">
        {(control) => (
          <select
            {...control}
            value={number ?? ""}
            onChange={(event) => onNumber(Number(event.target.value) || null)}
          >
            <option value="">keiner gewählt</option>
            {numbers}
          </select>
        )}
      </Field>
      {number !== null && (
        <>
          <Field label="Hat in Wirklichkeit Nummer" hint="Die beiden tauschen ihre Nummern.">
            {(control) => (
              <select
                {...control}
                value={number}
                onChange={(event) => swap(Number(event.target.value))}
              >
                {numbers}
              </select>
            )}
          </Field>
          <button
            type="button"
            className="button button-secondary button-danger"
            onClick={() => {
              const holes = block.holes.filter((_, index) => index !== number - 1);
              onNumber(Math.min(number, holes.length));
              onChange({ holes, order: "eigene", frame: undefined });
              if (holes.length < 2) {
                onLast();
              }
            }}
          >
            Nummer {number} vom Bild nehmen
          </button>
        </>
      )}
    </div>
  );
}
