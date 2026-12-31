import { useEffect, useState } from "react";
import { errorText, formatDateTime } from "../../api";
import { ComboField, type ComboItem } from "../../components/ComboField";
import { useConfirm } from "../../components/ConfirmDialog";
import { Feedback, type FeedbackMessage } from "../../components/Feedback";
import { ErrorSummary, Field, RequiredNote } from "../../components/Field";
import { Icon } from "../../components/Icon";
import { IconButton } from "../../components/IconButton";
import { InfoTip } from "../../components/InfoTip";
import { Loading } from "../../components/Loading";
import { NameList } from "../../components/NameList";
import { rowLink } from "../../components/rowLink";
import type { HelpKey } from "../../help/terms";

/* Pflege von Bereichen im IT-Monitoring (spec.md 8b): Zabbix (Hostgruppen) und NetBird (Gruppen)
   teilen dieselbe Seite; was sich unterscheidet, steht in der AreaAdminConfig. Nur für
   Personen mit der Stufe „Verwalten“ der jeweiligen Quelle. */

export interface AdminGrant {
  kind: "person" | "profil";
  user_id: string | null;
  oid: string | null;
  profile_id: number | null;
  name: string;
  role: string;
  role_label: string;
  others: boolean;
}

export interface AdminArea {
  id: number;
  name: string;
  all_groups: boolean;
  /** Direkt gewählte Gruppen */
  groups: { id: string; name: string }[];
  /** Präfixe der Gruppennamen und die Gruppen, die sie heute treffen */
  prefixes: string[];
  prefix_groups: { id: string; name: string }[];
  /** Nur NetBird: Präfixe der Policy-Namen und die Policies, die sie heute treffen */
  policy_prefixes?: string[];
  prefix_policies?: { id: string; name: string }[];
  /** Hosts bzw. Peers im Bereich */
  count: number;
  shared: number;
  notify?: boolean;
  min_severity?: number;
  grants: AdminGrant[];
  updated_at: string;
}

export interface AdminGroup {
  id: string;
  name: string;
  count: number;
  areas: number[];
}

export interface AdminAreas {
  areas: AdminArea[];
  groups: AdminGroup[];
  unassigned: AdminGroup[];
  /** Nur NetBird: Policies für die Vorschau der Policy-Präfixe */
  policies?: { id: string; name: string }[];
  people: { id: string; oid: string; name: string }[];
  profiles: { id: number; name: string }[];
}

export interface AdminAreaInput {
  name: string;
  all_groups: boolean;
  groups: { id: string }[];
  prefixes: string[];
  policy_prefixes?: string[];
  notify?: boolean;
  min_severity?: number;
  grants: {
    user_id?: string | null;
    profile_id?: number | null;
    role: string;
    others: boolean;
  }[];
}

export interface AreaAdminConfig {
  /** Präfix für Kennungen der Felder, z. B. „zbx-area“ */
  idPrefix: string;
  moduleLabel: string;
  sub: string;
  term: HelpKey;
  /** Info-Symbol am Feld „Präfix hinzufügen“ */
  prefixTerm: HelpKey;
  /** Nur NetBird: Präfixe für Policies (Name der Policy) mit Info-Symbol und Hinweis */
  policies?: { term: HelpKey; note: string };
  group: { one: string; many: string; all: string };
  object: { one: string; many: string };
  /** Rechte einer Freigabe; der erste Eintrag ist die Vorgabe */
  roles: { value: string; label: string }[];
  rolesHelp: string;
  grantHint: string;
  /** Text, solange es keinen Bereich gibt */
  emptyText: string;
  deleteText: string;
  lastDeleteText: string;
  /** Zusatz unter den Gruppen, z. B. dass sie auch überwacht werden (NetBird) */
  groupsNote?: string;
  /** Benachrichtigung je Bereich mit Schweregrad (nur Zabbix) */
  severities?: readonly { value: number; label: string }[];
  load: () => Promise<AdminAreas>;
  create: (body: AdminAreaInput) => Promise<AdminAreas>;
  update: (id: number, body: AdminAreaInput) => Promise<AdminAreas>;
  remove: (id: number) => Promise<AdminAreas>;
}

interface GrantDraft {
  key: string;
  kind: "person" | "profil";
  user_id: string | null;
  profile_id: number | null;
  name: string;
  role: string;
  others: boolean;
}

interface Draft {
  name: string;
  all_groups: boolean;
  groups: { id: string; name: string }[];
  prefixes: string[];
  policy_prefixes: string[];
  notify: boolean;
  min_severity: number;
  grants: GrantDraft[];
}

export const PREFIX_MAX = 20;

/** Gruppen, deren Name mit einem der Präfixe beginnt (ohne Groß-/Kleinschreibung, wie der Server). */
export function prefixMatches<T extends { name: string }>(groups: T[], prefixes: string[]): T[] {
  const wanted = prefixes.map((prefix) => prefix.toLocaleLowerCase("de")).filter(Boolean);
  if (wanted.length === 0) {
    return [];
  }
  return groups.filter((group) => {
    const name = group.name.toLocaleLowerCase("de");
    return name !== "all" && wanted.some((prefix) => name.startsWith(prefix));
  });
}

function draftOf(area: AdminArea | null): Draft {
  if (!area) {
    return {
      name: "",
      all_groups: false,
      groups: [],
      prefixes: [],
      policy_prefixes: [],
      notify: false,
      min_severity: 4,
      grants: [],
    };
  }
  return {
    name: area.name,
    all_groups: area.all_groups,
    groups: area.groups,
    prefixes: area.prefixes ?? [],
    policy_prefixes: area.policy_prefixes ?? [],
    notify: area.notify ?? false,
    min_severity: area.min_severity ?? 4,
    grants: area.grants.map((grant) => ({
      key: grant.kind === "person" ? `u:${grant.user_id}` : `p:${grant.profile_id}`,
      kind: grant.kind,
      user_id: grant.user_id,
      profile_id: grant.profile_id,
      name: grant.name,
      role: grant.role,
      others: grant.others,
    })),
  };
}

function inputOf(draft: Draft, config: AreaAdminConfig): AdminAreaInput {
  return {
    name: draft.name.trim(),
    all_groups: draft.all_groups,
    groups: draft.all_groups ? [] : draft.groups.map((group) => ({ id: group.id })),
    prefixes: draft.all_groups ? [] : draft.prefixes,
    ...(config.policies ? { policy_prefixes: draft.policy_prefixes } : {}),
    ...(config.severities ? { notify: draft.notify, min_severity: draft.min_severity } : {}),
    grants: draft.grants.map((grant) => ({
      user_id: grant.user_id,
      profile_id: grant.profile_id,
      role: grant.role,
      others: grant.others,
    })),
  };
}

/** Suche in einer geladenen Liste, für ComboField. */
function localSearch<T extends ComboItem>(items: T[]) {
  return (query: string) => {
    const text = query.trim().toLowerCase();
    const found = text
      ? items.filter((item) => `${item.label} ${item.detail}`.toLowerCase().includes(text))
      : items;
    return Promise.resolve({ items: found.slice(0, 50), total: found.length });
  };
}

function countText(config: AreaAdminConfig, count: number): string {
  return count === 1 ? `1 ${config.object.one}` : `${count} ${config.object.many}`;
}

export function AreasAdminPage({ config }: { config: AreaAdminConfig }) {
  const [data, setData] = useState<AdminAreas | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState<AdminArea | "neu" | null>(null);
  const [message, setMessage] = useState<FeedbackMessage | null>(null);

  useEffect(() => {
    let active = true;
    config.load().then(
      (value) => active && setData(value),
      (caught: unknown) =>
        active && setError(errorText(caught, "Die Bereiche konnten nicht geladen werden.")),
    );
    return () => {
      active = false;
    };
  }, [config]);

  const done = (value: AdminAreas, text: string) => {
    setData(value);
    setEditing(null);
    setMessage({ kind: "status", text });
  };

  return (
    <div className="page page-wide">
      <header className="page-head zbx-head">
        <div>
          <p className="module-label">{config.moduleLabel}</p>
          <h1>Bereiche</h1>
          <p className="page-sub">
            {config.sub} <InfoTip term={config.term} />
          </p>
        </div>
        {data && editing === null && (
          <button
            type="button"
            className="button button-primary with-icon"
            onClick={() => setEditing("neu")}
          >
            <Icon name="plus" small />
            Bereich anlegen
          </button>
        )}
      </header>
      <Feedback message={message} onClose={() => setMessage(null)} />
      {error && (
        <p role="alert" className="hint-box hint-bad">
          {error}
        </p>
      )}
      {!data && !error && <Loading page />}
      {data && editing !== null && (
        <AreaEditor
          key={editing === "neu" ? "neu" : editing.id}
          config={config}
          area={editing === "neu" ? null : editing}
          data={data}
          onClose={() => setEditing(null)}
          onDone={done}
          onFailed={(text) => setMessage({ kind: "alert", text })}
        />
      )}
      {data && editing === null && <AreaList config={config} data={data} onEdit={setEditing} />}
    </div>
  );
}

function AreaList({
  config,
  data,
  onEdit,
}: {
  config: AreaAdminConfig;
  data: AdminAreas;
  onEdit: (area: AdminArea) => void;
}) {
  return (
    <>
      {data.areas.length === 0 && <p className="hint-box">{config.emptyText}</p>}
      {data.areas.length > 0 && data.unassigned.length > 0 && (
        <div className="hint-box hint-warn mon-area-unassigned" role="status">
          <p>
            {data.unassigned.length === 1
              ? `Eine ${config.group.one} gehört zu keinem Bereich.`
              : `${data.unassigned.length} ${config.group.many} gehören zu keinem Bereich.`}{" "}
            Ihre {config.object.many} sieht nur, wer die Stufe „Verwalten“ hat.
          </p>
          <p className="small">
            {data.unassigned
              .map((group) => `${group.name} (${countText(config, group.count)})`)
              .join(", ")}
          </p>
        </div>
      )}
      {data.areas.length > 0 && (
        <div className="table-wrap card-wrap">
          <table className="table-cards mon-table mon-areas">
            <caption className="visually-hidden">Bereiche</caption>
            <thead>
              <tr>
                <th scope="col">Bereich</th>
                <th scope="col">{config.group.many}</th>
                <th scope="col">{config.object.many}</th>
                <th scope="col">Berechtigt</th>
                {config.severities && <th scope="col">Benachrichtigung</th>}
              </tr>
            </thead>
            <tbody>
              {data.areas.map((area) => (
                <tr key={area.id} {...rowLink({ onOpen: () => onEdit(area) })}>
                  <th scope="row">
                    <button
                      type="button"
                      className="button-link link-title"
                      onClick={() => onEdit(area)}
                    >
                      {area.name}
                    </button>
                  </th>
                  <td data-label={config.group.many}>
                    {area.all_groups ? (
                      config.group.all
                    ) : (
                      <>
                        {area.groups.map((g) => g.name).join(", ")}
                        {(area.prefixes ?? []).length > 0 && (
                          <span className="mon-area-prefix-line">
                            Präfix {area.prefixes.map((prefix) => `„${prefix}“`).join(", ")}
                            {" · "}
                            {area.prefix_groups.length === 1
                              ? `1 ${config.group.one}`
                              : `${area.prefix_groups.length} ${config.group.many}`}
                          </span>
                        )}
                      </>
                    )}
                    {(area.policy_prefixes ?? []).length > 0 && (
                      <span className="mon-area-prefix-line">
                        Policies{" "}
                        {(area.policy_prefixes ?? []).map((prefix) => `„${prefix}“`).join(", ")}
                        {" · "}
                        {(area.prefix_policies ?? []).length === 1
                          ? "1 Policy"
                          : `${(area.prefix_policies ?? []).length} Policies`}
                      </span>
                    )}
                  </td>
                  <td data-label={config.object.many}>
                    {countText(config, area.count)}
                    {area.shared > 0 && (
                      <span className="small"> · {area.shared} auch in anderen Bereichen</span>
                    )}
                  </td>
                  <td data-label="Berechtigt">
                    {area.grants.length === 0 ? (
                      <span className="small">nur, wer „Verwalten“ hat</span>
                    ) : (
                      <ul className="mon-area-grants">
                        {area.grants.map((grant) => (
                          <li key={`${grant.kind}-${grant.user_id ?? grant.profile_id}`}>
                            {grant.kind === "profil" ? `Profil ${grant.name}` : grant.name}{" "}
                            <span className="small">
                              ({grant.role_label}
                              {grant.others ? ", sieht andere Bereiche" : ""})
                            </span>
                          </li>
                        ))}
                      </ul>
                    )}
                  </td>
                  {config.severities && (
                    <td data-label="Benachrichtigung">
                      {area.notify
                        ? `ab ${config.severities.find((s) => s.value === area.min_severity)?.label ?? ""}`
                        : "aus"}
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}

interface GroupItem extends ComboItem {
  id: string;
}

interface TargetItem extends ComboItem {
  id: string;
}

function AreaEditor({
  config,
  area,
  data,
  onClose,
  onDone,
  onFailed,
}: {
  config: AreaAdminConfig;
  area: AdminArea | null;
  data: AdminAreas;
  onClose: () => void;
  onDone: (data: AdminAreas, text: string) => void;
  onFailed: (text: string) => void;
}) {
  const [draft, setDraft] = useState<Draft>(() => draftOf(area));
  const [problems, setProblems] = useState<{ id: string; label: string; text: string }[]>([]);
  const [busy, setBusy] = useState(false);
  const [ask, dialog] = useConfirm();
  const change = (patch: Partial<Draft>) => setDraft((current) => ({ ...current, ...patch }));
  const problem = (id: string) => problems.find((entry) => entry.id === id)?.text ?? null;

  const groupItems: GroupItem[] = data.groups.map((group) => ({
    id: group.id,
    label: group.name,
    detail:
      countText(config, group.count) +
      (group.areas.filter((id) => id !== area?.id).length > 0 ? " · schon in einem Bereich" : ""),
  }));
  const targetItems: TargetItem[] = [
    ...data.profiles.map((profile) => ({
      id: `p:${profile.id}`,
      label: profile.name,
      detail: "Profil",
    })),
    ...data.people.map((person) => ({
      id: `u:${person.id}`,
      label: person.name,
      detail: "Person",
    })),
  ];

  const addTarget = (item: TargetItem | null) => {
    if (!item) {
      return;
    }
    const isProfile = item.id.startsWith("p:");
    const raw = item.id.slice(2);
    change({
      grants: [
        ...draft.grants,
        {
          key: item.id,
          kind: isProfile ? "profil" : "person",
          user_id: isProfile ? null : raw,
          profile_id: isProfile ? Number(raw) : null,
          name: item.label,
          role: config.roles[0]?.value ?? "lesen",
          others: false,
        },
      ],
    });
  };

  const updateGrant = (key: string, patch: Partial<GrantDraft>) =>
    change({
      grants: draft.grants.map((grant) => (grant.key === key ? { ...grant, ...patch } : grant)),
    });

  const save = () => {
    const found: { id: string; label: string; text: string }[] = [];
    if (draft.name.trim() === "") {
      found.push({
        id: `${config.idPrefix}-name`,
        label: "Name",
        text: "Gib dem Bereich einen Namen.",
      });
    }
    if (
      !draft.all_groups &&
      draft.groups.length === 0 &&
      draft.prefixes.length === 0 &&
      draft.policy_prefixes.length === 0
    ) {
      found.push({
        id: `${config.idPrefix}-groups`,
        label: config.group.many,
        text: `Wähl mindestens eine ${config.group.one}, ein Präfix oder „${config.group.all}“.`,
      });
    }
    setProblems(found);
    if (found.length > 0) {
      return;
    }
    setBusy(true);
    const body = inputOf(draft, config);
    (area ? config.update(area.id, body) : config.create(body))
      .then((value) =>
        onDone(
          value,
          area
            ? `Der Bereich „${body.name}“ ist gespeichert.`
            : `Der Bereich „${body.name}“ ist angelegt.`,
        ),
      )
      .catch((caught: unknown) =>
        onFailed(errorText(caught, "Der Bereich konnte nicht gespeichert werden.")),
      )
      .finally(() => setBusy(false));
  };

  const remove = () => {
    if (!area) {
      return;
    }
    const last = data.areas.length === 1;
    ask(
      {
        title: `Bereich „${area.name}“ löschen?`,
        text: last ? config.lastDeleteText : config.deleteText,
        action: "Löschen",
        danger: true,
      },
      () =>
        config
          .remove(area.id)
          .then((value) => onDone(value, `Der Bereich „${area.name}“ ist gelöscht.`))
          .catch((caught: unknown) =>
            onFailed(errorText(caught, "Der Bereich konnte nicht gelöscht werden.")),
          ),
    );
  };

  return (
    <section className="panel mon-area-editor" aria-labelledby={`${config.idPrefix}-title`}>
      <div className="panel-head case-head">
        <div>
          <h2 id={`${config.idPrefix}-title`}>
            {area ? `Bereich „${area.name}“` : "Neuer Bereich"}
          </h2>
          {area && <p className="small">Zuletzt geändert {formatDateTime(area.updated_at)}</p>}
        </div>
        <IconButton
          icon="schliessen"
          className="case-close"
          label="Bereich schließen"
          onClick={onClose}
        />
      </div>
      <form
        className="detail-body"
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          save();
        }}
      >
        <RequiredNote />
        {problems.length > 0 && <ErrorSummary problems={problems} />}
        <div className="form-grid">
          <Field
            label="Name"
            required
            id={`${config.idPrefix}-name`}
            error={problem(`${config.idPrefix}-name`)}
          >
            {(control) => (
              <input
                {...control}
                value={draft.name}
                maxLength={80}
                onChange={(event) => change({ name: event.target.value })}
              />
            )}
          </Field>
        </div>

        <fieldset className="mon-area-set">
          <legend className="field-label">{config.group.many}</legend>
          <label className="check-label">
            <input
              type="checkbox"
              className="check"
              checked={draft.all_groups}
              onChange={(event) => change({ all_groups: event.target.checked })}
            />
            {config.group.all}, auch künftige
          </label>
          {!draft.all_groups && (
            <>
              <ComboField<GroupItem>
                id={`${config.idPrefix}-groups`}
                label={`${config.group.one} hinzufügen`}
                value={null}
                onChange={(item) =>
                  item && change({ groups: [...draft.groups, { id: item.id, name: item.label }] })
                }
                search={localSearch(groupItems)}
                exclude={draft.groups.map((group) => group.id)}
                unit={config.group.many}
                placeholder={`Name der ${config.group.one}`}
                error={problem(`${config.idPrefix}-groups`)}
                hint={`Ein ${config.object.one} gehört zum Bereich, wenn er in einer dieser Gruppen ist. Er darf auch in mehreren Bereichen sein.`}
              />
              {draft.groups.length > 0 && (
                <ul className="mon-area-chips" aria-label={`Gewählte ${config.group.many}`}>
                  {draft.groups.map((group) => (
                    <li key={group.id} className="mon-area-chip">
                      {group.name}
                      <IconButton
                        icon="schliessen"
                        variant="ghost"
                        small
                        label={`${config.group.one} ${group.name} entfernen`}
                        onClick={() =>
                          change({ groups: draft.groups.filter((entry) => entry.id !== group.id) })
                        }
                      />
                    </li>
                  ))}
                </ul>
              )}
              <PrefixEditor
                id={`${config.idPrefix}-prefix`}
                label="Präfix hinzufügen"
                values={draft.prefixes}
                onChange={(prefixes) => change({ prefixes })}
                catalog={data.groups}
                noun={config.group}
                term={config.prefixTerm}
                placeholder="z. B. grp-team-"
              />
              {config.groupsNote && <p className="small">{config.groupsNote}</p>}
            </>
          )}
        </fieldset>

        {config.policies && (
          <fieldset className="mon-area-set">
            <legend className="field-label">Policies</legend>
            <p className="small">{config.policies.note}</p>
            <PrefixEditor
              id={`${config.idPrefix}-policy-prefix`}
              label="Präfix für Policies hinzufügen"
              values={draft.policy_prefixes}
              onChange={(policy_prefixes) => change({ policy_prefixes })}
              catalog={data.policies ?? []}
              noun={{ one: "Policy", many: "Policies" }}
              term={config.policies.term}
              placeholder="z. B. pol-team-"
            />
          </fieldset>
        )}

        <fieldset className="mon-area-set">
          <legend className="field-label">Wer den Bereich sieht</legend>
          <p className="small">{config.rolesHelp}</p>
          {draft.grants.length > 0 && (
            <div className="table-wrap card-wrap">
              <table className="table-cards mon-table mon-area-grant-table">
                <caption className="visually-hidden">Berechtigungen des Bereichs</caption>
                <thead>
                  <tr>
                    <th scope="col">Person oder Profil</th>
                    <th scope="col">Recht</th>
                    <th scope="col">Andere Bereiche</th>
                    <th scope="col">
                      <span className="visually-hidden">Aktion</span>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {draft.grants.map((grant) => {
                    const who = grant.kind === "profil" ? `Profil ${grant.name}` : grant.name;
                    return (
                      <tr key={grant.key}>
                        <th scope="row">{who}</th>
                        <td data-label="Recht">
                          <select
                            className="field-control"
                            aria-label={`Recht für ${who}`}
                            value={grant.role}
                            onChange={(event) =>
                              updateGrant(grant.key, { role: event.target.value })
                            }
                          >
                            {config.roles.map((option) => (
                              <option key={option.value} value={option.value}>
                                {option.label}
                              </option>
                            ))}
                          </select>
                        </td>
                        <td data-label="Andere Bereiche">
                          <label className="check-label">
                            <input
                              type="checkbox"
                              className="check"
                              checked={grant.others}
                              onChange={(event) =>
                                updateGrant(grant.key, { others: event.target.checked })
                              }
                            />
                            <span>
                              Andere Bereiche einsehen
                              <span className="visually-hidden"> ({who})</span>
                            </span>
                          </label>
                        </td>
                        <td className="mon-area-remove">
                          <IconButton
                            icon="schliessen"
                            variant="ghost"
                            label={`${who} entfernen`}
                            onClick={() =>
                              change({
                                grants: draft.grants.filter((entry) => entry.key !== grant.key),
                              })
                            }
                          />
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
          <ComboField<TargetItem>
            label="Person oder Profil hinzufügen"
            value={null}
            onChange={addTarget}
            search={localSearch(targetItems)}
            exclude={draft.grants.map((grant) => grant.key)}
            placeholder="Name"
            hint={config.grantHint}
            nothingFound={() => "Kein Profil und keine Person gefunden."}
          />
        </fieldset>

        {config.severities && (
          <SeverityFields
            severities={config.severities}
            notify={draft.notify}
            minSeverity={draft.min_severity}
            onChange={change}
          />
        )}

        <div className="form-actions">
          <button type="submit" className="button button-primary" disabled={busy}>
            {area ? "Speichern" : "Bereich anlegen"}
          </button>
          <button type="button" className="button" onClick={onClose}>
            Abbrechen
          </button>
          {area && (
            <button type="button" className="button button-danger with-icon" onClick={remove}>
              <Icon name="loeschen" small />
              Löschen
            </button>
          )}
        </div>
      </form>
      {dialog}
    </section>
  );
}

function SeverityFields({
  severities,
  notify,
  minSeverity,
  onChange,
}: {
  severities: readonly { value: number; label: string }[];
  notify: boolean;
  minSeverity: number;
  onChange: (patch: Partial<Draft>) => void;
}) {
  return (
    <fieldset className="mon-area-set">
      <legend className="field-label">Benachrichtigung</legend>
      <label className="check-label">
        <input
          type="checkbox"
          className="check"
          checked={notify}
          onChange={(event) => onChange({ notify: event.target.checked })}
        />
        Bei neuen Warnungen benachrichtigen
      </label>
      {notify && (
        <div className="form-grid">
          <Field
            label="Ab Schweregrad"
            hint="Benachrichtigt werden alle, die den Bereich lesen dürfen, auf ihren eingestellten Wegen. Die Nachricht nennt nur den Bereich."
          >
            {(control) => (
              <select
                {...control}
                value={minSeverity}
                onChange={(event) => onChange({ min_severity: Number(event.target.value) })}
              >
                {severities.map((severity) => (
                  <option key={severity.value} value={severity.value}>
                    {severity.label}
                  </option>
                ))}
              </select>
            )}
          </Field>
        </div>
      )}
    </fieldset>
  );
}

/** Präfixe eingeben, als Chips zeigen und die heutigen Treffer nennen (Gruppen oder Policies). */
export function PrefixEditor({
  id,
  label,
  values,
  onChange,
  catalog,
  noun,
  term,
  placeholder,
}: {
  id: string;
  label: string;
  values: string[];
  onChange: (values: string[]) => void;
  catalog: { name: string }[];
  noun: { one: string; many: string };
  term: HelpKey;
  placeholder: string;
}) {
  const [text, setText] = useState("");
  const [error, setError] = useState<string | null>(null);
  const count = (value: number) => (value === 1 ? `1 ${noun.one}` : `${value} ${noun.many}`);
  const add = () => {
    const prefix = text.split(/\s+/).filter(Boolean).join(" ");
    if (!prefix) {
      setError("Gib den Anfang der Namen ein.");
      return;
    }
    if (values.some((entry) => entry.toLowerCase() === prefix.toLowerCase())) {
      setError("Dieses Präfix steht schon in der Liste.");
      return;
    }
    if (values.length >= PREFIX_MAX) {
      setError(`Höchstens ${PREFIX_MAX} Präfixe je Bereich.`);
      return;
    }
    onChange([...values, prefix]);
    setText("");
    setError(null);
  };
  const hits = prefixMatches(catalog, values);
  const typed = text.trim() ? prefixMatches(catalog, [text.trim()]) : [];
  return (
    <>
      <div className="mon-area-prefix-add">
        <Field
          label={label}
          id={id}
          error={error}
          info={<InfoTip term={term} />}
          hint={
            text.trim()
              ? typed.length === 0
                ? `Trifft heute keine ${noun.one}; künftige mit diesem Anfang gehören dazu.`
                : `Trifft heute ${count(typed.length)}.`
              : `Alle ${noun.many}, deren Name so beginnt, auch künftige. Groß- und Kleinschreibung zählt nicht.`
          }
        >
          {(control) => (
            <input
              {...control}
              value={text}
              maxLength={100}
              autoComplete="off"
              spellCheck={false}
              placeholder={placeholder}
              onChange={(event) => {
                setText(event.target.value);
                setError(null);
              }}
              onKeyDown={(event) => {
                if (event.key === "Enter") {
                  event.preventDefault();
                  add();
                }
              }}
            />
          )}
        </Field>
        <button type="button" className="button button-secondary with-icon" onClick={add}>
          <Icon name="plus" />
          Hinzufügen <span className="visually-hidden">– Präfix für {noun.many}</span>
        </button>
      </div>
      {values.length > 0 && (
        <>
          <ul className="mon-area-chips" aria-label={`Gewählte Präfixe für ${noun.many}`}>
            {values.map((prefix) => (
              <li key={prefix} className="mon-area-chip">
                <span>
                  <span className="visually-hidden">Präfix </span>
                  {prefix}
                  <span aria-hidden="true">…</span>
                </span>
                <IconButton
                  icon="schliessen"
                  variant="ghost"
                  small
                  label={`Präfix ${prefix} entfernen`}
                  onClick={() => onChange(values.filter((entry) => entry !== prefix))}
                />
              </li>
            ))}
          </ul>
          <div className="mon-area-prefix-hits" aria-live="polite">
            <p className="small">
              {hits.length === 0
                ? `Die Präfixe treffen heute keine ${noun.one}.`
                : `Die Präfixe treffen heute ${count(hits.length)}:`}
            </p>
            {hits.length > 0 && (
              <NameList
                names={hits.map((entry) => entry.name)}
                open={false}
                label={`${noun.many} über Präfixe`}
              />
            )}
          </div>
        </>
      )}
    </>
  );
}
