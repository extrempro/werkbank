import { useEffect, useState } from "react";
import type { Me, Task } from "../api";
import { fetchCatchupSummary, type CatchupSummary } from "../catchup";
import { taskGroupOf } from "../components/TaskList";
import { firstName, greeting } from "../user";
import { AreaWatch, useModuleTiles } from "./ModuleTiles";
import { StartNews } from "./StartNews";
import { StartTasks, sumOf } from "./StartTasks";

interface StartPageProps {
  me: Me;
  /** `null`, solange die Aufgaben noch geladen werden. */
  tasks: Task[] | null;
  /** Nur für Tests: fester Zeitpunkt statt der aktuellen Uhrzeit. */
  now?: Date;
}

/** Ein Satz unter der Begrüßung: nur, was zutrifft, das Dringendste zuerst. */
export function leadText(tasks: readonly Task[]): string {
  const count = (group: string) => sumOf(tasks.filter((task) => taskGroupOf(task) === group));
  const due = count("frist");
  const you = count("dich");
  const stack = count("stapel");
  const parts = [
    due > 0 && (due === 1 ? "1 Frist steht an." : `${due} Fristen stehen an.`),
    you > 0 && (you === 1 ? "1 Eintrag wartet auf dich." : `${you} Einträge warten auf dich.`),
    // Die Stapel nur, wenn sonst nichts drängt
    due + you === 0 && stack > 0 && `Nichts Dringendes, ${stack} zum Abarbeiten.`,
  ].filter(Boolean);
  return parts.length > 0 ? parts.join(" ") : "Für dich ist nichts offen.";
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
  const onSeen = (since: string) =>
    setCatchup({
      since,
      total: 0,
      needs_you: 0,
      important: 0,
      modules: [],
      highlights: [],
      info_modules: [],
    });
  const date = now.toLocaleDateString("de-DE", {
    weekday: "long",
    day: "numeric",
    month: "long",
    year: "numeric",
  });
  const tiles = useModuleTiles(me.roles);
  return (
    <div className="start">
      <header className="page-head">
        <p className="start-date">{date}</p>
        <h1>
          {greeting(now)}, {firstName(me.display_name)}
        </h1>
        {tasks !== null && <p className="page-sub">{leadText(tasks)}</p>}
      </header>
      <div className="start-columns">
        <StartTasks tasks={tasks} />
        {/* Angeheftet und Zuletzt besucht stehen im Menü (Bereich Start), nicht noch einmal hier. */}
        <div className="start-side">
          <AreaWatch tiles={tiles} />
          <StartNews summary={catchup} now={now} onSeen={onSeen} />
        </div>
      </div>
    </div>
  );
}
