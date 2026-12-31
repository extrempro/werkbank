import { useEffect, useMemo, useState } from "react";
import { errorText } from "../../api";
import { useConfirm } from "../../components/ConfirmDialog";
import { CreateActions, CreatedNote } from "../../components/CreateActions";
import { DetailSheet } from "../../components/DetailSheet";
import { Feedback } from "../../components/Feedback";
import {
  ErrorSummary,
  Field,
  problemFor,
  RequiredNote,
  Segmented,
  type Problem,
} from "../../components/Field";
import { FormDialog } from "../../components/FormDialog";
import { InfoTip } from "../../components/InfoTip";
import { Loading } from "../../components/Loading";
import { PersonName } from "../../components/PersonName";
import { useDirty } from "../../components/useDirty";
import { setLeaveGuard } from "../../router";
import {
  addDays,
  createScheduleItem,
  daysBetween,
  deleteScheduleItem,
  fetchSchedule,
  formatDay,
  saveBaseline,
  SCHEDULE_KIND_LABELS,
  scheduleCalendarUrl,
  scheduleExcelUrl,
  updateScheduleItem,
  type Schedule,
  type ScheduleItem,
  type ScheduleKind,
  type ScheduleUpdate,
} from "./api";

export type Zoom = "woche" | "monat" | "quartal";
type Message = { kind: "status" | "alert"; text: string } | null;

/** Pixel je Tag in der Zeitachse. */
const DAY_PX: Record<Zoom, number> = { woche: 22, monat: 6, quartal: 2.2 };
const ROW_PX = 40;
const LABEL_PX = 260;
const MONTHS = ["Jan", "Feb", "Mär", "Apr", "Mai", "Jun", "Jul", "Aug", "Sep", "Okt", "Nov", "Dez"];

function today(): string {
  const now = new Date();
  const local = new Date(now.getTime() - now.getTimezoneOffset() * 60_000);
  return local.toISOString().slice(0, 10);
}

function weekday(day: string): number {
  // 0 = Montag
  return (new Date(`${day}T00:00:00Z`).getUTCDay() + 6) % 7;
}

/** Kalenderwoche nach ISO 8601. */
export function isoWeek(day: string): number {
  const date = new Date(`${day}T00:00:00Z`);
  const thursday = new Date(date.getTime() + (3 - weekday(day)) * 86_400_000);
  const firstThursday = new Date(Date.UTC(thursday.getUTCFullYear(), 0, 4));
  return (
    1 +
    Math.round(
      ((thursday.getTime() - firstThursday.getTime()) / 86_400_000 -
        3 +
        ((firstThursday.getUTCDay() + 6) % 7)) /
        7,
    )
  );
}

export interface Range {
  start: string;
  end: string;
}

/** Sichtbarer Zeitraum: alle Einträge, die Laufzeit und heute, auf ganze Wochen bzw. Monate. */
export function scheduleRange(schedule: Schedule, zoom: Zoom, now = today()): Range {
  const days = [now];
  for (const item of schedule.items) {
    days.push(item.starts_on, item.ends_on);
    if (item.base_starts_on && item.base_ends_on) {
      days.push(item.base_starts_on, item.base_ends_on);
    }
  }
  if (schedule.project_start) days.push(schedule.project_start);
  if (schedule.project_end) days.push(schedule.project_end);
  days.sort();
  let start = days[0] ?? now;
  let end = days[days.length - 1] ?? now;
  if (zoom === "woche") {
    start = addDays(start, -weekday(start) - 7);
    end = addDays(end, 13 - weekday(end));
  } else {
    start = `${start.slice(0, 7)}-01`;
    const year = Number(end.slice(0, 4));
    const month = Number(end.slice(5, 7));
    const next =
      month === 12 ? `${year + 1}-01-01` : `${year}-${String(month + 1).padStart(2, "0")}-01`;
    end = addDays(next, zoom === "quartal" ? 30 : 0);
    end = addDays(end, -1);
    if (zoom === "quartal") {
      const quarterMonth = Math.floor((Number(start.slice(5, 7)) - 1) / 3) * 3 + 1;
      start = `${start.slice(0, 4)}-${String(quarterMonth).padStart(2, "0")}-01`;
    }
  }
  return { start, end };
}

interface Tick {
  day: string;
  label: string;
}

/** Beschriftung der Zeitachse: Kalenderwochen, Monate oder Quartale. */
export function ticks(range: Range, zoom: Zoom): Tick[] {
  const out: Tick[] = [];
  const total = daysBetween(range.start, range.end);
  for (let offset = 0; offset <= total; offset += 1) {
    const day = addDays(range.start, offset);
    const month = Number(day.slice(5, 7));
    if (zoom === "woche" && weekday(day) === 0) {
      out.push({ day, label: `KW ${isoWeek(day)}` });
    } else if (zoom === "monat" && day.endsWith("-01")) {
      out.push({ day, label: `${MONTHS[month - 1]} ${day.slice(2, 4)}` });
    } else if (zoom === "quartal" && day.endsWith("-01") && (month - 1) % 3 === 0) {
      out.push({ day, label: `Q${(month + 2) / 3} ${day.slice(0, 4)}` });
    }
  }
  return out;
}

function duration(item: ScheduleItem): number {
  return daysBetween(item.starts_on, item.ends_on) + 1;
}

function period(item: ScheduleItem): string {
  return item.kind === "milestone"
    ? formatDay(item.starts_on)
    : `${formatDay(item.starts_on)} – ${formatDay(item.ends_on)}`;
}

function barClass(item: ScheduleItem): string {
  if (item.progress >= 100) return "gantt-bar gantt-bar-done";
  if (item.overdue) return "gantt-bar gantt-bar-late";
  if (item.progress > 0) return "gantt-bar gantt-bar-run";
  return "gantt-bar gantt-bar-plan";
}

function stateText(item: ScheduleItem): string {
  if (item.kind === "phase") return "";
  if (item.progress >= 100) return item.kind === "milestone" ? "erreicht" : "erledigt";
  if (item.overdue) return "überfällig";
  return item.kind === "milestone" ? "offen" : `${item.progress} %`;
}

function delayText(days: number): string {
  if (days === 0) return "wie geplant";
  const amount = Math.abs(days);
  return `${amount} ${amount === 1 ? "Tag" : "Tage"} ${days > 0 ? "später" : "früher"}`;
}

/** Vorlesbare Beschreibung eines Eintrags. */
export function itemLabel(item: ScheduleItem, titles: Map<number, string>): string {
  const parts = [`${SCHEDULE_KIND_LABELS[item.kind]} ${item.title}`, period(item)];
  const state = stateText(item);
  if (state) parts.push(state);
  if (item.owner_name) parts.push(`zuständig ${item.owner_name}`);
  if (item.depends_on_id) parts.push(`nach ${titles.get(item.depends_on_id) ?? "?"}`);
  if (item.conflict) parts.push("beginnt vor dem Ende des Vorgängers");
  if (item.delay_days !== null && item.delay_days !== 0) {
    parts.push(`${delayText(item.delay_days)} als im ursprünglichen Plan`);
  }
  return parts.join(", ");
}

interface Show {
  meetings: boolean;
  deps: boolean;
  base: boolean;
}

/** Die Zeitachse mit Beschriftung links. Am Bildschirm und im Druck dieselbe Darstellung. */
function Gantt({
  schedule,
  range,
  zoom,
  dayPx,
  show,
  onOpen,
  print = false,
}: {
  schedule: Schedule;
  range: Range;
  zoom: Zoom;
  dayPx: number;
  show: Show;
  onOpen?: (item: ScheduleItem) => void;
  print?: boolean;
}) {
  const now = today();
  const days = daysBetween(range.start, range.end) + 1;
  const width = Math.round(days * dayPx);
  const x = (day: string) => daysBetween(range.start, day) * dayPx;
  const titles = new Map(schedule.items.map((item) => [item.id, item.title]));
  const rows = schedule.items.filter(
    (item) => item.ends_on >= range.start && item.starts_on <= range.end,
  );
  const index = new Map(rows.map((item, position) => [item.id, position]));
  const showToday = now >= range.start && now <= range.end;
  const meetings = show.meetings
    ? schedule.meetings.filter((day) => day >= range.start && day <= range.end)
    : [];
  const labelPx = print ? 200 : LABEL_PX;
  const style = {
    gridTemplateColumns: `${labelPx}px ${width}px`,
  };
  const lines = show.deps
    ? rows.flatMap((item) => {
        const from = item.depends_on_id ? index.get(item.depends_on_id) : undefined;
        if (from === undefined) return [];
        const source = rows[from];
        if (!source) return [];
        const x1 = x(source.ends_on) + (source.kind === "milestone" ? dayPx / 2 + 8 : dayPx);
        const y1 = from * ROW_PX + ROW_PX / 2;
        const x2 = x(item.starts_on) + (item.kind === "milestone" ? dayPx / 2 - 8 : 0);
        const y2 = (index.get(item.id) ?? 0) * ROW_PX + ROW_PX / 2;
        const mid = Math.max(x1 + 6, Math.min(x2 - 6, x1 + 10));
        return [
          {
            id: item.id,
            conflict: item.conflict,
            d: `M${x1},${y1} H${mid} V${y2} H${x2 - 4}`,
            tip: `${x2 - 4},${y2}`,
          },
        ];
      })
    : [];
  return (
    <div className={print ? "gantt gantt-print" : "gantt"}>
      <div className="gantt-grid" style={style}>
        <div className="gantt-corner">Eintrag</div>
        <div className="gantt-head" aria-hidden="true">
          {ticks(range, zoom).map((tick) => (
            <span key={tick.day} className="gantt-tick" style={{ left: x(tick.day) }}>
              {tick.label}
            </span>
          ))}
        </div>
        {rows.map((item) => {
          const left = x(item.starts_on);
          const barWidth = Math.max(duration(item) * dayPx, 4);
          const rowClass = item.kind === "phase" ? "gantt-row gantt-row-phase" : "gantt-row";
          const nested = item.kind !== "phase" && item.phase_id !== null;
          const label = itemLabel(item, titles);
          return (
            <div key={item.id} className="gantt-line" role="presentation">
              <div className={`${rowClass} gantt-label${nested ? " gantt-nested" : ""}`}>
                {onOpen ? (
                  <button
                    type="button"
                    className="gantt-open"
                    aria-label={label}
                    onClick={() => onOpen(item)}
                  >
                    <KindMark kind={item.kind} />
                    <span className="gantt-title">{item.title}</span>
                    {item.conflict && <span className="pill pill-todo">Abhängigkeit</span>}
                  </button>
                ) : (
                  <span className="gantt-open">
                    <KindMark kind={item.kind} />
                    <span className="gantt-title">{item.title}</span>
                  </span>
                )}
              </div>
              <div
                className={rowClass}
                aria-hidden="true"
                onClick={onOpen ? () => onOpen(item) : undefined}
              >
                {show.base && item.base_starts_on && item.base_ends_on && (
                  <span
                    className="gantt-base"
                    style={{
                      left: x(item.base_starts_on),
                      width: Math.max(
                        (daysBetween(item.base_starts_on, item.base_ends_on) + 1) * dayPx,
                        3,
                      ),
                    }}
                  />
                )}
                {item.kind === "phase" && (
                  <span className="gantt-phase" style={{ left, width: barWidth }} />
                )}
                {item.kind === "task" && (
                  <span className={barClass(item)} style={{ left, width: barWidth }}>
                    <span className="gantt-progress" style={{ width: `${item.progress}%` }} />
                    {barWidth > 60 && <span className="gantt-bar-text">{item.title}</span>}
                  </span>
                )}
                {item.kind === "milestone" && (
                  <span
                    className={
                      item.progress >= 100
                        ? "gantt-ms gantt-ms-done"
                        : item.overdue
                          ? "gantt-ms gantt-ms-late"
                          : "gantt-ms"
                    }
                    style={{ left: left + dayPx / 2 - 8 }}
                  />
                )}
                {item.kind !== "phase" && (
                  <span
                    className="gantt-after"
                    style={{
                      left: left + (item.kind === "milestone" ? dayPx / 2 + 12 : barWidth + 6),
                    }}
                  >
                    {item.owner_name && (
                      <PersonName
                        oid={item.owner_oid}
                        name={item.owner_name}
                        link={false}
                        label={item.owner_name.split(" ")[0]}
                      />
                    )}
                  </span>
                )}
              </div>
            </div>
          );
        })}
        <div className="gantt-overlay" style={{ left: labelPx, width }} aria-hidden="true">
          {showToday && <span className="gantt-today" style={{ left: x(now) + dayPx / 2 }} />}
          {meetings.map((day) => (
            <span
              key={day}
              className="gantt-meeting"
              title={`Jour Fixe ${formatDay(day)}`}
              style={{ left: x(day) + dayPx / 2 - 5 }}
            />
          ))}
          {lines.length > 0 && (
            <svg className="gantt-deps" width={width} height={rows.length * ROW_PX}>
              {lines.map((line) => (
                <g key={line.id} className={line.conflict ? "gantt-dep-bad" : undefined}>
                  <path d={line.d} fill="none" />
                  <polygon
                    points={`${line.tip} ${line.tip
                      .split(",")
                      .map(Number)
                      .map((value, i) => (i === 0 ? value - 5 : value - 4))
                      .join(",")} ${line.tip
                      .split(",")
                      .map(Number)
                      .map((value, i) => (i === 0 ? value - 5 : value + 4))
                      .join(",")}`}
                  />
                </g>
              ))}
            </svg>
          )}
        </div>
      </div>
      {rows.length < schedule.items.length && (
        <p className="small">
          {schedule.items.length - rows.length} Einträge liegen außerhalb des Zeitraums.
        </p>
      )}
    </div>
  );
}

function KindMark({ kind }: { kind: ScheduleKind }) {
  return (
    <span
      className={`gantt-kind gantt-kind-${kind}`}
      aria-hidden="true"
      title={SCHEDULE_KIND_LABELS[kind]}
    />
  );
}

/** Kennzahlen über der Zeitachse. */
function ScheduleKpis({ schedule }: { schedule: Schedule }) {
  const s = schedule.summary;
  const shift = s.end && s.base_end ? daysBetween(s.base_end, s.end) : null;
  return (
    <dl className="kpis project-kpis">
      <div className="kpi">
        <dt>
          Fortschritt <InfoTip term="projekte.fortschritt" />
        </dt>
        <dd>
          <span className="kpi-number">{s.progress === null ? "–" : `${s.progress} %`}</span>
          <span className="small">nach Dauer der Vorgänge</span>
        </dd>
      </div>
      <div className="kpi">
        <dt>Nächster Meilenstein</dt>
        <dd>
          <span className="kpi-number kpi-text">
            {s.next_milestone ? s.next_milestone.title : "–"}
          </span>
          {s.next_milestone && (
            <span className="small">am {formatDay(s.next_milestone.starts_on)}</span>
          )}
        </dd>
      </div>
      <div className="kpi">
        <dt>Überfällig</dt>
        <dd>
          <span className={s.overdue > 0 ? "kpi-number kpi-todo" : "kpi-number"}>{s.overdue}</span>
          <span className="small">offen und Ende überschritten</span>
        </dd>
      </div>
      <div className="kpi">
        <dt>
          Ende <InfoTip term="projekte.plan" />
        </dt>
        <dd>
          <span className={shift !== null && shift > 0 ? "kpi-number kpi-todo" : "kpi-number"}>
            {s.end ? formatDay(s.end) : "–"}
          </span>
          <span className="small">
            {shift === null
              ? "kein ursprünglicher Plan festgehalten"
              : `${delayText(shift)} als geplant (${formatDay(s.base_end)})`}
          </span>
        </dd>
      </div>
    </dl>
  );
}

/** Liste statt Zeitachse: am Handy und als zweite Seite im Druck. */
function ScheduleList({
  schedule,
  onOpen,
}: {
  schedule: Schedule;
  onOpen?: (item: ScheduleItem) => void;
}) {
  const titles = new Map(schedule.items.map((item) => [item.id, item.title]));
  return (
    <ul className="schedule-list">
      {schedule.items.map((item) => {
        const state = stateText(item);
        const content = (
          <>
            <span className="schedule-list-head">
              <KindMark kind={item.kind} />
              <strong>
                <span className="visually-hidden">{SCHEDULE_KIND_LABELS[item.kind]} </span>
                {item.title}
              </strong>
              {state && (
                <span
                  className={
                    item.overdue
                      ? "pill pill-bad"
                      : item.progress >= 100
                        ? "pill pill-ok"
                        : "pill pill-neutral"
                  }
                >
                  {state}
                </span>
              )}
            </span>
            <span className="small">
              {[
                period(item),
                item.owner_name,
                item.depends_on_id ? `nach ${titles.get(item.depends_on_id) ?? ""}` : "",
                item.delay_days ? delayText(item.delay_days) : "",
              ]
                .filter(Boolean)
                .join(" · ")}
            </span>
            {item.kind === "task" && (
              <span className="schedule-list-bar" aria-hidden="true">
                <span style={{ width: `${item.progress}%` }} />
              </span>
            )}
          </>
        );
        return (
          <li
            key={item.id}
            className={
              item.kind === "phase"
                ? "schedule-list-phase"
                : item.phase_id
                  ? "schedule-list-nested"
                  : undefined
            }
          >
            {onOpen ? (
              <button type="button" className="schedule-list-open" onClick={() => onOpen(item)}>
                {content}
              </button>
            ) : (
              <div className="schedule-list-open">{content}</div>
            )}
          </li>
        );
      })}
    </ul>
  );
}

interface Draft {
  kind: ScheduleKind;
  title: string;
  starts_on: string;
  ends_on: string;
  phase_id: string;
  progress: string;
  owner_oid: string;
  depends_on_id: string;
  with_task: boolean;
}

function draftOf(item: ScheduleItem | null, kind: ScheduleKind): Draft {
  if (!item) {
    const start = today();
    return {
      kind,
      title: "",
      starts_on: start,
      ends_on: kind === "milestone" ? start : addDays(start, 13),
      phase_id: "",
      progress: "0",
      owner_oid: "",
      depends_on_id: "",
      with_task: false,
    };
  }
  return {
    kind: item.kind,
    title: item.title,
    starts_on: item.starts_on,
    ends_on: item.ends_on,
    phase_id: item.phase_id ? String(item.phase_id) : "",
    progress: String(item.progress),
    owner_oid: item.owner_oid ?? "",
    depends_on_id: item.depends_on_id ? String(item.depends_on_id) : "",
    with_task: item.task_id !== null,
  };
}

/** Eintrag anlegen und bearbeiten (im Fenster); wer nur liest, sieht ihn im Blatt. */
function ItemForm({
  projectId,
  schedule,
  item,
  kind,
  notice,
  onSaved,
  onClose,
}: {
  projectId: number;
  schedule: Schedule;
  item: ScheduleItem | null;
  kind: ScheduleKind;
  /** Rückmeldung zum eben angelegten Eintrag */
  notice: string | null;
  /** next: Die Maske bleibt für den nächsten Eintrag dieser Art offen. */
  onSaved: (result: Schedule, text: string, next: ScheduleKind | null) => void;
  onClose: () => void;
}) {
  const [draft, setDraft] = useState<Draft>(() => draftOf(item, kind));
  const [failure, setFailure] = useState<string | null>(null);
  const [tried, setTried] = useState(false);
  const [busy, setBusy] = useState(false);
  const [ask, confirmDialog] = useConfirm();
  const dirty = useDirty(draft);
  const [keep, setKeep] = useState(false);
  const canEdit = schedule.can_edit;
  const set = (patch: Partial<Draft>) => setDraft((value) => ({ ...value, ...patch }));
  const phases = schedule.items.filter((entry) => entry.kind === "phase");
  const before = schedule.items.filter((entry) => entry.kind !== "phase" && entry.id !== item?.id);
  const dependency = before.find((entry) => String(entry.id) === draft.depends_on_id) ?? null;
  const milestone = draft.kind === "milestone";
  const ends = milestone ? draft.starts_on : draft.ends_on;
  const conflict =
    dependency !== null && draft.starts_on !== "" && draft.starts_on <= dependency.ends_on;
  const length = draft.starts_on && ends ? daysBetween(draft.starts_on, ends) : 0;
  const suggestion = dependency ? addDays(dependency.ends_on, 1) : null;

  const all: Problem[] = [];
  if (!draft.title.trim()) {
    all.push({ id: "vorgang-titel", label: "Titel", text: "Trag einen Titel ein." });
  }
  if (!draft.starts_on) {
    all.push({
      id: "vorgang-beginn",
      label: milestone ? "Datum" : "Beginn",
      text: milestone ? "Trag das Datum ein." : "Trag den Beginn ein.",
    });
  }
  if (!milestone && !draft.ends_on) {
    all.push({ id: "vorgang-ende", label: "Ende", text: "Trag das Ende ein." });
  } else if (ends && draft.starts_on && ends < draft.starts_on) {
    all.push({
      id: "vorgang-ende",
      label: "Ende",
      text: "Das Ende liegt vor dem Beginn.",
    });
  }
  const problems = tried ? all : [];

  const save = (next: boolean) => {
    setTried(true);
    if (all.length > 0) {
      return;
    }
    const update: ScheduleUpdate = {
      kind: draft.kind,
      title: draft.title.trim(),
      starts_on: draft.starts_on,
      ends_on: ends,
      phase_id: draft.kind === "phase" || !draft.phase_id ? null : Number(draft.phase_id),
      progress: Math.max(0, Math.min(100, Number(draft.progress) || 0)),
      owner_oid: draft.owner_oid || null,
      depends_on_id:
        draft.kind === "phase" || !draft.depends_on_id ? null : Number(draft.depends_on_id),
      with_task: draft.kind !== "phase" && draft.with_task,
    };
    setBusy(true);
    setFailure(null);
    const request = item
      ? updateScheduleItem(projectId, item.id, update)
      : createScheduleItem(projectId, update);
    request
      .then((result) => {
        setLeaveGuard(null);
        onSaved(
          result,
          item ? `„${update.title}“ ist gespeichert.` : `„${update.title}“ ist eingetragen.`,
          next ? draft.kind : null,
        );
      })
      .catch((error: unknown) => {
        setFailure(errorText(error, "Der Eintrag konnte nicht gespeichert werden."));
        setBusy(false);
      });
  };

  const onDelete = (entry: ScheduleItem) =>
    ask(
      {
        title: `${SCHEDULE_KIND_LABELS[entry.kind]} löschen?`,
        text:
          entry.kind === "phase"
            ? `„${entry.title}“ wird gelöscht. Die Einträge der Phase bleiben, nur ohne Phase.`
            : `„${entry.title}“ wird gelöscht.${entry.task_id ? " Die Aufgabe dazu bleibt." : ""}`,
        action: "Löschen",
        danger: true,
      },
      () =>
        deleteScheduleItem(projectId, entry.id).then(
          (result) => {
            setLeaveGuard(null);
            onSaved(result, `„${entry.title}“ ist gelöscht.`, null);
          },
          (error: unknown) =>
            setFailure(errorText(error, "Der Eintrag konnte nicht gelöscht werden.")),
        ),
    );

  const fields = (
    <>
      <Field
        label="Titel"
        id="vorgang-titel"
        required
        error={problemFor(problems, "vorgang-titel")}
      >
        {(control) => (
          <input
            {...control}
            type="text"
            value={draft.title}
            maxLength={160}
            onChange={(event) => set({ title: event.target.value })}
          />
        )}
      </Field>
      <div className="tool-row">
        <Field
          label={milestone ? "Datum" : "Beginn"}
          id="vorgang-beginn"
          required
          className="narrow"
          error={problemFor(problems, "vorgang-beginn")}
        >
          {(control) => (
            <input
              {...control}
              type="date"
              value={draft.starts_on}
              onChange={(event) => {
                // Beim Verschieben des Beginns bleibt die Dauer gleich.
                const start = event.target.value;
                const patch: Partial<Draft> = { starts_on: start };
                if (start && draft.starts_on && draft.ends_on && !milestone) {
                  patch.ends_on = addDays(start, length);
                }
                set(patch);
                setKeep(false);
              }}
            />
          )}
        </Field>
        {!milestone && (
          <Field
            label="Ende"
            id="vorgang-ende"
            required
            className="narrow"
            error={problemFor(problems, "vorgang-ende")}
          >
            {(control) => (
              <input
                {...control}
                type="date"
                value={draft.ends_on}
                min={draft.starts_on || undefined}
                onChange={(event) => set({ ends_on: event.target.value })}
              />
            )}
          </Field>
        )}
      </div>
      {draft.kind !== "phase" && (
        <>
          {phases.length > 0 && (
            <Field label="Phase">
              {(control) => (
                <select
                  {...control}
                  value={draft.phase_id}
                  onChange={(event) => set({ phase_id: event.target.value })}
                >
                  <option value="">Keine Phase</option>
                  {phases.map((phase) => (
                    <option key={phase.id} value={phase.id}>
                      {phase.title}
                    </option>
                  ))}
                </select>
              )}
            </Field>
          )}
          {milestone ? (
            <label className="check-label">
              <input
                type="checkbox"
                checked={Number(draft.progress) >= 100}
                onChange={(event) => set({ progress: event.target.checked ? "100" : "0" })}
              />
              <span>Erreicht</span>
            </label>
          ) : (
            <Field
              label="Fortschritt in %"
              className="narrow"
              hint={
                item?.task_id ? "Ist die Aufgabe erledigt, zählt der Vorgang als 100 %." : undefined
              }
            >
              {(control) => (
                <input
                  {...control}
                  type="number"
                  inputMode="numeric"
                  min={0}
                  max={100}
                  step={5}
                  value={draft.progress}
                  onChange={(event) => set({ progress: event.target.value })}
                />
              )}
            </Field>
          )}
          <Field label="Zuständig">
            {(control) => (
              <select
                {...control}
                value={draft.owner_oid}
                onChange={(event) => set({ owner_oid: event.target.value })}
              >
                <option value="">Niemand</option>
                {schedule.members.map((member) => (
                  <option key={member.oid} value={member.oid}>
                    {member.name}
                  </option>
                ))}
              </select>
            )}
          </Field>
          <Field
            label="Beginnt nach"
            info={<InfoTip term="projekte.abhaengigkeit" />}
            hint="Nur zur Prüfung: Nichts verschiebt sich von selbst."
          >
            {(control) => (
              <select
                {...control}
                value={draft.depends_on_id}
                onChange={(event) => {
                  set({ depends_on_id: event.target.value });
                  setKeep(false);
                }}
              >
                <option value="">Keinem anderen Eintrag</option>
                {before.map((entry) => (
                  <option key={entry.id} value={entry.id}>
                    {entry.title} (bis {formatDay(entry.ends_on)})
                  </option>
                ))}
              </select>
            )}
          </Field>
          {conflict && !keep && dependency && suggestion && (
            <div className="hint-box hint-warn" role="status">
              <p>
                Beginnt vor dem Ende von „{dependency.title}“ ({formatDay(dependency.ends_on)}).
              </p>
              {canEdit && (
                <div className="schedule-actions">
                  <button
                    type="button"
                    className="button button-secondary"
                    onClick={() =>
                      set({
                        starts_on: suggestion,
                        ends_on: milestone ? suggestion : addDays(suggestion, length),
                      })
                    }
                  >
                    Verschieben auf {formatDay(suggestion)}
                  </button>
                  <button
                    type="button"
                    className="button button-secondary"
                    onClick={() => setKeep(true)}
                  >
                    So lassen
                  </button>
                </div>
              )}
            </div>
          )}
          <label className="check-label">
            <input
              type="checkbox"
              checked={draft.with_task}
              onChange={(event) => set({ with_task: event.target.checked })}
            />
            <span>Auch unter „Aufgaben“ führen</span>
          </label>
        </>
      )}
      {item?.base_starts_on && item.base_ends_on && (
        <p className="small">
          Ursprünglicher Plan: {formatDay(item.base_starts_on)} – {formatDay(item.base_ends_on)}
          {item.delay_days !== null ? ` · ${delayText(item.delay_days)}` : ""}
        </p>
      )}
    </>
  );

  if (!canEdit) {
    return (
      <DetailSheet label={item ? SCHEDULE_KIND_LABELS[item.kind] : "Eintrag"} onClose={onClose}>
        <div className="detail-body settings-form">
          <p className="module-label">Zeitplan</p>
          <h2>{item?.title}</h2>
          <fieldset className="schedule-fieldset" disabled>
            {fields}
          </fieldset>
        </div>
      </DetailSheet>
    );
  }
  return (
    <>
      <FormDialog
        title={
          item
            ? `${SCHEDULE_KIND_LABELS[item.kind]} bearbeiten`
            : `${SCHEDULE_KIND_LABELS[draft.kind]} hinzufügen`
        }
        sub="Zeitplan"
        narrow
        dirty={dirty}
        busy={busy}
        error={failure}
        onClose={onClose}
        onSubmit={(event) => {
          event.preventDefault();
          save(false);
        }}
        actions={
          item ? (
            <>
              <button type="submit" className="button button-primary" disabled={busy}>
                Änderungen speichern
              </button>
              <button
                type="button"
                className="button button-secondary button-danger"
                disabled={busy}
                onClick={() => onDelete(item)}
              >
                Löschen
              </button>
            </>
          ) : (
            <CreateActions
              label="Eintragen"
              nextLabel="Eintragen und nächsten erfassen"
              busy={busy}
              onNext={() => save(true)}
            />
          )
        }
      >
        <CreatedNote text={notice} />
        <RequiredNote />
        <ErrorSummary problems={problems} />
        {!item && (
          <Segmented
            label="Art"
            value={draft.kind}
            options={[
              { value: "task", label: "Vorgang" },
              { value: "milestone", label: "Meilenstein" },
              { value: "phase", label: "Phase" },
            ]}
            onChange={(value) =>
              set({ kind: value, ends_on: value === "milestone" ? draft.starts_on : draft.ends_on })
            }
          />
        )}
        {fields}
        <p className="form-effect">
          <strong>Wirkt auf:</strong> den Zeitplan
          {draft.kind !== "phase" && draft.with_task ? " und die Aufgabenliste." : "."}
        </p>
      </FormDialog>
      {confirmDialog}
    </>
  );
}

type PrintRange = "alles" | "3" | "6" | "12";

interface PrintOptions {
  paper: "A4" | "A3";
  range: PrintRange;
  fit: boolean;
  list: boolean;
  base: boolean;
  meetings: boolean;
}

const PAPER_PX: Record<PrintOptions["paper"], number> = { A4: 1040, A3: 1500 };

/** Optionen für Drucken bzw. „Als PDF speichern“. */
function PrintSheet({
  options,
  onChange,
  onPrint,
  onClose,
}: {
  options: PrintOptions;
  onChange: (options: PrintOptions) => void;
  onPrint: () => void;
  onClose: () => void;
}) {
  const set = (patch: Partial<PrintOptions>) => onChange({ ...options, ...patch });
  return (
    <DetailSheet label="Drucken oder als PDF speichern" onClose={onClose}>
      <div className="detail-body settings-form">
        <p className="module-label">Zeitplan</p>
        <h2>Drucken oder als PDF speichern</h2>
        <p className="small">
          Im Druckdialog des Browsers wählst du den Drucker oder „Als PDF speichern“.
        </p>
        <Segmented
          label="Papier (quer)"
          value={options.paper}
          options={[
            { value: "A4", label: "A4 quer" },
            { value: "A3", label: "A3 quer" },
          ]}
          onChange={(value) => set({ paper: value })}
        />
        <Segmented
          label="Zeitraum"
          value={options.range}
          options={[
            { value: "alles", label: "Ganzes Projekt" },
            { value: "3", label: "3 Monate" },
            { value: "6", label: "6 Monate" },
            { value: "12", label: "12 Monate" },
          ]}
          hint="Mehrere Monate ab dem Beginn des laufenden Monats."
          onChange={(value) => set({ range: value })}
        />
        <label className="check-label">
          <input
            type="checkbox"
            checked={options.fit}
            onChange={(e) => set({ fit: e.target.checked })}
          />
          <span>Auf Seitenbreite einpassen</span>
        </label>
        <label className="check-label">
          <input
            type="checkbox"
            checked={options.base}
            onChange={(e) => set({ base: e.target.checked })}
          />
          <span>Ursprünglichen Plan zeigen</span>
        </label>
        <label className="check-label">
          <input
            type="checkbox"
            checked={options.meetings}
            onChange={(e) => set({ meetings: e.target.checked })}
          />
          <span>Jour-Fixe-Termine zeigen</span>
        </label>
        <label className="check-label">
          <input
            type="checkbox"
            checked={options.list}
            onChange={(e) => set({ list: e.target.checked })}
          />
          <span>Liste aller Einträge als zweite Seite</span>
        </label>
        <div className="schedule-actions">
          <button type="button" className="button button-primary" onClick={onPrint}>
            Drucken …
          </button>
          <button type="button" className="button button-secondary" onClick={onClose}>
            Abbrechen
          </button>
        </div>
      </div>
    </DetailSheet>
  );
}

function printRange(schedule: Schedule, options: PrintOptions): Range {
  const full = scheduleRange(schedule, "monat");
  if (options.range === "alles") return full;
  const start = `${today().slice(0, 7)}-01`;
  const year = Number(start.slice(0, 4));
  const month = Number(start.slice(5, 7));
  const target = month - 1 + Number(options.range);
  const end = addDays(
    `${year + Math.floor(target / 12)}-${String((target % 12) + 1).padStart(2, "0")}-01`,
    -1,
  );
  return { start, end };
}

/** Reiter „Zeitplan“ eines Projekts: Phasen, Vorgänge und Meilensteine auf einer Zeitachse. */
export function ScheduleTab({
  projectId,
  projectName,
}: {
  projectId: number;
  projectName: string;
}) {
  const [schedule, setSchedule] = useState<Schedule | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [zoom, setZoom] = useState<Zoom>("monat");
  const [show, setShow] = useState<Show>({ meetings: true, deps: true, base: true });
  const [sheet, setSheet] = useState<{
    item: ScheduleItem | null;
    kind: ScheduleKind;
    /** Beim Anlegen: zählt je Eintrag hoch und öffnet eine leere Maske */
    round: number;
    notice: string | null;
  } | null>(null);
  const [printing, setPrinting] = useState<PrintOptions | null>(null);
  const [printOpen, setPrintOpen] = useState(false);
  const [printOptions, setPrintOptions] = useState<PrintOptions>({
    paper: "A4",
    range: "alles",
    fit: true,
    list: true,
    base: true,
    meetings: true,
  });
  const [message, setMessage] = useState<Message>(null);
  const [ask, dialog] = useConfirm();

  useEffect(() => {
    let active = true;
    fetchSchedule(projectId).then(
      (result) => active && setSchedule(result),
      (error: unknown) =>
        active && setFailed(errorText(error, "Der Zeitplan konnte nicht geladen werden.")),
    );
    return () => {
      active = false;
    };
  }, [projectId]);

  // Druck: Seitenformat setzen, drucken, danach aufräumen.
  useEffect(() => {
    if (!printing) return undefined;
    const style = document.createElement("style");
    style.textContent = `@page { size: ${printing.paper} landscape; margin: 10mm; }`;
    document.head.appendChild(style);
    document.body.classList.add("print-schedule");
    const done = () => setPrinting(null);
    window.addEventListener("afterprint", done);
    const timer = window.setTimeout(() => window.print(), 50);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("afterprint", done);
      style.remove();
      document.body.classList.remove("print-schedule");
    };
  }, [printing]);

  const range = useMemo(() => (schedule ? scheduleRange(schedule, zoom) : null), [schedule, zoom]);

  if (failed) {
    return (
      <p role="alert" className="hint-box hint-bad">
        {failed}
      </p>
    );
  }
  if (!schedule || !range) {
    return <Loading page />;
  }

  const canEdit = schedule.can_edit;
  const open = (item: ScheduleItem) => setSheet({ item, kind: item.kind, round: 0, notice: null });
  const onSaved = (result: Schedule, text: string, next: ScheduleKind | null) => {
    setSchedule(result);
    if (next && sheet) {
      setSheet({ item: null, kind: next, round: sheet.round + 1, notice: text });
      return;
    }
    setSheet(null);
    setMessage({ kind: "status", text });
  };
  const onBaseline = () =>
    ask(
      {
        title: "Ursprünglichen Plan festhalten?",
        text: `Beginn und Ende aller ${schedule.items.length} Einträge werden als ursprünglicher Plan gespeichert.${
          schedule.baseline_at ? " Der bisher festgehaltene Plan wird ersetzt." : ""
        } Spätere Verschiebungen siehst du dann als Abweichung.`,
        action: "Plan festhalten",
      },
      () =>
        saveBaseline(projectId).then(
          (result) => {
            setSchedule(result);
            setMessage({ kind: "status", text: "Der ursprüngliche Plan ist festgehalten." });
          },
          (error: unknown) =>
            setMessage({
              kind: "alert",
              text: errorText(error, "Der Plan konnte nicht festgehalten werden."),
            }),
        ),
    );
  const toggle = (key: keyof Show) => setShow((value) => ({ ...value, [key]: !value[key] }));
  const scrollToday = () => {
    const box = document.querySelector<HTMLElement>(".schedule-screen .gantt");
    if (!box) return;
    const offset = daysBetween(range.start, today()) * DAY_PX[zoom];
    box.scrollTo({
      left: Math.max(0, offset - (box.clientWidth - LABEL_PX) / 3),
      behavior: "smooth",
    });
  };

  const print = printing ? printRange(schedule, printing) : null;
  const printDays = print ? daysBetween(print.start, print.end) + 1 : 1;
  const printDayPx = printing
    ? printing.fit
      ? (PAPER_PX[printing.paper] - 200) / printDays
      : DAY_PX.monat
    : 1;
  const printZoom: Zoom = printDayPx >= 14 ? "woche" : printDayPx >= 3 ? "monat" : "quartal";

  return (
    <>
      <section
        className="panel project-full schedule-screen no-print"
        aria-labelledby="zeitplan-titel"
      >
        <div className="panel-head">
          <h2 id="zeitplan-titel">
            Zeitplan <InfoTip term="projekte.zeitplan" />
          </h2>
          <div className="schedule-actions">
            {canEdit && (
              <button
                type="button"
                className="button button-primary"
                onClick={() => setSheet({ item: null, kind: "task", round: 0, notice: null })}
              >
                Eintrag hinzufügen
              </button>
            )}
            <details className="schedule-export">
              <summary className="button button-secondary">Exportieren</summary>
              <div className="schedule-export-menu">
                <a href={scheduleExcelUrl(projectId)} download>
                  Excel-Export
                </a>
                <button
                  type="button"
                  onClick={(event) => {
                    event.currentTarget.closest("details")?.removeAttribute("open");
                    setPrintOpen(true);
                  }}
                >
                  PDF zum Drucken …
                </button>
                <a href={scheduleCalendarUrl(projectId)} download>
                  Kalender (.ics): Meilensteine
                </a>
                <a href={scheduleCalendarUrl(projectId, true)} download>
                  Kalender (.ics): Vorgänge und Meilensteine
                </a>
              </div>
            </details>
            {canEdit && schedule.items.length > 0 && (
              <button type="button" className="button button-secondary" onClick={onBaseline}>
                Ursprünglichen Plan festhalten …
              </button>
            )}
          </div>
        </div>
        <div className="detail-body">
          <Feedback message={message} onClose={() => setMessage(null)} />
          {schedule.items.length === 0 ? (
            <p className="panel-empty">
              Noch keine Einträge.
              {canEdit ? " Lege Phasen, Vorgänge mit Beginn und Ende und Meilensteine an." : ""}
            </p>
          ) : (
            <>
              <ScheduleKpis schedule={schedule} />
              {schedule.baseline_at && (
                <p className="small">
                  Ursprünglicher Plan festgehalten am {formatDay(schedule.baseline_at.slice(0, 10))}
                  {schedule.baseline_by ? ` von ${schedule.baseline_by}` : ""}.
                </p>
              )}
              <div className="schedule-toolbar">
                <Segmented
                  label="Zeitachse"
                  value={zoom}
                  options={[
                    { value: "woche", label: "Wochen" },
                    { value: "monat", label: "Monate" },
                    { value: "quartal", label: "Quartale" },
                  ]}
                  onChange={setZoom}
                />
                <button type="button" className="button button-secondary" onClick={scrollToday}>
                  Heute
                </button>
                <div className="chips" role="group" aria-label="Anzeigen">
                  <button
                    type="button"
                    className="chip chip-filter"
                    aria-pressed={show.meetings}
                    onClick={() => toggle("meetings")}
                  >
                    Jour Fixe
                  </button>
                  <button
                    type="button"
                    className="chip chip-filter"
                    aria-pressed={show.deps}
                    onClick={() => toggle("deps")}
                  >
                    Abhängigkeiten
                  </button>
                  {schedule.baseline_at && (
                    <button
                      type="button"
                      className="chip chip-filter"
                      aria-pressed={show.base}
                      onClick={() => toggle("base")}
                    >
                      Ursprünglicher Plan
                    </button>
                  )}
                </div>
              </div>
              <div className="schedule-wide">
                <Gantt
                  schedule={schedule}
                  range={range}
                  zoom={zoom}
                  dayPx={DAY_PX[zoom]}
                  show={{ ...show, base: show.base && schedule.baseline_at !== null }}
                  onOpen={open}
                />
                <ScheduleLegend />
              </div>
              <div className="schedule-narrow">
                <ScheduleList schedule={schedule} onOpen={open} />
              </div>
            </>
          )}
        </div>
      </section>
      {printing && print && (
        <div className="print-only schedule-print">
          <h1>{projectName}: Zeitplan</h1>
          <p className="small">
            Stand {formatDay(today())} · {formatDay(print.start)} – {formatDay(print.end)}
            {schedule.baseline_at
              ? ` · Ursprünglicher Plan vom ${formatDay(schedule.baseline_at.slice(0, 10))}`
              : ""}
          </p>
          <ScheduleKpis schedule={schedule} />
          <Gantt
            schedule={schedule}
            range={print}
            zoom={printZoom}
            dayPx={printDayPx}
            show={{ meetings: printing.meetings, deps: true, base: printing.base }}
            print
          />
          <ScheduleLegend />
          {printing.list && (
            <div className="schedule-print-list">
              <h2>Alle Einträge</h2>
              <ScheduleList schedule={schedule} />
            </div>
          )}
        </div>
      )}
      {sheet && (
        <ItemForm
          key={sheet.item?.id ?? `neu-${sheet.round}`}
          projectId={projectId}
          schedule={schedule}
          item={sheet.item}
          kind={sheet.kind}
          notice={sheet.notice}
          onSaved={onSaved}
          onClose={() => setSheet(null)}
        />
      )}
      {printOpen && (
        <PrintSheet
          options={printOptions}
          onChange={setPrintOptions}
          onClose={() => setPrintOpen(false)}
          onPrint={() => {
            setPrintOpen(false);
            setPrinting({ ...printOptions });
          }}
        />
      )}
      {dialog}
    </>
  );
}

function ScheduleLegend() {
  return (
    <ul className="schedule-legend" aria-label="Legende">
      <li>
        <span className="gantt-swatch gantt-bar-done" aria-hidden="true" /> erledigt
      </li>
      <li>
        <span className="gantt-swatch gantt-bar-run" aria-hidden="true" /> läuft
      </li>
      <li>
        <span className="gantt-swatch gantt-bar-plan" aria-hidden="true" /> geplant
      </li>
      <li>
        <span className="gantt-swatch gantt-bar-late" aria-hidden="true" /> überfällig
      </li>
      <li>
        <span className="gantt-kind gantt-kind-milestone" aria-hidden="true" /> Meilenstein
      </li>
      <li>
        <span className="gantt-swatch gantt-meeting-swatch" aria-hidden="true" /> Jour Fixe
      </li>
      <li>
        <span className="gantt-swatch gantt-base-swatch" aria-hidden="true" /> ursprünglicher Plan
      </li>
      <li>
        <span className="gantt-swatch gantt-today-swatch" aria-hidden="true" /> heute
      </li>
    </ul>
  );
}
