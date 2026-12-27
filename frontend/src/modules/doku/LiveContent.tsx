import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { CopyButton } from "../../components/CopyButton";
import { Icon, type IconName } from "../../components/Icon";
import { IconButton } from "../../components/IconButton";
import { Link } from "../../components/Link";
import { MailLink } from "../../components/MailLink";
import { PersonName } from "../../components/PersonName";
import { rowLink } from "../../components/rowLink";
import { STATUS_PILLS as PROJECT_PILLS, type ProjectStatus } from "../projects/api";
import {
  fetchLiveData,
  LIVE_KIND_LABELS,
  type LiveAttrs,
  type LiveData,
  type LiveKind,
  type LiveRow,
} from "./api";
import { BlockFrame } from "./BlockFrame";
import { day, deadlinePill, LiveEmpty, LiveTable, localDate } from "./LiveParts";
import { LiveDevice, LiveRack, LiveSubnet } from "./LiveRacks";
import { LiveSoftware } from "./LiveSoftware";

/* Anzeige der Live-Bausteine: gemeinsamer Rahmen (BlockFrame), darin je Art eine Darstellung,
   die zum Inhalt passt. Die Daten holt jede Person mit ihren Rechten vom Server. */

const LIVE_REFRESH_MS = 60_000;

export function cleanAttrs(attrs: LiveAttrs): LiveAttrs {
  const result: LiveAttrs = { kind: attrs.kind };
  for (const key of [
    "area",
    "status",
    "q",
    "floor",
    "room",
    "hwkind",
    "project",
    "months",
    "subject",
    "zone",
    "rtype",
    "device",
    "rack",
    "side",
    "subnet",
    "purpose",
    "software",
  ] as const) {
    const value = attrs[key];
    if (value !== null && value !== undefined && value !== "") {
      (result as unknown as Record<string, unknown>)[key] = value;
    }
  }
  return result;
}

interface KindView {
  icon: IconName;
  /** Beschriftung des Links in den Bereich */
  open: string;
  /** Satz, wenn nichts dabei ist */
  empty: string;
  /** So viele Zeilen zuerst; der Rest klappt auf */
  first: number;
}

const KINDS: Record<LiveKind, KindView> = {
  tickets: {
    icon: "tickets",
    open: "In Tickets öffnen",
    empty: "Gerade keine passenden Tickets.",
    first: 5,
  },
  geraete: {
    icon: "geraet",
    open: "Im IT-Bestand öffnen",
    empty: "Hier stehen keine Geräte.",
    first: 8,
  },
  projekt: { icon: "projekte", open: "Projekt öffnen", empty: "", first: 5 },
  vertraege: {
    icon: "kalender",
    open: "Verträge öffnen",
    empty: "In diesem Zeitraum endet keine Kündigungsfrist.",
    first: 8,
  },
  zustaendigkeiten: {
    icon: "stellen",
    open: "Eintrag öffnen",
    empty: "Noch niemand eingetragen.",
    first: 40,
  },
  dns: { icon: "planung", open: "Zone öffnen", empty: "Keine passenden Einträge.", first: 8 },
  geraet: { icon: "geraet", open: "Gerät öffnen", empty: "", first: 1 },
  rack: { icon: "rack", open: "Rack öffnen", empty: "", first: 1 },
  netz: {
    icon: "netzwerk",
    open: "Netz öffnen",
    empty: "In diesem Netz ist noch keine passende Adresse vergeben.",
    first: 5,
  },
  softwarekarte: { icon: "software", open: "Software öffnen", empty: "", first: 1 },
};

const monthYear = new Intl.DateTimeFormat("de-DE", { month: "short", year: "2-digit" });
const clock = new Intl.DateTimeFormat("de-DE", { timeStyle: "short" });

// --- Tabellen: Tickets, Geräte, DNS --------------------------------------------------------

const TICKET_PILLS: Record<string, string> = {
  new: "pill pill-info",
  in_progress: "pill pill-todo",
  solved: "pill pill-ok",
};
const DNS_PILLS: Record<string, string> = {
  ok: "pill pill-ok",
  abweichend: "pill pill-bad",
  fehlt: "pill pill-bad",
  fehler: "pill pill-todo",
};

function LiveTickets({ rows }: { rows: LiveRow[] }) {
  return (
    <LiveTable heads={["Nr.", "Betreff", "Status", "Zuständig"]} label="Tickets">
      {rows.map((row) => (
        <tr key={row.href} {...rowLink({ href: row.href })}>
          <td className="live-number">{row.number}</td>
          <td className="live-full">
            <Link to={row.href} className="live-title">
              {row.title}
            </Link>
          </td>
          <td>
            <span className={TICKET_PILLS[row.state ?? ""] ?? "pill pill-neutral"}>
              {row.status}
            </span>
          </td>
          <td>
            {row.who ? (
              <PersonName oid={row.who_oid ?? null} name={row.who} link={false} />
            ) : (
              <span className="live-quiet">niemand</span>
            )}
          </td>
        </tr>
      ))}
    </LiveTable>
  );
}

function LiveDevices({ rows }: { rows: LiveRow[] }) {
  return (
    <LiveTable heads={["Gerät", "Art", "Raum"]} label="Geräte">
      {rows.map((row) => (
        <tr key={row.href} {...rowLink({ href: row.href })}>
          <td className="live-full">
            <Link to={row.href} className="live-title">
              {row.title}
            </Link>
            <span className="live-sub live-mono">{row.number}</span>
          </td>
          <td>
            <span className="pill pill-neutral">{row.status}</span>
          </td>
          <td>
            <span className="live-place">
              <Icon name="standort" />
              {row.who}
            </span>
          </td>
        </tr>
      ))}
    </LiveTable>
  );
}

function LiveRecords({ rows }: { rows: LiveRow[] }) {
  return (
    <LiveTable heads={["Typ", "Name", "Wert", "Stand"]} label="Einträge der Zone">
      {rows.map((row) => (
        <tr key={row.href} {...rowLink({ href: row.href })}>
          <td>
            <span className="live-type">{row.who}</span>
          </td>
          <td className="live-mono">
            <Link to={row.href} className="live-title">
              {row.number}
            </Link>
          </td>
          <td className="live-full">
            <span className="live-value">
              <span className="live-mono">{row.title}</span>
              <CopyButton
                value={row.title}
                label={`Wert von ${row.number} (${row.who}) kopieren`}
              />
            </span>
          </td>
          <td>
            <span className={DNS_PILLS[row.state ?? ""] ?? "pill pill-neutral"}>{row.status}</span>
          </td>
        </tr>
      ))}
    </LiveTable>
  );
}

// --- Vertragsfristen -----------------------------------------------------------------------

function LiveContracts({ rows }: { rows: LiveRow[] }) {
  return (
    <ul className="live-list" aria-label="Kündigungstermine">
      {rows.map((row) => {
        const date = row.date ? localDate(row.date) : null;
        const { className, ...open } = rowLink({ href: row.href });
        return (
          <li key={row.href} className={`live-item ${className}`} {...open}>
            {date && (
              <span className="live-sheet" aria-hidden="true">
                <b>{date.getDate()}</b>
                <span>{monthYear.format(date)}</span>
              </span>
            )}
            <span className="live-item-text">
              <Link to={row.href} className="live-title">
                {row.title}
              </Link>
              <span className="live-sub">
                {row.who}
                <span className={date ? "visually-hidden" : undefined}>
                  {`, kündigen bis ${row.number}`}
                </span>
              </span>
            </span>
            <span className={deadlinePill(row.days)}>{row.status}</span>
          </li>
        );
      })}
    </ul>
  );
}

// --- Projektstand --------------------------------------------------------------------------

function LiveProject({ data }: { data: LiveData }) {
  const project = data.project;
  if (!project) {
    return <LiveEmpty icon="info" text={data.note} />;
  }
  const share = project.total ? Math.round((project.done / project.total) * 100) : 0;
  return (
    <div className="live-project">
      <div className="live-project-top">
        <b>{share} %</b>
        <span>
          {project.done} von {project.total} Aufgaben erledigt
        </span>
        <span className={PROJECT_PILLS[project.state as ProjectStatus] ?? "pill pill-neutral"}>
          {project.status}
        </span>
        {project.meeting && (
          <span className="live-meeting">
            <Icon name="kalender" />
            Nächster Jour Fixe: {day.format(localDate(project.meeting))}
          </span>
        )}
      </div>
      <progress
        className="live-progress"
        max={100}
        value={share}
        aria-label={`${share} Prozent der Aufgaben erledigt`}
      />
      {project.tasks.length === 0 ? (
        <p>Keine offenen Aufgaben.</p>
      ) : (
        <div>
          <p className="live-project-label">Als Nächstes offen</p>
          <ul>
            {project.tasks.map((task, index) => (
              <li key={`${index}-${task.text}`}>
                <span>{task.text}</span>
                {task.overdue && <span className="pill pill-bad">überfällig</span>}
                {task.due && <time dateTime={task.due}>bis {day.format(localDate(task.due))}</time>}
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

// --- Ansprechpartner -----------------------------------------------------------------------

function LiveContact({ row }: { row: LiveRow }) {
  const about = row.who_external
    ? [row.function, row.title].filter(Boolean).join(" · ")
    : [row.title, row.status].filter(Boolean).join(" · ");
  return (
    <li className="live-contact">
      <span className="live-quiet live-role">{row.number}</span>
      {row.vacant || !row.who ? (
        <>
          <span className="avatar live-vacant" aria-hidden="true">
            <Icon name="benutzer" />
          </span>
          <span className="pill pill-todo">unbesetzt</span>
        </>
      ) : (
        <PersonName
          className="live-person"
          oid={row.who_oid ?? null}
          name={row.who}
          external={row.who_external ?? false}
          size="small"
        />
      )}
      {about && <span className="live-sub">{about}</span>}
      {(row.primary || row.former || (row.topics?.length ?? 0) > 0) && (
        <span className="live-topics">
          {row.primary && <span className="pill pill-info">Hauptkontakt</span>}
          {row.former && <span className="pill pill-todo">nicht mehr aktiv</span>}
          {row.topics?.map((topic) => (
            <span key={topic} className="pill pill-neutral">
              {topic}
            </span>
          ))}
        </span>
      )}
      {(row.phone || row.email) && (
        <span className="live-reach">
          {row.phone && <a href={`tel:${row.phone.replace(/[^\d+]/g, "")}`}>{row.phone}</a>}
          {row.email && <MailLink address={row.email} />}
        </span>
      )}
      {row.hours && (
        <span className="live-hours">
          <Icon name="uhr" small />
          <span className="visually-hidden">Erreichbar: </span>
          {row.hours}
        </span>
      )}
    </li>
  );
}

function LiveContacts({ rows, note }: { rows: LiveRow[]; note: string }) {
  const groups = [
    {
      title: "Intern",
      hint: "aus den Zuständigkeiten",
      rows: rows.filter((row) => !row.who_external),
    },
    {
      title: "Extern",
      hint: "an diesem Eintrag hinterlegt, Kontaktdaten aus dem IT-Budget",
      rows: rows.filter((row) => row.who_external),
    },
  ].filter((group) => group.rows.length > 0);
  return (
    <>
      {note && (
        <p className="doku-frame-warn">
          <Icon name="warnung" />
          <span>{note}</span>
        </p>
      )}
      {groups.map((group) => (
        <div key={group.title}>
          <p className="live-group">
            {group.title} <span>{group.hint}</span>
          </p>
          <ul className="live-contacts" aria-label={group.title}>
            {group.rows.map((row, index) => (
              <LiveContact key={`${index}-${row.number}-${row.who}`} row={row} />
            ))}
          </ul>
        </div>
      ))}
    </>
  );
}

// --- Gemeinsam -----------------------------------------------------------------------------

function LiveBody({ data, rows, attrs }: { data: LiveData; rows: LiveRow[]; attrs: LiveAttrs }) {
  if (data.kind === "projekt") {
    return <LiveProject data={data} />;
  }
  if (data.kind === "geraet" && data.device) {
    return <LiveDevice device={data.device} />;
  }
  if (data.kind === "rack" && data.rack) {
    // Neue Vorgabe in den Einstellungen: wieder mit dieser Seite beginnen
    return <LiveRack key={attrs.side ?? "vorn"} rack={data.rack} first={attrs.side ?? "vorn"} />;
  }
  if (data.kind === "netz" && data.subnet) {
    return <LiveSubnet subnet={data.subnet} rows={rows} empty={KINDS.netz.empty} />;
  }
  if (data.kind === "softwarekarte" && data.software) {
    return <LiveSoftware software={data.software} />;
  }
  if (data.rows === null) {
    return <LiveEmpty icon="info" text={data.note} />;
  }
  if (data.rows.length === 0 && !(data.kind === "zustaendigkeiten" && data.note)) {
    return <LiveEmpty icon="haken" text={KINDS[data.kind].empty} />;
  }
  switch (data.kind) {
    case "tickets":
      return <LiveTickets rows={rows} />;
    case "geraete":
      return <LiveDevices rows={rows} />;
    case "dns":
      return <LiveRecords rows={rows} />;
    case "vertraege":
      return <LiveContracts rows={rows} />;
    case "zustaendigkeiten":
      return (
        <>
          <LiveContacts rows={rows} note={data.note} />
          {rows.length === 0 && <LiveEmpty icon="benutzer" text={KINDS[data.kind].empty} />}
        </>
      );
    default:
      return null;
  }
}

/** Zeilen, die im Druck alle erscheinen, am Bildschirm zuerst nur die ersten. */
function usePrinting(): boolean {
  const [printing, setPrinting] = useState(false);
  useEffect(() => {
    const before = () => setPrinting(true);
    const after = () => setPrinting(false);
    window.addEventListener("beforeprint", before);
    window.addEventListener("afterprint", after);
    return () => {
      window.removeEventListener("beforeprint", before);
      window.removeEventListener("afterprint", after);
    };
  }, []);
  return printing;
}

/** Lädt die Daten und danach jede Minute neu; bei einem Fehler bleibt der letzte Stand. */
function useLiveData(attrs: LiveAttrs) {
  const key = JSON.stringify(cleanAttrs(attrs));
  const [state, setState] = useState<{ key: string; data: LiveData; at: Date } | null>(null);
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const current = useRef(key);
  const load = useCallback(
    () =>
      fetchLiveData(JSON.parse(key) as LiveAttrs).then(
        (data) => {
          if (current.current === key) {
            setState({ key, data, at: new Date() });
            setFailed(false);
          }
        },
        () => {
          if (current.current === key) {
            setFailed(true);
          }
        },
      ),
    [key],
  );
  useEffect(() => {
    current.current = key;
    void load();
    const every = window.setInterval(() => void load(), LIVE_REFRESH_MS);
    return () => {
      current.current = "";
      window.clearInterval(every);
    };
  }, [key, load]);
  const refresh = () => {
    setBusy(true);
    void load().finally(() => setBusy(false));
  };
  // Nach geänderten Einstellungen nicht die Daten der alten zeigen
  const known = state?.key === key ? state : null;
  return { data: known?.data ?? null, at: known?.at ?? null, failed, busy, refresh };
}

/** Inhalt eines Live-Bausteins im gemeinsamen Rahmen; lädt jede Minute neu. */
export function LiveBlockContent({ attrs, tools }: { attrs: LiveAttrs; tools?: ReactNode }) {
  const { data, at, failed, busy, refresh } = useLiveData(attrs);
  const [open, setOpen] = useState(false);
  const printing = usePrinting();
  const view = KINDS[attrs.kind];
  const label = LIVE_KIND_LABELS[attrs.kind]?.label ?? "Live-Baustein";
  const all = data?.rows ?? [];
  const rows = open || printing || !view ? all : all.slice(0, view.first);
  // Karte und Rack haben keine Zeilen, also auch kein „15 von 42“
  const total = data?.rows ? Math.max(data.total ?? 0, all.length) : 0;

  let body: ReactNode;
  if (data && !data.allowed) {
    body = (
      <LiveEmpty
        icon="schloss"
        text="Du hast keine Rechte für diesen Bereich. Andere sehen hier die Daten."
      />
    );
  } else if (data) {
    body = <LiveBody data={data} rows={rows} attrs={attrs} />;
  } else if (!failed) {
    body = (
      <div className="live-loading" role="status">
        <span className="visually-hidden">Wird geladen …</span>
        <i />
        <i />
        <i />
      </div>
    );
  }
  return (
    <BlockFrame
      icon={view?.icon ?? "info"}
      title={label}
      detail={data?.allowed ? data.title : undefined}
      label={`Live-Baustein: ${label}`}
      tools={tools}
      foot={
        data?.allowed && at ? (
          <>
            <span className={failed ? "live-stand is-old" : "live-stand"}>
              {failed ? "Stand" : "Live · Stand"} {clock.format(at)}
            </span>
            <IconButton
              icon="aktualisieren"
              label={`${label} jetzt aktualisieren`}
              variant="ghost"
              small
              disabled={busy}
              onClick={refresh}
            />
            <span className="live-foot-links">
              {total > all.length && (open || all.length <= (view?.first ?? 0)) && (
                <span>
                  {all.length} von {total}
                </span>
              )}
              {all.length > (view?.first ?? 0) && (
                <button
                  type="button"
                  className="button button-ghost"
                  aria-expanded={open}
                  onClick={() => setOpen(!open)}
                >
                  {open ? "Weniger zeigen" : `${all.length - (view?.first ?? 0)} weitere zeigen`}
                </button>
              )}
              {data.href && view && (
                <Link to={data.href} className="with-icon live-open">
                  {view.open}
                  <Icon name="weiter" />
                </Link>
              )}
            </span>
          </>
        ) : undefined
      }
    >
      {failed && (
        <p className="doku-frame-warn" role="status">
          <Icon name="warnung" />
          <span>
            {data
              ? "Gerade nicht erreichbar. Du siehst den letzten Stand, der nächste Versuch folgt von selbst."
              : "Der Baustein lässt sich gerade nicht laden. Der nächste Versuch folgt von selbst."}
          </span>
        </p>
      )}
      {body}
    </BlockFrame>
  );
}
