import type { MouseEvent, ReactNode } from "react";
import { Icon, type IconName } from "../../components/Icon";
import { isPlainClick } from "../../components/Link";
import type { PathStep } from "../../handbook";

/*
 * Grafiken im Handbuch als SVG mit den Farben der Werkbank, damit sie hell und dunkel passen.
 * Jede gibt es in zwei Anordnungen, breit und schmal; welche zu sehen ist, entscheidet die
 * Breite der Seite (styles.css, .handbook-figure).
 */

interface Shape {
  x: number;
  y: number;
  w: number;
  h: number;
}

function Drawing({
  id,
  layout,
  size,
  children,
}: {
  id: string;
  layout: "wide" | "narrow";
  size: readonly [number, number];
  children: ReactNode;
}) {
  return (
    <svg className={`figure-${layout}`} viewBox={`0 0 ${size[0]} ${size[1]}`}>
      <defs>
        <marker
          id={id}
          viewBox="0 0 8 8"
          refX="7"
          refY="4"
          markerWidth="8"
          markerHeight="8"
          orient="auto-start-reverse"
        >
          <path d="M0 0L8 4L0 8z" className="figure-tip" />
        </marker>
      </defs>
      {children}
    </svg>
  );
}

function Box({
  x,
  y,
  w,
  h,
  kind,
  label,
  labelY = 22,
}: Shape & { kind: string; label: string; labelY?: number }) {
  return (
    <>
      <rect x={x} y={y} width={w} height={h} rx="8" className={`figure-${kind}`} />
      <text x={x + 12} y={y + labelY}>
        {label}
      </text>
    </>
  );
}

function Ports({
  x,
  y,
  count,
  used,
}: {
  x: number;
  y: number;
  count: number;
  used: readonly number[];
}) {
  return Array.from({ length: count }, (_, index) => (
    <rect
      key={index}
      x={x + index * 21}
      y={y}
      width="14"
      height="14"
      rx="2"
      className={used.includes(index) ? "figure-port is-used" : "figure-port"}
    />
  ));
}

function Note({ x, y, children }: { x: number; y: number; children: string }) {
  return (
    <text x={x} y={y} className="figure-note">
      {children}
    </text>
  );
}

function Arrows({ marker, paths }: { marker: string; paths: readonly string[] }) {
  return paths.map((d) => (
    <path key={d} d={d} className="figure-arrow" markerEnd={`url(#${marker})`} />
  ));
}

function OverviewWide() {
  const marker = "handbuch-uebersicht-breit";
  return (
    <Drawing id={marker} layout="wide" size={[760, 476]}>
      <Box x={8} y={8} w={432} h={402} kind="place" label="Standort" />
      <Box x={24} y={42} w={400} h={354} kind="place" label="Etage" />
      <Box x={40} y={76} w={368} h={306} kind="room" label="Technikraum" />
      <Box x={56} y={110} w={336} h={258} kind="rack" label="Rack" />
      <Box x={72} y={144} w={304} h={74} kind="device" label="Patchfeld" />
      <Ports x={84} y={188} count={13} used={[4, 11]} />
      <Box x={72} y={264} w={304} h={88} kind="device" label="Switch" />
      <Ports x={84} y={318} count={13} used={[4, 6]} />
      <path d="M175 202V318" className="figure-cable" />
      <Note x={188} y={246}>
        Kabel
      </Note>
      <path d="M322 188V166H470" className="figure-cable is-fixed" />
      <Note x={480} y={162}>
        Feste Leitung zum Patchfeld in
      </Note>
      <Note x={480} y={180}>
        einem anderen Raum
      </Note>
      <Box x={480} y={210} w={272} h={140} kind="parent" label="Übergeordnetes Netz" />
      <Box x={494} y={242} w={244} h={96} kind="net" label="Netz" />
      <Box x={508} y={276} w={216} h={44} kind="address" label="IP-Adresse" labelY={27} />
      <Box x={480} y={414} w={272} h={48} kind="vlan" label="VLAN" labelY={29} />
      <Arrows marker={marker} paths={["M508 298H378", "M616 414V340", "M480 438H217V334"]} />
      <Note x={628} y={386}>
        eins je Netz
      </Note>
      <Note x={230} y={430}>
        an Anschlüssen des Switches
      </Note>
    </Drawing>
  );
}

function OverviewNarrow() {
  const marker = "handbuch-uebersicht-schmal";
  return (
    <Drawing id={marker} layout="narrow" size={[340, 624]}>
      <Box x={4} y={4} w={332} h={366} kind="place" label="Standort" />
      <Box x={14} y={36} w={312} h={326} kind="place" label="Etage" />
      <Box x={24} y={68} w={292} h={286} kind="room" label="Technikraum" />
      <Box x={34} y={100} w={272} h={246} kind="rack" label="Rack" />
      <Box x={44} y={134} w={252} h={70} kind="device" label="Patchfeld" />
      <Ports x={54} y={176} count={11} used={[4, 9]} />
      <Box x={44} y={252} w={252} h={82} kind="device" label="Switch" />
      <Ports x={54} y={306} count={11} used={[1, 4]} />
      <path d="M145 190V306" className="figure-cable" />
      <Note x={98} y={234}>
        Kabel
      </Note>
      <path d="M250 176V156H286" className="figure-cable is-fixed" />
      <Note x={164} y={222}>
        Feste Leitung in anderen
      </Note>
      <Note x={164} y={240}>
        Raum (gestrichelt)
      </Note>
      <Box x={4} y={430} w={104} h={60} kind="vlan" label="VLAN" labelY={34} />
      <Box x={132} y={414} w={204} h={200} kind="parent" label="Übergeordnetes Netz" />
      <Box x={144} y={448} w={180} h={154} kind="net" label="Netz" />
      <Box x={156} y={520} w={156} h={64} kind="address" label="IP-Adresse" labelY={37} />
      <Arrows marker={marker} paths={["M108 468H142", "M82 430V322", "M302 520V400H270V336"]} />
    </Drawing>
  );
}

const OVERVIEW_TEXT =
  "Übersicht: Ein Standort hat Etagen, darauf Technikräume, darin Racks mit Geräten wie Patchfeld und Switch. Patchkabel verbinden Anschlüsse im Raum, feste Leitungen führen zu Patchfeldern in anderen Räumen. Eine IP-Adresse liegt in einem Netz, das in einem übergeordneten Netz liegen kann, und gehört zu einem Gerät. Ein VLAN gehört zu Netzen und zu Anschlüssen von Switches.";

/** Wie Standorte, Racks, Netze und VLANs zusammenhängen. */
export function OverviewFigure() {
  return (
    <div className="handbook-figure" role="img" aria-label={OVERVIEW_TEXT}>
      <OverviewWide />
      <OverviewNarrow />
    </div>
  );
}

/** Beschriftung (je Zeile höchstens etwa 16 Zeichen) und Symbol der zehn Schritte. */
export const FLOW_BOXES: readonly { lines: readonly string[]; icon: IconName }[] = [
  { lines: ["Standort und", "Technikräume"], icon: "ort-standort" },
  { lines: ["Abteilungen und", "Namen für Racks"], icon: "posten" },
  { lines: ["Pflegebereiche"], icon: "schloss" },
  { lines: ["VLANs"], icon: "ort-etage" },
  { lines: ["Netze"], icon: "netzwerk" },
  { lines: ["Racks"], icon: "rack" },
  { lines: ["Geräte"], icon: "stapel" },
  { lines: ["Leitungen", "und Kabel"], icon: "link" },
  { lines: ["IP-Adressen", "zuordnen"], icon: "standort" },
  { lines: ["VLANs an den", "Switches"], icon: "einstellungen" },
];

/** Kennung eines Schritts auf der Seite, Ziel der Ablaufgrafik. */
export function stepId(index: number): string {
  return `schritt-${index + 1}`;
}

function goToStep(event: MouseEvent<HTMLAnchorElement>, index: number): void {
  // Neues Tab und Ähnliches bleiben beim Browser
  if (!isPlainClick(event)) {
    return;
  }
  event.preventDefault();
  const target = document.getElementById(stepId(index));
  const calm = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  target?.scrollIntoView({ behavior: calm ? "auto" : "smooth" });
  target?.focus({ preventScroll: true });
}

function FlowBox({
  index,
  steps,
  shape,
  icon = true,
}: {
  index: number;
  steps: readonly PathStep[];
  shape: readonly [x: number, y: number, w: number, h: number];
  icon?: boolean;
}) {
  const step = steps[index];
  const box = FLOW_BOXES[index];
  if (!step || !box) {
    return null;
  }
  const [x, y, w, h] = shape;
  const middle = y + h / 2;
  return (
    <a
      href={`#${stepId(index)}`}
      aria-label={`${index + 1} ${box.lines.join(" ")}${step.optional ? ", freiwillig" : ""}`}
      onClick={(event) => goToStep(event, index)}
    >
      <rect
        x={x}
        y={y}
        width={w}
        height={h}
        rx="10"
        className={step.optional ? "figure-step is-optional" : "figure-step"}
      />
      <circle cx={x + 23} cy={middle} r="14" className="figure-number" />
      <text x={x + 23} y={middle + 5} textAnchor="middle" className="figure-digit">
        {index + 1}{" "}
      </text>
      {box.lines.map((line, position) => (
        <text key={line} x={x + 46} y={middle + 5 + (position - (box.lines.length - 1) / 2) * 18}>
          {line}{" "}
        </text>
      ))}
      {icon && (
        <g transform={`translate(${x + w - 32} ${middle - 10})`} className="figure-icon">
          <Icon name={box.icon} />
        </g>
      )}
    </a>
  );
}

function Lane({ x, y, w, h, label }: Shape & { label: string }) {
  return (
    <>
      <rect x={x} y={y} width={w} height={h} rx="12" className="figure-lane" />
      <text x={x + 14} y={y + 24}>
        {label}
      </text>
    </>
  );
}

function Finish({ x, y, w, h }: Shape) {
  const middle = y + h / 2;
  return (
    <>
      <rect x={x} y={y} width={w} height={h} rx="10" className="figure-finish" />
      <path d={`M${x + 15} ${middle}l6 6l11-12`} className="figure-check" />
      <text x={x + 46} y={middle + 5} className="figure-finish-label">
        Fertiges Rack
      </text>
    </>
  );
}

function FlowWide({ steps }: { steps: readonly PathStep[] }) {
  const marker = "handbuch-ablauf-breit";
  return (
    <Drawing id={marker} layout="wide" size={[760, 530]}>
      <Lane x={8} y={116} w={352} h={290} label="Netz" />
      <Lane x={400} y={116} w={352} h={290} label="Racks" />
      <path d="M576 406V430H184" className="figure-arrow" />
      <Arrows
        marker={marker}
        paths={[
          "M224 40H270",
          "M488 40H534",
          "M644 72V94H184V114",
          "M576 94V114",
          "M184 216V236",
          "M576 216V236",
          "M576 302V322",
          "M184 406V430H116V454",
          "M224 488H270",
          "M488 488H534",
        ]}
      />
      <FlowBox index={0} steps={steps} shape={[8, 8, 216, 64]} />
      <FlowBox index={1} steps={steps} shape={[272, 8, 216, 64]} />
      <FlowBox index={2} steps={steps} shape={[536, 8, 216, 64]} />
      <FlowBox index={3} steps={steps} shape={[24, 152, 320, 64]} />
      <FlowBox index={4} steps={steps} shape={[24, 238, 320, 64]} />
      <FlowBox index={5} steps={steps} shape={[416, 152, 320, 64]} />
      <FlowBox index={6} steps={steps} shape={[416, 238, 320, 64]} />
      <FlowBox index={7} steps={steps} shape={[416, 324, 320, 64]} />
      <FlowBox index={8} steps={steps} shape={[8, 456, 216, 64]} />
      <FlowBox index={9} steps={steps} shape={[272, 456, 216, 64]} />
      <Finish x={536} y={456} w={216} h={64} />
    </Drawing>
  );
}

function FlowNarrow({ steps }: { steps: readonly PathStep[] }) {
  const marker = "handbuch-ablauf-schmal";
  return (
    <Drawing id={marker} layout="narrow" size={[340, 792]}>
      <Lane x={4} y={250} w={160} h={286} label="Netz" />
      <Lane x={176} y={250} w={160} h={286} label="Racks" />
      <path d="M256 536V552H170" className="figure-arrow" />
      <Arrows
        marker={marker}
        paths={[
          "M170 64V80",
          "M170 142V158",
          "M170 220V234H84V248",
          "M170 234H256V248",
          "M84 350V368",
          "M256 350V368",
          "M256 434V452",
          "M84 536V552H170V568",
          "M170 630V646",
          "M170 708V724",
        ]}
      />
      <FlowBox index={0} steps={steps} shape={[4, 4, 332, 60]} />
      <FlowBox index={1} steps={steps} shape={[4, 82, 332, 60]} />
      <FlowBox index={2} steps={steps} shape={[4, 160, 332, 60]} />
      <FlowBox index={3} steps={steps} shape={[10, 286, 148, 64]} icon={false} />
      <FlowBox index={4} steps={steps} shape={[10, 370, 148, 64]} icon={false} />
      <FlowBox index={5} steps={steps} shape={[182, 286, 148, 64]} icon={false} />
      <FlowBox index={6} steps={steps} shape={[182, 370, 148, 64]} icon={false} />
      <FlowBox index={7} steps={steps} shape={[182, 454, 148, 64]} icon={false} />
      <FlowBox index={8} steps={steps} shape={[4, 570, 332, 60]} />
      <FlowBox index={9} steps={steps} shape={[4, 648, 332, 60]} />
      <Finish x={4} y={726} w={332} h={60} />
    </Drawing>
  );
}

/** Die Schritte derselben Seite als Ablauf; ein Klick springt zum Schritt. */
export function FlowFigure({ steps }: { steps: readonly PathStep[] }) {
  return (
    <figure className="handbook-figure" aria-label={`Ablauf in ${steps.length} Schritten`}>
      <FlowWide steps={steps} />
      <FlowNarrow steps={steps} />
      <figcaption>
        Gestrichelt: freiwillig. „Netz“ und „Racks“ kannst du auch gleichzeitig erledigen. Ein Klick
        führt zum Schritt.
      </figcaption>
    </figure>
  );
}
