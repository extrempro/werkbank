import { useCallback, useEffect, useState } from "react";
import { errorText } from "../../api";
import { ComboField, type ComboItem } from "../../components/ComboField";
import { Feedback } from "../../components/Feedback";
import { Segmented } from "../../components/Field";
import { Icon } from "../../components/Icon";
import { InfoTip } from "../../components/InfoTip";
import { PersonName } from "../../components/PersonName";
import { announceProjectsChanged } from "../../navProjects";
import {
  DEFAULT_RIGHTS,
  fetchTeam,
  MODULES,
  RIGHT_LABELS,
  RIGHT_MODULES,
  ROLE_LABELS,
  saveTeam,
  searchProjectPeople,
  type Member,
  type MemberRole,
  type PersonHit,
  type ProjectModule,
  type Right,
  type RightModule,
} from "./api";

interface PersonItem extends ComboItem {
  person: PersonHit;
}

/** Person aus Entra suchen (ab zwei Zeichen); eine Wahl fügt sie hinzu. */
export function ProjectPeoplePicker({
  label,
  exclude,
  onPick,
  searchPeople = searchProjectPeople,
}: {
  label: string;
  exclude: readonly string[];
  onPick: (person: PersonHit) => void;
  /** Suche in Entra; ohne Angabe die der IT-Projekte */
  searchPeople?: (query: string) => Promise<PersonHit[]>;
}) {
  const search = useCallback(
    (query: string) =>
      searchPeople(query.trim()).then((people) => ({
        items: people.map((person): PersonItem => ({
          id: person.oid,
          label: person.name,
          detail: [person.upn, person.department].filter(Boolean).join(" · "),
          person,
        })),
        total: people.length,
      })),
    [searchPeople],
  );
  return (
    <ComboField<PersonItem>
      label={label}
      minLength={2}
      placeholder="Name oder Anmeldename"
      search={search}
      exclude={[...exclude]}
      nothingFound={(query) => `Niemand in Entra gefunden für „${query}“.`}
      value={null}
      onChange={(item) => item && onPick(item.person)}
    />
  );
}

/** Rechte einer Rolle mit den Abweichungen, die für diese Rolle erlaubt sind. */
function rightsFor(role: MemberRole, current?: Record<RightModule, Right>) {
  if (role === "leitung") {
    return {
      budget: "write",
      zeitplan: "write",
      jour_fixe: "write",
      aufgaben: "write",
      nachweise: "write",
    } as const;
  }
  const base = { ...DEFAULT_RIGHTS[role], ...(current ?? {}) };
  if (role === "lesen") {
    for (const { id } of RIGHT_MODULES) {
      if (base[id] === "write") {
        base[id] = "read";
      }
    }
  }
  return base;
}

/**
 * Module, Sichtbarkeit und Mitglieder mit Rechten je Modul (nur Projektleitung und
 * Projekte-Verwaltung). Gespeichert wird alles zusammen.
 */
export function TeamSection({ projectId, onSaved }: { projectId: number; onSaved: () => void }) {
  const [modules, setModules] = useState<ProjectModule[] | null>(null);
  const [membersOnly, setMembersOnly] = useState(true);
  const [members, setMembers] = useState<Member[]>([]);
  const [message, setMessage] = useState<{ kind: "status" | "alert"; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let active = true;
    fetchTeam(projectId).then(
      (team) => {
        if (active) {
          setModules(team.modules);
          setMembersOnly(team.members_only);
          setMembers(team.members);
        }
      },
      (error: unknown) =>
        active &&
        setMessage({ kind: "alert", text: errorText(error, "Konnte nicht geladen werden.") }),
    );
    return () => {
      active = false;
    };
  }, [projectId]);

  if (modules === null) {
    return message ? (
      <Feedback message={message} onClose={() => setMessage(null)} />
    ) : (
      <p role="status">Wird geladen …</p>
    );
  }

  const toggle = (id: ProjectModule, on: boolean) =>
    setModules(on ? [...modules, id] : modules.filter((entry) => entry !== id));
  const setMember = (oid: string, change: Partial<Member>) =>
    setMembers(
      members.map((member) => {
        if (member.oid !== oid) {
          return member;
        }
        const role = change.role ?? member.role;
        return {
          ...member,
          ...change,
          role,
          rights: rightsFor(role, change.rights ?? member.rights),
        };
      }),
    );
  const shownRights = RIGHT_MODULES.filter((entry) => modules.includes(entry.id));

  const onSave = () => {
    if (membersOnly && !members.some((member) => member.role === "leitung")) {
      setMessage({
        kind: "alert",
        text: "Ein Projekt nur für Mitglieder braucht mindestens eine Projektleitung.",
      });
      return;
    }
    setBusy(true);
    setMessage(null);
    saveTeam(projectId, { members_only: membersOnly, modules, members })
      .then((team) => {
        setModules(team.modules);
        setMembers(team.members);
        setMessage({ kind: "status", text: "Mitglieder und Module sind gespeichert." });
        announceProjectsChanged();
        onSaved();
      })
      .catch((error: unknown) =>
        setMessage({
          kind: "alert",
          text: errorText(error, "Mitglieder und Module konnten nicht gespeichert werden."),
        }),
      )
      .finally(() => setBusy(false));
  };

  return (
    <div className="project-team">
      <section className="panel" aria-labelledby="team-module">
        <div className="panel-head">
          <h2 id="team-module">
            Module <InfoTip term="projekte.module" />
          </h2>
        </div>
        <div className="detail-body">
          <p className="small">
            Abgeschaltete Module verschwinden als Reiter; ihre Daten bleiben erhalten.
          </p>
          <ul className="project-modules">
            <li>
              <span>
                <strong>Übersicht</strong>
                <span className="small tenant-part">Beschreibung, Ansprechpartner, Kennzahlen</span>
              </span>
              <span className="small">immer an</span>
            </li>
            {MODULES.map((entry) => (
              <li key={entry.id}>
                <label className="project-module-label">
                  <span>
                    <strong>{entry.label}</strong>
                    <span className="small tenant-part">{entry.text}</span>
                  </span>
                  <input
                    type="checkbox"
                    role="switch"
                    className="switch"
                    checked={modules.includes(entry.id)}
                    onChange={(event) => toggle(entry.id, event.target.checked)}
                  />
                </label>
              </li>
            ))}
          </ul>
        </div>
      </section>

      <section className="panel" aria-labelledby="team-mitglieder">
        <div className="panel-head">
          <h2 id="team-mitglieder">
            Mitglieder und Rechte <InfoTip term="projekte.mitglieder" />
          </h2>
        </div>
        <div className="detail-body">
          <Segmented
            label="Wer sieht das Projekt?"
            wide
            value={membersOnly ? "mitglieder" : "alle"}
            options={[
              { value: "mitglieder", label: "Nur Mitglieder" },
              { value: "alle", label: "Alle mit Recht auf IT-Projekte" },
            ]}
            onChange={(value) => setMembersOnly(value === "mitglieder")}
            hint={
              membersOnly
                ? "Nur die Personen unten und die Projekte-Verwaltung sehen das Projekt."
                : "Wie früher: Wer IT-Projekte bearbeiten darf, darf hier alles; Leser lesen alles. Mitglieder bekommen zusätzlich ihre Rechte."
            }
          />
          {members.length === 0 ? (
            <p className="small">Noch keine Mitglieder.</p>
          ) : (
            <div className="table-wrap" role="region" aria-label="Mitglieder" tabIndex={0}>
              <table className="project-members">
                <thead>
                  <tr>
                    <th scope="col">Person</th>
                    <th scope="col">Rolle im Projekt</th>
                    {shownRights.map((entry) => (
                      <th scope="col" key={entry.id}>
                        {entry.label}
                      </th>
                    ))}
                    <th scope="col">
                      <span className="visually-hidden">Entfernen</span>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {members.map((member) => (
                    <tr key={member.oid}>
                      <th scope="row">
                        <PersonName oid={member.oid} name={member.name || member.oid} />
                      </th>
                      <td data-label="Rolle im Projekt">
                        <select
                          className="field-control"
                          aria-label={`Rolle von ${member.name}`}
                          value={member.role}
                          onChange={(event) =>
                            setMember(member.oid, {
                              role: event.target.value as MemberRole,
                              rights: rightsFor(event.target.value as MemberRole),
                            })
                          }
                        >
                          {(Object.keys(ROLE_LABELS) as MemberRole[]).map((role) => (
                            <option key={role} value={role}>
                              {ROLE_LABELS[role]}
                            </option>
                          ))}
                        </select>
                      </td>
                      {shownRights.map((entry) => (
                        <td key={entry.id} data-label={entry.label}>
                          {member.role === "leitung" ? (
                            <span className="small">Bearbeiten</span>
                          ) : (
                            <select
                              className="field-control"
                              aria-label={`${entry.label} für ${member.name}`}
                              value={member.rights[entry.id]}
                              onChange={(event) =>
                                setMember(member.oid, {
                                  rights: {
                                    ...member.rights,
                                    [entry.id]: event.target.value as Right,
                                  },
                                })
                              }
                            >
                              {(["none", "read", "write"] as Right[])
                                .filter((right) => member.role !== "lesen" || right !== "write")
                                .map((right) => (
                                  <option key={right} value={right}>
                                    {RIGHT_LABELS[right]}
                                  </option>
                                ))}
                            </select>
                          )}
                        </td>
                      ))}
                      <td>
                        <button
                          type="button"
                          className="row-button"
                          aria-label={`${member.name} entfernen`}
                          title="Entfernen"
                          onClick={() =>
                            setMembers(members.filter((entry) => entry.oid !== member.oid))
                          }
                        >
                          <Icon name="loeschen" />
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <ProjectPeoplePicker
            label="Mitglied hinzufügen"
            exclude={members.map((member) => member.oid)}
            onPick={(person) =>
              setMembers([
                ...members,
                {
                  oid: person.oid,
                  name: person.name,
                  role: "mitarbeit",
                  rights: rightsFor("mitarbeit"),
                },
              ])
            }
          />
          <dl className="project-role-legend small">
            <div>
              <dt>Projektleitung</dt>
              <dd>Alles, auch Einstellungen, Module, Mitglieder und Ansprechpartner.</dd>
            </div>
            <div>
              <dt>Mitarbeit</dt>
              <dd>Je Modul Lesen oder Bearbeiten. Vorgabe: Bearbeiten, Budget nur Lesen.</dd>
            </div>
            <div>
              <dt>Lesen</dt>
              <dd>Je Modul Lesen oder kein Zugriff. Vorgabe: Budget kein Zugriff.</dd>
            </div>
          </dl>
        </div>
      </section>
      <Feedback message={message} onClose={() => setMessage(null)} />
      <div className="project-actions">
        <button type="button" className="button button-primary" disabled={busy} onClick={onSave}>
          Mitglieder und Module speichern
        </button>
      </div>
    </div>
  );
}
