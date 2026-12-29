import type { ReactNode } from "react";
import type { WhatsNewArt as ArtKey } from "../whats-new";

/*
 * Gezeichnete Grafiken für „Was ist neu“ (keine Screenshots, nur Platzhalter-Daten). Die Farben
 * kommen aus den Klassen in styles.css (hell und dunkel). Die Bewegung läuft einmal beim
 * Erscheinen; bei „Bewegung reduzieren“ steht gleich das fertige Bild.
 */

const d = (seconds: number) => ({ animationDelay: `${seconds}s` });

function Bestand() {
  const rows: [string, number, number][] = [
    ["Zeiterfassung Plus", 118, 120],
    ["Kreativ-Suite", 9, 10],
    ["Projektplaner Cloud", 31, 50],
  ];
  return (
    <>
      {rows.map(([name, used, total], index) => {
        const y = 36 + index * 68;
        const warn = used / total > 0.9;
        return (
          <g key={name}>
            <rect x="40" y={y} width="400" height="56" rx="10" className="wn-card" />
            <rect x="56" y={y + 16} width="24" height="24" rx="6" className="wn-soft" />
            <text x="92" y={y + 25} className="wn-text wn-strong">
              {name}
            </text>
            <text x="92" y={y + 42} className="wn-text wn-small wn-muted">
              {used} von {total} Lizenzen
            </text>
            <rect x="224" y={y + 34} width="200" height="6" rx="3" className="wn-track" />
            <rect
              x="224"
              y={y + 34}
              width={Math.round((200 * used) / total)}
              height="6"
              rx="3"
              className={`wn-bar ${warn ? "wn-warn-fill" : "wn-primary-fill"}`}
              style={d(0.2 + index * 0.25)}
            />
          </g>
        );
      })}
      <g className="wn-fade" style={d(1.2)}>
        <rect x="290" y="12" width="160" height="24" rx="12" className="wn-warn-soft" />
        <text
          x="370"
          y="28"
          textAnchor="middle"
          className="wn-text wn-small wn-strong wn-warn-text"
        >
          Kündigung in 90 Tagen
        </text>
      </g>
    </>
  );
}

function Abgleich() {
  const left = ["Tom Test", "Eva Probe", "Max Muster", "Lea Leser"];
  const right = ["Tom Test", "Eva Probe", "Max Muster", "Ina Beispiel"];
  const column = (x: number, title: string, names: string[]) => (
    <g>
      <rect x={x} y="30" width="170" height="200" rx="12" className="wn-card" />
      <text x={x + 16} y="56" className="wn-text wn-strong">
        {title}
      </text>
      {names.map((name, index) => (
        <g key={name}>
          <circle cx={x + 24} cy={84 + index * 32} r="10" className="wn-soft" />
          <text x={x + 42} y={88 + index * 32} className="wn-text wn-small">
            {name}
          </text>
        </g>
      ))}
    </g>
  );
  return (
    <>
      {column(30, "Nutzerliste", left)}
      {column(280, "Entra-Gruppe", right)}
      {[0, 1, 2].map((index) => (
        <path
          key={index}
          d={`M200 ${84 + index * 32}h80`}
          className="wn-draw wn-ok-stroke"
          style={d(0.2 + index * 0.3)}
        />
      ))}
      <path d="M200 180h80" className="wn-draw wn-warn-stroke" style={d(1.1)} />
      <g className="wn-pop" style={d(1.6)}>
        <circle cx="240" cy="180" r="13" className="wn-warn-soft wn-warn-stroke" />
        <text x="240" y="185" textAnchor="middle" className="wn-text wn-strong wn-warn-text">
          !
        </text>
      </g>
      <g className="wn-fade" style={d(2)}>
        <rect x="150" y="240" width="180" height="26" rx="13" className="wn-warn-soft" />
        <text
          x="240"
          y="257"
          textAnchor="middle"
          className="wn-text wn-small wn-strong wn-warn-text"
        >
          2 Abweichungen klären
        </text>
      </g>
    </>
  );
}

function Ticket() {
  return (
    <>
      <rect x="40" y="26" width="400" height="230" rx="12" className="wn-card" />
      <text x="60" y="54" className="wn-text wn-small wn-muted">
        Ticket #1042
      </text>
      <text x="60" y="76" className="wn-text wn-title">
        Kann nicht stempeln
      </text>
      <rect x="60" y="90" width="230" height="8" rx="4" className="wn-track" />
      <rect x="60" y="106" width="180" height="8" rx="4" className="wn-track" />
      <g className="wn-fade" style={d(0.5)}>
        <rect x="60" y="134" width="360" height="100" rx="10" className="wn-soft" />
        <text x="76" y="158" className="wn-text wn-small wn-strong wn-primary-text">
          Vorschlag
        </text>
        <text x="76" y="180" className="wn-text">
          Gehört das Ticket zu Zeiterfassung Plus?
        </text>
        <text x="76" y="198" className="wn-text wn-small wn-muted">
          „stempeln“ im Ticket (eigenes Stichwort)
        </text>
        <g className="wn-click" style={d(0.5)}>
          <rect x="76" y="208" width="84" height="20" rx="6" className="wn-primary-fill" />
          <text x="118" y="222" textAnchor="middle" className="wn-text wn-small wn-on-primary">
            Verknüpfen
          </text>
        </g>
      </g>
    </>
  );
}

function Projekt() {
  return (
    <>
      <path d="M50 150h380" className="wn-line" />
      <circle cx="80" cy="150" r="10" className="wn-primary-fill" />
      <circle cx="240" cy="150" r="10" className="wn-primary-fill" />
      <text x="80" y="182" textAnchor="middle" className="wn-text wn-small wn-muted">
        Start
      </text>
      <text x="240" y="182" textAnchor="middle" className="wn-text wn-small wn-muted">
        Einführung
      </text>
      <circle cx="400" cy="150" r="13" className="wn-move wn-ok-fill" style={d(0.3)} />
      <text x="400" y="186" textAnchor="middle" className="wn-text wn-small wn-strong wn-ok-text">
        Abschluss
      </text>
      <rect x="40" y="40" width="170" height="64" rx="10" className="wn-card" />
      <text x="56" y="64" className="wn-text wn-strong">
        Zeiterfassung Plus
      </text>
      <text x="56" y="88" className="wn-text wn-small wn-muted">
        Ablösung
      </text>
      <path d="M214 72h52" className="wn-fade wn-arrow" style={d(0.2)} />
      <rect x="270" y="40" width="170" height="64" rx="10" className="wn-card" />
      <text x="286" y="64" className="wn-text wn-strong">
        Zeiterfassung Neo
      </text>
      <text x="286" y="88" className="wn-text wn-small wn-primary-text">
        Einführung
      </text>
      <g className="wn-fade" style={d(2)}>
        <rect x="230" y="206" width="220" height="54" rx="10" className="wn-ok-soft" />
        <text x="244" y="228" className="wn-text wn-small wn-strong wn-ok-text">
          Vorschlag zum Abschluss
        </text>
        <text x="244" y="246" className="wn-text wn-small">
          Neo in Betrieb, Plus außer Betrieb
        </text>
      </g>
    </>
  );
}

function Inhalt() {
  const lines = [40, 72, 120, 152, 200];
  const toc = ["Überblick", "Zeitplan", "Täglich", "Wiederherstellung"];
  return (
    <>
      <rect x="20" y="20" width="290" height="240" rx="12" className="wn-card" />
      {lines.map((y, index) => (
        <rect
          key={y}
          x="40"
          y={y}
          width={index % 2 === 0 ? 160 : 240}
          height={index % 2 === 0 ? 12 : 8}
          rx="4"
          className={index % 2 === 0 ? "wn-strong-fill" : "wn-track"}
        />
      ))}
      <rect x="326" y="20" width="134" height="140" rx="12" className="wn-card" />
      <text x="340" y="44" className="wn-text wn-small wn-strong">
        Auf dieser Seite
      </text>
      {toc.map((name, index) => (
        <g key={name} className="wn-fade" style={d(0.2 + index * 0.2)}>
          <rect
            x="340"
            y={58 + index * 24}
            width="3"
            height="18"
            className={index === 2 ? "wn-primary-fill" : "wn-track"}
          />
          <text
            x={index === 2 ? 360 : 350}
            y={71 + index * 24}
            className={`wn-text wn-small${index === 2 ? " wn-strong" : " wn-muted"}`}
          >
            {name}
          </text>
        </g>
      ))}
      <g className="wn-fade" style={d(1.2)}>
        <rect x="326" y="172" width="134" height="88" rx="12" className="wn-card" />
        <text x="340" y="196" className="wn-text wn-small wn-strong">
          Kommentare
        </text>
        <rect x="340" y="208" width="104" height="8" rx="4" className="wn-track" />
        <rect x="340" y="224" width="80" height="8" rx="4" className="wn-track" />
      </g>
    </>
  );
}

function Hinweis() {
  return (
    <>
      <rect x="20" y="20" width="440" height="240" rx="12" className="wn-card" />
      {[0, 1, 2, 3].map((index) => (
        <rect
          key={index}
          x={44 + (index % 2) * 140}
          y={44 + Math.floor(index / 2) * 70}
          width="124"
          height="56"
          rx="8"
          className="wn-soft"
        />
      ))}
      <g className="wn-rise" style={d(0.4)}>
        <rect x="236" y="170" width="208" height="74" rx="10" className="wn-card wn-raised" />
        <text x="252" y="194" className="wn-text wn-small wn-strong">
          Neue Version verfügbar
        </text>
        <rect x="252" y="210" width="76" height="22" rx="6" className="wn-track" />
        <g className="wn-click" style={d(0.8)}>
          <rect x="336" y="210" width="92" height="22" rx="6" className="wn-primary-fill" />
          <text x="382" y="225" textAnchor="middle" className="wn-text wn-small wn-on-primary">
            Neu laden
          </text>
        </g>
      </g>
    </>
  );
}

function Netzplan() {
  const switches = [40, 144, 248, 352];
  return (
    <>
      <path
        d="M240 58V96M84 158V132H396V158M188 132V158M292 132V158M240 126V132"
        className="wn-line"
      />
      <path d="M240 58V96M240 126V132H292V158" className="wn-line wn-line-on" />
      <rect x="180" y="26" width="120" height="32" rx="8" className="wn-primary-fill" />
      <text x="240" y="46" textAnchor="middle" className="wn-text wn-small wn-strong wn-on-primary">
        Firewall
      </text>
      <rect x="180" y="94" width="120" height="32" rx="8" className="wn-card" />
      <text x="240" y="114" textAnchor="middle" className="wn-text wn-small wn-strong">
        Core-Switch
      </text>
      {switches.map((x, index) => (
        <g key={x}>
          <rect x={x} y="158" width="88" height="30" rx="8" className="wn-card" />
          <text x={x + 44} y="177" textAnchor="middle" className="wn-text wn-small">
            Switch {index + 1}
          </text>
        </g>
      ))}
      <g className="wn-fade" style={d(0.6)}>
        <path d="M292 188V214" className="wn-line" />
        <rect x="248" y="214" width="88" height="30" rx="8" className="wn-warn-soft" />
        <text
          x="292"
          y="233"
          textAnchor="middle"
          className="wn-text wn-small wn-strong wn-warn-text"
        >
          ohne Netz
        </text>
      </g>
    </>
  );
}

const ART: Record<ArtKey, () => ReactNode> = {
  bestand: Bestand,
  abgleich: Abgleich,
  ticket: Ticket,
  projekt: Projekt,
  inhalt: Inhalt,
  hinweis: Hinweis,
  netzplan: Netzplan,
};

/** Grafik einer Folie; `label` beschreibt sie für Screenreader. */
export function WhatsNewArtwork({ art, label }: { art: ArtKey; label: string }) {
  const Art = ART[art];
  return (
    <svg className="wn-art" role="img" aria-label={label} viewBox="0 0 480 280">
      <Art />
    </svg>
  );
}
