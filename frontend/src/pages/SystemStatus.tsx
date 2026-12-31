import { sinceText } from "../catchup";
import { AreaIcon } from "../components/AreaIcon";
import { Icon } from "../components/Icon";
import { InfoTip } from "../components/InfoTip";
import { Link } from "../components/Link";
import { safeLink } from "../notifications";
import type { Outage, SystemRow, Systems } from "./systems";

const PILL = { bad: "pill pill-bad", todo: "pill pill-todo", ok: "pill pill-ok" } as const;

function SystemLine({ system, now }: { system: SystemRow; now: Date }) {
  const at = system.at ? `Stand ${sinceText(system.at, now)}` : null;
  return (
    <li>
      <AreaIcon link={safeLink(system.link)} />
      <span className="start-watch-text">
        <Link to={safeLink(system.link)} className="start-watch-title">
          {system.name}
        </Link>
        <span className="small">{[system.note, at].filter(Boolean).join(" · ")}</span>
      </span>
      <span className={PILL[system.state]}>{system.text}</span>
    </li>
  );
}

/** „Stand der Systeme“: was Aufmerksamkeit braucht einzeln, der Rest eingeklappt. */
export function SystemStatus({ data, now }: { data: Systems | null; now: Date }) {
  const systems = data?.systems ?? [];
  // null: nicht abrufbar. Schweigen sähe aus, als wäre alles in Ordnung.
  if (data !== null && systems.length === 0 && !data.incomplete) {
    return null;
  }
  const open = systems.filter((system) => system.state !== "ok");
  const fine = systems.filter((system) => system.state === "ok");
  const rest =
    open.length > 0
      ? `${fine.length} ${fine.length === 1 ? "weiteres" : "weitere"} ohne Befund`
      : fine.length === 1
        ? "Ohne Befund"
        : `Alle ${fine.length} ohne Befund`;
  return (
    <section className="panel start-watch" aria-labelledby="systeme-titel">
      <div className="panel-head">
        <h2 id="systeme-titel">
          Stand der Systeme <InfoTip term="start.systeme" />
        </h2>
      </div>
      {data === null && <p className="panel-empty">Konnte nicht geladen werden.</p>}
      {data?.incomplete && (
        <p className="start-incomplete small">Ein System lässt sich gerade nicht auswerten.</p>
      )}
      {open.length > 0 && (
        <ul className="start-watch-list">
          {open.map((system) => (
            <SystemLine key={system.name} system={system} now={now} />
          ))}
        </ul>
      )}
      {fine.length > 0 && (
        <details className="start-fine">
          <summary>
            <Icon name="haken" />
            <span>{rest}</span>
            <Icon name="pfeil-unten" />
          </summary>
          <ul className="start-watch-list">
            {fine.map((system) => (
              <SystemLine key={system.name} system={system} now={now} />
            ))}
          </ul>
        </details>
      )}
    </section>
  );
}

/** Laufende Störungen ganz oben: die neueste mit Titel, weitere als Zahl. */
export function OutageBanner({ outages, now }: { outages: Outage[]; now: Date }) {
  const first = outages[0];
  if (!first) {
    return null;
  }
  const more = outages.length - 1;
  const facts = [
    first.since && `Seit ${sinceText(first.since, now)}`,
    more > 0 && (more === 1 ? "1 weitere Störung" : `${more} weitere Störungen`),
  ];
  return (
    <div className="start-outage">
      <Icon name="warnung" />
      <span>
        <Link to={safeLink(first.link)}>{first.title}</Link>
        <span>{facts.filter(Boolean).join(" · ")}</span>
      </span>
    </div>
  );
}
