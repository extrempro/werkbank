import { useEffect, useState } from "react";
import type { Me, Task } from "../api";
import { fetchCatchupSummary, sinceText, type CatchupSummary } from "../catchup";
import { TaskGroups, taskGroupOf } from "../components/TaskList";
import { InfoTip } from "../components/InfoTip";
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
      : tasks.filter((task) => taskGroupOf(task) === "frist").reduce((sum, t) => sum + t.count, 0);
  return (
    <section className="panel start-overview" aria-label="Überblick">
      <div>
        <p className="start-overview-label">Braucht dich</p>
        <p className="start-overview-value">
          {areas === 0 ? (
            "Nichts offen"
          ) : (
            <>
              {areas ?? "–"}{" "}
              <span className="start-overview-unit">{areas === 1 ? "Bereich" : "Bereiche"}</span>
            </>
          )}
        </p>
      </div>
      <div>
        <p className="start-overview-label">Mit Frist</p>
        <p
          className={
            deadlines ? "start-overview-value start-overview-todo" : "start-overview-value"
          }
        >
          {deadlines === 0 ? (
            "Keine"
          ) : (
            <>
              {deadlines ?? "–"} <span className="start-overview-unit">bald fällig</span>
            </>
          )}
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
                : config.neutral
                  ? "start-overview-value"
                  : "start-overview-value start-overview-ok"
            }
          >
            {config.attention || config.neutral ? upperFirst(config.status) : "Alles geprüft"}
          </p>
        </div>
      )}
    </section>
  );
}

function upperFirst(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1);
}

export function StartPage({ me, tasks, now = new Date() }: StartPageProps) {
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
        {/* Angeheftet und Zuletzt besucht stehen im Menü (Bereich Start), nicht noch einmal hier. */}
        {tiles.length > 0 && (
          <div className="start-side">
            <AreaWatch tiles={tiles} />
          </div>
        )}
      </div>
    </div>
  );
}
