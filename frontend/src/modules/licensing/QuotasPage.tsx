import { useEffect, useState, type FormEvent } from "react";
import { PersonName } from "../../components/PersonName";
import { errorText } from "../../api";
import { BULK_TYPE_LIMIT, BulkSummary, SelectionBar, useSelection } from "../../components/Bulk";
import { ConfirmButton, useConfirm } from "../../components/ConfirmDialog";
import { Feedback, type FeedbackMessage } from "../../components/Feedback";
import {
  ErrorSummary,
  Field,
  problemFor,
  RequiredNote,
  type Problem,
} from "../../components/Field";
import { InfoTip } from "../../components/InfoTip";
import { Link } from "../../components/Link";
import { LICENSING_IMPORT_PATH } from "../../navigation";
import { replaceParams } from "../monitoring/fortigate/params";
import { useSearchParam } from "../../router";
import type { Person } from "../inventory/api";
import { PersonPicker } from "../inventory/PersonPicker";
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
      (saved) => onSaved(saved, quota === null),
      (problem: unknown) => {
        setBusy(false);
        setError(errorText(problem, "Das Kontingent konnte nicht gespeichert werden."));
      },
    );
  };

  return (
    <section className="panel" aria-labelledby="lz-kontingent-formular">
      <div className="panel-head">
        <h2 id="lz-kontingent-formular">
          {quota ? `${quota.name} bearbeiten` : "Kontingent anlegen"}
        </h2>
      </div>
      <form className="detail-body settings-form" onSubmit={submit} noValidate>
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
        {error && (
          <p role="alert" className="hint-box hint-bad">
            {error}
          </p>
        )}
        <div className="actions">
          <button type="submit" className="button button-primary" disabled={busy}>
            {quota ? "Änderungen speichern" : "Kontingent speichern"}
          </button>
          <button type="button" className="button button-secondary" onClick={onCancel}>
            Abbrechen
          </button>
        </div>
      </form>
    </section>
  );
}

function memberState(member: QuotaMember): { className: string; text: string } {
  if (member.removed_on) {
    return {
      className: "pill pill-bad",
      text: `Konto gelöscht, entfällt am ${formatDate(member.removed_on)}`,
    };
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

function QuotaCard({
  quota,
  others,
  onChanged,
  onReload,
  onEdit,
  onDeleted,
  onMessage,
}: {
  quota: Quota;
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
  const over = assigned > quota.amount;
  const memberIds = quota.members.map((member) => member.id);
  const selection = useSelection(memberIds, memberIds);
  const people = (count: number) => `${count} ${count === 1 ? "Person" : "Personen"}`;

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
    <section className="panel" aria-labelledby={`lz-kontingent-${quota.id}`}>
      <div className="panel-head">
        <h2 id={`lz-kontingent-${quota.id}`}>{quota.name}</h2>
        <span className={over ? "pill pill-bad" : "pill pill-neutral"}>
          {assigned} von {quota.amount}
          {over ? " – überbucht" : ""}
        </span>
      </div>
      <div className="detail-body">
        <p className="small">
          Paket: {quota.package_name ?? "kein Paket"}
          {quota.note ? ` · ${quota.note}` : ""}
        </p>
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
                            onChange={(event) => selection.toggle(member.id, event.target.checked)}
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
        {canEdit && (
          <>
            <PlacesHint person={person} quotaId={quota.id} />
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
            <div className="actions">
              <button type="button" className="button button-secondary" onClick={onEdit}>
                Kontingent bearbeiten
              </button>
              <ConfirmButton
                className="button button-secondary"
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
            </div>
          </>
        )}
      </div>
      {confirmDialog}
    </section>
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
  const chosen = Number(useSearchParam("abteilung")) || null;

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

  const setQuotas = (change: (rows: Quota[]) => Quota[]) =>
    setQuotasState((current) => (current ? change(current) : current));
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
  const replace = (next: Quota) =>
    setQuotas((rows) => rows.map((row) => (row.id === next.id ? next : row)));
  const shown = (quotas ?? []).filter((quota) => chosen === null || quota.department_id === chosen);
  const total = shown.reduce((sum, quota) => sum + quota.amount, 0);
  const assigned = shown.reduce((sum, quota) => sum + quota.members.length, 0);
  // Nach Abteilung gruppiert (der Server liefert sie nach Abteilung sortiert)
  const groups: { id: number; name: string; rows: Quota[] }[] = [];
  for (const quota of shown) {
    const last = groups[groups.length - 1];
    if (last && last.id === quota.department_id) {
      last.rows.push(quota);
    } else {
      groups.push({ id: quota.department_id, name: quota.department_name, rows: [quota] });
    }
  }
  const withQuotas = (departments ?? []).filter((dept) => dept.quotas > 0);

  return (
    <div className="page page-wide">
      <LicensingHead
        title="Kontingente"
        sub="Feste Mengen eines Pakets für eine Abteilung, zum Beispiel für Aushilfen ohne eigene Stelle. Du ordnest die Personen aus Entra zu; die Werkbank prüft, ob sie in der Gruppe des Pakets sind."
      />
      {failed && (
        <p role="alert" className="panel panel-empty">
          Die Kontingente konnten nicht geladen werden.
        </p>
      )}
      {!failed && !quotas && <p role="status">Wird geladen …</p>}
      <LicensingReadOnlyNote />
      {departments && departments.length === 0 && (
        <p className="panel panel-empty">
          Es gibt noch keine Abteilung. Abteilungen entstehen beim{" "}
          <Link to={LICENSING_IMPORT_PATH}>Abgleich mit der Personalliste</Link> oder im IT-Bestand
          unter Stammdaten.
        </p>
      )}
      {quotas && departments && departments.length > 0 && (
        <div className="budget-toolbar">
          {withQuotas.length > 1 && (
            <label className="filter-field">
              Abteilung
              <select
                value={chosen ?? ""}
                onChange={(event) => {
                  setEditing(null);
                  replaceParams({ abteilung: event.target.value });
                }}
              >
                <option value="">alle</option>
                {withQuotas.map((dept) => (
                  <option key={dept.id} value={dept.id}>
                    {dept.name}
                  </option>
                ))}
              </select>
            </label>
          )}
          {canEdit && (
            <button
              type="button"
              className="button button-primary"
              aria-expanded={editing !== null}
              onClick={() => {
                setMessage(null);
                setEditing("neu");
              }}
            >
              Kontingent anlegen
            </button>
          )}
          {shown.length > 0 && (
            <button type="button" className="button button-secondary" onClick={exportAll}>
              Excel-Export
            </button>
          )}
        </div>
      )}
      {shown.length > 0 && (
        <p className="small" role="status">
          {shown.length} {shown.length === 1 ? "Kontingent" : "Kontingente"} · {assigned} von{" "}
          {total} Plätzen vergeben
        </p>
      )}
      {canEdit && editing !== null && departments && (
        <QuotaForm
          key={editing === "neu" ? "neu" : editing.id}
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
      {quotas && shown.length === 0 && editing === null && (
        <p className="panel panel-empty">Es gibt noch keine Kontingente.</p>
      )}
      {groups.map((group) => (
        <section key={group.id} aria-labelledby={`lz-kontingente-${group.id}`}>
          <h2 id={`lz-kontingente-${group.id}`}>{group.name}</h2>
          {group.rows.map((quota) => (
            <QuotaCard
              key={quota.id}
              quota={quota}
              others={(quotas ?? []).filter((row) => row.id !== quota.id)}
              onChanged={replace}
              onReload={reload}
              onEdit={() => setEditing(quota)}
              onDeleted={() => {
                setQuotas((rows) => rows.filter((row) => row.id !== quota.id));
                setMessage({ kind: "status", text: `${quota.name} ist gelöscht.` });
              }}
              onMessage={setMessage}
            />
          ))}
        </section>
      ))}
      <Feedback message={message} onClose={() => setMessage(null)} />
    </div>
  );
}
