import { useEffect, useState, type FormEvent } from "react";
import { FormDialog } from "../../components/FormDialog";
import { Loading } from "../../components/Loading";
import { useDirty } from "../../components/useDirty";
import { downloadFile, errorText } from "../../api";
import {
  ChoiceCards,
  ErrorSummary,
  Field,
  problemFor,
  RequiredNote,
  type Problem,
} from "../../components/Field";
import { FilterBar } from "../../components/FilterBar";
import { InfoTip } from "../../components/InfoTip";
import { Link } from "../../components/Link";
import { PersonName } from "../../components/PersonName";
import { rowLink } from "../../components/rowLink";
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
import { navigate, setLeaveGuard, viewParam } from "../../router";
import type { PartnerChoice } from "../projects/api";
import { formatDay } from "../projects/api";
import {
  BUDGET_LABELS,
  createSoftware,
  fetchPartners,
  fetchSoftwareList,
  LIST_EXPORT_URL,
  KIND_LABELS,
  MODEL_LABELS,
  SOFTWARE_MANAGER_ROLE,
  softwarePath,
  STATUS_LABELS,
  STATUS_PILLS,
  usagePercent,
  usageText,
  type SoftwareKind,
  type SoftwareStatus,
  type SoftwareSummary,
} from "./api";
import { NEARLY_FULL_PERCENT, UsageBar } from "./parts";

type View =
  | "aktiv"
  | "abgleich"
  | "ohne_budget"
  | "endet_bald"
  | "fast_voll"
  | "voll"
  | "mit_freien"
  | "ohne_zahl"
  | "ausser_betrieb"
  | "alle";

const VIEWS: { id: View; label: string }[] = [
  { id: "aktiv", label: "Alle in Betrieb und geplant" },
  { id: "abgleich", label: "Abgleich offen" },
  { id: "ohne_budget", label: "Ohne Verknüpfung zum IT-Budget" },
  { id: "endet_bald", label: "Kündigungsfrist in 90 Tagen" },
  { id: "fast_voll", label: "Lizenzen fast voll" },
  { id: "voll", label: "Lizenzen voll vergeben" },
  { id: "mit_freien", label: "Mit freien Lizenzen" },
  { id: "ohne_zahl", label: "Ohne feste Lizenzzahl" },
  { id: "ausser_betrieb", label: "Außer Betrieb" },
  { id: "alle", label: "Alle" },
];

type Sort = "name" | "auslastung" | "frist" | "angelegt";
type Group = "keine" | "status" | "art";

const SORTS: readonly SortOption<Sort>[] = [
  { key: "name", label: "Name", up: "A–Z", down: "Z–A" },
  { key: "auslastung", label: "Auslastung", up: "niedrigste zuerst", down: "höchste zuerst" },
  { key: "frist", label: "Kündigungsfrist", up: "nächste zuerst", down: "späteste zuerst" },
  { key: "angelegt", label: "Angelegt", up: "älteste zuerst", down: "neueste zuerst" },
];

const GROUPS: readonly GroupOption<Group>[] = [
  { key: "keine", label: "nicht gruppieren" },
  { key: "status", label: "nach Status" },
  { key: "art", label: "nach Art (Software oder Paket)" },
];

const STATUS_ORDER: Record<SoftwareStatus, number> = {
  planung: 1,
  einfuehrung: 2,
  betrieb: 3,
  ausser_betrieb: 4,
};

const SOON_DAYS = 90;

function daysUntil(day: string | null): number | null {
  if (!day) {
    return null;
  }
  const target = new Date(`${day}T00:00:00`);
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  return Math.round((target.getTime() - today.getTime()) / 86_400_000);
}

export function matchesView(row: SoftwareSummary, view: View): boolean {
  const retired = row.status === "ausser_betrieb";
  switch (view) {
    case "aktiv":
      return !retired;
    case "abgleich":
      return !retired && row.mismatches > 0;
    case "ohne_budget":
      return !retired && row.budget_link === null;
    case "endet_bald": {
      const days = daysUntil(row.notice_deadline);
      return !retired && days !== null && days >= 0 && days <= SOON_DAYS;
    }
    case "fast_voll":
      return !retired && (usagePercent(row.assigned, row.quantity) ?? 0) >= NEARLY_FULL_PERCENT;
    // Wie im Überblick der Statistik (overview.py)
    case "voll":
      return !retired && Boolean(row.quantity) && row.assigned >= (row.quantity ?? 0);
    case "mit_freien":
      return !retired && Boolean(row.quantity) && row.assigned < (row.quantity ?? 0);
    case "ohne_zahl":
      return !retired && !row.quantity;
    case "ausser_betrieb":
      return retired;
    case "alle":
      return true;
  }
}

function matchesQuery(row: SoftwareSummary, query: string): boolean {
  const needle = query.trim().toLocaleLowerCase("de");
  if (!needle) {
    return true;
  }
  return [row.name, row.description, row.partner_name, row.budget_title].some((text) =>
    text.toLocaleLowerCase("de").includes(needle),
  );
}

function licenseText(row: SoftwareSummary): string {
  if (row.is_package) {
    return `${row.quotas} ${row.quotas === 1 ? "Kontingent" : "Kontingente"}`;
  }
  return row.model ? MODEL_LABELS[row.model] : "–";
}

function budgetCell(row: SoftwareSummary) {
  if (row.budget_link === null) {
    return <span className="pill pill-todo">nicht verknüpft</span>;
  }
  const days = daysUntil(row.notice_deadline);
  return (
    <>
      <span>{BUDGET_LABELS[row.budget_link]}</span>
      {row.budget_title && <span className="small tenant-part">{row.budget_title}</span>}
      {days !== null && days >= 0 && days <= SOON_DAYS && (
        <span className="small tenant-part">
          <span className="pill pill-todo">Kündigung bis {formatDay(row.notice_deadline)}</span>
        </span>
      )}
    </>
  );
}

const PURPOSE_LABELS: Record<string, string> = {
  lizenz: "Lizenz",
  sso: "SSO",
  sonstige: "Sonstige",
};

/** Neue Software oder neues Paket: nur das Nötigste, der Rest folgt in der Übersicht. */
function NewSoftwareForm({ onCancel }: { onCancel: () => void }) {
  const [name, setName] = useState("");
  const [isPackage, setIsPackage] = useState<"einzeln" | "paket">("einzeln");
  const [kind, setKind] = useState<SoftwareKind>("cloud");
  const [status, setStatus] = useState<"planung" | "einfuehrung" | "betrieb">("betrieb");
  const [partnerId, setPartnerId] = useState("");
  const [partners, setPartners] = useState<PartnerChoice[] | null>(null);
  const [tried, setTried] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    fetchPartners().then(setPartners, () => setPartners([]));
  }, []);

  const all: Problem[] = name.trim()
    ? []
    : [{ id: "software-name", label: "Name", text: "Trag einen Namen ein." }];
  const problems = tried ? all : [];

  const dirty = useDirty([name, isPackage, kind, status, partnerId]);

  const onSubmit = (event: FormEvent) => {
    event.preventDefault();
    setTried(true);
    if (all.length > 0) {
      return;
    }
    setBusy(true);
    setError(null);
    createSoftware({
      name: name.trim(),
      description: "",
      kind,
      version: "",
      status,
      partner_id: partnerId ? Number(partnerId) : null,
      keywords: [],
      vault_url: "",
      customer_number: "",
      note: "",
      entra_app_id: "",
      is_package: isPackage === "paket",
    })
      .then((created) => {
        setLeaveGuard(null);
        navigate(softwarePath(created.id));
      })
      .catch((problem: unknown) => {
        setError(errorText(problem, "Die Software konnte nicht angelegt werden."));
        setBusy(false);
      });
  };

  return (
    <FormDialog
      title="Software hinzufügen"
      narrow
      dirty={dirty}
      busy={busy}
      error={error}
      onClose={onCancel}
      onSubmit={onSubmit}
      actions={
        <button type="submit" className="button button-primary" disabled={busy}>
          Anlegen
        </button>
      }
    >
      <RequiredNote />
      <ErrorSummary problems={problems} />
      <ChoiceCards
        legend="Was legst du an?"
        value={isPackage}
        options={[
          {
            value: "einzeln",
            label: "Einzelne Software",
            hint: "Ein Programm oder Dienst mit einem Kontingent Lizenzen.",
          },
          {
            value: "paket",
            label: "Paket",
            hint: "Mehrere Programme mit gemeinsamem Vertrag, z. B. eine Suite.",
          },
        ]}
        onChange={setIsPackage}
      />
      <div className="form-grid">
        <Field
          label="Name"
          id="software-name"
          required
          error={problemFor(problems, "software-name")}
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
        <Field label="Hersteller oder Anbieter" hint="aus der Partnerliste des IT-Budgets">
          {(control) => (
            <select
              {...control}
              value={partnerId}
              onChange={(event) => setPartnerId(event.target.value)}
            >
              <option value="">{partners === null ? "Wird geladen …" : "– keiner –"}</option>
              {(partners ?? []).map((partner) => (
                <option key={partner.id} value={partner.id}>
                  {partner.name}
                </option>
              ))}
            </select>
          )}
        </Field>
        <Field label="Art">
          {(control) => (
            <select
              {...control}
              value={kind}
              onChange={(event) => setKind(event.target.value as SoftwareKind)}
            >
              {(Object.keys(KIND_LABELS) as SoftwareKind[]).map((entry) => (
                <option key={entry} value={entry}>
                  {KIND_LABELS[entry]}
                </option>
              ))}
            </select>
          )}
        </Field>
        <Field label="Status" info={<InfoTip term="software.status" />}>
          {(control) => (
            <select
              {...control}
              value={status}
              onChange={(event) => setStatus(event.target.value as typeof status)}
            >
              <option value="planung">{STATUS_LABELS.planung}</option>
              <option value="einfuehrung">{STATUS_LABELS.einfuehrung}</option>
              <option value="betrieb">{STATUS_LABELS.betrieb}</option>
            </select>
          )}
        </Field>
      </div>
      <p className="small">
        Lizenzen, Verknüpfung mit dem IT-Budget und Ansprechpartner trägst du danach in der
        Übersicht der Software ein.
      </p>
    </FormDialog>
  );
}

/** IT-Bestand › Software: Liste mit Lizenzen, IT-Budget, Entra-Gruppen und Abgleich. */
export function SoftwarePage({ roles }: { roles: readonly string[] }) {
  const canManage = roles.includes(SOFTWARE_MANAGER_ROLE);
  const [rows, setRows] = useState<SoftwareSummary[] | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [view, setView] = useState<View>(() =>
    viewParam(
      VIEWS.map((entry) => entry.id),
      "aktiv",
    ),
  );
  const [query, setQuery] = useState("");
  const [creating, setCreating] = useState(false);

  useEffect(() => {
    let active = true;
    fetchSoftwareList().then(
      (result) => active && setRows(result),
      (error: unknown) =>
        active && setFailed(errorText(error, "Die Software konnte nicht geladen werden.")),
    );
    return () => {
      active = false;
    };
  }, []);

  const shown = (rows ?? []).filter((row) => matchesView(row, view) && matchesQuery(row, query));
  const sortGroup = useSortGroup<Sort, Group>({
    storageKey: "werkbank-software-ansicht",
    sorts: SORTS,
    groups: GROUPS,
    sort: { key: "name", up: true },
    group: "keine",
  });
  const groupsOpen = useClosedGroups(sortGroup.group);
  const ordered = sortedBy(
    shown,
    sortGroup.sort,
    {
      name: (row) => row.name,
      auslastung: (row) => usagePercent(row.assigned, row.quantity),
      frist: (row) => row.notice_deadline,
      angelegt: (row) => row.created_at,
    },
    (left, right) => left.name.localeCompare(right.name, "de") || left.id - right.id,
  );
  const buckets =
    sortGroup.group === "status"
      ? groupedBy(ordered, (row) => String(STATUS_ORDER[row.status]))
      : sortGroup.group === "art"
        ? groupedBy(ordered, (row) => (row.is_package ? "Paket" : "Software"))
        : groupedBy(ordered, null);

  return (
    <div className="page page-wide">
      <header className="page-head project-head">
        <div>
          <p className="module-label">IT-Bestand</p>
          <h1>Software</h1>
          <p className="page-sub">
            Programme, Dienste und Pakete mit Lizenzen, Verträgen, Ansprechpartnern und
            Entra-Gruppen.
          </p>
        </div>
        {canManage && (
          <button type="button" className="button button-primary" onClick={() => setCreating(true)}>
            Software hinzufügen
          </button>
        )}
      </header>

      {canManage && creating && <NewSoftwareForm onCancel={() => setCreating(false)} />}

      {failed && (
        <p role="alert" className="hint-box hint-bad">
          {failed}
        </p>
      )}
      {!failed && !rows && <Loading page />}

      {rows && rows.length === 0 && (
        <p className="panel panel-empty">
          Es ist noch keine Software eingetragen.
          {canManage ? " Lege mit „Software hinzufügen“ die erste an." : ""}
        </p>
      )}

      {rows && rows.length > 0 && (
        <section className="panel" aria-labelledby="software-liste">
          <div className="panel-head">
            <h2 id="software-liste">Software</h2>
          </div>
          <FilterBar
            plain
            search={{
              label: "Suchen",
              placeholder: "Name, Hersteller, Vertrag",
              value: query,
              onChange: setQuery,
              hits: shown.map((row) => ({
                key: row.id,
                title: row.name,
                extra: [row.is_package ? "Paket" : "", row.partner_name]
                  .filter(Boolean)
                  .join(" · "),
                href: softwarePath(row.id),
              })),
              total: shown.length,
            }}
            status={{
              label: "Anzeigen",
              value: view,
              onChange: setView,
              options: VIEWS.map((entry) => ({ value: entry.id, label: entry.label })),
            }}
            statusSelect
            extra={<SortGroupFields state={sortGroup} />}
          />
          <div className="list-head">
            <p className="small" role="status">
              {shown.length === 0
                ? "Keine Software für diese Auswahl."
                : `${shown.length} von ${rows.length} Einträgen`}
            </p>
            {shown.length > 0 && (
              <span className="list-head-actions">
                <button
                  type="button"
                  className="button button-secondary"
                  onClick={() =>
                    downloadFile(
                      LIST_EXPORT_URL,
                      { ids: shown.map((row) => row.id) },
                      "software.xlsx",
                    ).catch((problem: unknown) =>
                      setFailed(errorText(problem, "Der Export ist fehlgeschlagen.")),
                    )
                  }
                >
                  Excel-Export
                </button>
              </span>
            )}
          </div>
          {shown.length > 0 && (
            <div
              className="table-wrap card-wrap table-sticky"
              tabIndex={0}
              role="region"
              aria-label="Softwareliste"
            >
              <table className="table-cards">
                <caption className="visually-hidden">Software mit Lizenzen und IT-Budget</caption>
                <thead>
                  <tr>
                    <SortHeader state={sortGroup} sortKey="name">
                      Software
                    </SortHeader>
                    <SortHeader state={sortGroup} sortKey="auslastung">
                      Lizenz
                    </SortHeader>
                    <SortHeader state={sortGroup} sortKey="frist">
                      IT-Budget
                    </SortHeader>
                    <th scope="col">Entra-Gruppen</th>
                    <th scope="col">Abgleich</th>
                    <th scope="col">Zuständig</th>
                  </tr>
                </thead>
                {buckets.map((bucket) => {
                  const open = groupsOpen.isOpen(bucket.key);
                  const first = bucket.rows[0];
                  const title =
                    sortGroup.group === "status" && first
                      ? STATUS_LABELS[first.status]
                      : bucket.key;
                  return (
                    <tbody key={bucket.key || "alle"}>
                      {sortGroup.group !== "keine" && first && (
                        <GroupHead
                          colSpan={6}
                          title={title}
                          meta={`${bucket.rows.length} ${bucket.rows.length === 1 ? "Eintrag" : "Einträge"}`}
                          open={open}
                          onToggle={() => groupsOpen.toggle(bucket.key)}
                        />
                      )}
                      {open &&
                        bucket.rows.map((row) => (
                          <tr key={row.id} {...rowLink({ href: softwarePath(row.id) })}>
                            <th scope="row">
                              <Link to={softwarePath(row.id)}>{row.name}</Link>{" "}
                              {row.is_package && <span className="pill pill-info">Paket</span>}{" "}
                              {row.status !== "betrieb" && (
                                <span className={STATUS_PILLS[row.status]}>
                                  {STATUS_LABELS[row.status]}
                                </span>
                              )}
                              <span className="small tenant-part">
                                {[
                                  row.partner_name,
                                  row.is_package
                                    ? `${row.components} Bestandteile`
                                    : KIND_LABELS[row.kind],
                                ]
                                  .filter(Boolean)
                                  .join(" · ")}
                              </span>
                            </th>
                            <td data-label="Lizenz">
                              <span>{licenseText(row)}</span>
                              <span className="small tenant-part">
                                {usageText(row.assigned, row.quantity)}
                              </span>
                              <UsageBar assigned={row.assigned} quantity={row.quantity} />
                            </td>
                            <td data-label="IT-Budget">{budgetCell(row)}</td>
                            <td data-label="Entra-Gruppen">
                              {row.groups === 0
                                ? "–"
                                : row.group_purposes.map((p) => PURPOSE_LABELS[p] ?? p).join(" · ")}
                            </td>
                            <td data-label="Abgleich">
                              {row.mismatches > 0 ? (
                                <span className="pill pill-todo">
                                  {row.mismatches}{" "}
                                  {row.mismatches === 1 ? "Abweichung" : "Abweichungen"}
                                </span>
                              ) : row.groups > 0 ? (
                                <span className="pill pill-ok">stimmt</span>
                              ) : (
                                <span className="small">–</span>
                              )}
                            </td>
                            <td data-label="Zuständig">
                              {row.responsible.length === 0
                                ? "–"
                                : row.responsible.map((person) => (
                                    <span key={person.id} className="software-person">
                                      {person.name ? (
                                        <PersonName
                                          oid={person.oid}
                                          name={person.name}
                                          size="small"
                                          link={false}
                                        />
                                      ) : (
                                        `${person.position_label ?? "Stelle"} (unbesetzt)`
                                      )}
                                    </span>
                                  ))}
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
    </div>
  );
}
