import { useCallback, useEffect, useState, type FormEvent } from "react";
import { errorText, formatDateTime } from "../../api";
import { ComboField, type ComboItem } from "../../components/ComboField";
import { ConfirmButton } from "../../components/ConfirmDialog";
import { Feedback, type FeedbackMessage } from "../../components/Feedback";
import {
  ErrorSummary,
  Field,
  problemFor,
  RequiredNote,
  Segmented,
  type Problem,
} from "../../components/Field";
import { InfoTip } from "../../components/InfoTip";
import {
  createOrg,
  createPackage,
  deleteOrg,
  deletePackage,
  fetchOrgs,
  fetchPackages,
  refreshPackages,
  searchGroups,
  updateOrg,
  updatePackage,
  PACKAGE_KIND_LABELS,
  type GroupHit,
  type Org,
  type OrgMode,
  type Package,
  type PackageKind,
} from "./api";
import { LicensingHead, LicensingReadOnlyNote, ServiceList, useCanEditLicensing } from "./shared";

interface GroupItem extends ComboItem {
  group: GroupHit;
}

function groupItem(group: GroupHit): GroupItem {
  return {
    id: group.oid,
    label: group.name,
    detail: [
      group.sku_names.length ? group.sku_names.join(", ") : "vergibt keine Lizenz",
      group.used ? "schon ein Paket" : "",
    ]
      .filter(Boolean)
      .join(" · "),
    group,
  };
}

function PackageForm({
  pack,
  onSaved,
  onCancel,
}: {
  /** null: neues Paket */
  pack: Package | null;
  onSaved: (saved: Package, created: boolean) => void;
  onCancel: () => void;
}) {
  const [group, setGroup] = useState<GroupItem | null>(null);
  const [name, setName] = useState(pack?.name ?? "");
  const [note, setNote] = useState(pack?.note ?? "");
  const [kind, setKind] = useState<PackageKind>(pack?.kind ?? "basis");
  const [problems, setProblems] = useState<Problem[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const search = useCallback(
    (query: string) =>
      searchGroups(query.trim()).then((hits) => ({
        items: hits.map(groupItem),
        total: hits.length,
      })),
    [],
  );

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const found: Problem[] = [];
    if (!pack && !group) {
      found.push({ id: "lz-gruppe", label: "Lizenzgruppe", text: "Wähl die Gruppe aus Entra." });
    }
    if (!name.trim()) {
      found.push({ id: "lz-paketname", label: "Name", text: "Gib dem Paket einen Namen." });
    }
    setProblems(found);
    if (found.length) {
      return;
    }
    const body = { name: name.trim(), note: note.trim(), kind, sort: pack?.sort ?? 0 };
    setBusy(true);
    setError(null);
    (pack
      ? updatePackage(pack.id, body)
      : createPackage({ ...body, group_oid: group?.group.oid ?? "" })
    ).then(
      (saved) => onSaved(saved, pack === null),
      (problem: unknown) => {
        setBusy(false);
        setError(errorText(problem, "Das Paket konnte nicht gespeichert werden."));
      },
    );
  };

  return (
    <section className="panel" aria-labelledby="lz-paket-formular">
      <div className="panel-head">
        <h2 id="lz-paket-formular">{pack ? `${pack.name} bearbeiten` : "Paket anlegen"}</h2>
      </div>
      <form className="detail-body settings-form" onSubmit={submit} noValidate>
        <RequiredNote />
        <ErrorSummary problems={problems} />
        <div className="form-grid">
          {pack ? (
            <p className="field field-wide">
              <span className="field-label">Lizenzgruppe</span>
              {pack.group_name}
            </p>
          ) : (
            <ComboField<GroupItem>
              label="Lizenzgruppe in Entra"
              id="lz-gruppe"
              required
              minLength={2}
              placeholder="Name der Gruppe"
              hint="Gruppen, die eine Lizenz vergeben, stehen oben."
              error={problemFor(problems, "lz-gruppe")}
              search={search}
              nothingFound={(query) => `Keine Gruppe in Entra gefunden für „${query}“.`}
              value={group}
              onChange={(item) => {
                setGroup(item);
                if (item && !name.trim()) {
                  setName(item.group.name);
                }
              }}
            />
          )}
          <Field
            label="Name"
            id="lz-paketname"
            required
            hint="Kurz, z. B. „E3 eingeschränkt“."
            error={problemFor(problems, "lz-paketname")}
          >
            {(control) => (
              <input
                {...control}
                type="text"
                value={name}
                maxLength={80}
                onChange={(event) => setName(event.target.value)}
              />
            )}
          </Field>
          <Segmented<PackageKind>
            label="Art"
            info={<InfoTip term="lizenzen.paket-art" />}
            wide
            value={kind}
            options={[
              { value: "basis", label: "Basispaket, z. B. E3 oder F3" },
              { value: "zusatz", label: "Zusatzpaket, z. B. Entra ID P2" },
            ]}
            onChange={setKind}
            hint="Eine Stelle plant höchstens ein Basispaket und beliebig viele Zusatzpakete."
          />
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
        {group?.group.used && (
          <p className="hint-box hint-bad">Diese Gruppe ist schon ein Paket.</p>
        )}
        {error && (
          <p role="alert" className="hint-box hint-bad">
            {error}
          </p>
        )}
        <div className="actions">
          <button type="submit" className="button button-primary" disabled={busy}>
            {pack ? "Änderungen speichern" : "Paket speichern"}
          </button>
          <button type="button" className="button button-secondary" onClick={onCancel}>
            Abbrechen
          </button>
        </div>
      </form>
    </section>
  );
}

const MODE_LABELS: Record<OrgMode, string> = {
  stellen: "Stellen",
  kontingente: "Kontingente",
};

function OrgForm({
  org,
  onSaved,
  onCancel,
}: {
  org: Org | null;
  onSaved: (orgs: Org[], name: string) => void;
  onCancel: () => void;
}) {
  const [name, setName] = useState(org?.name ?? "");
  const [mode, setMode] = useState<OrgMode>(org?.mode ?? "stellen");
  const [problems, setProblems] = useState<Problem[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const submit = (event: FormEvent) => {
    event.preventDefault();
    const found: Problem[] = name.trim()
      ? []
      : [{ id: "lz-orgname", label: "Name", text: "Gib der Organisation einen Namen." }];
    setProblems(found);
    if (found.length) {
      return;
    }
    const body = { name: name.trim(), mode, sort: org?.sort ?? 0 };
    setBusy(true);
    setError(null);
    (org ? updateOrg(org.id, body) : createOrg(body)).then(
      (orgs) => onSaved(orgs, body.name),
      (problem: unknown) => {
        setBusy(false);
        setError(errorText(problem, "Die Organisation konnte nicht gespeichert werden."));
      },
    );
  };
  return (
    <form className="detail-body settings-form" onSubmit={submit} noValidate>
      <h3>{org ? `${org.name} bearbeiten` : "Organisation anlegen"}</h3>
      <RequiredNote />
      <ErrorSummary problems={problems} />
      <div className="form-grid">
        <Field label="Name" id="lz-orgname" required error={problemFor(problems, "lz-orgname")}>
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
        <Field label="Zählweise" info={<InfoTip term="lizenzen.zaehlweise" />}>
          {(control) => (
            <select
              {...control}
              value={mode}
              onChange={(event) => setMode(event.target.value as OrgMode)}
            >
              <option value="stellen">Stellen (jede Stelle einzeln)</option>
              <option value="kontingente">Kontingente (feste Mengen je Bereich)</option>
            </select>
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
          {org ? "Änderungen speichern" : "Organisation speichern"}
        </button>
        <button type="button" className="button button-secondary" onClick={onCancel}>
          Abbrechen
        </button>
      </div>
    </form>
  );
}

/** M365 › Lizenzverwaltung › Pakete: Lizenzgruppen aus Entra und Organisationen. */
export function PackagesPage() {
  const canEdit = useCanEditLicensing();
  const [packages, setPackages] = useState<Package[] | null>(null);
  const [orgs, setOrgs] = useState<Org[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [editing, setEditing] = useState<Package | "neu" | null>(null);
  const [orgEditing, setOrgEditing] = useState<Org | "neu" | null>(null);
  const [message, setMessage] = useState<FeedbackMessage | null>(null);
  const [refreshing, setRefreshing] = useState(false);

  useEffect(() => {
    let active = true;
    Promise.all([fetchPackages(), fetchOrgs()])
      .then(([packs, orgList]) => {
        if (active) {
          setPackages(packs);
          setOrgs(orgList);
        }
      })
      .catch(() => active && setFailed(true));
    return () => {
      active = false;
    };
  }, []);

  const refresh = () => {
    setRefreshing(true);
    refreshPackages()
      .then((packs) => {
        setPackages(packs);
        setMessage({ kind: "status", text: "Die Pakete sind neu aus Entra gelesen." });
      })
      .catch((problem: unknown) =>
        setMessage({
          kind: "alert",
          text: errorText(problem, "Die Pakete konnten nicht gelesen werden."),
        }),
      )
      .finally(() => setRefreshing(false));
  };

  return (
    <div className="page page-wide">
      <LicensingHead
        title="Pakete"
        sub="Ein Paket ist eine Lizenzgruppe in Entra mit ihrer Lizenz und den eingeschalteten Diensten. Die Werkbank liest nur und ändert nichts in Entra."
        actions={
          canEdit && packages && packages.length > 0 ? (
            <button
              type="button"
              className="button button-secondary"
              disabled={refreshing}
              onClick={refresh}
            >
              {refreshing ? "Wird gelesen …" : "Aus Entra neu lesen"}
            </button>
          ) : undefined
        }
      />
      {failed && (
        <p role="alert" className="panel panel-empty">
          Die Pakete konnten nicht geladen werden.
        </p>
      )}
      {!failed && !packages && <p role="status">Wird geladen …</p>}
      <LicensingReadOnlyNote />
      {packages && canEdit && (
        <div className="budget-toolbar">
          <button
            type="button"
            className="button button-primary"
            aria-expanded={editing !== null}
            onClick={() => {
              setMessage(null);
              setEditing("neu");
            }}
          >
            Paket anlegen
          </button>
        </div>
      )}
      {editing !== null && (
        <PackageForm
          key={editing === "neu" ? "neu" : editing.id}
          pack={editing === "neu" ? null : editing}
          onCancel={() => setEditing(null)}
          onSaved={(saved, created) => {
            setPackages((current) =>
              [...(current ?? []).filter((entry) => entry.id !== saved.id), saved].sort(
                (left, right) => left.sort - right.sort || left.name.localeCompare(right.name),
              ),
            );
            setEditing(null);
            setMessage({
              kind: "status",
              text: created
                ? `Das Paket ${saved.name} ist angelegt.`
                : `${saved.name} ist gespeichert.`,
            });
          }}
        />
      )}
      {packages && packages.length === 0 && (
        <p className="panel panel-empty">
          Es gibt noch kein Paket. Leg für jede Lizenzgruppe in Entra ein Paket an.
        </p>
      )}
      {packages && packages.length > 0 && (
        <div
          className="table-wrap table-sticky card-wrap"
          tabIndex={0}
          role="region"
          aria-label="Pakete"
        >
          <table className="table-cards">
            <caption className="visually-hidden">Lizenzpakete</caption>
            <thead>
              <tr>
                <th scope="col">
                  Paket <InfoTip term="lizenzen.paket" />
                </th>
                <th scope="col">Lizenz</th>
                <th scope="col">
                  Dienste <InfoTip term="lizenzen.dienste" />
                </th>
                <th scope="col" className="number">
                  In der Gruppe
                </th>
                <th scope="col" className="number">
                  Geplant
                </th>
                {canEdit && <th scope="col">Aktion</th>}
              </tr>
            </thead>
            <tbody>
              {packages.map((pack) => (
                <tr key={pack.id}>
                  <th scope="row">
                    {pack.name}
                    <span className="small tenant-part">
                      <span
                        className={pack.kind === "basis" ? "pill pill-neutral" : "pill pill-ok"}
                      >
                        {PACKAGE_KIND_LABELS[pack.kind]}
                      </span>
                    </span>
                    <span className="small budget-muted tenant-part">{pack.group_name}</span>
                    {pack.note && <span className="small tenant-part">{pack.note}</span>}
                    {pack.fetch_error && (
                      <span className="small tenant-part">
                        <span className="pill pill-bad">Hinweis</span> {pack.fetch_error}
                      </span>
                    )}
                  </th>
                  <td data-label="Lizenz">{pack.sku_name || "–"}</td>
                  <td data-label="Dienste">
                    <ServiceList services={pack.services} />
                  </td>
                  <td data-label="In der Gruppe" className="number">
                    {pack.members ?? "–"}
                    {pack.fetched_at && (
                      <span className="small budget-muted tenant-part">
                        Stand {formatDateTime(pack.fetched_at)}
                      </span>
                    )}
                  </td>
                  <td data-label="Geplant" className="number">
                    {pack.planned}
                  </td>
                  {canEdit && (
                    <td>
                      <span className="budget-row-actions">
                        <button
                          type="button"
                          className="button button-secondary"
                          aria-label={`${pack.name} bearbeiten`}
                          onClick={() => {
                            setMessage(null);
                            setEditing(pack);
                          }}
                        >
                          Bearbeiten
                        </button>
                        <ConfirmButton
                          className="button button-secondary"
                          aria-label={`${pack.name} löschen`}
                          confirm={{
                            title: `Paket ${pack.name} löschen?`,
                            text:
                              pack.planned > 0
                                ? `${pack.planned} ${pack.planned === 1 ? "Stelle plant" : "Stellen planen"} dieses Paket und planen danach keine Lizenz mehr. Die Gruppe in Entra bleibt unverändert.`
                                : "Die Gruppe in Entra bleibt unverändert.",
                            action: "Löschen",
                            danger: true,
                          }}
                          onConfirm={() =>
                            deletePackage(pack.id).then(() => {
                              setPackages((current) =>
                                (current ?? []).filter((entry) => entry.id !== pack.id),
                              );
                              setEditing(null);
                              setMessage({ kind: "status", text: `${pack.name} ist gelöscht.` });
                            })
                          }
                        >
                          Löschen
                        </ConfirmButton>
                      </span>
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {orgs && (
        <section className="panel" aria-labelledby="lz-orgs">
          <div className="panel-head">
            <h2 id="lz-orgs">Organisationen</h2>
            {canEdit && (
              <button
                type="button"
                className="button button-secondary"
                aria-expanded={orgEditing !== null}
                onClick={() => {
                  setMessage(null);
                  setOrgEditing("neu");
                }}
              >
                Organisation anlegen
              </button>
            )}
          </div>
          {orgEditing !== null && (
            <OrgForm
              key={orgEditing === "neu" ? "neu" : orgEditing.id}
              org={orgEditing === "neu" ? null : orgEditing}
              onCancel={() => setOrgEditing(null)}
              onSaved={(next, name) => {
                setOrgs(next);
                setOrgEditing(null);
                setMessage({ kind: "status", text: `${name} ist gespeichert.` });
              }}
            />
          )}
          {orgs.length === 0 ? (
            <p className="detail-body">
              Es gibt noch keine Organisation. Stellen gehören immer zu einer Organisation.
            </p>
          ) : (
            <div
              className="table-wrap card-wrap"
              tabIndex={0}
              role="region"
              aria-label="Organisationen"
            >
              <table className="table-cards">
                <caption className="visually-hidden">Organisationen der Lizenzverwaltung</caption>
                <thead>
                  <tr>
                    <th scope="col">Organisation</th>
                    <th scope="col">Zählweise</th>
                    <th scope="col" className="number">
                      Stellen
                    </th>
                    {canEdit && <th scope="col">Aktion</th>}
                  </tr>
                </thead>
                <tbody>
                  {orgs.map((org) => (
                    <tr key={org.id}>
                      <th scope="row">{org.name}</th>
                      <td data-label="Zählweise">{MODE_LABELS[org.mode]}</td>
                      <td data-label="Stellen" className="number">
                        {org.positions}
                      </td>
                      {canEdit && (
                        <td>
                          <span className="budget-row-actions">
                            <button
                              type="button"
                              className="button button-secondary"
                              aria-label={`${org.name} bearbeiten`}
                              onClick={() => {
                                setMessage(null);
                                setOrgEditing(org);
                              }}
                            >
                              Bearbeiten
                            </button>
                            {org.positions === 0 && (
                              <ConfirmButton
                                className="button button-secondary"
                                aria-label={`${org.name} löschen`}
                                confirm={{
                                  title: `Organisation ${org.name} löschen?`,
                                  text: "Sie hat keine Stellen mehr.",
                                  action: "Löschen",
                                  danger: true,
                                }}
                                onConfirm={() =>
                                  deleteOrg(org.id).then(() => {
                                    setOrgs((current) =>
                                      (current ?? []).filter((entry) => entry.id !== org.id),
                                    );
                                    setMessage({
                                      kind: "status",
                                      text: `${org.name} ist gelöscht.`,
                                    });
                                  })
                                }
                              >
                                Löschen
                              </ConfirmButton>
                            )}
                          </span>
                        </td>
                      )}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}
      <Feedback message={message} onClose={() => setMessage(null)} />
    </div>
  );
}
