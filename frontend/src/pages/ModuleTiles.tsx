import { useEffect, useState } from "react";
import { Link } from "../components/Link";
import { fetchEntries, type EntryList } from "../modules/evergreen/api";
import { fetchOverview, type Overview } from "../modules/m365/api";
import { TOOLS } from "../tools";

export interface Tile {
  title: string;
  link: string;
  status: string;
  /** true: es gibt etwas zu tun (orange), false: alles in Ordnung (grün). */
  attention: boolean;
  /** Kein Status, nur eine Zahl (z. B. IT-Tools) */
  neutral?: boolean;
  lines: { label: string; value: string }[];
}

const CONFIG_ROLES = ["Config.Reader", "Config.Reviewer"];
const EVERGREEN_ROLES = ["Evergreen.Reader", "Evergreen.Editor"];

function count(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) ? value : 0;
}

function shortTime(iso: string | null | undefined): string {
  if (!iso) {
    return "noch keiner";
  }
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) {
    return "–";
  }
  return date.toLocaleString("de-DE", {
    day: "2-digit",
    month: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export function configTile(overview: Overview): Tile {
  const open = count(overview.open_changes);
  const snapshot = overview.last_snapshot ?? null;
  return {
    title: "M365-Konfiguration",
    link: "/m365",
    // Ohne jeden Abruf gibt es nichts, was „geprüft“ sein könnte
    status:
      open > 0
        ? `${open} offen`
        : !overview.collector_configured
          ? "nicht eingerichtet"
          : snapshot
            ? "alles geprüft"
            : "noch kein Abruf",
    attention: open > 0,
    neutral: open === 0 && (!overview.collector_configured || !snapshot),
    lines: [
      { label: "Überwachte Einstellungen", value: String(count(overview.settings_total)) },
      { label: "Abweichungen vom Soll-Wert", value: String(count(overview.deviations)) },
      { label: "Letzter Abruf", value: shortTime(snapshot?.finished_at ?? snapshot?.started_at) },
    ],
  };
}

function evergreenTile(list: EntryList): Tile {
  const fresh = count(list.new);
  return {
    title: "M365-Neuerungen",
    link: "/m365/neuerungen",
    status: fresh > 0 ? `${fresh} neu` : "nichts Neues",
    attention: fresh > 0,
    lines: [
      { label: "Microsoft 365: offen", value: String(count(list.open)) },
      { label: "davon neu", value: String(fresh) },
    ],
  };
}

/** Stand der Module für die Startseite. Lädt nur, was die Person sehen darf. */
export function useModuleTiles(roles: readonly string[]): Tile[] {
  const showConfig = CONFIG_ROLES.some((role) => roles.includes(role));
  const showEvergreen = EVERGREEN_ROLES.some((role) => roles.includes(role));
  const [config, setConfig] = useState<Tile | null>(null);
  const [evergreen, setEvergreen] = useState<Tile | null>(null);

  useEffect(() => {
    let active = true;
    if (showConfig) {
      fetchOverview()
        .then((overview) => {
          if (active && overview && typeof overview === "object") {
            setConfig(configTile(overview));
          }
        })
        .catch(() => undefined);
    }
    if (showEvergreen) {
      fetchEntries("m365", "offen", "", false, 1)
        .then((list) => {
          if (active && list && typeof list === "object") {
            setEvergreen(evergreenTile(list));
          }
        })
        .catch(() => undefined);
    }
    return () => {
      active = false;
    };
  }, [showConfig, showEvergreen]);

  // IT-Tools brauchen keine Abfrage: Die Zeile steht sofort da.
  const tools: Tile | null = roles.includes("Tools.User")
    ? {
        title: "IT-Tools",
        link: "/it-tools",
        status: `${TOOLS.length} Tools`,
        attention: false,
        neutral: true,
        lines: [{ label: "Rechnen im Browser", value: "ohne Übertragung" }],
      }
    : null;
  return [config, evergreen, tools].filter((tile): tile is Tile => tile !== null);
}

/** „Bereiche im Blick“: je Modul eine ruhige Zeile mit Stand und Kennzeichen. */
export function AreaWatch({ tiles }: { tiles: Tile[] }) {
  if (tiles.length === 0) {
    return null;
  }
  return (
    <section className="panel start-watch" aria-labelledby="bereiche-titel">
      <div className="panel-head">
        <h2 id="bereiche-titel">Bereiche im Blick</h2>
      </div>
      <ul className="start-watch-list">
        {tiles.map((tile) => (
          <li key={tile.title}>
            <span className="start-watch-text">
              <Link to={tile.link} className="start-watch-title">
                {tile.title}
              </Link>
              <span className="small">
                {tile.lines.map((line) => `${line.label}: ${line.value}`).join(" · ")}
              </span>
            </span>
            <span
              className={
                tile.neutral ? "small" : tile.attention ? "pill pill-todo" : "pill pill-ok"
              }
            >
              {tile.status}
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}
