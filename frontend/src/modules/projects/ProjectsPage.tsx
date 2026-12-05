import { useEffect, useState, type FormEvent } from "react";
import { rowLink } from "../../components/rowLink";
import {
  ErrorSummary,
  Field,
  problemFor,
  RequiredNote,
  Segmented,
  type Problem,
} from "../../components/Field";
import { errorText } from "../../api";
import { FilterBar } from "../../components/FilterBar";
import {
  GroupHead,
  groupedBy,
  SortGroupFields,
  SortHeader,
  sortedBy,
  useClosedGroups,
  useSortGroup,
  type GroupOption,
  type SortOption,
} from "../../components/SortGroup";
import { Link } from "../../components/Link";
import { navigate } from "../../router";
import { announceProjectsChanged } from "../../navProjects";
import { formatEuro } from "../budget/api";
import {
  createProject,
  fetchProjects,
  filterProjects,
  formatDay,
  PROJECT_EDITOR_ROLE,
  projectPath,
  STATUS_LABELS,
  STATUS_PILLS,
  type ProjectStatus,
  type ProjectSummary,
} from "./api";

type View = "offen" | ProjectStatus | "alle";

const VIEWS: { id: View; label: string }[] = [
  { id: "offen", label: "Laufend und geplant" },
  { id: "aktiv", label: "Aktiv" },
  { id: "geplant", label: "Geplant" },
  { id: "abgeschlossen", label: "Abgeschlossen" },
  { id: "alle", label: "Alle" },
];

type ProjectSort = "name" | "status" | "veranschlagt" | "geplant" | "ist" | "offen" | "jourfixe";
type ProjectGroup = "keine" | "status";

const PROJECT_SORTS: readonly SortOption<ProjectSort>[] = [
  { key: "name", label: "Projekt", up: "A–Z", down: "Z–A" },
  { key: "status", label: "Status", up: "geplant zuerst", down: "abgeschlossen zuerst" },
  { key: "veranschlagt", label: "Veranschlagt", up: "kleinste zuerst", down: "größte zuerst" },
  { key: "geplant", label: "Geplant", up: "kleinste zuerst", down: "größte zuerst" },
  { key: "ist", label: "Ist", up: "kleinste zuerst", down: "größte zuerst" },
  { key: "offen", label: "Offene Punkte", up: "wenigste zuerst", down: "meiste zuerst" },
  { key: "jourfixe", label: "Letzter Jour Fixe", up: "älteste zuerst", down: "neueste zuerst" },
];

const PROJECT_GROUPS: readonly GroupOption<ProjectGroup>[] = [
  { key: "keine", label: "nicht gruppieren" },
  { key: "status", label: "nach Status" },
];

/** Reihenfolge des Status beim Sortieren und Gruppieren: wie ein Projekt läuft. */
const STATUS_ORDER: Record<ProjectStatus, number> = {
  geplant: 1,
  aktiv: 2,
  pausiert: 3,
  abgeschlossen: 4,
};

function money(cents: number | null): string {
  return cents === null ? "–" : formatEuro(cents);
}

/** Neues Projekt: nur das Nötigste, der Rest folgt in den Einstellungen des Projekts. */
function NewProjectForm({ onCancel }: { onCancel: () => void }) {
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [status, setStatus] = useState<ProjectStatus>("aktiv");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const [tried, setTried] = useState(false);
  const all: Problem[] = name.trim()
    ? []
    : [{ id: "projekt-name", label: "Name", text: "Trag einen Namen ein." }];
  const problems = tried ? all : [];

  const onSubmit = (event: FormEvent) => {
    event.preventDefault();
    setTried(true);
    if (all.length > 0) {
      return;
    }
    setBusy(true);
    setError(null);
    createProject({
      name: name.trim(),
      description: description.trim(),
      status,
      starts_on: null,
      ends_on: null,
      budget_cents: null,
      budget_approved_on: null,
      budget_note: "",
      links: [],
    })
      .then((project) => {
        announceProjectsChanged();
        navigate(projectPath(project.id, "einstellungen"));
      })
      .catch((problem: unknown) => {
        setError(errorText(problem, "Das Projekt konnte nicht angelegt werden."));
        setBusy(false);
      });
  };

  return (
    <section className="panel" aria-labelledby="projekt-neu-titel">
      <div className="panel-head">
        <h2 id="projekt-neu-titel">Neues Projekt</h2>
      </div>
      <form className="detail-body settings-form" onSubmit={onSubmit} noValidate>
        <RequiredNote />
        <ErrorSummary problems={problems} />
        <div className="form-grid">
          <Field
            label="Name"
            id="projekt-name"
            required
            error={problemFor(problems, "projekt-name")}
          >
            {(control) => (
              <input
                {...control}
                type="text"
                value={name}
                maxLength={160}
                onChange={(event) => setName(event.target.value)}
              />
            )}
          </Field>
          <Segmented
            label="Status"
            value={status}
            options={[
              { value: "geplant", label: "geplant" },
              { value: "aktiv", label: "aktiv" },
            ]}
            onChange={setStatus}
          />
          <Field label="Kurzbeschreibung" hint="freiwillig" wide>
            {(control) => (
              <input
                {...control}
                type="text"
                value={description}
                maxLength={500}
                onChange={(event) => setDescription(event.target.value)}
              />
            )}
          </Field>
        </div>
        <p className="small">
          Rollen, Links und das veranschlagte Budget trägst du danach in den Einstellungen des
          Projekts ein.
        </p>
        {error && (
          <p role="alert" className="hint-box hint-bad">
            {error}
          </p>
        )}
        <div className="form-actions">
          <button type="submit" className="button button-primary" disabled={busy}>
            Projekt anlegen
          </button>
          <button type="button" className="button button-secondary" onClick={onCancel}>
            Abbrechen
          </button>
        </div>
      </form>
    </section>
  );
}

/** Platzhalter, wenn das Recht auf diesen Teil des Projekts fehlt. */
const NO_RIGHT = "–";

/** IT-Projekte › Alle Projekte: Liste mit Budget, offenen Punkten und letztem Jour Fixe. */
export function ProjectsPage({ roles }: { roles: readonly string[] }) {
  const canEdit = roles.includes(PROJECT_EDITOR_ROLE);
  const [projects, setProjects] = useState<ProjectSummary[] | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [view, setView] = useState<View>("offen");
  const [query, setQuery] = useState("");
  const [creating, setCreating] = useState(false);

  useEffect(() => {
    let active = true;
    fetchProjects().then(
      (result) => active && setProjects(result),
      (error: unknown) =>
        active && setFailed(errorText(error, "Die Projekte konnten nicht geladen werden.")),
    );
    return () => {
      active = false;
    };
  }, []);

  const shown = projects ? filterProjects(projects, view, query) : [];
  const sortGroup = useSortGroup<ProjectSort, ProjectGroup>({
    storageKey: "werkbank-projekte-ansicht",
    sorts: PROJECT_SORTS,
    groups: PROJECT_GROUPS,
    sort: { key: "name", up: true },
    group: "keine",
  });
  const groupsOpen = useClosedGroups(sortGroup.group);
  const ordered = sortedBy(
    shown,
    sortGroup.sort,
    {
      name: (project) => project.name,
      status: (project) => STATUS_ORDER[project.status],
      veranschlagt: (project) => project.budget?.budget_cents ?? null,
      geplant: (project) => project.budget?.planned_cents ?? null,
      ist: (project) => project.budget?.actual_cents ?? null,
      offen: (project) => project.open_tasks,
      jourfixe: (project) => project.last_meeting_on,
    },
    (left, right) => left.name.localeCompare(right.name, "de") || left.id - right.id,
  );
  // Gruppen in der Reihenfolge des Status, nicht nach Alphabet
  const buckets =
    sortGroup.group === "status"
      ? groupedBy(ordered, (project) => String(STATUS_ORDER[project.status]))
      : groupedBy(ordered, null);

  return (
    <div className="page page-wide">
      <header className="page-head project-head">
        <div>
          <p className="module-label">IT-Projekte</p>
          <h1>Projekte</h1>
          <p className="page-sub">
            Alle IT-Projekte mit Budget, offenen Punkten und dem letzten Jour Fixe.
          </p>
        </div>
        {canEdit && !creating && (
          <button
            type="button"
            className="button button-primary"
            aria-expanded={creating}
            onClick={() => setCreating(true)}
          >
            Neues Projekt
          </button>
        )}
      </header>

      {canEdit && creating && <NewProjectForm onCancel={() => setCreating(false)} />}

      {failed && (
        <p role="alert" className="hint-box hint-bad">
          {failed}
        </p>
      )}
      {!failed && !projects && <p role="status">Wird geladen …</p>}

      {projects && projects.length === 0 && (
        <p className="panel panel-empty">
          Es gibt noch kein Projekt.
          {canEdit ? " Lege mit „Neues Projekt“ das erste an." : ""}
        </p>
      )}

      {projects && projects.length > 0 && (
        <section className="panel" aria-labelledby="projekte-liste">
          <div className="panel-head">
            <h2 id="projekte-liste">Projekte</h2>
          </div>
          <FilterBar
            plain
            search={{
              label: "Suchen",
              placeholder: "Name oder Beschreibung",
              value: query,
              onChange: setQuery,
              hits: shown.map((project) => ({
                key: project.id,
                title: project.name,
                extra: [STATUS_LABELS[project.status], project.description]
                  .filter(Boolean)
                  .join(" · "),
                href: projectPath(project.id),
              })),
              total: shown.length,
            }}
            status={{
              label: "Status",
              value: view,
              onChange: setView,
              options: VIEWS.map((entry) => ({ value: entry.id, label: entry.label })),
            }}
            extra={<SortGroupFields state={sortGroup} />}
          />
          <div className="detail-body settings-form">
            <p className="small" role="status">
              {shown.length === 0
                ? "Keine Projekte für diese Auswahl."
                : `${shown.length} von ${projects.length} Projekten`}
            </p>
          </div>
          {shown.length > 0 && (
            <div
              className="table-wrap card-wrap table-sticky"
              tabIndex={0}
              role="region"
              aria-label="Projektliste"
            >
              <table className="table-cards">
                <caption className="visually-hidden">Projekte mit Budget und Stand</caption>
                <thead>
                  <tr>
                    <SortHeader state={sortGroup} sortKey="name">
                      Projekt
                    </SortHeader>
                    <SortHeader state={sortGroup} sortKey="status">
                      Status
                    </SortHeader>
                    <SortHeader state={sortGroup} sortKey="veranschlagt" className="betrag">
                      Veranschlagt
                    </SortHeader>
                    <SortHeader state={sortGroup} sortKey="geplant" className="betrag">
                      Geplant
                    </SortHeader>
                    <SortHeader state={sortGroup} sortKey="ist" className="betrag">
                      Ist
                    </SortHeader>
                    <SortHeader state={sortGroup} sortKey="offen">
                      Offene Punkte
                    </SortHeader>
                    <SortHeader state={sortGroup} sortKey="jourfixe">
                      Letzter Jour Fixe
                    </SortHeader>
                  </tr>
                </thead>
                {buckets.map((bucket) => {
                  const open = groupsOpen.isOpen(bucket.key);
                  const first = bucket.rows[0];
                  return (
                    <tbody key={bucket.key || "alle"}>
                      {sortGroup.group === "status" && first && (
                        <GroupHead
                          colSpan={7}
                          title={STATUS_LABELS[first.status]}
                          meta={`${bucket.rows.length} ${bucket.rows.length === 1 ? "Projekt" : "Projekte"} · Geplant ${formatEuro(bucket.rows.reduce((sum, project) => sum + (project.budget?.planned_cents ?? 0), 0))}`}
                          open={open}
                          onToggle={() => groupsOpen.toggle(bucket.key)}
                        />
                      )}
                      {open &&
                        bucket.rows.map((project) => (
                          <tr key={project.id} {...rowLink({ href: projectPath(project.id) })}>
                            <th scope="row">
                              <Link to={projectPath(project.id)}>{project.name}</Link>
                              {project.description && (
                                <span className="small tenant-part">{project.description}</span>
                              )}
                            </th>
                            <td data-label="Status">
                              <span className={STATUS_PILLS[project.status]}>
                                {STATUS_LABELS[project.status]}
                              </span>
                            </td>
                            <td className="betrag" data-label="Veranschlagt">
                              {project.budget ? money(project.budget.budget_cents) : NO_RIGHT}
                            </td>
                            <td className="betrag" data-label="Geplant">
                              {project.budget ? formatEuro(project.budget.planned_cents) : NO_RIGHT}
                            </td>
                            <td className="betrag" data-label="Ist">
                              {project.budget ? formatEuro(project.budget.actual_cents) : NO_RIGHT}
                            </td>
                            <td data-label="Offene Punkte">{project.open_tasks ?? NO_RIGHT}</td>
                            <td data-label="Letzter Jour Fixe">
                              {formatDay(project.last_meeting_on)}
                            </td>
                          </tr>
                        ))}
                    </tbody>
                  );
                })}
              </table>
            </div>
          )}
        </section>
      )}

      <p className="hint-box">
        Geplant und Ist kommen aus dem IT-Budget: Jeder Budgetposten, bei dem ein Projekt ausgewählt
        ist, zählt dort mit. Das veranschlagte Budget pflegst du im Projekt selbst.
      </p>
    </div>
  );
}
