import { useEffect, useMemo, useState } from "react";
import { errorText } from "../../../api";
import { Segmented } from "../../../components/Field";
import { InfoTip } from "../../../components/InfoTip";
import { Link } from "../../../components/Link";
import { Loading } from "../../../components/Loading";
import { MONITORING_FORTIGATE_PATH_PATH } from "../../../navigation";
import { fetchFgExits, type FgExit, type FgExits, type FgTopology } from "./api";

/* IT-Monitoring › FortiGate › Internet & Topologie: Ausgang je Netz und Verbindungen. */

const PROFILE_LABELS: Record<string, string> = {
  av: "Virenschutz",
  web: "Web-Filter",
  ips: "IPS",
  app: "Anwendungen",
  dns: "DNS-Filter",
  ssl: "SSL-Prüfung",
  file: "Datei-Filter",
  group: "Profilgruppe",
};

function firstHost(network: string): string {
  const [base] = network.split("/");
  const parts = (base ?? "").split(".").map(Number);
  parts[3] = (parts[3] ?? 0) + 1;
  return parts.join(".");
}

type ExitMode = "alle" | "ja" | "nein";

const EXIT_MODES: { value: ExitMode; label: string }[] = [
  { value: "alle", label: "Alle" },
  { value: "ja", label: "Ins Internet" },
  { value: "nein", label: "Ohne Internet" },
];

/** Verbindungen zwischen denselben zwei Geräten als eine Linie mit allen Angaben. */
export interface Bundle {
  a: string;
  b: string;
  vpn: boolean;
  lines: string[];
}

export function bundleLinks(topology: FgTopology): Bundle[] {
  const bundles = new Map<string, Bundle>();
  for (const link of topology.links) {
    const [a, b] = [link.a, link.b].sort((x, y) => x.localeCompare(y, "de"));
    const key = `${a}|${b}`;
    const bundle = bundles.get(key) ?? { a: a!, b: b!, vpn: false, lines: [] };
    const text = `${link.kind} ${link.label}`.trim();
    if (!bundle.lines.includes(text)) {
      bundle.lines.push(text);
    }
    bundle.vpn = bundle.vpn || link.kind === "IPsec";
    bundles.set(key, bundle);
  }
  return [...bundles.values()];
}

function plural(count: number, one: string, many: string): string {
  return `${count} ${count === 1 ? one : many}`;
}

export function FortigateInternetPage() {
  const [data, setData] = useState<FgExits | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [device, setDevice] = useState("");
  const [mode, setMode] = useState<ExitMode>("alle");
  useEffect(() => {
    let active = true;
    fetchFgExits().then(
      (value) => active && setData(value),
      (caught: unknown) =>
        active && setError(errorText(caught, "Die Daten konnten nicht geladen werden.")),
    );
    return () => {
      active = false;
    };
  }, []);
  const bundles = useMemo(() => (data ? bundleLinks(data.topology) : []), [data]);

  const pick = (name: string) => setDevice((current) => (current === name ? "" : name));

  return (
    <div className="page page-wide fg-page">
      <header className="page-head fg-head">
        <div>
          <p className="module-label">IT-Monitoring · FortiGate</p>
          <h1>Internet &amp; Topologie</h1>
          <p className="page-sub">
            Wie die FortiGates verbunden sind und über welche Firewall jedes interne Netz ins
            Internet kommt. Berechnet aus dem letzten Abruf.
          </p>
        </div>
      </header>
      {error && (
        <p role="alert" className="hint-box hint-bad">
          {error}
        </p>
      )}
      {!data && !error && <Loading page />}
      {data && (
        <>
          <Summary data={data} bundles={bundles} />
          <section className="panel" aria-labelledby="fg-topologie">
            <div className="panel-head fg-topology-head">
              <h2 id="fg-topologie">Topologie</h2>
              <span className="small fg-topology-legend">
                <span className="fg-legend-line" aria-hidden="true" /> Netz oder Route
                <span className="fg-legend-line fg-legend-vpn" aria-hidden="true" /> IPsec
              </span>
            </div>
            <div className="detail-body fg-topology-body">
              {/* Schmal seitlich verschiebbar; mit Tab erreichbar, damit es auch per Tastatur geht */}
              <div
                className="fg-topology-drawing"
                tabIndex={0}
                role="group"
                aria-label="Skizze der Topologie, bei wenig Platz seitlich verschiebbar"
              >
                {data.topology.nodes.length === 0 ? (
                  <p className="empty">Keine Geräte im letzten Abruf.</p>
                ) : (
                  <>
                    <TopologyDiagram
                      topology={data.topology}
                      bundles={bundles}
                      selected={device}
                      onPick={pick}
                    />
                    <p className="small fg-muted">
                      Klick auf ein Gerät zeigt unten nur dessen Netze (auch über „Gerät“ in der
                      Liste).
                    </p>
                  </>
                )}
              </div>
              <div className="fg-topology-side">
                <h3 className="fg-topology-list-title">Verbindungen</h3>
                {bundles.length === 0 &&
                data.topology.nodes.every((node) => node.internet.length === 0) ? (
                  <p className="empty">Keine Verbindungen zwischen den Geräten erkannt.</p>
                ) : (
                  <ul className="fg-topology-list">
                    {data.topology.nodes
                      .filter((node) => node.internet.length > 0)
                      .map((node) => (
                        <li key={`${node.name}-internet`}>
                          <strong>{node.name} ↔ Internet</strong>
                          <span className="small">{node.internet.join(", ")}</span>
                        </li>
                      ))}
                    {bundles.map((bundle) => (
                      <li key={`${bundle.a}-${bundle.b}`}>
                        <strong>
                          {bundle.a} ↔ {bundle.b}
                        </strong>
                        <span className="small">{bundle.lines.join(" · ")}</span>
                      </li>
                    ))}
                  </ul>
                )}
                <p className="small fg-muted">
                  Erkannt aus gemeinsamen Netzen, Gateways statischer Routen und den Gegenstellen
                  der IPsec-Tunnel. {data.limits}
                </p>
              </div>
            </div>
          </section>
          <Exits data={data} device={device} mode={mode} onMode={setMode} onDevice={setDevice} />
        </>
      )}
    </div>
  );
}

function Summary({ data, bundles }: { data: FgExits; bundles: Bundle[] }) {
  const allowed = data.exits.filter((row) => row.allowed).length;
  const closed = data.exits.length - allowed;
  const uplinks = data.topology.nodes.filter((node) => node.internet.length > 0).length;
  const vpn = bundles.filter((bundle) => bundle.vpn).length;
  return (
    <ul className="fg-summary" aria-label="Auf einen Blick">
      <li>
        <span className="fg-summary-value">
          {allowed} <span className="fg-summary-of">von {data.exits.length}</span>
        </span>
        <span className="fg-summary-label">Netze mit Internet</span>
      </li>
      <li>
        <span className="fg-summary-value">{closed}</span>
        <span className="fg-summary-label">Netze ohne Internet</span>
        {closed > 0 && <span className="small">gewollt? Siehe Liste unten</span>}
      </li>
      <li>
        <span className="fg-summary-value">{data.topology.nodes.length}</span>
        <span className="fg-summary-label">Geräte</span>
        <span className="small">{uplinks} mit Internet-Anschluss</span>
      </li>
      <li>
        <span className="fg-summary-value">{bundles.length}</span>
        <span className="fg-summary-label">Verbindungen</span>
        {bundles.length > 0 && <span className="small">davon {vpn} IPsec</span>}
      </li>
    </ul>
  );
}

function Exits({
  data,
  device,
  mode,
  onMode,
  onDevice,
}: {
  data: FgExits;
  device: string;
  mode: ExitMode;
  onMode: (mode: ExitMode) => void;
  onDevice: (device: string) => void;
}) {
  const rows = data.exits.filter(
    (row) =>
      (!device || row.device === device) && (mode === "alle" || (mode === "ja") === row.allowed),
  );
  const devices = [...new Set(rows.map((row) => row.device))];
  return (
    <section className="panel" aria-labelledby="fg-internet-ausgang">
      <div className="panel-head fg-exits-head">
        <div>
          <h2 id="fg-internet-ausgang">
            Internet-Ausgang je Netz <InfoTip term="fortigate.internet-ausgang" />
          </h2>
          <p className="small">
            Geprüft wird je Netz eine Verbindung von der ersten freien Adresse zu {data.probe} (TCP
            443, Stellvertreter für das Internet).
          </p>
        </div>
        <div className="fg-exits-filter">
          <Segmented label="Zeigen" value={mode} options={EXIT_MODES} onChange={onMode} />
          <label className="filter-field">
            Gerät
            <select value={device} onChange={(event) => onDevice(event.target.value)}>
              <option value="">Alle Geräte</option>
              {data.topology.nodes.map((node) => (
                <option key={node.name} value={node.name}>
                  {node.name}
                </option>
              ))}
            </select>
          </label>
        </div>
      </div>
      {data.exits.length === 0 ? (
        <p className="empty">Keine internen Netze gefunden.</p>
      ) : rows.length === 0 ? (
        <p className="empty">Kein Netz passt zur Auswahl.</p>
      ) : (
        <div className="table-wrap table-sticky card-wrap">
          <table className="table-cards fg-table" aria-label="Internet-Ausgang je Netz">
            <thead>
              <tr>
                <th scope="col">Netz</th>
                <th scope="col">Ins Internet</th>
                <th scope="col">Ausgang</th>
                <th scope="col">Policies</th>
                <th scope="col">NAT · Profile</th>
              </tr>
            </thead>
            {devices.map((name) => {
              const own = rows.filter((row) => row.device === name);
              const closed = own.filter((row) => !row.allowed).length;
              return (
                <tbody key={name}>
                  <tr className="card-group fg-exit-group">
                    <th scope="rowgroup" colSpan={5}>
                      {name}{" "}
                      <span className="small">
                        {plural(own.length, "Netz", "Netze")}
                        {closed > 0 && ` · ${closed} ohne Internet`}
                      </span>
                    </th>
                  </tr>
                  {own.map((row) => (
                    <ExitRow key={`${row.device}-${row.interface}`} row={row} probe={data.probe} />
                  ))}
                </tbody>
              );
            })}
          </table>
        </div>
      )}
    </section>
  );
}

function ExitRow({ row, probe }: { row: FgExit; probe: string }) {
  const profiles = Object.entries(row.profiles);
  return (
    <tr>
      <th scope="row">
        {row.network}
        <span className="fg-sub">{row.interface}</span>
      </th>
      <td data-label="Ins Internet">
        {row.allowed ? (
          <span className="pill pill-ok">erlaubt</span>
        ) : (
          <span className="pill pill-bad">nein</span>
        )}
        {!row.allowed && <span className="fg-sub">{row.verdict}</span>}
      </td>
      <td data-label="Ausgang">
        {row.exit || "–"}
        {row.path.length > 1 && <span className="fg-sub">über {row.path.join(" → ")}</span>}
      </td>
      <td data-label="Policies">{row.policies.join(" → ") || "–"}</td>
      <td data-label="NAT · Profile">
        {row.snat || "kein NAT"}
        <span className="fg-sub">
          {profiles.length === 0
            ? "keine Profile"
            : profiles.map(([key, value]) => `${PROFILE_LABELS[key] ?? key}: ${value}`).join(", ")}
        </span>
        <Link
          className="fg-sub"
          to={`${MONITORING_FORTIGATE_PATH_PATH}?quelle=${firstHost(row.network)}&ziel=${probe}&protokoll=tcp&port=443&geraet=${encodeURIComponent(row.device)}`}
        >
          Pfad im Detail
        </Link>
      </td>
    </tr>
  );
}

// --- Skizze ---------------------------------------------------------------------------------

const WIDTH = 860;
const BOX_W = 180;
const BOX_H = 56;
const PER_ROW = 3;
const ROW_GAP = 150;
const TOP = 150;
const LABEL_LINE = 16;
const CHAR_W = 6.8;

interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

function overlaps(a: Box, b: Box, pad = 4): boolean {
  return (
    a.x < b.x + b.w + pad && b.x < a.x + a.w + pad && a.y < b.y + b.h + pad && b.y < a.y + a.h + pad
  );
}

/** Schild neben einer Stelle so verschieben, dass es nichts anderes überdeckt. */
export function placeLabel(
  anchor: { x: number; y: number },
  size: { w: number; h: number },
  taken: Box[],
): Box {
  // Zuerst auf der Stelle, dann darunter, dann darüber
  const steps = [0, 1, -1, 2, -2, 3, -3, 4, -4];
  for (const dy of steps) {
    for (const dx of [0, 1, -1, 2, -2]) {
      const box = {
        x: anchor.x - size.w / 2 + dx * (size.w / 2 + 12),
        y: anchor.y - size.h / 2 + dy * (size.h + 6),
        w: size.w,
        h: size.h,
      };
      if (box.x >= 0 && box.x + box.w <= WIDTH && !taken.some((other) => overlaps(box, other))) {
        return box;
      }
    }
  }
  return { x: anchor.x - size.w / 2, y: anchor.y - size.h / 2, w: size.w, h: size.h };
}

/** Dünne Rechtecke um die geraden Stücke einer Linie, damit Schilder ihnen ausweichen. */
function segmentBoxes(points: [number, number][]): Box[] {
  const boxes: Box[] = [];
  for (let i = 1; i < points.length; i += 1) {
    const [x1, y1] = points[i - 1]!;
    const [x2, y2] = points[i]!;
    boxes.push({
      x: Math.min(x1, x2) - 2,
      y: Math.min(y1, y2) - 2,
      w: Math.abs(x2 - x1) + 4,
      h: Math.abs(y2 - y1) + 4,
    });
  }
  return boxes;
}

function labelSize(lines: string[]): { w: number; h: number } {
  const longest = Math.max(...lines.map((line) => line.length));
  return { w: Math.ceil(longest * CHAR_W) + 14, h: lines.length * LABEL_LINE + 8 };
}

/**
 * Internet oben, Geräte mit Internet-Anschluss in der ersten Reihe, die übrigen darunter (je
 * Reihe höchstens drei). Linien zum Internet über eine Sammelschiene, Verbindungen gebündelt je
 * Gerätepaar; Schilder werden so gesetzt, dass sie weder Geräte noch andere Schilder überdecken.
 */
function TopologyDiagram({
  topology,
  bundles,
  selected,
  onPick,
}: {
  topology: FgTopology;
  bundles: Bundle[];
  selected: string;
  onPick: (name: string) => void;
}) {
  const upper = topology.nodes.filter((node) => node.internet.length > 0);
  const lower = topology.nodes.filter((node) => node.internet.length === 0);
  const rows: (typeof topology.nodes)[] = [];
  for (const group of [upper, lower]) {
    for (let i = 0; i < group.length; i += PER_ROW) {
      rows.push(group.slice(i, i + PER_ROW));
    }
  }
  const position = new Map<string, { x: number; y: number; row: number; col: number }>();
  rows.forEach((row, rowIndex) => {
    row.forEach((node, index) => {
      position.set(node.name, {
        x: Math.round(((index + 1) * WIDTH) / (row.length + 1)),
        y: TOP + rowIndex * ROW_GAP,
        row: rowIndex,
        col: index,
      });
    });
  });
  const internet = { x: WIDTH / 2, y: 30 };
  const busY = TOP - BOX_H / 2 - 44;
  const boxes: Box[] = [
    { x: internet.x - 60, y: internet.y - 16, w: 120, h: 32 },
    ...[...position.values()].map((at) => ({
      x: at.x - BOX_W / 2,
      y: at.y - BOX_H / 2,
      w: BOX_W,
      h: BOX_H,
    })),
  ];
  const taken: Box[] = [...boxes];

  const uplinks = upper.map((node) => {
    const at = position.get(node.name)!;
    if (at.row !== 0) {
      return null;
    }
    const size = labelSize([node.internet.join(", ")]);
    const box = placeLabel(
      { x: at.x + size.w / 2 + 10, y: (busY + at.y - BOX_H / 2) / 2 },
      size,
      taken,
    );
    taken.push(box);
    return { node, at, box };
  });
  const firstRow = rows[0] ?? [];
  const busFrom = Math.min(
    ...firstRow.filter((n) => n.internet.length).map((n) => position.get(n.name)!.x),
    internet.x,
  );
  const busTo = Math.max(
    ...firstRow.filter((n) => n.internet.length).map((n) => position.get(n.name)!.x),
    internet.x,
  );

  // Erst die Linien, dann die Schilder: ein Schild darf keine fremde Linie überdecken
  const shapes = bundles.map((bundle, index) => {
    const a = position.get(bundle.a);
    const b = position.get(bundle.b);
    if (!a || !b) {
      return null;
    }
    let path: string;
    let mid: { x: number; y: number };
    let points: [number, number][];
    if (a.row === b.row) {
      const [left, right] = a.x < b.x ? [a, b] : [b, a];
      if (Math.abs(a.col - b.col) === 1) {
        points = [
          [left.x + BOX_W / 2, left.y],
          [right.x - BOX_W / 2, right.y],
        ];
        mid = { x: (left.x + right.x) / 2, y: left.y };
      } else {
        // Bogen unter der Reihe, damit die Linie kein Gerät dazwischen schneidet
        const dip = left.y + BOX_H / 2 + 46 + (index % 3) * 14;
        path = `M ${left.x} ${left.y + BOX_H / 2} C ${left.x} ${dip}, ${right.x} ${dip}, ${right.x} ${right.y + BOX_H / 2}`;
        mid = { x: (left.x + right.x) / 2, y: (left.y + BOX_H / 2) * 0.25 + dip * 0.75 };
        return { bundle, path, mid, segments: [] as Box[] };
      }
    } else {
      const [top, bottom] = a.row < b.row ? [a, b] : [b, a];
      const y1 = top.y + BOX_H / 2;
      const y2 = bottom.y - BOX_H / 2;
      const turn = (y1 + y2) / 2;
      points =
        top.x === bottom.x
          ? [
              [top.x, y1],
              [bottom.x, y2],
            ]
          : [
              [top.x, y1],
              [top.x, turn],
              [bottom.x, turn],
              [bottom.x, y2],
            ];
      mid = { x: (top.x + bottom.x) / 2, y: turn };
    }
    path = points.map(([x, y], i) => `${i ? "L" : "M"} ${x} ${y}`).join(" ");
    return { bundle, path, mid, segments: segmentBoxes(points) };
  });
  const lines: Box[] = [
    ...segmentBoxes([
      [internet.x, internet.y + 16],
      [internet.x, busY],
    ]),
    ...segmentBoxes([
      [busFrom, busY],
      [busTo, busY],
    ]),
  ];
  const links = shapes.map((shape) => {
    if (!shape) {
      return null;
    }
    const others = shapes.flatMap((other) => (other && other !== shape ? other.segments : []));
    const size = labelSize(shape.bundle.lines);
    const box = placeLabel(shape.mid, size, [...taken, ...lines, ...others]);
    taken.push(box);
    return { bundle: shape.bundle, path: shape.path, box };
  });

  const height = Math.ceil(Math.max(...taken.map((box) => box.y + box.h), 0) + 24);
  return (
    <svg
      className="fg-topology"
      viewBox={`0 0 ${WIDTH} ${height}`}
      role="img"
      aria-label="Skizze der Verbindungen zwischen den FortiGates; die Liste daneben enthält dieselben Angaben."
    >
      {uplinks.some(Boolean) && (
        <>
          <line
            x1={internet.x}
            y1={internet.y + 16}
            x2={internet.x}
            y2={busY}
            className="fg-topology-line fg-topology-wan"
          />
          <line
            x1={busFrom}
            y1={busY}
            x2={busTo}
            y2={busY}
            className="fg-topology-line fg-topology-wan"
          />
        </>
      )}
      {uplinks.map(
        (item) =>
          item && (
            <line
              key={`i-${item.node.name}`}
              x1={item.at.x}
              y1={busY}
              x2={item.at.x}
              y2={item.at.y - BOX_H / 2}
              className="fg-topology-line fg-topology-wan"
            />
          ),
      )}
      {links.map(
        (item) =>
          item && (
            <path
              key={`l-${item.bundle.a}-${item.bundle.b}`}
              d={item.path}
              className={item.bundle.vpn ? "fg-topology-line fg-topology-vpn" : "fg-topology-line"}
            />
          ),
      )}
      <g>
        <rect
          x={internet.x - 60}
          y={internet.y - 16}
          width={120}
          height={32}
          rx={16}
          className="fg-topology-cloud"
        />
        <text x={internet.x} y={internet.y + 5} textAnchor="middle" className="fg-topology-name">
          Internet
        </text>
      </g>
      {topology.nodes.map((node) => {
        const at = position.get(node.name)!;
        const isSelected = selected === node.name;
        return (
          <g
            key={node.name}
            className={isSelected ? "fg-topology-node is-selected" : "fg-topology-node"}
            onClick={() => onPick(node.name)}
          >
            <rect
              x={at.x - BOX_W / 2}
              y={at.y - BOX_H / 2}
              width={BOX_W}
              height={BOX_H}
              rx={8}
              className="fg-topology-box"
            />
            <text x={at.x} y={at.y + 5} textAnchor="middle" className="fg-topology-name">
              {node.name}
            </text>
          </g>
        );
      })}
      {[
        ...uplinks.filter(Boolean).map((item) => ({
          key: `w-${item!.node.name}`,
          box: item!.box,
          lines: [item!.node.internet.join(", ")],
          vpn: false,
        })),
        ...links.filter(Boolean).map((item) => ({
          key: `t-${item!.bundle.a}-${item!.bundle.b}`,
          box: item!.box,
          lines: item!.bundle.lines,
          vpn: item!.bundle.vpn,
        })),
      ].map((label) => (
        <g
          key={label.key}
          className={label.vpn ? "fg-topology-tag fg-topology-tag-vpn" : "fg-topology-tag"}
        >
          <rect x={label.box.x} y={label.box.y} width={label.box.w} height={label.box.h} rx={6} />
          {label.lines.map((line, index) => (
            <text
              key={line}
              x={label.box.x + label.box.w / 2}
              y={label.box.y + 4 + LABEL_LINE * (index + 1) - 4}
              textAnchor="middle"
            >
              {line}
            </text>
          ))}
        </g>
      ))}
    </svg>
  );
}
