import { useEffect, useState, type ReactNode } from "react";
import { errorText } from "../../api";
import { BackLink } from "../../components/BackLink";
import { Feedback, type FeedbackMessage } from "../../components/Feedback";
import { Icon, type IconName } from "../../components/Icon";
import { Link } from "../../components/Link";
import { Loading } from "../../components/Loading";
import { PersonName } from "../../components/PersonName";
import { TodoPanel, type TodoItem } from "../../components/TodoPanel";
import { INVENTORY_DEPARTMENTS_PATH, INVENTORY_WORKPLACES_PATH } from "../../navigation";
import { paletteClass } from "../../palette";
import { navigate } from "../../router";
import { formatEuro } from "../budget/api";
import { fetchDepartmentTickets, type TicketRefs } from "../tickets/api";
import type { Backlink } from "../doku/api";
import { BacklinkPanel } from "../doku/DokuBacklinks";
import { useBacklinks } from "../doku/useBacklinks";
import { PersonTickets, seesTickets, usePersonTickets } from "../tickets/PersonTickets";
import { KindList } from "./DeviceRows";
import { DepartmentDialog } from "./DepartmentDialog";
import {
  DevicesPanel,
  DIRECT_NOTE,
  DutiesPanels,
  LicensesPanels,
  SeatsPanels,
  softwareSum,
} from "./DepartmentPanels";
import { formatDay, INVENTORY_EDITOR_ROLE, positionPath } from "./api";
import {
  DEPARTMENT_TABS,
  departmentPath,
  DUTIES,
  dutyTitle,
  fetchDepartment,
  filteredList,
  type DepartmentPageData,
  type DepartmentPosition,
  type DepartmentTab,
} from "./departmentsApi";

type Tickets = TicketRefs | "laden" | "fehler";

const nameOf = (row: DepartmentPosition) => row.person?.name ?? row.person_text ?? "";

function positionTodo(row: DepartmentPosition): TodoItem[] {
  return (row.todo ?? []).map((todo) => ({
    key: `${row.id}-${todo.reason}`,
    what: row.name,
    text:
      todo.reason === "konto"
        ? `Das Konto von ${nameOf(row)} ist in Entra nicht mehr aktiv.`
        : todo.reason === "start"
          ? `Erster Tag am ${formatDay(todo.first_day ?? "")}, und es gibt weder Arbeitsplatz noch Gerät.`
          : `${nameOf(row)} stand beim letzten Abgleich nicht in der Personalliste.`,
    action: "Stelle öffnen",
    run: () => navigate(positionPath(row.id)),
  }));
}

function todoItems(data: DepartmentPageData): TodoItem[] {
  const gaps = [...data.workplaces, ...data.pool].filter((seat) => seat.todo);
  return [
    ...data.positions.flatMap(positionTodo),
    ...(gaps.length > 0
      ? [
          {
            key: "ausstattung",
            what:
              gaps.length === 1
                ? "An 1 Arbeitsplatz fehlt Ausstattung"
                : `An ${gaps.length} Arbeitsplätzen fehlt Ausstattung`,
            text: gaps
              .slice(0, 3)
              .map(
                (seat) =>
                  `${seat.number}: ${seat.lacking
                    .map(({ label, count }) => (count > 1 ? `${count} x ${label}` : label))
                    .join(", ")}`,
              )
              .join("; "),
            action: "Arbeitsplätze ansehen",
            run: () =>
              navigate(filteredList(INVENTORY_WORKPLACES_PATH, data.id, "&ansicht=unvollstaendig")),
          },
        ]
      : []),
  ];
}

/** Ein Thema im Überblick; die ganze Zeile führt zum Reiter */
function Topic({
  to,
  icon,
  title,
  count,
  children,
}: {
  to: string;
  icon: IconName;
  title: string;
  count: ReactNode;
  children: ReactNode;
}) {
  return (
    <li>
      <Link to={to} beside>
        <span className="kind-sign" aria-hidden="true">
          <Icon name={icon} />
        </span>
        <span className="dept-topic">{title}</span>
        <strong className="dept-count">{count}</strong>
        <span className="dept-content">{children}</span>
        <Icon name="pfeil-rechts" />
      </Link>
    </li>
  );
}

function Group({ id, title, children }: { id: string; title: string; children: ReactNode }) {
  return (
    <section className="panel" aria-labelledby={id}>
      <div className="panel-head">
        <h2 id={id}>{title}</h2>
      </div>
      {children}
    </section>
  );
}

const SHOWN = 4;
const rest = (count: number) => (count > SHOWN ? ` und ${count - SHOWN} weitere` : "");

function UsedTopics({ data }: { data: DepartmentPageData }) {
  const { positions, workplaces, pool, packages, quotas, software } = data;
  const people = positions.filter((row) => nameOf(row) !== "");
  const vacant = positions.length - people.length;
  const rooms = [
    ...new Set([...workplaces, ...pool].flatMap((seat) => seat.place?.split(" · ")[0] ?? [])),
  ];
  const planned = packages.reduce((sum, row) => sum + row.count, 0);
  const quotaUsed = (quotas ?? []).reduce((sum, row) => sum + row.used, 0);
  const sum = softwareSum(data);
  return (
    <ul className="dept-topics">
      <Topic
        to={departmentPath(data.id, "stellen")}
        icon="stellen"
        title="Stellen"
        count={positions.length}
      >
        {people.slice(0, SHOWN).map((row) => (
          <PersonName key={row.id} name={nameOf(row)} oid={row.person?.oid} link={false} />
        ))}
        {people.length > SHOWN && <span>und {people.length - SHOWN} weitere</span>}
        {vacant > 0 && <span className="pill pill-neutral">{vacant} unbesetzt</span>}
      </Topic>
      <Topic
        to={departmentPath(data.id, "stellen")}
        icon="arbeitsplatz"
        title="Arbeitsplätze"
        count={workplaces.length + pool.length}
      >
        <span>
          {rooms.length > 0 ? `${rooms.slice(0, SHOWN).join(", ")}${rest(rooms.length)}` : "keiner"}
        </span>
        {pool.length > 0 && <span className="fg-sub">davon {pool.length} im Pool</span>}
      </Topic>
      <Topic
        to={departmentPath(data.id, "geraete")}
        icon="geraet"
        title="Geräte"
        count={data.devices.length}
      >
        <KindList kinds={data.kinds} />
      </Topic>
      <Topic
        to={departmentPath(data.id, "lizenzen")}
        icon="lizenzen"
        title="M365-Pakete"
        count={planned}
      >
        <span>
          {packages.length > 0
            ? packages
                .slice(0, SHOWN)
                .map((row) => row.name)
                .join(", ") + rest(packages.length)
            : "an keiner Stelle geplant"}
        </span>
        {quotas && quotas.length > 0 && (
          <span className="fg-sub">
            dazu {quotaUsed} über {quotas.length === 1 ? "ein Kontingent" : "Kontingente"}
          </span>
        )}
      </Topic>
      {software && (
        <Topic
          to={departmentPath(data.id, "lizenzen")}
          icon="software"
          title="Software"
          count={software.length}
        >
          <span>
            {software.length > 0
              ? software
                  .slice(0, SHOWN)
                  .map((row) => row.name)
                  .join(", ") + rest(software.length)
              : "keine Lizenzen"}
          </span>
          {sum !== null && <span className="fg-sub">{formatEuro(sum)} netto im Jahr</span>}
        </Topic>
      )}
    </ul>
  );
}

/** Der letzte Reiter heißt nach dem, was die Person dort sieht */
const ticketTab = (tickets: boolean, docs: boolean) =>
  tickets && docs ? "Tickets & Doku" : docs ? "Doku" : "Tickets";

function ticketCount(tickets: Tickets): ReactNode {
  return tickets === "laden" ? "…" : tickets === "fehler" ? "?" : tickets.open;
}

function ticketText(tickets: Tickets): string {
  if (tickets === "laden") {
    return "Tickets werden geladen …";
  }
  if (tickets === "fehler") {
    return "Die Tickets konnten nicht geladen werden.";
  }
  const subjects = tickets.items.slice(0, 2).map((ticket) => ticket.subject);
  return tickets.open > 0
    ? subjects.join(", ") +
        (tickets.open > 2
          ? ` und ${tickets.open - 2} ${tickets.open === 3 ? "weiteres" : "weitere"}`
          : "")
    : tickets.hidden > 0
      ? "keine in deinen Bereichen"
      : "keine";
}

function Overview({
  data,
  tickets,
  docs,
}: {
  data: DepartmentPageData;
  tickets: Tickets | null;
  docs: readonly Backlink[];
}) {
  return (
    <>
      <TodoPanel items={todoItems(data)} />
      <Group id="abteilung-nutzt" title="Das nutzt die Abteilung">
        <UsedTopics data={data} />
      </Group>
      <Group id="abteilung-zustaendig" title="Dafür ist sie zuständig">
        {data.duties.length === 0 ? (
          <p className="asset-note">
            Für diese Abteilung ist nichts eingetragen, was du siehst. {DIRECT_NOTE}
          </p>
        ) : (
          <ul className="dept-topics">
            {data.duties.map((duty) => (
              <Topic
                key={duty.key}
                to={departmentPath(data.id, "zustaendig")}
                icon={DUTIES[duty.key].icon}
                title={dutyTitle(duty.key)}
                count={duty.items.length}
              >
                <span>
                  {duty.items
                    .slice(0, SHOWN)
                    .map((item) => item.name)
                    .join(", ")}
                  {rest(duty.items.length)}
                </span>
              </Topic>
            ))}
          </ul>
        )}
      </Group>
      {(tickets || docs.length > 0) && (
        <Group id="abteilung-tickets" title={ticketTab(tickets !== null, docs.length > 0)}>
          <ul className="dept-topics">
            {tickets && (
              <Topic
                to={departmentPath(data.id, "tickets")}
                icon="tickets"
                title="Offene Tickets"
                count={ticketCount(tickets)}
              >
                <span>{ticketText(tickets)}</span>
                {typeof tickets !== "string" && tickets.hidden > 0 && (
                  <span className="fg-sub">{tickets.hidden} in anderen Bereichen</span>
                )}
              </Topic>
            )}
            {docs.length > 0 && (
              <Topic
                to={departmentPath(data.id, "tickets")}
                icon="doku"
                title="Doku-Seiten"
                count={docs.length}
              >
                <span>
                  {docs
                    .slice(0, SHOWN)
                    .map((page) => page.title)
                    .join(", ")}
                  {rest(docs.length)}
                </span>
              </Topic>
            )}
          </ul>
        </Group>
      )}
    </>
  );
}

function Tabs({
  data,
  tab,
  tickets,
  docs,
}: {
  data: DepartmentPageData;
  tab: DepartmentTab;
  tickets: Tickets | null;
  docs: number;
}) {
  const counts: Partial<Record<DepartmentTab, number>> = {
    stellen: data.positions.length,
    geraete: data.devices.length,
    zustaendig: data.duties.reduce((sum, duty) => sum + duty.items.length, 0),
    // Solange die Tickets laden, keine Zahl: Sonst stünde dort kurz nur die der Seiten
    ...(tickets && typeof tickets === "string"
      ? {}
      : { tickets: (tickets ? tickets.open : 0) + docs }),
  };
  return (
    <nav className="project-tabs" aria-label="Bereiche der Abteilung">
      {DEPARTMENT_TABS.filter(
        (entry) => entry.id !== "tickets" || tickets !== null || docs > 0,
      ).map((entry) => (
        <Link
          key={entry.id}
          to={departmentPath(data.id, entry.id)}
          className={entry.id === tab ? "project-tab project-tab-on" : "project-tab"}
          aria-current={entry.id === tab ? "page" : undefined}
        >
          {entry.id === "tickets" ? ticketTab(tickets !== null, docs > 0) : entry.label}
          {counts[entry.id] !== undefined && ` (${counts[entry.id]})`}
        </Link>
      ))}
    </nav>
  );
}

/** Was es gibt, man aber ohne das Recht dazu nicht sieht */
function missingRights(data: DepartmentPageData, tickets: boolean): string[] {
  return [
    ...(data.duty_keys.includes("netze") ? [] : ["Netze und VLANs"]),
    ...(data.duty_keys.includes("racks") ? [] : ["Racks und Rack-Geräte"]),
    ...(data.software ? [] : ["Software mit Kosten"]),
    ...(data.quotas ? [] : ["Kontingente"]),
    ...(tickets ? [] : ["Tickets"]),
  ];
}

/** IT-Bestand › Abteilungen › Abteilung: was sie nutzt und wofür sie zuständig ist. */
export function DepartmentDetailPage({
  departmentId,
  tab: wanted,
  roles,
}: {
  departmentId: number;
  tab: DepartmentTab;
  roles: readonly string[];
}) {
  const [data, setData] = useState<DepartmentPageData | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [round, setRound] = useState(0);
  const [editing, setEditing] = useState(false);
  const [message, setMessage] = useState<FeedbackMessage | null>(null);
  const withTickets = seesTickets(roles);
  const loaded = usePersonTickets(withTickets ? String(departmentId) : null, () =>
    fetchDepartmentTickets(departmentId),
  );
  const tickets = withTickets ? loaded : null;
  const docs = useBacklinks("abteilung", String(departmentId)) ?? [];
  const tab = wanted === "tickets" && !withTickets && docs.length === 0 ? "uebersicht" : wanted;

  useEffect(() => {
    let active = true;
    fetchDepartment(departmentId).then(
      (result) => active && setData(result),
      (problem: unknown) =>
        active && setFailed(errorText(problem, "Die Abteilung konnte nicht geladen werden.")),
    );
    return () => {
      active = false;
    };
  }, [departmentId, round]);

  const missing = data ? missingRights(data, withTickets) : [];
  return (
    <div className="page page-wide">
      <BackLink toOrigin to={INVENTORY_DEPARTMENTS_PATH}>
        Alle Abteilungen
      </BackLink>
      {failed && (
        <p role="alert" className="hint-box hint-bad">
          {failed}
        </p>
      )}
      {!failed && !data && <Loading page />}
      {data && (
        <>
          <header className="page-head asset-head">
            <span
              className={`kind-sign kind-sign-large dept-sign ${paletteClass(data.color)}`}
              aria-hidden="true"
            >
              {data.short}
            </span>
            <div className="asset-title">
              <p className="module-label">IT-Bestand · Abteilung</p>
              <h1>{data.name}</h1>
            </div>
            {roles.includes(INVENTORY_EDITOR_ROLE) && (
              <div className="project-actions">
                <button
                  type="button"
                  className="button button-secondary"
                  onClick={() => {
                    setMessage(null);
                    setEditing(true);
                  }}
                >
                  Bearbeiten
                </button>
              </div>
            )}
          </header>
          <Feedback message={message} onClose={() => setMessage(null)} />
          <Tabs data={data} tab={tab} tickets={tickets} docs={docs.length} />
          {tab === "uebersicht" && <Overview data={data} tickets={tickets} docs={docs} />}
          {tab === "stellen" && <SeatsPanels data={data} />}
          {tab === "geraete" && <DevicesPanel data={data} />}
          {tab === "lizenzen" && <LicensesPanels data={data} />}
          {tab === "zustaendig" && <DutiesPanels data={data} />}
          {tab === "tickets" && tickets && (
            <PersonTickets
              data={tickets}
              title="Offene Tickets der Personen auf den Stellen"
              empty="Keine offenen Tickets."
              named
            />
          )}
          {tab === "tickets" && docs.length > 0 && <BacklinkPanel kind="abteilung" pages={docs} />}
          {missing.length > 0 && (
            <p className="small">Mit deinen Rechten stehen hier nicht: {missing.join(", ")}.</p>
          )}
          {editing && (
            <DepartmentDialog
              department={data}
              onClose={() => setEditing(false)}
              onSaved={() => {
                setEditing(false);
                setMessage({ kind: "status", text: "Die Abteilung ist gespeichert." });
                setRound((current) => current + 1);
              }}
            />
          )}
        </>
      )}
    </div>
  );
}
