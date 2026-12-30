/** Anschlüsse mit Zeichnung und verständlichem Namen, bei LWL getrennt nach Schacht und Buchse, bei
 * Strom nach „Strom rein“ und „Strom raus“ */
import { PORT_FORMS, type PortForm } from "./plugs";

const METAL = "#c9d1da";
const EDGE = "#5b6675";
const HOLE = "#14181f";
const GROUPS = [
  ["netz", "Netzwerk", ""],
  ["schacht", "LWL: Schacht für Module", "Hier kommt erst ein Modul hinein, dann das Kabel."],
  ["buchse", "LWL: feste Buchse", "Hier steckst du das Kabel direkt ein, meist am Patchfeld."],
  ["ein", "Strom rein", "Hier kommt das Netzkabel des Geräts hinein. Man sieht Stifte."],
  ["aus", "Strom raus", "Hier steckst du andere Geräte ein. Man sieht Schlitze oder Löcher."],
] as const;

/** Drei Stifte oder Schlitze; bei C19 und C20 liegen sie längs */
function Contacts({ big, color }: { big: boolean; color: string }) {
  const [w, h] = big ? [8, 3.4] : [3.4, 8];
  return [
    [13, 20],
    [35, 20],
    [24, 12],
  ].map(([x = 0, y = 0]) => (
    <rect key={x} x={x - w / 2} y={y - h / 2} width={w} height={h} rx="0.8" fill={color} />
  ));
}

function Iec({ plug }: { plug: string }) {
  const big = plug === "C19" || plug === "C20";
  const inlet = plug === "C14" || plug === "C20";
  return (
    <>
      <path
        d={big ? "M3 2h42v30H3z" : "M12 3h24l7 7v21H5V10z"}
        fill={inlet ? HOLE : "#dbe1e8"}
        stroke={EDGE}
        strokeWidth="1.5"
        strokeLinejoin="round"
      />
      {!inlet && <path d={big ? "M7 6h34v21H7z" : "M14 6h20l5 5v16H9V11z"} fill="#3a4454" />}
      <Contacts big={big} color={inlet ? "#e8edf3" : "#05070a"} />
    </>
  );
}

/** Einschub für ein Modul mit dem Bügel, an dem man es herauszieht */
function Cage({ x, w }: { x: number; w: number }) {
  return (
    <>
      <rect x={x} y="8" width={w} height="18" rx="1.5" fill={METAL} stroke={EDGE} />
      <rect x={x + 3} y="11" width={w - 6} height="12" fill={HOLE} />
      <rect x={x + 7} y="19" width={w - 14} height="2" fill="#6b7688" />
    </>
  );
}

/** Zwei Buchsen in einer Kupplung; `size`: Öffnung */
function Pair({ size, color }: { size: number; color: string }) {
  const gap = size > 12 ? 5 : 3;
  const left = 24 - gap / 2 - size;
  return (
    <>
      <rect
        x={left - 3}
        y={17 - size / 2 - 3}
        width={size * 2 + gap + 6}
        height={size + 6}
        rx="1.5"
        fill={color}
        stroke={EDGE}
      />
      {[left, 24 + gap / 2].map((x) => (
        <g key={x}>
          <rect x={x} y={17 - size / 2} width={size} height={size} fill={HOLE} />
          <circle cx={x + size / 2} cy="17" r="2" fill="#eef2f7" />
        </g>
      ))}
    </>
  );
}

const DRAWINGS: Record<string, React.ReactNode> = {
  kupfer: (
    <>
      <rect x="9" y="4" width="30" height="26" rx="2" fill={METAL} stroke={EDGE} />
      <path d="M13 9h22v12h-4v3h-3v3h-8v-3h-3v-3h-4z" fill={HOLE} />
      {[15.5, 18.5, 21.5, 24.5, 27.5, 30.5].map((x) => (
        <rect key={x} x={x} y="9" width="1.6" height="5" fill="#e3b341" />
      ))}
    </>
  ),
  // Eine Faser mit Mantel: Die Form ist offen
  lwl: (
    <>
      <path d="M4 26C14 26 14 9 26 9" fill="none" stroke="#e0a21b" strokeWidth="5" />
      <path d="M26 9h12" stroke="#7fd4e8" strokeWidth="2.5" />
      <circle cx="41" cy="9" r="3" fill="#7fd4e8" stroke={EDGE} />
    </>
  ),
  "lwl:SFP": <Cage x={10} w={28} />,
  "lwl:QSFP": <Cage x={2} w={44} />,
  "lwl:LC": <Pair size={8} color="#7db2e8" />,
  "lwl:SC": <Pair size={15} color="#7db2e8" />,
  "lwl:ST": [13, 35].map((x) => (
    <g key={x}>
      <path d={`M${x - 1.5} 5h3v24h-3z`} fill={METAL} stroke={EDGE} />
      <circle cx={x} cy="17" r="9" fill={METAL} stroke={EDGE} />
      <circle cx={x} cy="17" r="5.5" fill={HOLE} />
      <circle cx={x} cy="17" r="2" fill="#eef2f7" />
    </g>
  )),
  "lwl:E2000": (
    <>
      <rect x="3" y="5" width="42" height="24" rx="1.5" fill="#8fcfa2" stroke={EDGE} />
      {[6.5, 26.5].map((x) => (
        <g key={x}>
          <rect x={x} y="9" width="15" height="16" fill={HOLE} />
          {/* Klappe, einen Spalt offen */}
          <path d={`M${x} 9h15l-2.5 11h-10z`} fill="#eef2f7" stroke={EDGE} />
        </g>
      ))}
    </>
  ),
  "lwl:MPO": (
    <>
      <path d="M8 9h12V6h8v3h12v17H8z" fill={METAL} stroke={EDGE} />
      <rect x="11" y="12" width="26" height="11" rx="1" fill={HOLE} />
      {[14, 17.4, 20.8, 24.2, 27.6, 31, 34.4].map((x) => (
        <circle key={x} cx={x} cy="17.5" r="1.1" fill="#7fd4e8" />
      ))}
    </>
  ),
  stacking: (
    <>
      <rect x="2" y="8" width="44" height="18" rx="1.5" fill={METAL} stroke={EDGE} />
      <rect x="4.5" y="11" width="18" height="12" fill={HOLE} />
      <rect x="25.5" y="11" width="18" height="12" fill={HOLE} />
      <path d="M8 20h11M29 20h11" stroke="#6b7688" strokeWidth="2" />
    </>
  ),
  "strom:Schuko": (
    <>
      <circle cx="24" cy="17" r="15" fill="#f1f4f8" stroke={EDGE} />
      <circle cx="24" cy="17" r="11.5" fill="#dbe1e8" stroke="#8a95a5" />
      <circle cx="18.5" cy="17" r="2.2" fill={HOLE} />
      <circle cx="29.5" cy="17" r="2.2" fill={HOLE} />
      <path d="M22 5.5h4v3h-4zM22 25.5h4v3h-4z" fill="#b98324" />
    </>
  ),
};
for (const plug of ["C13", "C14", "C19", "C20"]) {
  DRAWINGS[`strom:${plug}`] = <Iec plug={plug} />;
}
/** Eigene Art oder unbekannte Steckerform */
const OTHER = (
  <rect
    x="9"
    y="6"
    width="30"
    height="22"
    rx="3"
    fill="none"
    stroke="currentColor"
    strokeWidth="2"
    strokeDasharray="4 3"
  />
);

/** Zeichnung einer Anschlussart; schmückend, der Name steht immer daneben */
export function PortDrawing({ art }: { art: string }) {
  return (
    <svg className="port-drawing" viewBox="0 0 48 34" aria-hidden="true">
      {DRAWINGS[art] ?? OTHER}
    </svg>
  );
}

/** Auswahl mit Zeichnungen. `only`: nur diese, ohne Überschriften; `kind`: nur die
 * Steckerformen dieser Art */
export function PortFormChoice({
  value,
  only,
  kind,
  onPick,
}: {
  value?: string;
  only?: readonly string[];
  kind?: string;
  onPick: (form: PortForm) => void;
}) {
  return (
    <div className="port-forms">
      {GROUPS.map(([group, title, hint]) => {
        const forms = PORT_FORMS.filter(
          (form) =>
            form.group === group &&
            (!only || only.includes(form.key)) &&
            (!kind || (form.kind === kind && form.plug !== "")),
        );
        return (
          forms.length > 0 && (
            <div key={group} role="group" aria-label={title}>
              {!only && (
                <p className="port-forms-title">
                  <strong>{title}</strong>
                  {hint && <span> {hint}</span>}
                </p>
              )}
              <div className="port-forms-list">
                {forms.map((form) => (
                  <button
                    key={form.key}
                    type="button"
                    className="port-form"
                    aria-pressed={value === form.key}
                    title={form.text}
                    onClick={() => onPick(form)}
                  >
                    <PortDrawing art={form.key} />
                    <span>
                      <strong>{form.name}</strong> <small>{form.short}</small>
                    </span>
                  </button>
                ))}
              </div>
            </div>
          )
        );
      })}
    </div>
  );
}
