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
import { ShowMore, useShowMore } from "../../components/ShowMore";
import { SiteTag } from "../../components/SiteTag";
import { INVENTORY_WORKPLACES_PATH } from "../../navigation";
import { navigate } from "../../router";
import { DokuBacklinks } from "../doku/DokuBacklinks";
import { fetchWorkplaceTickets } from "../tickets/api";
import {
  OpenTickets,
  PersonTickets,
  seesTickets,
  TICKETS_PANEL,
  usePersonTickets,
} from "../tickets/PersonTickets";
import {
  deleteWorkplace,
  fetchWorkplace,
  INVENTORY_EDITOR_ROLE,
  locationPath,
  positionPath,
  updateWorkplace,
  WORKPLACE_TABS,
  workplaceInput,
  workplaceName,
  workplacePath,
  type EquipmentRow,
  type PositionBrief,
  type Workplace,
  type WorkplaceTab,
} from "./api";
import { AssignDeviceDialog } from "./AssignDeviceDialog";
import { Few } from "./devices";
import { DeviceRows, MissingRow } from "./DeviceRows";
import { listPath } from "./paged";
import { LocationPanel } from "./PlaceInfo";
import { WorkplacePoolPositions } from "./PoolPanel";
import { useJump } from "./useJump";
import {
  equipmentPill,
  loadChoices,
  typeLabel,
  WorkplaceForm,
  type Choices,
} from "./WorkplacesPage";

/** Offene Zuordnung: allgemein oder für eine Zeile der Vorlage */
type Assigning = null | { wish?: Pick<EquipmentRow, "label" | "kinds"> };

function Sitting({ entry }: { entry: PositionBrief }) {
  return entry.person_name ? (
    <PersonName name={entry.person_name} oid={entry.person_oid} />
  ) : (
    <span className="pill pill-neutral">unbesetzt</span>
  );
}

function WorkplaceFacts({ workplace, tickets }: { workplace: Workplace; tickets: ReactNode }) {
  const { positions, location } = workplace;
  return (
    <dl className="asset-facts">
      <div>
        <dt>{positions.length > 1 ? "Hier sitzen" : "Hier sitzt"}</dt>
        <dd>
          {workplace.pool ? (
            <span className="dept-line">
              Pool{" "}
              {workplace.department_ref && <DeptTag department={workplace.department_ref} small />}
              {workplace.purpose && <span>{workplace.purpose}</span>}
            </span>
          ) : positions.length === 0 ? (
            <span className="pill pill-info">frei</span>
          ) : (
            <Few
              items={positions.map((entry) => (
                <Sitting key={entry.id} entry={entry} />
              ))}
            />
          )}
        </dd>
      </div>
      <div>
        <dt>Raum</dt>
        <dd>
          {location ? (
            <>
              <Link to={locationPath(location.floor_id, location.room_id)}>
                {[workplace.room ?? location.room, location.floor].join(", ")}
              </Link>
              <SiteTag site={workplace.site_ref ?? { name: location.site }} small />
            </>
          ) : (
            "keiner"
          )}
        </dd>
      </div>
      <div>
        <dt>Ausstattung</dt>
        <dd>
          {equipmentPill(workplace)}
          {workplace.kit && <span className="asset-fact-note">Vorlage {workplace.kit}</span>}
        </dd>
      </div>
      {tickets && (
        <div>
          <dt>Tickets</dt>
          <dd>{tickets}</dd>
        </div>
      )}
      {workplace.note && (
        <div>
          <dt>Notiz</dt>
          <dd>{workplace.note}</dd>
        </div>
      )}
    </dl>
  );
}

/** Was laut Vorlage da ist und fehlt, und was außerdem am Arbeitsplatz steht */
function DevicesPanel({
  workplace,
  onAssign,
}: {
  workplace: Workplace;
  onAssign: ((next: Assigning) => void) | null;
}) {
  const check = workplace.equipment;
  const name = workplaceName(workplace);
  const here = new Set(workplace.hardware_list.map((device) => device.id));
  const others = check ? check.others : workplace.hardware_list;
  const missing = (check?.rows ?? []).filter((row) => row.have < row.need);
  return (
    <section className="panel" aria-labelledby="platz-geraete">
      <div className="panel-head">
        <h2 id="platz-geraete">
          Geräte und Ausstattung <InfoTip term="bestand.ausstattung" />
        </h2>
        {onAssign && (
          <button type="button" className="button button-primary" onClick={() => onAssign({})}>
            Gerät zuordnen
          </button>
        )}
      </div>
      {check && (
        <DeviceRows
          devices={check.rows.flatMap((row) => row.devices)}
          label={`Ausstattung von ${name}`}
          extra={(device) =>
            here.has(device.id) ? null : `gehört zur Stelle ${device.holder ?? ""}`
          }
          before={missing.map((row, index) => (
            <MissingRow
              key={`${row.label}-${index}`}
              label={row.label}
              kind={row.kinds[0] ?? ""}
              count={row.need - row.have}
              onAssign={onAssign ? () => onAssign({ wish: row }) : undefined}
            />
          ))}
        />
      )}
      {others.length > 0 && (
        <>
          {check && <h3 className="asset-group">Außerdem am Arbeitsplatz</h3>}
          <DeviceRows devices={others} label={`Außerdem an ${name}`} />
        </>
      )}
      {!check && others.length === 0 && (
        <p className="asset-note">
          Dem Arbeitsplatz ist noch kein Gerät zugeordnet. Mit einer Vorlage siehst du, was an den
          Arbeitsplatz gehört.
        </p>
      )}
    </section>
  );
}

function PositionsPanel({ positions }: { positions: readonly PositionBrief[] }) {
  const paging = useShowMore(10, "");
  return (
    <section className="panel" aria-labelledby="platz-stellen">
      <div className="panel-head">
        <h2 id="platz-stellen">
          {positions.length > 1 ? `Stellen (${positions.length})` : "Stelle"}
        </h2>
      </div>
      {positions.length === 0 ? (
        <p className="asset-note">Frei, keine Stelle zugeordnet.</p>
      ) : (
        <ul className="asset-rows">
          {positions.slice(0, paging.limit).map((entry) => (
            <li key={entry.id}>
              <span className="asset-row-name">
                <Link to={positionPath(entry.id)}>{entry.name}</Link>
                <span className="fg-sub mono">{entry.number}</span>
              </span>
              <Sitting entry={entry} />
            </li>
          ))}
        </ul>
      )}
      <ShowMore
        shown={Math.min(paging.limit, positions.length)}
        total={positions.length}
        onMore={paging.more}
        onAll={paging.all}
      />
    </section>
  );
}

/** IT-Bestand › Arbeitsplätze › Arbeitsplatz: Überblick und Verlauf. */
export function WorkplaceDetailPage({
  workplaceId,
  tab,
  roles,
}: {
  workplaceId: number;
  tab: WorkplaceTab;
  roles: readonly string[];
}) {
  const canEdit = roles.includes(INVENTORY_EDITOR_ROLE);
  const [workplace, setWorkplace] = useState<Workplace | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [choices, setChoices] = useState<Choices | null>(null);
  const [assigning, setAssigning] = useState<Assigning>(null);
  const [message, setMessage] = useState<FeedbackMessage | null>(null);
  const [ask, confirmDialog] = useConfirm();
  const jump = useJump(tab === "uebersicht", () => navigate(workplacePath(workplaceId)));

  useEffect(() => {
    let active = true;
    fetchWorkplace(workplaceId).then(
      (result) => active && setWorkplace(result),
      (error: unknown) =>
        active && setFailed(errorText(error, "Der Arbeitsplatz konnte nicht geladen werden.")),
    );
    return () => {
      active = false;
    };
  }, [workplaceId]);

  const positions = workplace?.positions ?? [];
  const occupied = positions.some((entry) => entry.person_name);
  const withTickets = positions.length > 0 && seesTickets(roles);
  const tickets = usePersonTickets(
    withTickets
      ? `${workplaceId}|${positions.map((entry) => `${entry.id}:${entry.person_oid ?? ""}`).join()}`
      : null,
    () => fetchWorkplaceTickets(workplaceId),
  );

  const alarm = (problem: unknown, text: string) =>
    setMessage({ kind: "alert", text: errorText(problem, text) });
  const edit = () => {
    setMessage(null);
    loadChoices().then(setChoices, (problem: unknown) =>
      alarm(problem, "Die Auswahllisten konnten nicht geladen werden."),
    );
  };
  const reload = (text: string) => {
    setMessage({ kind: "status", text });
    fetchWorkplace(workplaceId).then(setWorkplace, (problem: unknown) =>
      alarm(problem, "Der Arbeitsplatz konnte nicht neu geladen werden."),
    );
  };
  const remove = (entry: Workplace) => {
    if (entry.hardware_list.length > 0) {
      setMessage({
        kind: "alert",
        text: "Am Arbeitsplatz hängt noch Hardware. Ordne sie erst anders zu, dann kannst du ihn löschen.",
      });
      return;
    }
    ask(
      {
        title: `Arbeitsplatz ${workplaceName(entry)} löschen?`,
        text: "Der Arbeitsplatz wird mit seiner Zuordnung zu Stellen gelöscht.",
        action: "Arbeitsplatz löschen",
        danger: true,
      },
      () =>
        deleteWorkplace(entry.id).then(
          () => navigate(INVENTORY_WORKPLACES_PATH),
          (problem: unknown) => alarm(problem, "Der Arbeitsplatz konnte nicht gelöscht werden."),
        ),
    );
  };

  return (
    <div className="page page-wide">
      <BackLink toOrigin to={listPath(INVENTORY_WORKPLACES_PATH)}>
        Alle Arbeitsplätze
      </BackLink>
      {failed && (
        <p role="alert" className="hint-box hint-bad">
          {failed}
        </p>
      )}
      {!failed && !workplace && <Loading page />}
      {workplace && (
        <>
          <header className="page-head asset-head">
            <span className="kind-sign kind-sign-large">
              <Icon name="arbeitsplatz" />
            </span>
            <div className="asset-title">
              <p className="module-label">IT-Bestand · Arbeitsplatz</p>
              <h1>{workplaceName(workplace)}</h1>
              <p className="page-sub">{typeLabel(workplace)}</p>
            </div>
            {canEdit && (
              <div className="project-actions">
                <button type="button" className="button button-secondary" onClick={edit}>
                  Bearbeiten
                </button>
                <MenuButton
                  actions={[
                    {
                      label: "Arbeitsplatz löschen",
                      icon: "loeschen",
                      run: () => remove(workplace),
                    },
                  ]}
                />
              </div>
            )}
          </header>
          <Feedback message={message} onClose={() => setMessage(null)} />
          {confirmDialog}
          <WorkplaceFacts
            workplace={workplace}
            tickets={
              withTickets && <OpenTickets data={tickets} onJump={() => jump(TICKETS_PANEL)} />
            }
          />
          <nav className="project-tabs" aria-label="Bereiche des Arbeitsplatzes">
            {WORKPLACE_TABS.map((entry) => (
              <Link
                key={entry.id}
                to={workplacePath(workplace.id, entry.id)}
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
                <DevicesPanel workplace={workplace} onAssign={canEdit ? setAssigning : null} />
              </div>
              <div>
                {workplace.pool ? (
                  <WorkplacePoolPositions
                    department={workplace.department}
                    positions={workplace.pool_positions ?? []}
                  />
                ) : (
                  <PositionsPanel positions={positions} />
                )}
                {withTickets && (
                  <PersonTickets
                    data={tickets}
                    title={
                      positions.length > 1 ? "Tickets der Personen hier" : "Tickets der Person hier"
                    }
                    named={positions.length > 1}
                    empty={
                      occupied
                        ? "Keine Tickets."
                        : "Hier sitzt gerade niemand, deshalb gibt es keine Tickets."
                    }
                  />
                )}
                <LocationPanel
                  key={workplace.room_id ?? 0}
                  id="platz-standort"
                  kind="arbeitsplatz"
                  objectId={workplace.id}
                  emptyText="Diesem Arbeitsplatz ist kein Raum zugeordnet. Den Raum wählst du unter „Bearbeiten“."
                  workplace={workplace}
                  canEdit={canEdit}
                  onWorkplaceChange={setWorkplace}
                />
                <DokuBacklinks kind="arbeitsplatz" id={workplace.id} />
              </div>
            </div>
          )}
          {tab === "verlauf" && <DayHistory events={workplace.events} />}
          {assigning && (
            <AssignDeviceDialog
              sub={`Arbeitsplatz ${workplaceName(workplace)}`}
              wish={assigning.wish}
              targets={[
                {
                  label: `Arbeitsplatz ${workplaceName(workplace)}`,
                  workplaceId: workplace.id,
                },
              ]}
              onClose={() => setAssigning(null)}
              onDone={(text) => {
                setAssigning(null);
                reload(text);
              }}
            />
          )}
          {choices && (
            <WorkplaceForm
              title={`Arbeitsplatz ${workplaceName(workplace)} bearbeiten`}
              choices={choices}
              initial={workplaceInput(workplace)}
              save={(body) => updateWorkplace(workplace.id, body)}
              onSaved={(next) => {
                setWorkplace(next);
                setChoices(null);
                setMessage({
                  kind: "status",
                  text: `Arbeitsplatz ${workplaceName(next)} ist gespeichert.`,
                });
              }}
              onCancel={() => setChoices(null)}
            />
          )}
        </>
      )}
    </div>
  );
}
