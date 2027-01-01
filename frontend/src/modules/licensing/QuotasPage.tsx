import { DeptTag } from "../../components/DeptTag";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { Loading } from "../../components/Loading";
import { PersonName } from "../../components/PersonName";
import { errorText } from "../../api";
import { BULK_TYPE_LIMIT, BulkSummary, SelectionBar, useSelection } from "../../components/Bulk";
import { ConfirmButton, useConfirm } from "../../components/ConfirmDialog";
import { DetailSheet, type SheetPaging } from "../../components/DetailSheet";
import { Feedback, type FeedbackMessage } from "../../components/Feedback";
import {
  ErrorSummary,
  Field,
  problemFor,
  RequiredNote,
  type Problem,
} from "../../components/Field";
import { FilterBar } from "../../components/FilterBar";
import { FormDialog } from "../../components/FormDialog";
import { InfoTip } from "../../components/InfoTip";
import { Link } from "../../components/Link";
import { rowLink } from "../../components/rowLink";
import { GroupHead, groupedBy, useClosedGroups } from "../../components/SortGroup";
import { LICENSING_IMPORT_PATH } from "../../navigation";
import { replaceParams } from "../monitoring/fortigate/params";
import { setLeaveGuard, useSearchParam } from "../../router";
import type { Person } from "../inventory/api";
import { PersonPicker } from "../inventory/PersonPicker";
import { UsageBar } from "../software/parts";
import { PlacesHint } from "./PlacesHint";
import {
  addQuotaMember,
  applyQuotaMemberBulk,
  createQuota,
  deleteQuota,
  exportQuotas,
  fetchDepartments,
  fetchPackages,
  fetchQuotas,
  formatDate,
  previewQuotaMemberBulk,
  removeQuotaMember,
  searchLicensePeople,
  updateQuota,
  type Department,
  type Package,
  type Quota,
  type QuotaMember,
  type QuotaMemberBulk,
} from "./api";
import { LicensingHead, LicensingReadOnlyNote, useCanEditLicensing } from "./shared";

type QuotaFilter = "alle" | "klaeren" | "ueberbucht" | "frei";

const people = (count: number) => `${count} ${count === 1 ? "Person" : "Personen"}`;

/** Überbucht, noch Plätze frei oder genau voll. */
/** Ein volles Kontingent ist in Ordnung, erst darüber warnt der Balken. */
const OVERBOOKED_PERCENT = 101;

function QuotaState({ quota }: { quota: Quota }) {
  const free = quota.amount - quota.members.length;
  return (
    <span
      className={free < 0 ? "pill pill-bad" : free === 0 ? "pill pill-ok" : "pill pill-neutral"}
    >
      {free < 0 ? `${-free} überbucht` : free === 0 ? "voll" : `${free} frei`}
    </span>
  );
}

function IssuesPill({ quota }: { quota: Quota }) {
  return quota.issues > 0 ? <span className="pill pill-todo">{quota.issues} zu klären</span> : null;
}

function QuotaForm({
  departments,
  defaultDepartment,
  quota,
  packages,
  onSaved,
  onCancel,
}: {
  departments: readonly Department[];
  defaultDepartment: number | null;
  quota: Quota | null;
  packages: readonly Package[];
  onSaved: (saved: Quota, created: boolean) => void;
  onCancel: () => void;
}) {
  const [name, setName] = useState(quota?.name ?? "");
  const [departmentId, setDepartmentId] = useState<number | null>(
    quota?.department_id ?? defaultDepartment,
  );
  const [packageId, setPackageId] = useState<number | null>(quota?.package_id ?? null);
  const [amount, setAmount] = useState(String(quota?.amount ?? ""));
  const [note, setNote] = useState(quota?.note ?? "");
  const [problems, setProblems] = useState<Problem[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const found: Problem[] = [];
    if (!name.trim()) {
      found.push({
        id: "lz-kontingent-name",
        label: "Bereich",
        text: "Gib dem Kontingent einen Namen.",
      });
    }
    if (!departmentId) {
      found.push({
        id: "lz-kontingent-abteilung",
        label: "Abteilung",
        text: "Wähl die Abteilung.",
      });
    }
    const count = Number(amount);
    if (!/^\d+$/.test(amount.trim()) || count > 100000) {
      found.push({
        id: "lz-kontingent-menge",
        label: "Menge",
        text: "Trag eine ganze Zahl ab 0 ein.",
      });
    }
    setProblems(found);
    if (found.length) {
      return;
    }
    if (!departmentId) {
      return;
    }
    const body = {
      department_id: departmentId,
      name: name.trim(),
      package_id: packageId,
      amount: count,
      note: note.trim(),
      sort: quota?.sort ?? 0,
    };
    setBusy(true);
    setError(null);
    (quota ? updateQuota(quota.id, body) : createQuota(body)).then(
      (saved) => {
        setLeaveGuard(null);
        onSaved(saved, quota === null);
      },
      (problem: unknown) => {
        setBusy(false);
        setError(errorText(problem, "Das Kontingent konnte nicht gespeichert werden."));
      },
    );
  };

  const count = /^\d+$/.test(amount.trim()) ? Number(amount) : null;
  const assigned = quota?.members.length ?? 0;
  const dirty =
    name !== (quota?.name ?? "") ||
    departmentId !== (quota?.department_id ?? defaultDepartment) ||
    packageId !== (quota?.package_id ?? null) ||
    amount !== String(quota?.amount ?? "") ||
    note !== (quota?.note ?? "");

  return (
    <FormDialog
      narrow
      title={quota ? `${quota.name} bearbeiten` : "Kontingent anlegen"}
      sub="Eine feste Menge eines Pakets für eine Abteilung."
      dirty={dirty}
      busy={busy}
      error={error}
      onSubmit={submit}
      onClose={onCancel}
      summary={
        quota && count !== null ? (
          <p>
            {people(assigned)} zugeordnet,{" "}
            <strong>
              {assigned > count ? `${assigned - count} zu viel` : `${count - assigned} frei`}
            </strong>
          </p>
        ) : undefined
      }
      actions={
        <button type="submit" className="button button-primary" disabled={busy}>
          {quota ? "Änderungen speichern" : "Kontingent anlegen"}
        </button>
      }
    >
      <RequiredNote />
      <ErrorSummary problems={problems} />
      <div className="form-grid">
        <Field
          label="Abteilung"
          id="lz-kontingent-abteilung"
          required
          error={problemFor(problems, "lz-kontingent-abteilung")}
        >
          {(control) => (
            <select
              {...control}
              value={departmentId ?? ""}
              onChange={(event) =>
                setDepartmentId(event.target.value ? Number(event.target.value) : null)
              }
            >
              <option value="">bitte wählen</option>
              {departments.map((dept) => (
                <option key={dept.id} value={dept.id}>
                  {dept.name}
                </option>
              ))}
            </select>
          )}
        </Field>
        <Field
          label="Bereich"
          id="lz-kontingent-name"
          required
          hint="z. B. Aushilfen oder Praktikum"
          error={problemFor(problems, "lz-kontingent-name")}
        >
          {(control) => (
            <input
              {...control}
              type="text"
              value={name}
              maxLength={120}
              onChange={(event) => setName(event.target.value)}
            />
          )}
        </Field>
        <Field label="Paket" info={<InfoTip term="lizenzen.paket" />}>
          {(control) => (
            <select
              {...control}
              value={packageId ?? ""}
              onChange={(event) =>
                setPackageId(event.target.value ? Number(event.target.value) : null)
              }
            >
              <option value="">kein Paket</option>
              {packages.map((pack) => (
                <option key={pack.id} value={pack.id}>
                  {pack.name}
                </option>
              ))}
            </select>
          )}
        </Field>
        <Field
          label="Menge"
          id="lz-kontingent-menge"
          required
          info={<InfoTip term="lizenzen.kontingent" />}
          error={problemFor(problems, "lz-kontingent-menge")}
        >
          {(control) => (
            <input
              {...control}
              type="text"
              inputMode="numeric"
              value={amount}
              maxLength={6}
              onChange={(event) => setAmount(event.target.value)}
            />
          )}
        </Field>
        <Field label="Notiz" wide>
          {(control) => (
            <input
              {...control}
              type="text"
              value={note}
              maxLength={300}
              onChange={(event) => setNote(event.target.value)}
            />
          )}
        </Field>
      </div>
      <p className="form-effect">
        <strong>Wirkt auf:</strong> nur die Lizenzplanung. Die Menge zählt voll als geplant, auch
        wenn Plätze frei sind. In Entra ändert sich nichts.
      </p>
    </FormDialog>
  );
}

function memberState(member: QuotaMember): { className: string; text: string } {
  if (member.removed_on) {
    return {
      className: "pill pill-bad",
      text: `Konto gelöscht, entfällt am ${formatDate(member.removed_on)}`,
    };
  }
  if (member.guest) {
    return { className: "pill pill-bad", text: "jetzt Gast" };
  }
  if (member.enabled === false) {
    return { className: "pill pill-bad", text: "Konto deaktiviert" };
  }
  if (member.in_group === false) {
    return { className: "pill pill-bad", text: "nicht in der Gruppe" };
  }
  if (member.in_group === true) {
    return { className: "pill pill-ok", text: "in der Gruppe" };
  }
  return { className: "pill pill-neutral", text: "noch nicht abgeglichen" };
}

function QuotaSheet({
  quota,
  others,
  paging,
  onClose,
  onChanged,
  onReload,
  onEdit,
  onDeleted,
  onMessage,
}: {
  quota: Quota;
  /** Vorige und Nächste in der Reihenfolge der Liste */
  paging: SheetPaging;
  onClose: () => void;
  /** Die übrigen Kontingente (Ziel beim Verschieben) */
  others: readonly Quota[];
  onChanged: (next: Quota) => void;
  /** Nach dem Verschieben ändern sich zwei Kontingente: alle neu laden */
  onReload: () => Promise<void>;
  onEdit: () => void;
  onDeleted: () => void;
  onMessage: (message: FeedbackMessage) => void;
}) {
  const canEdit = useCanEditLicensing();
  const [person, setPerson] = useState<Person | null>(null);
  const [busy, setBusy] = useState(false);
  const [target, setTarget] = useState("");
  const [ask, confirmDialog] = useConfirm();
  const assigned = quota.members.length;
  const heading = useRef<HTMLHeadingElement>(null);
  // Beim Öffnen und Blättern auf die Überschrift, damit Vorleseprogramme den Wechsel melden
  useEffect(() => heading.current?.focus(), [quota.id]);
  const memberIds = quota.members.map((member) => member.id);
  const selection = useSelection(memberIds, memberIds);

  // Mehrere Personen: erst die Vorschau vom Server, dann der Dialog mit Zusammenfassung
  const runBulk = (body: QuotaMemberBulk) => {
    const removing = body.action === "entfernen";
    const goal = others.find((row) => row.id === body.target_quota_id);
    setBusy(true);
    previewQuotaMemberBulk(quota.id, body)
      .then((preview) => {
        const verb = removing ? "entfernen" : "verschieben";
        ask(
          {
            title: removing
              ? `${people(selection.count)} aus ${quota.name} entfernen?`
              : `${people(selection.count)} nach ${goal?.name ?? ""} verschieben?`,
            action: preview.affected === 0 ? "Schließen" : `${people(preview.affected)} ${verb}`,
            danger: removing,
            typeToConfirm:
              removing && preview.affected >= BULK_TYPE_LIMIT
                ? String(preview.affected)
                : undefined,
            text: (
              <>
                <BulkSummary preview={preview} showChange={!removing} />
                <p className="small">In Entra ändert sich nichts.</p>
              </>
            ),
          },
          () =>
            preview.affected === 0
              ? undefined
              : applyQuotaMemberBulk(quota.id, body).then(
                  (done) => {
                    selection.clear();
                    setTarget("");
                    onMessage({
                      kind: "status",
                      text: removing
                        ? `${people(done.affected)} aus ${quota.name} entfernt.`
                        : `${people(done.affected)} nach ${goal?.name ?? ""} verschoben.`,
                    });
                    return onReload();
                  },
                  (problem: unknown) =>
                    onMessage({
                      kind: "alert",
                      text: errorText(problem, "Die Personen ließen sich nicht ändern."),
                    }),
                ),
        );
      })
      .catch((problem: unknown) =>
        onMessage({ kind: "alert", text: errorText(problem, "Die Vorschau ist fehlgeschlagen.") }),
      )
      .finally(() => setBusy(false));
  };

  const add = () => {
    if (!person) {
      return;
    }
    setBusy(true);
    addQuotaMember(quota.id, { oid: person.oid, name: person.name, upn: person.upn })
      .then((next) => {
        onChanged(next);
        setPerson(null);
        onMessage({ kind: "status", text: `${person.name} ist ${quota.name} zugeordnet.` });
      })
      .catch((problem: unknown) =>
        onMessage({
          kind: "alert",
          text: errorText(problem, "Die Person ließ sich nicht zuordnen."),
        }),
      )
      .finally(() => setBusy(false));
  };

  return (
    <DetailSheet
      label={`Kontingent ${quota.name}`}
      onClose={onClose}
      paging={paging}
      foot={
        canEdit ? (
          <>
            <button type="button" className="button button-primary" onClick={onEdit}>
              Kontingent bearbeiten
            </button>
            <ConfirmButton
              className="button button-secondary button-danger detail-sheet-foot-end"
              confirm={{
                title: `Kontingent ${quota.name} löschen?`,
                text: `Das Kontingent und die Zuordnung von ${assigned} ${assigned === 1 ? "Person" : "Personen"} werden gelöscht. In Entra ändert sich nichts.`,
                action: "Löschen",
                danger: true,
              }}
              onConfirm={() =>
                deleteQuota(quota.id).then(onDeleted, (problem: unknown) =>
                  onMessage({
                    kind: "alert",
                    text: errorText(problem, "Das Kontingent ließ sich nicht löschen."),
                  }),
                )
              }
            >
              Kontingent löschen
            </ConfirmButton>
          </>
        ) : undefined
      }
    >
      <div className="lz-sheet">
        <header>
          <h2 ref={heading} tabIndex={-1}>
            {quota.name}
          </h2>
          <p className="small">
            <DeptTag department={quota.department_ref} small /> ·{" "}
            {quota.package_name ? `Paket ${quota.package_name}` : "kein Paket"}
          </p>
          {quota.note && <p>{quota.note}</p>}
        </header>
        <div className="lz-quota-use">
          <strong>
            {assigned} von {quota.amount} vergeben
          </strong>
          <UsageBar assigned={assigned} quantity={quota.amount} warnFrom={OVERBOOKED_PERCENT} />
          <span className="badges">
            <QuotaState quota={quota} />
            <IssuesPill quota={quota} />
          </span>
        </div>
        {canEdit && (
          <section aria-label="Person zuordnen">
            <div className="lz-quota-add">
              <PersonPicker
                id={`lz-kontingent-person-${quota.id}`}
                label="Person zuordnen"
                hint="Person aus Entra"
                find={searchLicensePeople}
                value={person}
                onChange={setPerson}
              />
              <button
                type="button"
                className="button button-primary"
                disabled={!person || busy}
                onClick={add}
              >
                Zuordnen
              </button>
            </div>
            <PlacesHint person={person} quotaId={quota.id} />
          </section>
        )}
        <section aria-labelledby="lz-kontingent-personen">
          <h3 id="lz-kontingent-personen">Personen</h3>
          {canEdit && quota.members.length > 1 && (
            <p>
              {/* Auf Tablet und Handy fehlt der Tabellenkopf mit dem Kästchen für alle */}
              <button
                type="button"
                className="button button-ghost"
                aria-label={`${selection.allVisible ? "Auswahl aufheben" : "Alle Personen wählen"} in ${quota.name}`}
                onClick={() => selection.toggleVisible(!selection.allVisible)}
              >
                {selection.allVisible ? "Auswahl aufheben" : "Alle Personen wählen"}
              </button>
            </p>
          )}
          {quota.members.length === 0 ? (
            <p className="small">Noch niemand zugeordnet.</p>
          ) : (
            <div
              className="table-wrap table-sticky card-wrap"
              tabIndex={0}
              role="region"
              aria-label={`Personen in ${quota.name}`}
            >
              <table className="table-cards">
                <caption className="visually-hidden">Personen im Kontingent {quota.name}</caption>
                <thead>
                  <tr>
                    {canEdit && (
                      <th scope="col">
                        <input
                          type="checkbox"
                          className="check"
                          aria-label={`Alle Personen in ${quota.name} auswählen`}
                          checked={selection.allVisible}
                          onChange={(event) => selection.toggleVisible(event.target.checked)}
                        />
                      </th>
                    )}
                    <th scope="col">Person</th>
                    <th scope="col">Abgleich</th>
                    {canEdit && <th scope="col">Aktion</th>}
                  </tr>
                </thead>
                <tbody>
                  {quota.members.map((member) => {
                    const state = memberState(member);
                    return (
                      <tr key={member.oid}>
                        {canEdit && (
                          <td data-label="Auswahl">
                            <input
                              type="checkbox"
                              className="check"
                              aria-label={`${member.name || member.upn} auswählen`}
                              checked={selection.has(member.id)}
                              onChange={(event) =>
                                selection.toggle(member.id, event.target.checked)
                              }
                            />
                          </td>
                        )}
                        <th scope="row">
                          <PersonName oid={member.oid} name={member.name || member.upn} />
                          <span className="fg-sub">{member.upn}</span>
                        </th>
                        <td data-label="Abgleich">
                          <span className={state.className}>{state.text}</span>
                          {member.hints.map((hint) => (
                            <span key={hint} className="fg-sub">
                              {hint}
                            </span>
                          ))}
                        </td>
                        {canEdit && (
                          <td>
                            <ConfirmButton
                              className="button button-secondary"
                              aria-label={`${member.name} aus ${quota.name} entfernen`}
                              confirm={{
                                title: `${member.name} aus ${quota.name} entfernen?`,
                                text: "Die Person zählt dann nicht mehr zu diesem Kontingent. In Entra ändert sich nichts.",
                                action: "Entfernen",
                              }}
                              onConfirm={() =>
                                removeQuotaMember(quota.id, member.oid).then(
                                  (next) => {
                                    onChanged(next);
                                    onMessage({
                                      kind: "status",
                                      text: `${member.name} ist entfernt.`,
                                    });
                                  },
                                  (problem: unknown) =>
                                    onMessage({
                                      kind: "alert",
                                      text: errorText(
                                        problem,
                                        "Die Person ließ sich nicht entfernen.",
                                      ),
                                    }),
                                )
                              }
                            >
                              Entfernen
                            </ConfirmButton>
                          </td>
                        )}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
          {canEdit && (
            <SelectionBar selection={selection} total={assigned} noun={["Person", "Personen"]}>
              {others.length > 0 && (
                <>
                  <label className="filter-field">
                    Verschieben nach
                    <select value={target} onChange={(event) => setTarget(event.target.value)}>
                      <option value="">bitte wählen</option>
                      {others.map((row) => (
                        <option key={row.id} value={row.id}>
                          {row.department_name} · {row.name}
                        </option>
                      ))}
                    </select>
                  </label>
                  <button
                    type="button"
                    className="button button-secondary"
                    disabled={target === "" || busy}
                    onClick={() =>
                      runBulk({
                        ids: selection.ids,
                        action: "verschieben",
                        target_quota_id: Number(target),
                      })
                    }
                  >
                    Vorschau und verschieben
                  </button>
                </>
              )}
              <button
                type="button"
                className="button button-secondary button-danger"
                disabled={busy}
                onClick={() => runBulk({ ids: selection.ids, action: "entfernen" })}
              >
                Entfernen
              </button>
            </SelectionBar>
          )}
        </section>
      </div>
      {confirmDialog}
    </DetailSheet>
  );
}

/** M365 › Lizenzverwaltung › Kontingente: feste Mengen je Abteilung mit zugeordneten Personen. */
export function QuotasPage() {
  const canEdit = useCanEditLicensing();
  const [departments, setDepartments] = useState<Department[] | null>(null);
  const [packages, setPackages] = useState<Package[]>([]);
  const [quotas, setQuotasState] = useState<Quota[] | null>(null);
  const [editing, setEditing] = useState<Quota | "neu" | null>(null);
  const [message, setMessage] = useState<FeedbackMessage | null>(null);
  const [failed, setFailed] = useState(false);
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState<QuotaFilter>("alle");
  const chosen = Number(useSearchParam("abteilung")) || null;
  const selected = Number(useSearchParam("auswahl")) || null;
  const groupsOpen = useClosedGroups("abteilung");

  useEffect(() => {
    Promise.all([fetchDepartments(), fetchPackages(), fetchQuotas()]).then(
      ([deptList, packs, rows]) => {
        setDepartments(deptList);
        setPackages(packs);
        setQuotasState(rows);
      },
      () => setFailed(true),
    );
  }, []);

  const reload = () =>
    fetchQuotas().then(setQuotasState, () =>
      setMessage({ kind: "alert", text: "Die Kontingente ließen sich nicht neu laden." }),
    );
  const exportAll = () => {
    exportQuotas(chosen ?? undefined).catch((problem: unknown) =>
      setMessage({
        kind: "alert",
        text: errorText(problem, "Der Excel-Export ist fehlgeschlagen."),
      }),
    );
  };
  const open = (id: number | null) => replaceParams({ auswahl: id === null ? "" : String(id) });

  const inDepartment = (quotas ?? []).filter(
    (quota) => chosen === null || quota.department_id === chosen,
  );
  const matches: Record<QuotaFilter, (quota: Quota) => boolean> = {
    alle: () => true,
    klaeren: (quota) => quota.issues > 0,
    ueberbucht: (quota) => quota.members.length > quota.amount,
    frei: (quota) => quota.members.length < quota.amount,
  };
  const needle = search.trim().toLocaleLowerCase("de");
  const shown = inDepartment.filter(
    (quota) =>
      matches[filter](quota) &&
      (needle === "" ||
        [
          quota.name,
          quota.department_name,
          quota.package_name ?? "",
          ...quota.members.flatMap((member) => [member.name, member.upn]),
        ].some((text) => text.toLocaleLowerCase("de").includes(needle))),
  );
  const sum = (value: (quota: Quota) => number) =>
    inDepartment.reduce((total, quota) => total + value(quota), 0);
  const count = (key: QuotaFilter) => inDepartment.filter(matches[key]).length;
  // Nach Abteilung gruppiert (der Server liefert sie nach Abteilung sortiert)
  const groups = groupedBy(shown, (quota) => String(quota.department_id));
  const withQuotas = (departments ?? []).filter((dept) => dept.quotas > 0);
  // Das Blatt bleibt offen, auch wenn der Eintrag nach einer Änderung nicht mehr zum Filter passt
  const current = (quotas ?? []).find((quota) => quota.id === selected) ?? null;
  const index = shown.findIndex((quota) => quota.id === selected);
  const step = (offset: number) => {
    const next = index < 0 ? undefined : shown[index + offset];
    return next ? () => open(next.id) : null;
  };
  const filtered = needle !== "" || filter !== "alle" || chosen !== null;

  return (
    <div className="page page-wide">
      <LicensingHead
        title={
          <>
            Kontingente <InfoTip term="lizenzen.kontingent" />
          </>
        }
        sub="Feste Mengen für Personen ohne eigene Stelle, zum Beispiel Aushilfen."
        actions={
          departments && departments.length > 0 ? (
            <>
              {canEdit && (
                <button
                  type="button"
                  className="button button-primary"
                  onClick={() => {
                    setMessage(null);
                    setEditing("neu");
                  }}
                >
                  Kontingent anlegen
                </button>
              )}
              {inDepartment.length > 0 && (
                <button type="button" className="button button-secondary" onClick={exportAll}>
                  Excel-Export
                </button>
              )}
            </>
          ) : undefined
        }
      />
      {failed && (
        <p role="alert" className="panel panel-empty">
          Die Kontingente konnten nicht geladen werden.
        </p>
      )}
      {!failed && !quotas && <Loading page />}
      <LicensingReadOnlyNote />
      {departments && departments.length === 0 && (
        <p className="panel panel-empty">
          Es gibt noch keine Abteilung. Abteilungen entstehen beim{" "}
          <Link to={LICENSING_IMPORT_PATH}>Abgleich mit der Personalliste</Link> oder im IT-Bestand
          unter Stammdaten.
        </p>
      )}
      {quotas && quotas.length === 0 && departments && departments.length > 0 && (
        <p className="panel panel-empty">Es gibt noch keine Kontingente.</p>
      )}
      {quotas && quotas.length > 0 && (
        <>
          <dl className="kpis">
            <div className="kpi">
              <dt>Vergeben</dt>
              <dd>
                <span className="kpi-number">
                  {sum((quota) => quota.members.length)} von {sum((quota) => quota.amount)}
                </span>
                <UsageBar
                  assigned={sum((quota) => quota.members.length)}
                  quantity={sum((quota) => quota.amount)}
                  warnFrom={OVERBOOKED_PERCENT}
                />
              </dd>
            </div>
            <div className="kpi">
              <dt>Frei</dt>
              <dd className="kpi-number">
                {sum((quota) => Math.max(0, quota.amount - quota.members.length))}
              </dd>
            </div>
            <div className="kpi">
              <dt>Überbucht</dt>
              <dd className="kpi-number">{count("ueberbucht")}</dd>
            </div>
            <div className="kpi">
              <dt>Zu klären</dt>
              <dd className="kpi-number">{sum((quota) => quota.issues)}</dd>
            </div>
          </dl>
          <FilterBar<QuotaFilter>
            search={{
              label: "Suchen",
              value: search,
              placeholder: "Kontingent, Abteilung oder Person",
              onChange: setSearch,
            }}
            status={{
              label: "Zeigen",
              value: filter,
              onChange: setFilter,
              options: [
                { value: "alle", label: "Alle", count: inDepartment.length },
                { value: "klaeren", label: "Zu klären", count: count("klaeren") },
                { value: "ueberbucht", label: "Überbucht", count: count("ueberbucht") },
                { value: "frei", label: "Mit freien Plätzen", count: count("frei") },
              ],
            }}
            more={
              withQuotas.length > 1 ? (
                <label className="filter-field">
                  Abteilung
                  <select
                    value={chosen ?? ""}
                    onChange={(event) => replaceParams({ abteilung: event.target.value })}
                  >
                    <option value="">alle</option>
                    {withQuotas.map((dept) => (
                      <option key={dept.id} value={dept.id}>
                        {dept.name}
                      </option>
                    ))}
                  </select>
                </label>
              ) : undefined
            }
            moreActive={chosen !== null ? 1 : 0}
            onReset={
              filtered
                ? () => {
                    setSearch("");
                    setFilter("alle");
                    replaceParams({ abteilung: "" });
                  }
                : undefined
            }
          />
          <p className="small" role="status">
            {filtered ? `${shown.length} von ${quotas.length}` : quotas.length}{" "}
            {quotas.length === 1 ? "Kontingent" : "Kontingente"}
          </p>
          {shown.length === 0 && (
            <p className="empty">Kein Kontingent passt zu Suche und Filter.</p>
          )}
        </>
      )}
      {shown.length > 0 && (
        <div
          className="table-wrap card-wrap table-sticky"
          role="region"
          aria-label="Liste der Kontingente"
          tabIndex={0}
        >
          <table className="table-cards" aria-label="Kontingente">
            <thead>
              <tr>
                <th scope="col">Kontingent</th>
                <th scope="col">Paket</th>
                <th scope="col">Vergeben</th>
                <th scope="col">Stand</th>
              </tr>
            </thead>
            {groups.map((group) => {
              const isOpen = groupsOpen.isOpen(group.key);
              return (
                <tbody key={group.key}>
                  <GroupHead
                    colSpan={4}
                    title={<DeptTag department={group.rows[0]?.department_ref} />}
                    meta={`${group.rows.length} ${group.rows.length === 1 ? "Kontingent" : "Kontingente"}`}
                    open={isOpen}
                    onToggle={() => groupsOpen.toggle(group.key)}
                  />
                  {(isOpen ? group.rows : []).map((quota) => (
                    <tr key={quota.id} {...rowLink({ onOpen: () => open(quota.id) })}>
                      <th scope="row">
                        <button
                          type="button"
                          className="button-link link-title row-title"
                          onClick={() => open(quota.id)}
                        >
                          {quota.name}
                        </button>
                      </th>
                      <td data-label="Paket">{quota.package_name ?? "kein Paket"}</td>
                      <td data-label="Vergeben">
                        <span className="lz-use">
                          {quota.members.length} von {quota.amount}
                          <UsageBar
                            assigned={quota.members.length}
                            quantity={quota.amount}
                            warnFrom={OVERBOOKED_PERCENT}
                          />
                        </span>
                      </td>
                      <td data-label="Stand">
                        <span className="badges">
                          <QuotaState quota={quota} />
                          <IssuesPill quota={quota} />
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              );
            })}
          </table>
        </div>
      )}
      {current && (
        <QuotaSheet
          key={`blatt-${current.id}`}
          quota={current}
          others={(quotas ?? []).filter((row) => row.id !== current.id)}
          paging={{
            position: index + 1,
            total: shown.length,
            onPrev: step(-1),
            onNext: step(1),
          }}
          onClose={() => open(null)}
          onChanged={(next) =>
            setQuotasState((rows) =>
              rows ? rows.map((row) => (row.id === next.id ? next : row)) : rows,
            )
          }
          onReload={reload}
          onEdit={() => setEditing(current)}
          onDeleted={() => {
            open(null);
            setQuotasState((rows) => (rows ? rows.filter((row) => row.id !== current.id) : rows));
            setMessage({ kind: "status", text: `${current.name} ist gelöscht.` });
          }}
          onMessage={setMessage}
        />
      )}
      {canEdit && editing !== null && departments && (
        <QuotaForm
          key={editing === "neu" ? "neu" : `maske-${editing.id}`}
          departments={departments}
          defaultDepartment={chosen}
          quota={editing === "neu" ? null : editing}
          packages={packages}
          onCancel={() => setEditing(null)}
          onSaved={(saved, created) => {
            setEditing(null);
            setMessage({
              kind: "status",
              text: created
                ? `Das Kontingent ${saved.name} ist angelegt.`
                : `${saved.name} ist gespeichert.`,
            });
            void reload();
          }}
        />
      )}
      <Feedback message={message} onClose={() => setMessage(null)} />
    </div>
  );
}
