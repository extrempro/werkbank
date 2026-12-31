import type { Task } from "../api";
import { AreaIcon } from "../components/AreaIcon";
import { InfoTip } from "../components/InfoTip";
import { Link } from "../components/Link";
import { TASK_GROUPS, taskGroupOf } from "../components/TaskList";

export const sumOf = (tasks: readonly Task[]): number =>
  tasks.reduce((sum, task) => sum + task.count, 0);

function TaskRow({ task }: { task: Task }) {
  const group = taskGroupOf(task);
  // Im Stapel reicht der Ort; mit Frist und für dich sagt der Satz dazu, worum es geht
  const line = [task.module, task.area, group === "stapel" ? null : task.subtitle];
  return (
    <li>
      <AreaIcon link={task.link} />
      <span className="task-text">
        <Link to={task.link} className="task-title">
          {task.title}
        </Link>
        <span className="small">{line.filter(Boolean).join(" · ")}</span>
      </span>
      <span className={group === "frist" ? "task-count task-count-frist" : "task-count"}>
        {task.count}
        <span className="visually-hidden">{task.count === 1 ? " Eintrag" : " Einträge"}</span>
      </span>
    </li>
  );
}

/** „Braucht dich“: Aufgaben nach Gruppen, die Stapel kompakt in zwei Spalten. */
export function StartTasks({ tasks }: { tasks: Task[] | null }) {
  return (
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
      </div>
      {tasks === null && (
        <p role="status" className="panel-empty">
          Wird geladen …
        </p>
      )}
      {tasks !== null && tasks.length === 0 && (
        <p className="panel-empty">Keine offenen Aufgaben.</p>
      )}
      {TASK_GROUPS.map(({ group, label }) => {
        const items = (tasks ?? []).filter((task) => taskGroupOf(task) === group);
        if (items.length === 0) {
          return null;
        }
        return (
          <div key={group} className="start-task-group">
            <h3 className="start-task-group-title">
              {label} <span className="start-group-count">{sumOf(items)}</span>
            </h3>
            <ul className={group === "stapel" ? "start-rows start-stack" : "start-rows"}>
              {items.map((task) => (
                <TaskRow
                  key={`${task.module}-${task.area ?? ""}-${task.title}-${task.link}`}
                  task={task}
                />
              ))}
            </ul>
          </div>
        );
      })}
    </section>
  );
}
