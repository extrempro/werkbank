import { useEffect, useState } from "react";
import type { Me, Task } from "../api";
import { fetchCatchupSummary, type CatchupSummary } from "../catchup";
import { taskGroupOf } from "../components/TaskList";
import { firstName, greeting } from "../user";
import { StartNews } from "./StartNews";
import { StartTasks } from "./StartTasks";
import { OutageBanner, SystemStatus } from "./SystemStatus";
import { daysUntil, deadlines, ownEntries, sumOf } from "./startRows";
import { fetchSystems, type Systems } from "./systems";

interface StartPageProps {
  me: Me;
  /** `null`, solange die Aufgaben noch geladen werden. */
  tasks: Task[] | null;
  /** Nur für Tests: fester Zeitpunkt statt der aktuellen Uhrzeit. */
  now?: Date;
}

/** So viele Tage voraus nennt der Satz Fristen eigens. */
const SOON_DAYS = 14;

/** Ein Satz unter der Begrüßung: nur, was zutrifft, das Dringendste zuerst. */
export function leadText(tasks: readonly Task[], now: Date): string {
  const { rows, count: due } = deadlines(tasks);
  const you = ownEntries(tasks).count;
  const stack = sumOf(tasks.filter((task) => taskGroupOf(task) === "stapel"));
  const days = rows.flatMap((row) => (row.due ? [daysUntil(row.due, now)] : []));
  const late = days.filter((day) => day < 0).length;
  const soon = days.filter((day) => day >= 0 && day <= SOON_DAYS).length;
  const extra = late > 0 ? "weitere " : "";
  const parts = [
    late > 0 && (late === 1 ? "1 Frist ist überfällig." : `${late} Fristen sind überfällig.`),
    soon > 0 &&
      `${soon} ${extra}${soon === 1 ? "Frist" : "Fristen"} in den nächsten ${SOON_DAYS} Tagen.`,
    // Nur später Fälliges: Es steht an, drängt aber nicht
    late + soon === 0 && due > 0 && (due === 1 ? "1 Frist steht an." : `${due} Fristen stehen an.`),
    you > 0 && (you === 1 ? "1 Eintrag wartet auf dich." : `${you} Einträge warten auf dich.`),
    // Die Stapel nur, wenn sonst nichts drängt
    due + you === 0 && stack > 0 && `Nichts Dringendes, ${stack} zum Abarbeiten.`,
  ].filter(Boolean);
  return parts.length > 0 ? parts.join(" ") : "Für dich ist nichts offen.";
}

export function StartPage({ me, tasks, now = new Date() }: StartPageProps) {
  // undefined: lädt noch, null: nicht abrufbar
  const [catchup, setCatchup] = useState<CatchupSummary | null | undefined>(undefined);
  const [systems, setSystems] = useState<Systems | null | undefined>(undefined);
  useEffect(() => {
    let active = true;
    fetchSystems().then(
      (result) => active && setSystems(result),
      () => active && setSystems(null),
    );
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
  const outages = (systems?.systems ?? []).flatMap((system) => system.outages);
  return (
    <div className="start">
      <header className="page-head">
        <p className="start-date">{date}</p>
        <h1>
          {greeting(now)}, {firstName(me.display_name)}
        </h1>
        {tasks !== null && <p className="page-sub">{leadText(tasks, now)}</p>}
      </header>
      <OutageBanner outages={outages} now={now} />
      <div className="start-columns">
        <StartTasks tasks={tasks} now={now} />
        {/* Angeheftet und Zuletzt besucht stehen im Menü (Bereich Start), nicht noch einmal hier. */}
        <div className="start-side">
          {systems !== undefined && <SystemStatus data={systems} now={now} />}
          <StartNews summary={catchup} now={now} onSeen={onSeen} />
        </div>
      </div>
    </div>
  );
}
