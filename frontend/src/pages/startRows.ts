import type { Task } from "../api";
import { taskGroupOf } from "../components/TaskList";

/** Eine Zeile unter „Mit Frist“ oder „Für dich“ */
export interface StartRow {
  key: string;
  title: string;
  link: string;
  /** Ort und Hinweis, z. B. „IT-Budget · Verträge“ */
  sub: string;
  due: string | null;
  badge: string | null;
  /** Nur bei Zeilen, die für mehrere Einträge stehen */
  count: number | null;
}

export interface StartRows {
  rows: StartRow[];
  /** Zahl der Einträge dahinter; größer als die Zeilen, wenn eine für mehrere steht */
  count: number;
}

export const sumOf = (tasks: readonly Task[]): number =>
  tasks.reduce((sum, task) => sum + task.count, 0);

const placeOf = (task: Task): (string | null | undefined)[] => [task.module, task.area];
const joined = (parts: (string | null | undefined)[]): string => parts.filter(Boolean).join(" · ");

/** Die Einträge einer Aufgabe als Zeilen. Was der Server nicht einzeln nennt, steht als Zahl. */
function rowsOf(task: Task): StartRow[] {
  const key = `${task.module}-${task.area ?? ""}-${task.title}-${task.link}`;
  const entries = task.entries ?? [];
  const rows: StartRow[] = entries.map((entry, index) => ({
    key: `${key}-${index}`,
    title: entry.title,
    link: entry.link,
    sub: joined([...placeOf(task), entry.note]),
    due: entry.due,
    badge: entry.badge,
    count: null,
  }));
  const rest = task.count - entries.length;
  if (rest > 0) {
    rows.push({
      key,
      title: entries.length > 0 ? `${task.title}: weitere Einträge` : task.title,
      link: task.link,
      sub: joined([...placeOf(task), task.subtitle]),
      due: null,
      badge: null,
      count: rest,
    });
  }
  return rows;
}

const total = (rows: StartRow[]): number => rows.reduce((sum, row) => sum + (row.count ?? 1), 0);

/** „Mit Frist“: alles mit Termin aus allen Bereichen, das Früheste zuerst, dann Sammelzeilen. */
export function deadlines(tasks: readonly Task[]): StartRows {
  const rows = tasks
    .filter((task) => taskGroupOf(task) !== "stapel")
    .flatMap((task) =>
      rowsOf(task).filter((row) => row.due || (row.count && taskGroupOf(task) === "frist")),
    )
    .sort((a, b) => (a.due ?? "9999").localeCompare(b.due ?? "9999"));
  return { rows, count: total(rows) };
}

/** „Für dich“: dir Zugewiesenes ohne Termin. */
export function ownEntries(tasks: readonly Task[]): StartRows {
  const rows = tasks
    .filter((task) => taskGroupOf(task) !== "stapel")
    .flatMap((task) =>
      rowsOf(task).filter((row) => !row.due && !(row.count && taskGroupOf(task) === "frist")),
    );
  return { rows, count: total(rows) };
}

function dayOf(iso: string): Date {
  const [year = 0, month = 1, day = 1] = iso.split("-").map(Number);
  return new Date(year, month - 1, day);
}

/** Kalendertage bis zu einem Tag; negativ, wenn er vorbei ist. Rundet die Zeitumstellung weg. */
export function daysUntil(iso: string, now: Date): number {
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  return Math.round((dayOf(iso).getTime() - today.getTime()) / 86_400_000);
}

export function dueText(days: number): string {
  if (days < 0) {
    return days === -1 ? "1 Tag überfällig" : `${-days} Tage überfällig`;
  }
  return days === 0 ? "heute" : days === 1 ? "morgen" : `in ${days} Tagen`;
}

/** Datum für die Spalte links, mit Jahr erst, wenn es ohne missverständlich wäre. */
export function dueDate(iso: string, now: Date): { day: string; weekday: string } {
  const date = dayOf(iso);
  const near = Math.abs(daysUntil(iso, now)) < 180;
  return {
    day: date.toLocaleDateString("de-DE", {
      day: "numeric",
      month: "short",
      ...(near ? {} : { year: "2-digit" }),
    }),
    weekday: date.toLocaleDateString("de-DE", { weekday: "short" }),
  };
}
