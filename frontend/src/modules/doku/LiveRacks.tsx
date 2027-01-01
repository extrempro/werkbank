import { DeptTag } from "../../components/DeptTag";
import { useState } from "react";
import { CopyButton } from "../../components/CopyButton";
import { Link } from "../../components/Link";
import { rowLink } from "../../components/rowLink";
import { devicePath } from "../racks/api";
import { edgeText, heText, slotsOf, unitText, type Slot } from "../racks/layout";
import { Strips } from "../racks/RackDrawing";
import type {
  LiveDeviceData,
  LiveRackData,
  LiveRackDevice,
  LiveRow,
  LiveSide,
  LiveSubnetData,
} from "./api";
import { day, Fact, LiveEmpty, LiveTable, localDate } from "./LiveParts";

/* Live-Bausteine aus „Racks & Kabel“ und „Netz“: Gerätekarte, Rackansicht, Netz. */

const SIDES: readonly { value: LiveSide; label: string }[] = [
  { value: "vorn", label: "Vorn" },
  { value: "hinten", label: "Hinten" },
];

// --- Gerätekarte ---------------------------------------------------------------------------

/** Zeigt nur, was am Gerät eingetragen ist; Leeres entfällt. */
export function LiveDevice({ device }: { device: LiveDeviceData }) {
  const { place, standing, stack } = device;
  const room = place ?? standing;
  const others = stack?.others ?? [];
  return (
    <dl className="live-facts">
      <Fact name="Standort">
        {room ? (
          <>
            {room.room} <span className="live-quiet">{room.path}</span>
          </>
        ) : (
          <span className="live-quiet">nicht eingebaut</span>
        )}
      </Fact>
      {place && (
        <Fact name="Platz">
          <Link to={place.href} className="live-title">
            {place.unit === null
              ? `${place.rack}, ${edgeText(place)}`
              : `${place.rack}, ${unitText(place.unit, place.units)}${place.side === "hinten" ? ", hinten" : ""}`}
          </Link>
        </Fact>
      )}
      {standing && (
        <Fact name="Platz">{["ohne Rack", standing.spot].filter(Boolean).join(", ")}</Fact>
      )}
      {device.address && (
        <Fact name="Verwaltungsadresse">
          <span className="live-mono">{device.address}</span>
          <CopyButton value={device.address} label="Verwaltungsadresse kopieren" />
        </Fact>
      )}
      {stack && (
        <Fact name="Stack">
          {stack.name}{" "}
          <span className="live-quiet">
            {`Nummer ${stack.number}${stack.master ? ", Master" : ""}`}
            {others.length > 0 &&
              `, mit ${others.slice(0, 3).join(", ")}${others.length > 3 ? ` und ${others.length - 3} weiteren` : ""}`}
          </span>
        </Fact>
      )}
      {device.model && <Fact name="Modell">{device.model}</Fact>}
      {device.firmware && (
        <Fact name="Firmware">
          {device.firmware}{" "}
          {device.firmware_on && (
            <span className="live-quiet">
              eingetragen am {day.format(localDate(device.firmware_on))}
            </span>
          )}
        </Fact>
      )}
      {device.maintenance_until && (
        <Fact name="Wartung bis">{day.format(localDate(device.maintenance_until))}</Fact>
      )}
      {device.responsible && (
        <Fact name="Zuständig">
          {device.department ? (
            <DeptTag department={device.department} small />
          ) : (
            device.responsible
          )}
        </Fact>
      )}
    </dl>
  );
}

// --- Rackansicht ---------------------------------------------------------------------------

/** Freie Bereiche ab dieser Höhe schrumpfen auf eine Zeile */
const LONG_GAP = 2;

const isGap = (slot: Slot<LiveRackDevice>) => !slot.device && slot.units > LONG_GAP;

/** Zahlen am Rand: jede Höheneinheit steht bei dem Abschnitt, der ihre obere Hälfte hat. */
function numbersOf(slot: Slot<LiveRackDevice>): number[] {
  const numbers: number[] = [];
  for (let unit = Math.ceil(slot.from + slot.units) - 1; unit + 0.5 >= slot.from; unit -= 1) {
    if (unit + 0.5 < slot.from + slot.units) {
      numbers.push(unit);
    }
  }
  return numbers;
}

/** Ein Rack zum Lesen: wie die Zeichnung unter „Racks“, hohe freie Bereiche zusammengeschoben. */
export function LiveRack({ rack, first }: { rack: LiveRackData; first: LiveSide }) {
  const [side, setSide] = useState<LiveSide>(first);
  if (rack.devices.length + rack.upright.length === 0) {
    return <LiveEmpty icon="info" text="In diesem Rack ist noch nichts eingebaut." />;
  }
  const slots = slotsOf(rack.units, rack.devices, side);
  // Eine Zeile je Abschnitt, so hoch wie seine Höheneinheiten; eine halbe wie eine ganze
  const rows = {
    gridTemplateRows: slots
      .map((slot) => `calc(var(--rack-zeile) * ${isGap(slot) ? 1 : Math.max(slot.units, 1)})`)
      .join(" "),
  };
  return (
    <div className="live-rack">
      <div className="live-rack-top">
        <span>
          {rack.units} HE, davon {heText(rack.free)} frei
        </span>
        <div className="segmented" role="group" aria-label="Seite">
          {SIDES.map((option) => (
            <button
              key={option.value}
              type="button"
              aria-pressed={side === option.value}
              onClick={() => setSide(option.value)}
            >
              {option.label}
            </button>
          ))}
        </div>
      </div>
      <div className="rack-frame">
        <Strips strips={rack.upright} side={side} at="links" />
        <div className="rack-units" aria-hidden="true" style={rows}>
          {slots.map((slot) => (
            <span key={slot.from} className="live-rack-units">
              {isGap(slot) ? "⋮" : numbersOf(slot).map((unit) => <i key={unit}>{unit}</i>)}
            </span>
          ))}
        </div>
        <ol
          className="rack-slots"
          style={rows}
          aria-label={`${rack.name} von ${side}, von oben nach unten`}
        >
          {slots.map((slot) => {
            const units = unitText(slot.from, slot.units);
            const { device } = slot;
            if (!device) {
              const other = side === "vorn" ? "hinten" : "vorn";
              return (
                <li key={slot.from}>
                  <span className="rack-free">
                    <span className="live-rack-free">
                      {units} frei{slot.behind ? `, ${other} ${slot.behind}` : ""}
                    </span>
                  </span>
                </li>
              );
            }
            const back = device.side !== side;
            return (
              <li
                key={slot.from}
                data-passiv={!device.active || undefined}
                data-rueckseite={back || undefined}
              >
                <Link to={devicePath(device.id)} className="rack-device">
                  <span className="rack-device-name">{device.name}</span>
                  {device.stack && <span className="rack-stack">{device.stack}</span>}
                  <span className="rack-device-kind">
                    {back ? "Rückseite" : device.kind_text}
                    <span className="visually-hidden">, {units}</span>
                  </span>
                </Link>
              </li>
            );
          })}
        </ol>
        <Strips strips={rack.upright} side={side} at="rechts" />
      </div>
    </div>
  );
}

// --- Netz ----------------------------------------------------------------------------------

/** Ab hier (IPv6) sagen „frei“ und Anteile nichts mehr */
const COUNTABLE = 1_000_000_000;
const count = new Intl.NumberFormat("de-DE");

function SubnetShare({ subnet }: { subnet: LiveSubnetData }) {
  const { usable, used, free, dhcp } = subnet;
  const countable = usable > 0 && usable <= COUNTABLE;
  // Was weder frei noch DHCP ist: fest vergeben. Adressen im DHCP-Bereich zählen nicht doppelt
  const share = (value: number) => ({ width: `${Math.min((value / usable) * 100, 100)}%` });
  return (
    <div className="live-net">
      <div className="live-net-top">
        {countable ? (
          <>
            <b>{count.format(free)} frei</b>
            <span>von {count.format(usable)} Adressen</span>
          </>
        ) : (
          <b>{count.format(used)} vergeben</b>
        )}
        <span className="live-value live-net-cidr">
          <span className="live-mono">{subnet.cidr}</span>
          <CopyButton value={subnet.cidr} label="Netz kopieren" />
        </span>
      </div>
      {countable && (
        <>
          <div className="live-net-bar" aria-hidden="true">
            <i data-teil="vergeben" style={share(Math.max(usable - dhcp - free, 0))} />
            <i data-teil="dhcp" style={share(dhcp)} />
          </div>
          <ul className="live-net-key" aria-label="Aufteilung">
            <li data-teil="vergeben">{count.format(used)} vergeben</li>
            {dhcp > 0 && (
              <li data-teil="dhcp">
                {`${count.format(dhcp)} für DHCP (${subnet.dhcp_from} bis ${subnet.dhcp_to})`}
              </li>
            )}
            <li data-teil="frei">{count.format(free)} frei</li>
          </ul>
        </>
      )}
    </div>
  );
}

export function LiveSubnet({
  subnet,
  rows,
  empty,
}: {
  subnet: LiveSubnetData;
  rows: LiveRow[];
  empty: string;
}) {
  return (
    <>
      <SubnetShare subnet={subnet} />
      {rows.length === 0 ? (
        <LiveEmpty icon="haken" text={empty} />
      ) : (
        <LiveTable heads={["Adresse", "Name", "Zweck"]} label="Adressen des Netzes">
          {rows.map((row) => (
            <tr key={row.href} {...rowLink({ href: row.href })}>
              <td>
                <span className="live-value">
                  <span className="live-mono">{row.number}</span>
                  <CopyButton value={row.number} label={`${row.number} kopieren`} />
                </span>
              </td>
              <td className="live-full">
                <Link to={row.href} className="live-title">
                  {row.title}
                </Link>
              </td>
              <td>
                {row.status && (
                  <span
                    className={row.state === "gateway" ? "pill pill-info" : "pill pill-neutral"}
                  >
                    {row.status}
                  </span>
                )}
              </td>
            </tr>
          ))}
        </LiveTable>
      )}
    </>
  );
}
