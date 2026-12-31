import { useId, useState } from "react";
import type { Task } from "../api";
import { AreaIcon } from "../components/AreaIcon";
import { PHONE_QUERY, useMediaQuery } from "../components/FilterBar";
import { InfoTip } from "../components/InfoTip";
import { Link } from "../components/Link";
import { taskGroupOf } from "../components/TaskList";
import { safeLink } from "../notifications";
import {
  daysUntil,
  deadlines,
  dueDate,
  dueText,
  ownEntries,
  sumOf,
  type StartRow,
  type StartRows,
} from "./startRows";

/** Am Handy kürzer, damit alle Gruppen schneller erreichbar sind */
const FIRST = 5;
const FIRST_MOBILE = 3;
/** Ab so vielen Tagen vorher wird eine Frist gelb */
const NEAR_DAYS = 7;

function Count({ value }: { value: number }) {
  return (
    <span className="task-count">
      {value}
      <span className="visually-hidden">{value === 1 ? " Eintrag" : " Einträge"}</span>
    </span>
  );
}

function RowText({ title, link, sub }: { title: string; link: string; sub: string }) {
  return (
    <span className="task-text">
      <Link to={safeLink(link)} className="task-title">
        {title}
      </Link>
      <span className="small">{sub}</span>
    </span>
  );
}

function EntryRow({ row }: { row: StartRow }) {
  return (
    <li>
      <AreaIcon link={safeLink(row.link)} />
      <RowText {...row} />
      {row.count !== null ? (
        <Count value={row.count} />
      ) : (
        row.badge && <span className="pill pill-todo">{row.badge}</span>
      )}
    </li>
  );
}

function DeadlineRow({ row, now }: { row: StartRow; now: Date }) {
  if (!row.due) {
    return (
      <li className="start-due">
        <span className="start-due-date" />
        <AreaIcon link={safeLink(row.link)} />
        <RowText {...row} />
        <Count value={row.count ?? 1} />
      </li>
    );
  }
  const days = daysUntil(row.due, now);
  const { day, weekday } = dueDate(row.due, now);
  const tone = days < 0 ? "bad" : days <= NEAR_DAYS ? "todo" : "neutral";
  return (
    <li className="start-due">
      <time className="start-due-date" dateTime={row.due}>
        <strong>{day}</strong>
        <span>{weekday}</span>
      </time>
      <AreaIcon link={safeLink(row.link)} />
      <RowText {...row} />
      <span className={`pill pill-${tone}`}>
        {/* Am Handy fällt die Spalte mit dem Datum weg */}
        <span className="start-due-inline">{day} · </span>
        {dueText(days)}
      </span>
    </li>
  );
}

/** Eine Gruppe mit den ersten Zeilen; der Rest klappt auf. */
function EntryGroup({
  title,
  items,
  more,
  now,
}: {
  title: string;
  items: StartRows;
  /** Wort für den Rest: Einzahl und Mehrzahl */
  more: [string, string];
  /** Gesetzt: Zeilen mit Datum */
  now?: Date;
}) {
  const [open, setOpen] = useState(false);
  const first = useMediaQuery(PHONE_QUERY) ? FIRST_MOBILE : FIRST;
  const listId = useId();
  if (items.rows.length === 0) {
    return null;
  }
  const rest = items.rows.length - first;
  return (
    <div className="start-task-group">
      <h3 className="start-task-group-title">
        {title} <span className="start-group-count">{items.count}</span>
      </h3>
      <ul className="start-rows" id={listId}>
        {(open ? items.rows : items.rows.slice(0, first)).map((row) =>
          now ? (
            <DeadlineRow key={row.key} row={row} now={now} />
          ) : (
            <EntryRow key={row.key} row={row} />
          ),
        )}
      </ul>
      {rest > 0 && (
        <div className="start-more">
          <button
            type="button"
            className="button button-ghost"
            aria-expanded={open}
            aria-controls={listId}
            onClick={() => setOpen(!open)}
          >
            {open
              ? "Weniger anzeigen"
              : `${rest} weitere ${rest === 1 ? more[0] : more[1]} anzeigen`}
          </button>
        </div>
      )}
    </div>
  );
}

function Stack({ tasks }: { tasks: Task[] }) {
  if (tasks.length === 0) {
    return null;
  }
  return (
    <div className="start-task-group">
      <h3 className="start-task-group-title">
        Zum Abarbeiten <span className="start-group-count">{sumOf(tasks)}</span>
      </h3>
      <ul className="start-rows start-stack">
        {tasks.map((task) => (
          <li key={`${task.module}-${task.area ?? ""}-${task.title}-${task.link}`}>
            <AreaIcon link={safeLink(task.link)} />
            <RowText
              title={task.title}
              link={task.link}
              sub={[task.module, task.area].filter(Boolean).join(" · ")}
            />
            <Count value={task.count} />
          </li>
        ))}
      </ul>
    </div>
  );
}

/** „Braucht dich“: Fristen und Eigenes einzeln, die Stapel kompakt in zwei Spalten. */
export function StartTasks({ tasks, now }: { tasks: Task[] | null; now: Date }) {
  const known = tasks ?? [];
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
      <EntryGroup
        title="Mit Frist"
        items={deadlines(known)}
        more={["Frist", "Fristen"]}
        now={now}
      />
      <EntryGroup title="Für dich" items={ownEntries(known)} more={["Eintrag", "Einträge"]} />
      <Stack tasks={known.filter((task) => taskGroupOf(task) === "stapel")} />
    </section>
  );
}
