import { useEffect, useState } from "react";
import type { Me, Task, TaskGroup } from "../api";
import { CATCHUP_PATH, fetchCatchupSummary, sinceText, type CatchupSummary } from "../catchup";
import { Icon } from "../components/Icon";
import { InfoTip } from "../components/InfoTip";
import { Link } from "../components/Link";
import { entriesFor } from "../components/nav/menuGroups";
import { PinButton } from "../components/nav/PinButton";
import { areasFor, type NavEntry } from "../navigation";
import { RECENT_SHOWN, useNavPrefs } from "../navPrefs";
import { firstName, greeting } from "../user";
import { AreaWatch, useModuleTiles, type Tile } from "./ModuleTiles";
import { SinceVisit } from "./SinceVisit";

interface StartPageProps {
  me: Me;
  /** `null`, solange die Aufgaben noch geladen werden. */
  tasks: Task[] | null;
  /** Nur für Tests: fester Zeitpunkt statt der aktuellen Uhrzeit. */
  now?: Date;
}

const GROUPS: { group: TaskGroup; label: string }[] = [
  { group: "frist", label: "Mit Frist" },
  { group: "dich", label: "Für dich" },
  { group: "stapel", label: "Zum Abarbeiten" },
];

const groupOf = (task: Task): TaskGroup => task.group ?? "stapel";

/** Gruppierte Aufgaben: zuerst, was eine Frist hat, dann deins, dann die Stapel. */
function TaskGroups({ tasks }: { tasks: Task[] }) {
  return (
    <>
      {GROUPS.map(({ group, label }) => {
        const items = tasks.filter((task) => groupOf(task) === group);
        if (items.length === 0) {
          return null;
        }
        return (
          <div key={group} className="start-task-group">
            <h3 className="start-task-group-title">{label}</h3>
            <ul className="tasks">
              {items.map((task) => (
                <li key={`${task.module}-${task.title}`}>
                  <span className="task-module">{task.module}</span>
                  <span className="task-text">
                    <Link to={task.link} className="task-title">
                      {task.title}
                    </Link>
                    {task.subtitle && <span className="small">{task.subtitle}</span>}
                  </span>
                  <span
                    className={group === "frist" ? "task-count task-count-frist" : "task-count"}
                  >
                    {task.count}
                    <span className="visually-hidden">
                      {task.count === 1 ? " Eintrag" : " Einträge"}
                    </span>
                  </span>
                  <Icon name="pfeil-rechts" />
                </li>
              ))}
            </ul>
          </div>
        );
      })}
    </>
  );
}

/** Überblick oben: vier ruhige Zahlen statt einer Zahlenkette im Kopf. */
function Overview({
  tasks,
  catchup,
  config,
  now,
}: {
  tasks: Task[] | null;
  catchup: CatchupSummary | null | undefined;
  config: Tile | undefined;
  now: Date;
}) {
  const areas = tasks === null ? null : new Set(tasks.map((task) => task.module)).size;
  const deadlines =
    tasks === null
      ? null
      : tasks.filter((task) => groupOf(task) === "frist").reduce((sum, t) => sum + t.count, 0);
  return (
    <section className="panel start-overview" aria-label="Überblick">
      <div>
        <p className="start-overview-label">Braucht dich</p>
        <p className="start-overview-value">
          {areas ?? "–"}{" "}
          <span className="start-overview-unit">{areas === 1 ? "Bereich" : "Bereiche"}</span>
        </p>
      </div>
      <div>
        <p className="start-overview-label">Mit Frist</p>
        <p
          className={
            deadlines ? "start-overview-value start-overview-todo" : "start-overview-value"
          }
        >
          {deadlines ?? "–"}{" "}
          <span className="start-overview-unit">{deadlines ? "bald fällig" : "keine"}</span>
        </p>
      </div>
      <div>
        <p className="start-overview-label">
          {catchup ? `Neu seit ${sinceText(catchup.since, now)}` : "Neu seit deinem Besuch"}
        </p>
        <p className="start-overview-value">
          {catchup ? catchup.total : "–"}{" "}
          <span className="start-overview-unit">
            {catchup && catchup.total === 1 ? "Neuigkeit" : "Neuigkeiten"}
          </span>
        </p>
      </div>
      {config && (
        <div>
          <p className="start-overview-label">{config.title}</p>
          <p
            className={
              config.attention
                ? "start-overview-value start-overview-todo"
                : "start-overview-value start-overview-ok"
            }
          >
            {config.attention ? config.status : "Alles geprüft"}
          </p>
        </div>
      )}
    </section>
  );
}

/** Liste angehefteter oder zuletzt besuchter Seiten auf der Startseite. */
function PageList({ entries, pins }: { entries: NavEntry[]; pins: boolean }) {
  return (
    <ul className="start-pages">
      {entries.map((entry) => (
        <li key={entry.item.path}>
          <Link to={entry.item.path} className="start-page-link">
            <Icon name={entry.item.icon} />
            <span className="nav-label">{entry.item.label}</span>{" "}
            <span className="side-chip">{entry.area.short}</span>
          </Link>
          {pins && <PinButton path={entry.item.path} label={entry.item.label} />}
        </li>
      ))}
    </ul>
  );
}

export function StartPage({ me, tasks, now = new Date() }: StartPageProps) {
  const prefs = useNavPrefs();
  // undefined: lädt noch, null: nicht abrufbar
  const [catchup, setCatchup] = useState<CatchupSummary | null | undefined>(undefined);
  useEffect(() => {
    let active = true;
    fetchCatchupSummary().then(
      (result) => active && setCatchup(result),
      () => active && setCatchup(null),
    );
    return () => {
      active = false;
    };
  }, []);
  const areas = areasFor(me.roles);
  const pinned = entriesFor(areas, prefs.pinned);
  const recent = entriesFor(areas, prefs.recent).slice(0, RECENT_SHOWN);
  const date = now.toLocaleDateString("de-DE", {
    weekday: "long",
    day: "numeric",
    month: "long",
    year: "numeric",
  });
  const tiles = useModuleTiles(me.roles);
  const config = tiles.find((tile) => tile.title === "M365-Konfiguration");
  return (
    <div className="start">
      <header className="page-head start-head">
        <div>
          <p className="start-date">{date}</p>
          <h1>
            {greeting(now)}, {firstName(me.display_name)}
          </h1>
        </div>
        <Link to={CATCHUP_PATH} className="button button-secondary">
          Was ist passiert?
        </Link>
      </header>
      <Overview tasks={tasks} catchup={catchup} config={config} now={now} />
      <div className="start-columns">
        <div className="start-main">
          <section
            id="aufgaben"
            tabIndex={-1}
            className="panel start-tasks"
            aria-labelledby="aufgaben-titel"
          >
            <div className="panel-head">
              <h2 id="aufgaben-titel">
                Braucht dich <InfoTip term="start.braucht_dich" />
              </h2>
              <span className="small">Zuerst, was eine Frist hat</span>
            </div>
            {tasks === null && (
              <p role="status" className="panel-empty">
                Wird geladen …
              </p>
            )}
            {tasks !== null && tasks.length === 0 && (
              <p className="panel-empty">Keine offenen Aufgaben.</p>
            )}
            {tasks !== null && tasks.length > 0 && <TaskGroups tasks={tasks} />}
          </section>
          <SinceVisit summary={catchup} now={now} />
        </div>
        <div className="start-side">
          <AreaWatch tiles={tiles} />
          {recent.length > 0 && (
            <section className="panel start-recent" aria-labelledby="zuletzt-titel">
              <div className="panel-head">
                <h2 id="zuletzt-titel">Zuletzt besucht</h2>
              </div>
              <PageList entries={recent} pins={false} />
            </section>
          )}
          <section
            className={
              pinned.length === 0 ? "panel start-pinned start-pinned-empty" : "panel start-pinned"
            }
            aria-labelledby="angeheftet-titel"
          >
            <div className="panel-head">
              <h2 id="angeheftet-titel">Angeheftet</h2>
            </div>
            {pinned.length === 0 ? (
              <p className="panel-empty">
                Noch nichts angeheftet. Mit dem Stern neben einer Seite im Menü oder am Seitentitel
                heftest du sie hier an.
              </p>
            ) : (
              <PageList entries={pinned} pins />
            )}
          </section>
        </div>
      </div>
    </div>
  );
}
