/** Was eine LWL-Leitung oder ein ganzer Weg voraussichtlich überträgt. Gerechnet wird auf dem
 *  Server (reach.py), hier steht nur, wie es gezeigt wird. */
import type { ReactNode } from "react";
import { Icon } from "../../components/Icon";
import { InfoTip } from "../../components/InfoTip";
import { formatDay } from "../inventory/api";
import type { Reach, ReachLevel, ReachState, Run, RunDetail, WayStop } from "./api";
import { fiberText } from "./fiber";
import { numbersText } from "./poe";
import { decimal, isSingle } from "./readings";
import { testOf } from "./RunTests";

/** Annahmen der Rechnung, wie in reach.py */
const PLUG_DB = 0.75;
const PATCH_M = 10;

const PILL: Record<ReachState, string> = {
  ja: "pill-ok",
  knapp: "pill-todo",
  nein: "pill-neutral",
  offen: "pill-neutral",
};
const STATE_TEXT: Record<ReachState, string> = {
  ja: "voraussichtlich",
  knapp: "unsicher",
  nein: "nicht vorgesehen",
  offen: "nicht beurteilbar",
};
const OTHER_MODULES = "SR4 braucht 8 Fasern, über ein Paar geht nur BiDi";

interface Numbered {
  no: number;
  reach: Reach;
}

const metersText = (meters: number) =>
  meters >= 1000
    ? `${decimal(meters / 1000, meters % 1000 ? 1 : 0)} km`
    : `${decimal(meters, 0)} m`;
const isSinglemode = (fiber: string) => fiber.startsWith("os");
/** Die erste Geschwindigkeit, die mit üblichen Modulen nicht sicher geht */
const nextOf = (reach: Reach) =>
  reach.levels.find(({ state, special }) => state !== "ja" && !special);
const nos = (list: readonly Numbered[]) => `Nr. ${numbersText(list.map(({ no }) => no))}`;

function topText({ top, open, failed }: Reach) {
  if (open) {
    return "nicht beurteilbar";
  }
  if (failed) {
    return "erst reparieren";
  }
  return top ? `bis ${top} Gbit/s` : "unsicher";
}

/** `short`: in der Tabelle, deren Spalte schon „Voraussichtlich möglich“ heißt */
export function ReachPill({ reach, short = false }: { reach: Reach; short?: boolean }) {
  const state: ReachState = reach.open ? "offen" : reach.top ? "ja" : "knapp";
  return (
    <span className={`pill ${PILL[state]}`}>
      {state === "ja" && !short && "voraussichtlich "}
      {topText(reach)}
    </span>
  );
}

/** Eine Zeile für die Liste der festen Leitungen */
export function ReachLine({ run }: { run: Run }) {
  if (run.kind !== "lwl") {
    return null;
  }
  if (run.reach === null) {
    return <span className="reach-line">Geschwindigkeit nicht beurteilbar</span>;
  }
  return (
    <span className="reach-line">
      <Icon name="blitz" small />
      <span>
        voraussichtlich bis <strong>{run.reach} Gbit/s</strong>
        {run.reach_count < run.count && ` (${run.reach_count} von ${run.count})`}
      </span>
    </span>
  );
}

/** Welche Module zur Faser passen: das Erste, was man wissen muss */
function Modules({ fiber }: { fiber: string }) {
  return (
    <p>
      <strong>{fiberText(fiber)}:</strong>{" "}
      {isSinglemode(fiber)
        ? "Dazu passen LR-Module (bei 1 Gbit/s LX). SR-Module funktionieren hier nicht."
        : "Dazu passen SR-Module (bei 1 Gbit/s SX). LR-Module sind hier nicht vorgesehen."}{" "}
      Welche Module in deinen Geräten stecken, weiß die Werkbank nicht.
    </p>
  );
}

function StatePill({ state, special }: { state: ReachState; special: boolean }) {
  const other = special && state !== "nein";
  return (
    <span className={`pill ${other ? "pill-neutral" : PILL[state]}`}>
      {other ? "nur mit anderen Modulen" : STATE_TEXT[state]}
    </span>
  );
}

const SOURCES = [
  [
    "Fiber Optic Tech Consortium, Übersicht zu IEEE 802.3",
    "https://www.tiafotc.org/ieee-802-3-ethernet-standards-update/multimode-standards-update/",
  ],
  ["Fluke Networks, Längen und Dämpfung je OM-Typ", "https://my.fluke.com/en-us/article/KA-05286"],
  [
    "Cisco, Datenblatt 100G (BiDi)",
    "https://cisco.com/c/en/us/products/collateral/interfaces-modules/transceiver-modules/datasheet-c78-736282.html",
  ],
  [
    "IDEAL Networks, Grenzwerte 1000BASE-LX",
    "https://res.cloudinary.com/iwh/image/upload/q_auto,g_center/assets/1/26/IDEAL_Networks_Fiber_Applications_Standards_Test_Limits.pdf",
  ],
] as const;

function Limits({ reach }: { reach: Reach }) {
  return (
    <div className="readings">
      <div className="readings-scroll" tabIndex={0} role="region" aria-label="Grenzwerte">
        <table>
          <caption className="visually-hidden">Grenzwerte für {fiberText(reach.fiber)}</caption>
          <thead>
            <tr>
              <th scope="col">Grenzwerte {reach.fiber.toUpperCase()}</th>
              <th scope="col">Modul</th>
              <th scope="col" className="readings-value">
                Länge
              </th>
              <th scope="col" className="readings-value">
                Dämpfung
              </th>
            </tr>
          </thead>
          <tbody>
            {reach.levels.map(({ speed, module, limit_m: meters, limit_db: loss }) => (
              <tr key={speed}>
                <th scope="row">{speed} Gbit/s</th>
                <td>{module || "über ein Paar nicht vorgesehen"}</td>
                <td className="readings-value">{meters === null ? "–" : metersText(meters)}</td>
                <td className="readings-value">{loss === null ? "–" : `${decimal(loss, 2)} dB`}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

/** `days`: Messungen, auf denen die Einschätzung beruht; `unknown`: was hier noch fehlt */
function How({
  reach,
  days,
  unknown = "",
}: {
  reach: Reach;
  days: readonly string[];
  unknown?: string;
}) {
  return (
    <details className="reach-how">
      <summary>So ist das gerechnet</summary>
      <dl className="reach-facts">
        <div>
          <dt>Gemessen</dt>
          <dd>
            Länge und Dämpfung aus dem Prüfprotokoll vom{" "}
            {days.map((day) => formatDay(day)).join(" und ")}, je Paar die schlechtere Faser.
          </dd>
        </div>
        <div>
          <dt>Angenommen</dt>
          <dd>
            {decimal(PLUG_DB, 2)} dB je Patchfeld für die Stecker, hier{" "}
            {decimal(reach.plugs * PLUG_DB, 2)} dB, und {PATCH_M} m Patchkabel. Wurden die Stecker
            schon mitgemessen, ist in Wirklichkeit mehr Reserve da.
          </dd>
        </div>
        <div>
          <dt>Nicht bekannt</dt>
          <dd>
            {unknown}Zustand seit der Messung, saubere Stecker, ob Senden und Empfangen richtig
            gekreuzt sind und welche Module in den Geräten stecken.
          </dd>
        </div>
      </dl>
      <Limits reach={reach} />
      <p className="small">
        {!isSinglemode(reach.fiber) &&
          "Für 40 und 100 Gbit/s brauchen die üblichen Module (SR4) an Multimode 8 Fasern. BiDi kommt mit einem Paar aus; bei 40 Gbit/s ist das Herstellertechnik, keine Norm. "}
        Nennen Quellen verschiedene Werte, gilt der strengere. Quellen:{" "}
        {SOURCES.map(([name, url], at) => (
          <span key={url}>
            {at > 0 && ", "}
            <a href={url} target="_blank" rel="noopener noreferrer">
              {name}
            </a>
          </span>
        ))}
      </p>
    </details>
  );
}

/** Je Geschwindigkeit: wie viele Paare sie schaffen */
function Ladder({ judged, count }: { judged: readonly Numbered[]; count: number }) {
  const levels = judged[0]?.reach.levels ?? [];
  return (
    <ul className="reach-ladder">
      {levels.map(({ speed, module, special }, at) => {
        const having = (state: ReachState) =>
          judged.filter(({ reach }) => reach.levels[at]?.state === state).length;
        const yes = having("ja");
        const maybe = having("knapp");
        const state: ReachState = yes ? "ja" : maybe ? "knapp" : "nein";
        return (
          <li key={speed} data-stand={special ? "nein" : state}>
            <strong>{speed} Gbit/s</strong>
            <StatePill state={state} special={special} />
            <span className="small">
              {special && state !== "nein"
                ? OTHER_MODULES
                : `${yes || maybe || judged.length} von ${count} Paaren`}
            </span>
            {module && !special && <span className="small reach-module">{module}</span>}
          </li>
        );
      })}
    </ul>
  );
}

function Note({ look, children }: { look: "haken" | "warnung" | "info"; children: ReactNode }) {
  return (
    <li>
      <Icon name={look} small />
      <span>{children}</span>
    </li>
  );
}

/** Warum die nächste Stufe nicht geht und ob sich daran etwas ändern lässt */
function NextStep({ next, reach }: { next: ReachLevel; reach: Reach }) {
  return (
    <Note look="info">
      <strong>{next.speed} Gbit/s:</strong> {next.why}.{" "}
      {reach.stop === "laenge"
        ? "Reinigen oder reparieren hilft hier nicht. Dafür bräuchte es ein anderes Kabel, am ehesten Singlemode."
        : "Eine neue Messung mit Steckern an beiden Enden schafft Klarheit."}
    </Note>
  );
}

function Notes({ detail, reaches }: { detail: RunDetail; reaches: readonly Numbered[] }) {
  const { run, lines, tests } = detail;
  const best = run.reach;
  const judged = reaches.filter(({ reach }) => !reach.open);
  const gaps = reaches.filter(({ reach }) => reach.open);
  const free = reaches.filter(({ no, reach }) => {
    const line = lines[no - 1];
    return best !== null && reach.top === best && !line?.a?.connected && !line?.b?.connected;
  });
  const bad = judged.filter(({ reach }) => reach.failed);
  const weaker = judged.filter(({ reach }) => !reach.failed && (reach.top ?? 0) < (best ?? 0));
  const top = judged.find(({ reach }) => best !== null && reach.top === best)?.reach;
  const next = top && nextOf(top);
  const hintOf = (no: number) =>
    testOf(tests, no)?.readings?.fibers.find((fiber) => fiber.no === no && fiber.hint)?.hint ??
    "durchgefallen";
  return (
    <ul className="reach-notes">
      {free.length > 0 && (
        <Note look="haken">
          <strong>Noch frei bis {best} Gbit/s:</strong> {nos(free)}
        </Note>
      )}
      {bad.map(({ no }) => (
        <Note key={no} look="warnung">
          <strong>Nr. {no} reparieren:</strong> {hintOf(no)}.
          {best !== null &&
            ` Andere Paare derselben Leitung schaffen ${best} Gbit/s, es liegt also wohl an dieser Stelle und nicht am Kabeltyp.`}
        </Note>
      ))}
      {weaker.map(({ no, reach }) => (
        <Note key={no} look="warnung">
          <strong>Nr. {no} schwächer:</strong> {nextOf(reach)?.why}.
          {reach.stop === "daempfung" && " Stecker reinigen und neu messen."}
        </Note>
      ))}
      {next && <NextStep next={next} reach={top} />}
      {gaps.length > 0 && (
        <Note look="info">
          <strong>{nos(gaps)}:</strong> nicht beurteilbar, Messwerte fehlen
        </Note>
      )}
    </ul>
  );
}

/** Noch keine Aussage: was fehlt und wie man es nachträgt */
function Missing({ detail, onEdit }: { detail: RunDetail; onEdit: () => void }) {
  const { run, tests, reaches } = detail;
  const waves = tests.find(({ readings }) => readings?.waves.length)?.readings?.waves;
  if (waves && !run.fiber) {
    return (
      <div className="hint-box">
        <p>
          Noch nicht beurteilbar, der Fasertyp fehlt. Gemessen wurde bei {waves.join(" und ")} nm,
          das spricht für {isSingle(waves) ? "Singlemode" : "Multimode"}. Die genaue Sorte steht auf
          dem Kabelmantel.
        </p>
        {run.can_edit && (
          <button
            type="button"
            className="button button-secondary"
            aria-haspopup="dialog"
            onClick={onEdit}
          >
            Fasertyp eintragen
          </button>
        )}
      </div>
    );
  }
  return (
    <p className="hint-box">
      Noch nicht beurteilbar.{" "}
      {waves
        ? reaches[0]?.open
        : tests.length > 0
          ? "Das Prüfprotokoll enthält keine Messwerte, die die Werkbank lesen konnte. Nötig sind Länge und Dämpfung."
          : "Nötig sind Länge und Dämpfung aus einem Prüfprotokoll. Lade es unten hoch."}
    </p>
  );
}

/** Auf der Seite einer festen Leitung: was sie schafft, was bremst und was sich lohnt */
export function RunReach({ detail, onEdit }: { detail: RunDetail; onEdit: () => void }) {
  const { run } = detail;
  if (run.kind === "strom") {
    return null;
  }
  const reaches = detail.reaches.map((reach, at) => ({ no: at + 1, reach }));
  const judged = reaches.filter(({ reach }) => !reach.open);
  const sample = (judged.find(({ reach }) => reach.top === run.reach) ?? judged[0])?.reach;
  const days = [...new Set(judged.flatMap(({ reach }) => reach.days))].sort();
  return (
    <section aria-labelledby="schafft" className="reach">
      <div className="reach-head">
        <h2 id="schafft">Was die Leitung schafft</h2>
        <InfoTip term="racks.reichweite" />
      </div>
      {run.kind !== "lwl" ? (
        <p className="hint-box">
          Nicht beurteilbar. Bei Kupfer hängt es an der Kategorie (Cat. 5e, 6, 6A), und die ist in
          der Werkbank nicht eingetragen.
        </p>
      ) : sample ? (
        <>
          <Modules fiber={sample.fiber} />
          <Ladder judged={judged} count={run.count} />
          <Notes detail={detail} reaches={reaches} />
          <How reach={sample} days={days} />
        </>
      ) : (
        <Missing detail={detail} onEdit={onEdit} />
      )}
    </section>
  );
}

/** Im Blatt einer Verbindung: der ganze Weg, alle festen Leitungen zusammen */
export function WayReach({ reach, stops }: { reach: Reach; stops: readonly WayStop[] }) {
  const unnamed = stops.some(({ via }) => via?.type === "kabel" && !via.fiber);
  return (
    <section className="reach">
      <div className="reach-head">
        <h3>Was diese Verbindung schafft</h3>
        <InfoTip term="racks.reichweite" />
      </div>
      {reach.open ? (
        <p className="hint-box">Nicht beurteilbar. {reach.open}</p>
      ) : (
        <>
          <Modules fiber={reach.fiber} />
          <ul className="reach-list">
            {reach.levels.map(({ speed, state, special, module, why }) => (
              <li key={speed}>
                <strong>{speed} Gbit/s</strong>
                <StatePill state={state} special={special} />
                <span className="small">
                  {special && state !== "nein" ? OTHER_MODULES : why}
                  {state === "ja" && !special && ` · ${module}`}
                </span>
              </li>
            ))}
          </ul>
          <How
            reach={reach}
            days={reach.days}
            unknown={unnamed ? "Fasertyp mancher Patchkabel, " : ""}
          />
        </>
      )}
    </section>
  );
}
