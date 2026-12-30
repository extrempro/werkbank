import { useState } from "react";
import type { Edge, RackView } from "./api";
import { edgeFrom, rackRows, slotsOf, splitUnits, startAt, unitText, type Size } from "./layout";
import type { Mount } from "./MountFields";

interface Props {
  view: RackView;
  mount: Mount;
  /** Eingetragene oder vorgeschlagene Höheneinheit; null: noch keine oder seitlich */
  unit: number | null;
  /** null: Größe noch nicht bekannt */
  free: number[] | null;
  size: Size | null;
  /** Das Gerät selbst, wenn es umgesetzt wird */
  own?: number;
  name: string;
  /** Statt der üblichen Erklärung darunter */
  hint?: string;
  onPick: (unit: number) => void;
}

/** Zeilen je halbe Höheneinheit, oben ist die höchste */
const placeIn = (units: number) => (from: number, high: number) => ({
  gridRow: `${(units + 1 - from - high) * 2 + 1} / span ${high * 2}`,
});

/** Senkrechte Leisten am Rand, dazu die neue */
function Edges({ view, mount, own, name, at }: Omit<Props, "unit" | "free"> & { at: Edge }) {
  const here = view.upright.filter(
    (strip) => strip.id !== own && edgeFrom(strip, mount.side) === at,
  );
  const mine = mount.edge === at;
  if (here.length === 0 && !mine) {
    return null;
  }
  // Von außen nach innen; die neue kommt innen dazu
  const strips = [
    ...here.map((strip) => {
      const back = strip.side !== mount.side;
      return (
        <li
          key={strip.id}
          data-passiv={!strip.active || undefined}
          data-rueckseite={back || undefined}
        >
          <span className="rack-strip">
            <span>{strip.name}</span>
            <span className="visually-hidden">
              , Steckdosenleiste{back && `, auf der anderen Seite (${strip.side})`}
            </span>
          </span>
        </li>
      );
    }),
    ...(mine
      ? [
          <li key="neu">
            <span className="rack-strip rack-pick-strip">
              <span>{name}</span>
            </span>
          </li>,
        ]
      : []),
  ];
  return (
    <ul className="rack-strips" aria-label={`Seitlich ${at}, senkrecht`}>
      {at === "links" ? strips : strips.reverse()}
    </ul>
  );
}

/** Freie Plätze zum Anklicken und das Gerät als Vorschau */
function Places({
  view,
  mount,
  unit,
  free,
  size,
  own,
  name,
  rows,
  onPick,
}: Props & { rows: { gridTemplateRows: string } }) {
  const [over, setOver] = useState<number | null>(null);
  const { units } = view.rack;
  const high = size?.units ?? 1;
  const place = placeIn(units);
  const old = view.devices.find((device) => device.id === own && device.side === mount.side);
  const hover = over === null ? null : startAt(free ?? [], over, high);
  return (
    // Nur für Maus und Finger: Mit Tastatur und Screenreader geht dasselbe über das Eingabefeld
    <div
      className="rack-slots rack-pick-places"
      aria-hidden="true"
      style={rows}
      onMouseLeave={() => setOver(null)}
    >
      {old && (
        <span className="rack-pick-old" style={place(old.unit, old.units)}>
          bisher hier
        </span>
      )}
      {Array.from({ length: units }, (_, index) => units - index).map((cell) => {
        const start = startAt(free ?? [], cell, high);
        return (
          start !== null && (
            <span
              key={cell}
              className="rack-pick-free"
              data-platz={cell}
              style={place(cell, 1)}
              onMouseEnter={() => setOver(cell)}
              onClick={() => onPick(start)}
            />
          )
        );
      })}
      {hover !== null && hover !== unit && (
        <span className="rack-pick-hover" style={place(hover, high)}>
          {unitText(hover, high)}
        </span>
      )}
      {unit !== null && free?.includes(unit) && (
        <span className="rack-target" style={place(unit, high)}>
          <span>{name}</span>
          <span>{unitText(unit, high)}</span>
        </span>
      )}
    </div>
  );
}

function hintFor({ mount, free, size }: Pick<Props, "mount" | "free" | "size">): string {
  if (mount.edge) {
    return "Die Leiste hängt neben den Höheneinheiten.";
  }
  if (!size) {
    return "Sobald die Größe feststeht, siehst du, wo das Gerät passt.";
  }
  return free?.length
    ? "Grün umrandet ist, wo das Gerät passt. Klick auf einen Platz, um es dorthin zu setzen."
    : "In diesem Rack ist auf dieser Seite kein Platz für das Gerät.";
}

/** Das gewählte Rack neben den Feldern: was schon sitzt, was frei ist und wohin das Gerät kommt. */
export function RackPick(props: Props) {
  const { view, mount, own, unit, size } = props;
  const { rack } = view;
  const { side, edge } = mount;
  const others = view.devices.filter((device) => device.id !== own);
  const place = placeIn(rack.units);
  const slots = slotsOf(rack.units, others, side);
  // Belegte Plätze und Vorschau liegen übereinander und brauchen dieselben Zeilen
  const split = splitUnits(
    unit !== null && size ? [...slots, { from: unit, units: size.units }] : slots,
  );
  const rows = { gridTemplateRows: rackRows(rack.units, split) };
  return (
    <section className="rack-pick" aria-label={`Rack ${rack.name}`}>
      <p>
        <strong>Rack {rack.name}</strong>, von {side} gesehen
      </p>
      <div className="rack-frame" data-hoch={rack.units > 24 || undefined}>
        <Edges {...props} at="links" />
        <div className="rack-units" aria-hidden="true" style={rows}>
          {Array.from({ length: rack.units }, (_, index) => (
            <span key={index} data-he={rack.units - index}>
              {rack.units - index}
            </span>
          ))}
        </div>
        <div className="rack-inner">
          <ol
            className="rack-slots"
            style={rows}
            aria-label={`Rack ${rack.name} von ${side}, von oben nach unten`}
          >
            {slots.map(({ from, units, device, behind }) => {
              const back = device !== null && device.side !== side;
              return (
                <li
                  key={from}
                  style={place(from, units)}
                  data-passiv={(device && !device.active) || undefined}
                  data-rueckseite={back || undefined}
                >
                  {device ? (
                    <span className="rack-device">
                      <span className="rack-device-name">{device.name}</span>
                      <span className="rack-device-kind">
                        {back ? "Rückseite" : device.kind_text}
                        <span className="visually-hidden">, {unitText(from, units)}</span>
                      </span>
                    </span>
                  ) : (
                    <span className="rack-free">
                      <span className="visually-hidden">{unitText(from, units)} frei</span>
                      {behind && `${side === "vorn" ? "hinten" : "vorn"} ${behind}`}
                    </span>
                  )}
                </li>
              );
            })}
          </ol>
          {!edge && <Places {...props} rows={rows} />}
        </div>
        <Edges {...props} at="rechts" />
      </div>
      <p className="form-hint">{props.hint ?? hintFor(props)}</p>
    </section>
  );
}
