import type { MouseEvent } from "react";
import type { Task, TaskGroup } from "../api";
import { Icon } from "./Icon";
import { Link } from "./Link";

/** Reihenfolge und Namen der Gruppen (docs/design.md, Abschnitt „Aufgaben“). */
export const TASK_GROUPS: { group: TaskGroup; label: string }[] = [
  { group: "frist", label: "Mit Frist" },
  { group: "dich", label: "Für dich" },
  { group: "stapel", label: "Zum Abarbeiten" },
];

export const taskGroupOf = (task: Task): TaskGroup => task.group ?? "stapel";

/** Unterzeile: Unterbereich und Satz, z. B. „Lizenzverwaltung · Plan und … passen nicht“. */
export function taskLine(task: Task): string {
  return [task.area, task.subtitle].filter(Boolean).join(" · ");
}

/**
 * Aufgaben nach Gruppen: zuerst mit Frist, dann deine, dann die Stapel. Für Startseite,
 * Aufgaben-Fenster und Blatt am Handy. onPick: z. B. das Fenster vor dem Wechsel schließen.
 */
export function TaskGroups({
  tasks,
  headingLevel = 3,
  onPick,
}: {
  tasks: Task[];
  headingLevel?: 2 | 3;
  onPick?: (event: MouseEvent<HTMLAnchorElement>, link: string) => void;
}) {
  const Heading = headingLevel === 2 ? "h2" : "h3";
  return (
    <>
      {TASK_GROUPS.map(({ group, label }) => {
        const items = tasks.filter((task) => taskGroupOf(task) === group);
        if (items.length === 0) {
          return null;
        }
        return (
          <div key={group} className="start-task-group">
            <Heading className="start-task-group-title">{label}</Heading>
            <ul className="tasks">
              {items.map((task) => {
                const line = taskLine(task);
                return (
                  <li key={`${task.module}-${task.area ?? ""}-${task.title}-${task.link}`}>
                    <span className="task-module">{task.module}</span>
                    <span className="task-text">
                      {onPick ? (
                        <a
                          href={task.link}
                          className="task-title"
                          onClick={(event) => onPick(event, task.link)}
                        >
                          {task.title}
                        </a>
                      ) : (
                        <Link to={task.link} className="task-title">
                          {task.title}
                        </Link>
                      )}
                      {line && <span className="small">{line}</span>}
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
                );
              })}
            </ul>
          </div>
        );
      })}
    </>
  );
}
