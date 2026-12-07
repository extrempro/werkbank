import { useEffect, useState } from "react";
import { errorText, formatDateTime } from "../../../api";
import { ComboField, type ComboItem } from "../../../components/ComboField";
import { useConfirm } from "../../../components/ConfirmDialog";
import { Feedback, type FeedbackMessage } from "../../../components/Feedback";
import { ErrorSummary, Field, RequiredNote } from "../../../components/Field";
import { Icon } from "../../../components/Icon";
import { IconButton } from "../../../components/IconButton";
import { InfoTip } from "../../../components/InfoTip";
import { rowLink } from "../../../components/rowLink";
import {
  createArea,
  deleteArea,
  fetchAreasAdmin,
  SEVERITIES,
  severityLabel,
  updateArea,
  type AreaInput,
  type AreasAdmin,
  type MonitoringArea,
} from "./api";

/* IT-Monitoring › Zabbix › Bereiche (spec.md 8b, „Monitoring-Bereiche“): Monitoring-Bereiche aus Hostgruppen, wer sie
   sieht und wer bei neuen Warnungen benachrichtigt wird. Nur für System-Admins des Monitorings. */

type Role = "lesen" | "berichte";

interface GrantDraft {
  key: string;
  kind: "person" | "profil";
  user_id: string | null;
  profile_id: number | null;
  name: string;
  role: Role;
  others: boolean;
}

interface Draft {
  name: string;
  all_groups: boolean;
  groups: { id: string; name: string }[];
  notify: boolean;
  min_severity: number;
  grants: GrantDraft[];
}

const ROLE_OPTIONS: { value: Role; label: string }[] = [
  { value: "lesen", label: "Lesen" },
  { value: "berichte", label: "Nur Berichte" },
];

function draftOf(area: MonitoringArea | null): Draft {
  if (!area) {
    return { name: "", all_groups: false, groups: [], notify: false, min_severity: 4, grants: [] };
  }
  return {
    name: area.name,
    all_groups: area.all_groups,
    groups: area.groups,
    notify: area.notify,
    min_severity: area.min_severity,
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

function inputOf(draft: Draft): AreaInput {
  return {
    name: draft.name.trim(),
    all_groups: draft.all_groups,
    groups: draft.all_groups ? [] : draft.groups.map((group) => ({ id: group.id })),
    notify: draft.notify,
    min_severity: draft.min_severity,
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

function hostsText(count: number): string {
  return count === 1 ? "1 Host" : `${count} Hosts`;
}

export function MonitoringAreasPage() {
  const [data, setData] = useState<AreasAdmin | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState<MonitoringArea | "neu" | null>(null);
  const [message, setMessage] = useState<FeedbackMessage | null>(null);

  useEffect(() => {
    let active = true;
    fetchAreasAdmin().then(
      (value) => active && setData(value),
      (caught: unknown) =>
        active && setError(errorText(caught, "Die Bereiche konnten nicht geladen werden.")),
    );
    return () => {
      active = false;
    };
  }, []);

  const done = (value: AreasAdmin, text: string) => {
    setData(value);
    setEditing(null);
    setMessage({ kind: "status", text });
  };

  return (
    <div className="page page-wide">
      <header className="page-head zbx-head">
        <div>
          <p className="module-label">IT-Monitoring · Zabbix</p>
          <h1>Bereiche</h1>
          <p className="page-sub">
            Hostgruppen zu Bereichen bündeln, festlegen, wer welchen Bereich sieht, und
            Benachrichtigungen je Bereich. <InfoTip term="monitoring.bereich" />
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
      {!data && !error && <p role="status">Wird geladen …</p>}
      {data && editing !== null && (
        <AreaEditor
          key={editing === "neu" ? "neu" : editing.id}
          area={editing === "neu" ? null : editing}
          data={data}
          onClose={() => setEditing(null)}
          onDone={done}
          onFailed={(text) => setMessage({ kind: "alert", text })}
        />
      )}
      {data && editing === null && <AreaList data={data} onEdit={setEditing} />}
    </div>
  );
}

function AreaList({ data, onEdit }: { data: AreasAdmin; onEdit: (area: MonitoringArea) => void }) {
  return (
    <>
      {data.areas.length === 0 && (
        <p className="hint-box">
          Noch keine Bereiche. Solange es keinen gibt, sieht jede Person mit Zugriff auf das
          Monitoring alle Hosts. Sobald du den ersten Bereich anlegst, sehen Personen ohne
          System-Admin nur noch die Bereiche, für die sie berechtigt sind.
        </p>
      )}
      {data.areas.length > 0 && data.unassigned.length > 0 && (
        <div className="hint-box hint-warn zbx-area-unassigned" role="status">
          <p>
            {data.unassigned.length === 1
              ? "Eine Hostgruppe gehört zu keinem Bereich."
              : `${data.unassigned.length} Hostgruppen gehören zu keinem Bereich.`}{" "}
            Ihre Hosts sehen nur System-Admins.
          </p>
          <p className="small">
            {data.unassigned.map((group) => `${group.name} (${hostsText(group.hosts)})`).join(", ")}
          </p>
        </div>
      )}
      {data.areas.length > 0 && (
        <div className="table-wrap card-wrap">
          <table className="table-cards zbx-areas">
            <caption className="visually-hidden">Monitoring-Bereiche</caption>
            <thead>
              <tr>
                <th scope="col">Bereich</th>
                <th scope="col">Hostgruppen</th>
                <th scope="col">Hosts</th>
                <th scope="col">Berechtigt</th>
                <th scope="col">Benachrichtigung</th>
              </tr>
            </thead>
            <tbody>
              {data.areas.map((area) => (
                <tr key={area.id} {...rowLink({ onOpen: () => onEdit(area) })}>
                  <th scope="row">
                    <button type="button" className="button-link" onClick={() => onEdit(area)}>
                      {area.name}
                    </button>
                  </th>
                  <td data-label="Hostgruppen">
                    {area.all_groups
                      ? "Alle Hostgruppen"
                      : area.groups.map((g) => g.name).join(", ")}
                  </td>
                  <td data-label="Hosts">
                    {hostsText(area.hosts)}
                    {area.shared > 0 && (
                      <span className="small"> · {area.shared} auch in anderen Bereichen</span>
                    )}
                  </td>
                  <td data-label="Berechtigt">
                    {area.grants.length === 0 ? (
                      <span className="small">niemand außer System-Admins</span>
                    ) : (
                      <ul className="zbx-area-grants">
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
                  <td data-label="Benachrichtigung">
                    {area.notify ? `ab ${severityLabel(area.min_severity)}` : "aus"}
                  </td>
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
  area,
  data,
  onClose,
  onDone,
  onFailed,
}: {
  area: MonitoringArea | null;
  data: AreasAdmin;
  onClose: () => void;
  onDone: (data: AreasAdmin, text: string) => void;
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
      hostsText(group.hosts) +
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
          role: "lesen",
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
      found.push({ id: "zbx-area-name", label: "Name", text: "Gib dem Bereich einen Namen." });
    }
    if (!draft.all_groups && draft.groups.length === 0) {
      found.push({
        id: "zbx-area-groups",
        label: "Hostgruppen",
        text: "Wähl mindestens eine Hostgruppe oder „Alle Hostgruppen“.",
      });
    }
    setProblems(found);
    if (found.length > 0) {
      return;
    }
    setBusy(true);
    const body = inputOf(draft);
    (area ? updateArea(area.id, body) : createArea(body))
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
        text: last
          ? "Es ist der letzte Bereich. Danach sieht wieder jede Person mit Zugriff auf das Monitoring alle Hosts."
          : "Wer nur über diesen Bereich berechtigt ist, sieht dessen Hosts danach nicht mehr. Benachrichtigungen des Bereichs enden.",
        action: "Löschen",
        danger: true,
      },
      () =>
        deleteArea(area.id)
          .then((value) => onDone(value, `Der Bereich „${area.name}“ ist gelöscht.`))
          .catch((caught: unknown) =>
            onFailed(errorText(caught, "Der Bereich konnte nicht gelöscht werden.")),
          ),
    );
  };

  return (
    <section className="panel zbx-area-editor" aria-labelledby="zbx-area-title">
      <div className="panel-head case-head">
        <div>
          <h2 id="zbx-area-title">{area ? `Bereich „${area.name}“` : "Neuer Bereich"}</h2>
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
          <Field label="Name" required id="zbx-area-name" error={problem("zbx-area-name")}>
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

        <fieldset className="zbx-area-set">
          <legend className="field-label">Hostgruppen</legend>
          <label className="check-label">
            <input
              type="checkbox"
              className="check"
              checked={draft.all_groups}
              onChange={(event) => change({ all_groups: event.target.checked })}
            />
            Alle Hostgruppen, auch künftige
          </label>
          {!draft.all_groups && (
            <>
              <ComboField<GroupItem>
                id="zbx-area-groups"
                label="Hostgruppe hinzufügen"
                value={null}
                onChange={(item) =>
                  item && change({ groups: [...draft.groups, { id: item.id, name: item.label }] })
                }
                search={localSearch(groupItems)}
                exclude={draft.groups.map((group) => group.id)}
                unit="Hostgruppen"
                placeholder="Name der Hostgruppe"
                error={problem("zbx-area-groups")}
                hint="Ein Host gehört zum Bereich, wenn er in einer dieser Gruppen ist. Er darf auch in mehreren Bereichen sein."
              />
              {draft.groups.length > 0 && (
                <ul className="zbx-area-chips" aria-label="Gewählte Hostgruppen">
                  {draft.groups.map((group) => (
                    <li key={group.id} className="zbx-area-chip">
                      {group.name}
                      <IconButton
                        icon="schliessen"
                        small
                        label={`Hostgruppe ${group.name} entfernen`}
                        onClick={() =>
                          change({ groups: draft.groups.filter((entry) => entry.id !== group.id) })
                        }
                      />
                    </li>
                  ))}
                </ul>
              )}
            </>
          )}
        </fieldset>

        <fieldset className="zbx-area-set">
          <legend className="field-label">Wer den Bereich sieht</legend>
          <p className="small">
            Lesen: Übersicht, Hosts, Warnungen und Berichte. Nur Berichte: nur die Berichte des
            Bereichs. „Andere Bereiche einsehen“ erlaubt zusätzlich, alle übrigen Bereiche lesend
            anzusehen. System-Admins sehen immer alles.
          </p>
          {draft.grants.length > 0 && (
            <div className="table-wrap card-wrap">
              <table className="table-cards zbx-area-grant-table">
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
                            aria-label={`Recht für ${who}`}
                            value={grant.role}
                            onChange={(event) =>
                              updateGrant(grant.key, { role: event.target.value as Role })
                            }
                          >
                            {ROLE_OPTIONS.map((option) => (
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
                        <td data-label="Aktion">
                          <IconButton
                            icon="schliessen"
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
            hint="Die Freigabe wirkt nur, wenn die Person oder das Profil im IT-Monitoring mindestens die Stufe „Je Bereich“ hat."
            nothingFound={() => "Kein Profil und keine Person gefunden."}
          />
        </fieldset>

        <fieldset className="zbx-area-set">
          <legend className="field-label">Benachrichtigung</legend>
          <label className="check-label">
            <input
              type="checkbox"
              className="check"
              checked={draft.notify}
              onChange={(event) => change({ notify: event.target.checked })}
            />
            Bei neuen Warnungen benachrichtigen
          </label>
          {draft.notify && (
            <div className="form-grid">
              <Field
                label="Ab Schweregrad"
                hint="Benachrichtigt werden alle, die den Bereich lesen dürfen, auf ihren eingestellten Wegen. Die Nachricht nennt nur den Bereich."
              >
                {(control) => (
                  <select
                    {...control}
                    value={draft.min_severity}
                    onChange={(event) => change({ min_severity: Number(event.target.value) })}
                  >
                    {SEVERITIES.map((severity) => (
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
