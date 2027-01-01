import { departmentPath } from "./departmentsApi";
import { DeptTag } from "../../components/DeptTag";
import { useEffect, useState, type ReactNode } from "react";
import { errorText } from "../../api";
import { BackLink } from "../../components/BackLink";
import { useConfirm } from "../../components/ConfirmDialog";
import { DayHistory } from "../../components/DayHistory";
import { Feedback, type FeedbackMessage } from "../../components/Feedback";
import { Icon } from "../../components/Icon";
import { InfoTip } from "../../components/InfoTip";
import { Link } from "../../components/Link";
import { Loading } from "../../components/Loading";
import { MenuButton } from "../../components/MenuButton";
import { PersonName } from "../../components/PersonName";
import { TodoPanel, type TodoItem } from "../../components/TodoPanel";
import { ENTRIES_PATH, EXITS_PATH, INVENTORY_POSITIONS_PATH } from "../../navigation";
import { navigate } from "../../router";
import { DokuBacklinks } from "../doku/DokuBacklinks";
import { InventoryLicenseBlock } from "../licensing/InventoryLicenseBlock";
import { fetchPositionTickets } from "../tickets/api";
import {
  OpenTickets,
  PersonTickets,
  seesTickets,
  TICKETS_PANEL,
  usePersonTickets,
} from "../tickets/PersonTickets";
import {
  deletePosition,
  fetchMasterData,
  fetchPosition,
  formatDay,
  INVENTORY_EDITOR_ROLE,
  POSITION_TABS,
  positionPath,
  updatePosition,
  workplacePath,
  type Department,
  type Position,
  type PositionTab,
} from "./api";
import { AssignDeviceDialog, type AssignTarget } from "./AssignDeviceDialog";
import { AllOf } from "./devices";
import { DeviceRows } from "./DeviceRows";
import { successionText } from "./entriesApi";
import { listPath } from "./paged";
import { LocationPanel } from "./PlaceInfo";
import { PositionPoolPanel } from "./PoolPanel";
import { PositionForm } from "./PositionsPage";
import { useJump } from "./useJump";

/** Name der Person, auch ohne Konto in Entra; leer = unbesetzt */
const personName = (position: Position) => position.person?.name ?? position.person_text ?? "";

const deviceCount = (position: Position) =>
  position.hardware_list.length +
  position.workplace_hardware.reduce((sum, entry) => sum + entry.devices.length, 0);

/** Was hier offen ist und wo man es klärt */
function todoItems(position: Position, edit: (() => void) | null): TodoItem[] {
  const who = personName(position);
  const items = (position.todo ?? []).map((entry): TodoItem => {
    if (entry.reason === "konto") {
      return {
        key: "konto",
        what: "Konto deaktiviert oder gelöscht",
        text: `Das Konto von ${who} ist in Entra nicht mehr aktiv. Was noch an der Person hängt, steht im Austritt.`,
        action: "Austritt öffnen",
        run: () => navigate(`${EXITS_PATH}?auswahl=${entry.exit_id}`),
      };
    }
    if (entry.reason === "start") {
      return {
        key: "start",
        what: `Erster Tag am ${formatDay(entry.first_day ?? "")}`,
        text: "Die Stelle hat noch keinen Arbeitsplatz und kein Gerät.",
        action: "Eintritt öffnen",
        run: () => navigate(`${ENTRIES_PATH}?auswahl=${entry.entry_id}`),
      };
    }
    return {
      key: "personalliste",
      what: "Nicht in der letzten Personalliste",
      text: `${who} stand beim letzten Abgleich nicht in der Liste. Ausgeschieden, oder heißt die Person dort anders?`,
      action: edit ? "Bearbeiten" : "Verlauf ansehen",
      run: edit ?? (() => navigate(positionPath(position.id, "verlauf"))),
    };
  });
  for (const seat of position.workplace_list) {
    const lacking = seat.lacking ?? [];
    if (who && lacking.length > 0) {
      items.push({
        key: `platz-${seat.id}`,
        what: `Arbeitsplatz ${seat.number}`,
        text: `Laut Vorlage fehlt: ${lacking
          .map(({ label, count }) => (count > 1 ? `${count} x ${label}` : label))
          .join(", ")}.`,
        action: "Arbeitsplatz öffnen",
        run: () => navigate(workplacePath(seat.id)),
      });
    }
  }
  return items;
}

function PositionFacts({ position, tickets }: { position: Position; tickets: ReactNode }) {
  const { successor } = position;
  const pool = position.pool_list ?? [];
  return (
    <dl className="asset-facts">
      <div>
        <dt>Besetzt durch</dt>
        <dd>
          {personName(position) ? (
            <PersonName name={personName(position)} oid={position.person?.oid} />
          ) : (
            <span className="pill pill-neutral">unbesetzt</span>
          )}
          {!position.person && position.person_text && (
            <span className="asset-fact-note">ohne Konto in Entra</span>
          )}
        </dd>
      </div>
      <div>
        <dt>{position.workplace_list.length > 1 ? "Arbeitsplätze" : "Arbeitsplatz"}</dt>
        <dd>
          {position.workplace_list.length > 0 ? (
            <AllOf
              items={position.workplace_list.map((seat) => (
                <span key={seat.id}>
                  <Link to={workplacePath(seat.id)}>{seat.number}</Link>{" "}
                  <span className="asset-fact-note">
                    {[seat.place?.split(" · ")[0] ?? "ohne Raum", seat.shared && "geteilt"]
                      .filter(Boolean)
                      .join(", ")}
                  </span>
                </span>
              ))}
            />
          ) : pool.length > 0 ? (
            "Pool der Abteilung"
          ) : (
            "keiner"
          )}
        </dd>
      </div>
      <div>
        <dt>Geräte</dt>
        <dd>{deviceCount(position)}</dd>
      </div>
      <div>
        <dt>Abteilung</dt>
        <dd>
          {position.department_ref ? (
            <Link className="dept-link" to={departmentPath(position.department_ref.id)}>
              <DeptTag department={position.department_ref} />
            </Link>
          ) : (
            <DeptTag department={null} none="keine" />
          )}
        </dd>
      </div>
      {position.staff_group && (
        <div>
          <dt>Beschäftigungsgruppe</dt>
          <dd>{position.staff_group}</dd>
        </div>
      )}
      {successor && (
        <div>
          <dt>
            Nachfolge <InfoTip term="bestand.nachfolge" />
          </dt>
          <dd>
            <PersonName oid={successor.person_oid} name={successor.name} />
            <span className="asset-fact-note">
              {successionText(successor.first_day, successor.leave_on)} ·{" "}
              <Link to={`${ENTRIES_PATH}?auswahl=${successor.entry_id}`}>Eintritt öffnen</Link>
            </span>
          </dd>
        </div>
      )}
      {tickets && (
        <div>
          <dt>Tickets</dt>
          <dd>{tickets}</dd>
        </div>
      )}
      {position.note && (
        <div>
          <dt>Notiz</dt>
          <dd>{position.note}</dd>
        </div>
      )}
    </dl>
  );
}

/** Geräte der Stelle und, getrennt davon, was an ihren Arbeitsplätzen steht */
function DevicesPanel({ position, onAssign }: { position: Position; onAssign?: () => void }) {
  return (
    <section className="panel" aria-labelledby="stelle-geraete">
      <div className="panel-head">
        <h2 id="stelle-geraete">Geräte ({deviceCount(position)})</h2>
        {onAssign && (
          <button type="button" className="button button-primary" onClick={onAssign}>
            Gerät zuordnen
          </button>
        )}
      </div>
      <h3 className="asset-group">
        Gehört zur Stelle <InfoTip term="bestand.hardware-direkt" />
      </h3>
      {position.hardware_list.length > 0 ? (
        <DeviceRows devices={position.hardware_list} label="Gehört zur Stelle" />
      ) : (
        <p className="asset-note">Der Stelle selbst ist noch kein Gerät zugeordnet.</p>
      )}
      {position.workplace_hardware.map((entry) => (
        <div key={entry.workplace.id}>
          <h3 className="asset-group">
            Steht am{" "}
            <Link to={workplacePath(entry.workplace.id)}>
              Arbeitsplatz {entry.workplace.number}
            </Link>
            {entry.positions > 1 && (
              <span className="asset-fact-note">
                {" "}
                geteilt mit{" "}
                {entry.positions === 2
                  ? "einer weiteren Stelle"
                  : `${entry.positions - 1} weiteren Stellen`}
              </span>
            )}
          </h3>
          <DeviceRows devices={entry.devices} label={`Am Arbeitsplatz ${entry.workplace.number}`} />
        </div>
      ))}
    </section>
  );
}

/** IT-Bestand › Stellen › Stelle: Überblick und Verlauf. */
export function PositionDetailPage({
  positionId,
  tab,
  roles,
}: {
  positionId: number;
  tab: PositionTab;
  roles: readonly string[];
}) {
  const canEdit = roles.includes(INVENTORY_EDITOR_ROLE);
  const [position, setPosition] = useState<Position | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [departments, setDepartments] = useState<Department[] | null>(null);
  const [assigning, setAssigning] = useState(false);
  const [message, setMessage] = useState<FeedbackMessage | null>(null);
  const [ask, confirmDialog] = useConfirm();
  const jump = useJump(tab === "uebersicht", () => navigate(positionPath(positionId)));

  useEffect(() => {
    let active = true;
    fetchPosition(positionId).then(
      (result) => active && setPosition(result),
      (error: unknown) =>
        active && setFailed(errorText(error, "Die Stelle konnte nicht geladen werden.")),
    );
    return () => {
      active = false;
    };
  }, [positionId]);

  const withTickets = position !== null && seesTickets(roles);
  const tickets = usePersonTickets(
    withTickets ? `${positionId}|${position.person?.oid ?? ""}` : null,
    () => fetchPositionTickets(positionId),
  );

  const alarm = (problem: unknown, text: string) =>
    setMessage({ kind: "alert", text: errorText(problem, text) });
  const edit = () => {
    setMessage(null);
    fetchMasterData().then(
      (master) => setDepartments(master.departments),
      (problem: unknown) => alarm(problem, "Die Abteilungen konnten nicht geladen werden."),
    );
  };
  const reload = (text: string) => {
    setMessage({ kind: "status", text });
    fetchPosition(positionId).then(setPosition, (problem: unknown) =>
      alarm(problem, "Die Stelle konnte nicht neu geladen werden."),
    );
  };
  const remove = (entry: Position) => {
    if (entry.hardware > 0 || entry.workplaces > 0) {
      setMessage({
        kind: "alert",
        text:
          entry.hardware > 0
            ? "An der Stelle hängt noch Hardware. Ordne sie erst anders zu, dann kannst du die Stelle löschen."
            : "Die Stelle ist noch mit einem Arbeitsplatz verknüpft. Nimm sie dort heraus, dann kannst du sie löschen.",
      });
      return;
    }
    ask(
      {
        title: `Stelle ${entry.name} löschen?`,
        text: "Die Stelle verschwindet aus dem ganzen Stellenplan, also auch aus der Lizenzverwaltung, samt Verlauf. Das geht nur, wenn nichts mehr an ihr hängt: keine Hardware, kein Arbeitsplatz, keine Ausgabe, kein Lizenzpaket und keine Zuständigkeit.",
        action: "Stelle löschen",
        danger: true,
      },
      () =>
        deletePosition(entry.id).then(
          () => navigate(INVENTORY_POSITIONS_PATH),
          (problem: unknown) => alarm(problem, "Die Stelle konnte nicht gelöscht werden."),
        ),
    );
  };

  return (
    <div className="page page-wide">
      <BackLink toOrigin to={listPath(INVENTORY_POSITIONS_PATH)}>
        Alle Stellen
      </BackLink>
      {failed && (
        <p role="alert" className="hint-box hint-bad">
          {failed}
        </p>
      )}
      {!failed && !position && <Loading page />}
      {position && (
        <>
          <header className="page-head asset-head">
            <span className="kind-sign kind-sign-large">
              <Icon name="stellen" />
            </span>
            <div className="asset-title">
              <p className="module-label">IT-Bestand · Stelle</p>
              <h1>{position.name}</h1>
              <p className="page-sub mono">{position.number}</p>
            </div>
            {canEdit && (
              <div className="project-actions">
                <button type="button" className="button button-secondary" onClick={edit}>
                  Bearbeiten
                </button>
                <MenuButton
                  actions={[
                    { label: "Stelle löschen", icon: "loeschen", run: () => remove(position) },
                  ]}
                />
              </div>
            )}
          </header>
          <Feedback message={message} onClose={() => setMessage(null)} />
          {confirmDialog}
          <PositionFacts
            position={position}
            tickets={
              withTickets && <OpenTickets data={tickets} onJump={() => jump(TICKETS_PANEL)} />
            }
          />
          <TodoPanel items={todoItems(position, canEdit ? edit : null)} />
          <nav className="project-tabs" aria-label="Bereiche der Stelle">
            {POSITION_TABS.map((entry) => (
              <Link
                key={entry.id}
                to={positionPath(position.id, entry.id)}
                className={entry.id === tab ? "project-tab project-tab-on" : "project-tab"}
                aria-current={entry.id === tab ? "page" : undefined}
              >
                {entry.label}
              </Link>
            ))}
          </nav>
          {tab === "uebersicht" && (
            <div className="asset-columns">
              <div>
                <DevicesPanel
                  position={position}
                  onAssign={canEdit ? () => setAssigning(true) : undefined}
                />
                <InventoryLicenseBlock
                  key={`lizenz-${position.id}-${position.person?.oid ?? ""}`}
                  positionId={position.id}
                />
              </div>
              <div>
                {withTickets && (
                  <PersonTickets
                    data={tickets}
                    title="Tickets der Person"
                    named={false}
                    empty={
                      personName(position)
                        ? "Keine Tickets."
                        : "Die Stelle ist unbesetzt, deshalb gibt es hier keine Tickets."
                    }
                  />
                )}
                <PositionPoolPanel
                  department={position.department}
                  pool={position.pool_list ?? []}
                  positions={position.pool_positions ?? 0}
                />
                <LocationPanel
                  id="stelle-standort"
                  kind="stelle"
                  objectId={position.id}
                  emptyText="Noch kein Arbeitsplatz. Die Stelle ordnest du im Arbeitsplatz zu."
                />
                <DokuBacklinks kind="stelle" id={position.id} />
              </div>
            </div>
          )}
          {tab === "verlauf" && <DayHistory events={position.events} />}
          {assigning && (
            <AssignDeviceDialog
              sub={[position.name, personName(position)].filter(Boolean).join(", ")}
              targets={[
                { label: "Stelle", positionId: position.id },
                ...position.workplace_list.map((seat): AssignTarget => ({
                  label: `Arbeitsplatz ${seat.number}`,
                  workplaceId: seat.id,
                })),
              ]}
              onClose={() => setAssigning(false)}
              onDone={(text) => {
                setAssigning(false);
                reload(text);
              }}
            />
          )}
          {departments && (
            <PositionForm
              title={`${position.name} bearbeiten`}
              sub={`Stelle ${position.number}`}
              departments={departments}
              positionId={position.id}
              initial={{
                name: position.name,
                department_id: position.department_id,
                staff_group: position.staff_group ?? "",
                person: position.person,
                person_text: position.person_text ?? "",
                note: position.note,
                outside_list: position.list_status === "ausserhalb",
              }}
              submitLabel="Änderungen speichern"
              save={(body) => updatePosition(position.id, body)}
              onSaved={(next) => {
                setPosition(next);
                setDepartments(null);
                setMessage({ kind: "status", text: `${next.name} ist gespeichert.` });
              }}
              onCancel={() => setDepartments(null)}
            />
          )}
        </>
      )}
    </div>
  );
}
