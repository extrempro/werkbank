import { useEffect, useState, type FormEvent } from "react";
import { errorText } from "../../api";
import { ConfirmButton } from "../../components/ConfirmDialog";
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
import { LICENSING_PACKAGES_PATH } from "../../navigation";
import { replaceParams } from "../monitoring/fortigate/params";
import { useSearchParam } from "../../router";
import type { Person } from "../inventory/api";
import { PersonPicker } from "../inventory/PersonPicker";
import {
  addQuotaMember,
  createQuota,
  deleteQuota,
  fetchOrgs,
  fetchPackages,
  fetchQuotas,
  removeQuotaMember,
  searchLicensePeople,
  updateQuota,
  type Org,
  type Package,
  type Quota,
  type QuotaMember,
} from "./api";
import { LicensingHead, LicensingReadOnlyNote, useCanEditLicensing } from "./shared";

function QuotaForm({
  orgId,
  quota,
  packages,
  onSaved,
  onCancel,
}: {
  orgId: number;
  quota: Quota | null;
  packages: readonly Package[];
  onSaved: (saved: Quota, created: boolean) => void;
  onCancel: () => void;
}) {
  const [name, setName] = useState(quota?.name ?? "");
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
    const body = {
      org_id: orgId,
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
            label="Bereich"
            id="lz-kontingent-name"
            required
            hint="z. B. eine Abteilung oder ein Standort"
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
  onChanged,
  onEdit,
  onDeleted,
  onMessage,
}: {
  quota: Quota;
  onChanged: (next: Quota) => void;
  onEdit: () => void;
  onDeleted: () => void;
  onMessage: (message: FeedbackMessage) => void;
}) {
  const canEdit = useCanEditLicensing();
  const [person, setPerson] = useState<Person | null>(null);
  const [busy, setBusy] = useState(false);
  const assigned = quota.members.length;
  const over = assigned > quota.amount;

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
        {quota.members.length === 0 ? (
          <p className="small">Noch niemand zugeordnet.</p>
        ) : (
          <div
            className="table-wrap card-wrap"
            tabIndex={0}
            role="region"
            aria-label={`Personen in ${quota.name}`}
          >
            <table className="table-cards">
              <caption className="visually-hidden">Personen im Kontingent {quota.name}</caption>
              <thead>
                <tr>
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
                      <th scope="row">
                        {member.name || member.upn}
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
          <>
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
    </section>
  );
}

/** M365 › Lizenzverwaltung › Kontingente: feste Mengen je Bereich mit zugeordneten Personen. */
export function QuotasPage() {
  const canEdit = useCanEditLicensing();
  const [orgs, setOrgs] = useState<Org[] | null>(null);
  const [packages, setPackages] = useState<Package[]>([]);
  const [loaded, setLoaded] = useState<{ orgId: number; rows: Quota[] } | null>(null);
  const [editing, setEditing] = useState<Quota | "neu" | null>(null);
  const [message, setMessage] = useState<FeedbackMessage | null>(null);
  const [failed, setFailed] = useState(false);
  const chosen = useSearchParam("organisation");

  useEffect(() => {
    Promise.all([fetchOrgs(), fetchPackages()]).then(
      ([orgList, packs]) => {
        setOrgs(orgList.filter((org) => org.mode === "kontingente"));
        setPackages(packs);
      },
      () => setFailed(true),
    );
  }, []);

  const orgId = Number(chosen) || orgs?.[0]?.id || null;

  useEffect(() => {
    if (orgId === null) {
      return;
    }
    let active = true;
    fetchQuotas(orgId).then(
      (rows) => active && setLoaded({ orgId, rows }),
      () => active && setFailed(true),
    );
    return () => {
      active = false;
    };
  }, [orgId]);

  // Kontingente der gewählten Organisation; beim Wechsel bis zum Laden keine
  const quotas = loaded && loaded.orgId === orgId ? loaded.rows : null;
  const setQuotas = (change: (rows: Quota[]) => Quota[]) =>
    setLoaded((current) => (current ? { ...current, rows: change(current.rows) } : current));

  const replace = (next: Quota) =>
    setQuotas((rows) => rows.map((row) => (row.id === next.id ? next : row)));
  const total = (quotas ?? []).reduce((sum, quota) => sum + quota.amount, 0);
  const assigned = (quotas ?? []).reduce((sum, quota) => sum + quota.members.length, 0);

  return (
    <div className="page page-wide">
      <LicensingHead
        title="Kontingente"
        sub="Für Organisationen, die feste Mengen je Bereich bekommen. Du ordnest die Personen aus Entra zu; die Werkbank prüft, ob sie in der Gruppe des Pakets sind."
      />
      {failed && (
        <p role="alert" className="panel panel-empty">
          Die Kontingente konnten nicht geladen werden.
        </p>
      )}
      {!failed && !orgs && <p role="status">Wird geladen …</p>}
      <LicensingReadOnlyNote />
      {orgs && orgs.length === 0 && (
        <p className="panel panel-empty">
          Es gibt noch keine Organisation mit der Zählweise „Kontingente“. Leg sie unter{" "}
          <Link to={LICENSING_PACKAGES_PATH}>Pakete</Link> an oder stell eine bestehende um.
        </p>
      )}
      {orgs && orgs.length > 0 && orgId !== null && (
        <div className="budget-toolbar">
          {orgs.length > 1 && (
            <label className="filter-field">
              Organisation
              <select
                value={orgId}
                onChange={(event) => {
                  setEditing(null);
                  replaceParams({ organisation: event.target.value });
                }}
              >
                {orgs.map((org) => (
                  <option key={org.id} value={org.id}>
                    {org.name}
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
        </div>
      )}
      {quotas && quotas.length > 0 && (
        <p className="small" role="status">
          {quotas.length} {quotas.length === 1 ? "Kontingent" : "Kontingente"} · {assigned} von{" "}
          {total} Plätzen vergeben
        </p>
      )}
      {canEdit && editing !== null && orgId !== null && (
        <QuotaForm
          key={editing === "neu" ? "neu" : editing.id}
          orgId={orgId}
          quota={editing === "neu" ? null : editing}
          packages={packages}
          onCancel={() => setEditing(null)}
          onSaved={(saved, created) => {
            setQuotas((rows) =>
              created ? [...rows, saved] : rows.map((row) => (row.id === saved.id ? saved : row)),
            );
            setEditing(null);
            setMessage({
              kind: "status",
              text: created
                ? `Das Kontingent ${saved.name} ist angelegt.`
                : `${saved.name} ist gespeichert.`,
            });
          }}
        />
      )}
      {quotas && quotas.length === 0 && orgs && orgs.length > 0 && editing === null && (
        <p className="panel panel-empty">Diese Organisation hat noch keine Kontingente.</p>
      )}
      {(quotas ?? []).map((quota) => (
        <QuotaCard
          key={quota.id}
          quota={quota}
          onChanged={replace}
          onEdit={() => setEditing(quota)}
          onDeleted={() => {
            setQuotas((rows) => rows.filter((row) => row.id !== quota.id));
            setMessage({ kind: "status", text: `${quota.name} ist gelöscht.` });
          }}
          onMessage={setMessage}
        />
      ))}
      <Feedback message={message} onClose={() => setMessage(null)} />
    </div>
  );
}
