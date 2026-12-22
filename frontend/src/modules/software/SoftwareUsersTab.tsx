import { CredentialsPanel } from "./SoftwareLifecycle";
import { useCallback, useEffect, useState, type FormEvent } from "react";
import { errorText, formatDateTime } from "../../api";
import { ComboField, type ComboItem } from "../../components/ComboField";
import { ConfirmButton } from "../../components/ConfirmDialog";
import { ChoiceCards, Field, Segmented } from "../../components/Field";
import { InfoTip } from "../../components/InfoTip";
import { PersonName } from "../../components/PersonName";
import { ReviewSheet, useReviewSelection } from "../../components/ReviewSheet";
import { rowLink } from "../../components/rowLink";
import { SearchField } from "../../components/SearchField";
import { ProjectPeoplePicker } from "../projects/ProjectTeam";
import { formatDay, type PersonHit } from "../projects/api";
import {
  ACQUISITION_LABELS,
  addGroup,
  addUser,
  decideMismatch,
  fetchGroups,
  fetchMismatches,
  fetchUsers,
  MODEL_LABELS,
  PURPOSE_LABELS,
  removeGroup,
  removeUser,
  searchGroups,
  searchSoftwarePeople,
  syncSoftware,
  usageText,
  type Group,
  type GroupPurpose,
  type Mismatch,
  type Software,
  type SoftwareUser,
} from "./api";
import { Dialog, UsageBar } from "./parts";

type SetMessage = (message: { kind: "status" | "alert"; text: string } | null) => void;

const STATE_PILLS: Record<SoftwareUser["entra_state"], [string, string]> = {
  aktiv: ["pill pill-ok", "aktiv"],
  deaktiviert: ["pill pill-bad", "deaktiviert"],
  geloescht: ["pill pill-neutral", "in Entra gelöscht"],
};

interface GroupItem extends ComboItem {
  oid: string;
}

function AddGroupDialog({
  software,
  quotaId,
  onClose,
  onSaved,
}: {
  software: Software;
  quotaId: number | null;
  onClose: () => void;
  onSaved: (next: Group[]) => void;
}) {
  const [group, setGroup] = useState<GroupItem | null>(null);
  const [purpose, setPurpose] = useState<GroupPurpose>("lizenz");
  const [quota, setQuota] = useState<string>(quotaId ? String(quotaId) : "");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const search = useCallback(
    (query: string) =>
      searchGroups(query.trim()).then((hits) => ({
        items: hits.map((hit): GroupItem => ({
          id: hit.oid,
          label: hit.name,
          detail: "",
          oid: hit.oid,
        })),
        total: hits.length,
      })),
    [],
  );

  const onSubmit = (event: FormEvent) => {
    event.preventDefault();
    if (!group) {
      setError("Bitte wähle eine Gruppe.");
      return;
    }
    if (purpose === "lizenz" && software.quotas.length > 1 && !quota) {
      setError("Bitte wähle das Kontingent.");
      return;
    }
    setBusy(true);
    setError(null);
    addGroup(software.id, {
      group_oid: group.oid,
      purpose,
      quota_id: purpose === "lizenz" && quota ? Number(quota) : null,
    })
      .then(onSaved)
      .catch((problem: unknown) => {
        setError(errorText(problem, "Die Gruppe konnte nicht hinzugefügt werden."));
        setBusy(false);
      });
  };

  return (
    <Dialog id="gruppe-titel" title="Entra-Gruppe hinzufügen" onClose={onClose}>
      <form className="feedback-body settings-form" onSubmit={onSubmit} noValidate>
        <ComboField<GroupItem>
          label="Gruppe in Entra"
          minLength={2}
          placeholder="Anfang des Gruppennamens"
          search={search}
          value={group}
          onChange={setGroup}
          nothingFound={(query) => `Keine Gruppe gefunden für „${query}“.`}
        />
        <ChoiceCards
          legend="Zweck"
          value={purpose}
          options={[
            {
              value: "lizenz",
              label: PURPOSE_LABELS.lizenz,
              hint: "Wird mit der Nutzerliste des Kontingents abgeglichen.",
            },
            { value: "sso", label: PURPOSE_LABELS.sso, hint: "Wer sich anmelden darf." },
            { value: "sonstige", label: PURPOSE_LABELS.sonstige, hint: "Nur zur Info." },
          ]}
          onChange={setPurpose}
        />
        {purpose === "lizenz" && software.quotas.length > 1 && (
          <Field label="Kontingent" required>
            {(control) => (
              <select {...control} value={quota} onChange={(e) => setQuota(e.target.value)}>
                <option value="">Bitte wählen</option>
                {software.quotas.map((entry) => (
                  <option key={entry.id} value={entry.id}>
                    {entry.name}
                  </option>
                ))}
              </select>
            )}
          </Field>
        )}
        <p className="small">Die Werkbank liest die Gruppe nur und ändert in Entra nichts.</p>
        {error && (
          <p role="alert" className="hint-box hint-bad">
            {error}
          </p>
        )}
        <div className="confirm-actions">
          <button type="button" className="button button-secondary" onClick={onClose}>
            Abbrechen
          </button>
          <button type="submit" className="button button-primary" disabled={busy}>
            Hinzufügen
          </button>
        </div>
      </form>
    </Dialog>
  );
}

function GroupsPanel({
  software,
  groups,
  quotaId,
  onGroups,
  onSynced,
  setMessage,
}: {
  software: Software;
  groups: Group[];
  quotaId: number | null;
  onGroups: (next: Group[]) => void;
  onSynced: () => void;
  setMessage: SetMessage;
}) {
  const [adding, setAdding] = useState(false);
  const [busy, setBusy] = useState(false);
  const quotaName = new Map(software.quotas.map((quota) => [quota.id, quota.name]));
  const synced = groups
    .map((group) => group.synced_at)
    .filter((value): value is string => Boolean(value))
    .sort()
    .at(-1);
  const sync = () => {
    setBusy(true);
    syncSoftware(software.id)
      .then((next) => {
        onGroups(next);
        onSynced();
        setMessage({ kind: "status", text: "Gruppen und Konten sind neu gelesen." });
      })
      .catch((problem: unknown) =>
        setMessage({ kind: "alert", text: errorText(problem, "Der Abgleich ist fehlgeschlagen.") }),
      )
      .finally(() => setBusy(false));
  };
  return (
    <section className="panel" aria-labelledby="sw-gruppen">
      <div className="panel-head">
        <h2 id="sw-gruppen">
          Entra-Gruppen <InfoTip term="software.gruppe" />
        </h2>
        {software.can_manage && (
          <div className="project-actions">
            <button
              type="button"
              className="button button-secondary"
              onClick={sync}
              disabled={busy}
            >
              Jetzt abgleichen
            </button>
            <button
              type="button"
              className="button button-secondary"
              onClick={() => setAdding(true)}
            >
              Gruppe hinzufügen
            </button>
          </div>
        )}
      </div>
      <div className="detail-body">
        {groups.length === 0 ? (
          <p className="small">Noch keine Gruppe eingetragen.</p>
        ) : (
          <ul className="software-groups">
            {groups.map((group) => (
              <li key={group.id} className="software-group">
                <div>
                  <strong className="mono">{group.name || group.group_oid}</strong>{" "}
                  <span
                    className={group.purpose === "lizenz" ? "pill pill-info" : "pill pill-neutral"}
                  >
                    {PURPOSE_LABELS[group.purpose]}
                  </span>
                  <span className="small tenant-part">
                    {[
                      group.member_count === null ? "" : `${group.member_count} Mitglieder`,
                      group.quota_id ? `Kontingent ${quotaName.get(group.quota_id) ?? ""}` : "",
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                  </span>
                  {group.sync_error && <span className="small hint-bad">{group.sync_error}</span>}
                </div>
                {software.can_manage && (
                  <ConfirmButton
                    className="button button-secondary"
                    confirm={{
                      title: `Gruppe „${group.name}“ entfernen?`,
                      text: "Die Gruppe steht danach nicht mehr bei der Software. In Entra bleibt sie unverändert.",
                      action: "Entfernen",
                    }}
                    onConfirm={() =>
                      removeGroup(software.id, group.id).then(
                        (next) => {
                          onGroups(next);
                          onSynced();
                          setMessage({ kind: "status", text: "Die Gruppe ist entfernt." });
                        },
                        (problem: unknown) =>
                          setMessage({
                            kind: "alert",
                            text: errorText(problem, "Konnte nicht entfernt werden."),
                          }),
                      )
                    }
                  >
                    Entfernen
                  </ConfirmButton>
                )}
              </li>
            ))}
          </ul>
        )}
        <p className="small">
          {synced ? `Stand ${formatDateTime(synced)} · ` : ""}stündlich und mit „Jetzt abgleichen“.
          Die Werkbank ändert in Entra nichts.
        </p>
      </div>
      {adding && (
        <AddGroupDialog
          software={software}
          quotaId={quotaId}
          onClose={() => setAdding(false)}
          onSaved={(next) => {
            onGroups(next);
            onSynced();
            setAdding(false);
            setMessage({ kind: "status", text: "Die Gruppe ist hinzugefügt und gelesen." });
          }}
        />
      )}
    </section>
  );
}

function MismatchSheet({
  software,
  item,
  review,
  onDecided,
  setMessage,
}: {
  software: Software;
  item: Mismatch;
  review: ReturnType<typeof useReviewSelection<Mismatch>>;
  onDecided: (next: Mismatch[]) => void;
  setMessage: SetMessage;
}) {
  const [busy, setBusy] = useState(false);
  const run = (action: Mismatch["actions"][number]["key"], reason?: string) => {
    setBusy(true);
    if (action !== "wieder_oeffnen" && action !== "bewusst") {
      review.advance();
    }
    decideMismatch(software.id, { key: item.key, action, reason })
      .then((next) => {
        onDecided(next);
        setMessage({
          kind: "status",
          text: item.actions.find((a) => a.key === action)?.result ?? "Gespeichert.",
        });
      })
      .catch((problem: unknown) =>
        setMessage({
          kind: "alert",
          text: errorText(problem, "Die Entscheidung ließ sich nicht speichern."),
        }),
      )
      .finally(() => setBusy(false));
  };
  const listActions = item.actions.filter((a) => a.key === "in_liste" || a.key === "aus_liste");
  return (
    <ReviewSheet
      label={`Abweichung: ${item.name}`}
      badges={
        <span className={item.decided ? "pill pill-neutral" : "pill pill-todo"}>
          {item.kind_label}
        </span>
      }
      title={<PersonName oid={item.oid} name={item.name || item.upn} />}
      summary={`${item.kind_label} (Kontingent „${item.quota_name}“).`}
      position={review.position}
      total={review.total}
      onPrev={review.prev}
      onNext={review.next}
      onClose={review.close}
      compare={{
        left: {
          title: "Nutzerliste in der Werkbank",
          body: item.in_list ? "steht in der Liste" : "fehlt",
        },
        right: {
          title: "Lizenzgruppe in Entra",
          body:
            item.kind === "deaktiviert"
              ? "Konto ist deaktiviert"
              : item.in_group
                ? `Mitglied in ${item.groups.join(", ")}`
                : `kein Mitglied in ${item.groups.join(", ") || "der Gruppe"}`,
        },
      }}
      facts={
        <>
          <div>
            <dt>Anmeldename</dt>
            <dd>{item.upn || "–"}</dd>
          </div>
          <div>
            <dt>Kontingent</dt>
            <dd>{item.quota_name}</dd>
          </div>
        </>
      }
      actions={
        software.can_manage && !item.decided ? (
          <>
            <p className="small">
              {item.kind === "nur_gruppe"
                ? "Gehört die Person dazu, nimm sie in die Liste auf. Sonst entferne sie in Entra aus der Gruppe; beim nächsten Abgleich ist die Abweichung weg."
                : "Braucht die Person keine Lizenz mehr, nimm sie aus der Liste und in Entra aus der Gruppe. Die Werkbank ändert in Entra nichts."}
            </p>
            <div className="actions">
              {listActions.map((action) => (
                <ConfirmButton
                  key={action.key}
                  className="button button-primary"
                  disabled={busy}
                  confirm={{ title: `${action.label}?`, text: action.result, action: action.label }}
                  onConfirm={() => run(action.key)}
                >
                  {action.label}
                </ConfirmButton>
              ))}
            </div>
          </>
        ) : undefined
      }
      keep={{
        accepted: item.decided,
        reason: item.reason,
        by: item.decided_by_name ? (
          <PersonName oid={item.decided_by_oid || null} name={item.decided_by_name} />
        ) : (
          ""
        ),
        at: item.decided_at ? formatDateTime(item.decided_at) : "",
        canEdit: software.can_manage,
        busy,
        hint: "Zum Beispiel: Vertretung, Testkonto, Lizenz läuft bald aus.",
        effect:
          "Die Abweichung zählt nicht mehr als offen und meldet sich nicht in der Glocke, bis sich etwas ändert.",
        onAccept: (reason) => run("bewusst", reason),
        onReopen: () => run("wieder_oeffnen"),
      }}
    />
  );
}

function MismatchesPanel({
  software,
  items,
  onItems,
  setMessage,
}: {
  software: Software;
  items: Mismatch[];
  onItems: (next: Mismatch[]) => void;
  setMessage: SetMessage;
}) {
  const [showDecided, setShowDecided] = useState<"offen" | "bewusst">("offen");
  const shown = items.filter((item) => item.decided === (showDecided === "bewusst"));
  const review = useReviewSelection(shown, (item) => item.key);
  const open = items.filter((item) => !item.decided).length;
  return (
    <section className="panel project-full" aria-labelledby="sw-abgleich">
      <div className="panel-head">
        <h2 id="sw-abgleich">
          Abgleich mit Entra <InfoTip term="software.abgleich" />
        </h2>
        <Segmented
          label="Zeigen"
          value={showDecided}
          options={[
            { value: "offen", label: `Offen (${open})` },
            { value: "bewusst", label: `Bewusst so gelassen (${items.length - open})` },
          ]}
          onChange={setShowDecided}
        />
      </div>
      {shown.length === 0 ? (
        <p className="detail-body small">
          {showDecided === "offen" ? "Keine offenen Abweichungen." : "Nichts bewusst so gelassen."}
        </p>
      ) : (
        <div
          className="table-wrap card-wrap"
          tabIndex={0}
          role="region"
          aria-label="Liste der Abweichungen"
        >
          <table className="table-cards">
            <thead>
              <tr>
                <th scope="col">Person</th>
                <th scope="col">Abweichung</th>
                <th scope="col">Kontingent</th>
              </tr>
            </thead>
            <tbody>
              {shown.map((item) => (
                <tr
                  key={item.key}
                  {...rowLink({
                    onOpen: () => review.open(item.key),
                    selected: review.key === item.key,
                  })}
                >
                  <th scope="row">
                    <button
                      type="button"
                      className="button-link link-title"
                      onClick={() => review.open(item.key)}
                    >
                      {item.name || item.upn}
                    </button>
                    <span className="small tenant-part">{item.upn}</span>
                  </th>
                  <td data-label="Abweichung">
                    <span className={item.decided ? "pill pill-neutral" : "pill pill-todo"}>
                      {item.kind_label}
                    </span>
                  </td>
                  <td data-label="Kontingent">{item.quota_name}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {review.current && (
        <MismatchSheet
          software={software}
          item={review.current}
          review={review}
          onDecided={onItems}
          setMessage={setMessage}
        />
      )}
    </section>
  );
}

function UsersPanel({
  software,
  quotaId,
  users,
  onUsers,
  onChanged,
  setMessage,
}: {
  software: Software;
  quotaId: number;
  users: SoftwareUser[];
  onUsers: (next: SoftwareUser[]) => void;
  onChanged: () => void;
  setMessage: SetMessage;
}) {
  const [query, setQuery] = useState("");
  const needle = query.trim().toLocaleLowerCase("de");
  const shown = users.filter((entry) =>
    [entry.name, entry.upn, entry.position, entry.department].some((text) =>
      text.toLocaleLowerCase("de").includes(needle),
    ),
  );
  const add = (person: PersonHit) =>
    addUser(software.id, quotaId, {
      oid: person.oid,
      name: person.name,
      upn: person.upn,
      since: null,
      note: "",
    })
      .then((next) => {
        onUsers(next.items);
        onChanged();
        setMessage({ kind: "status", text: `${person.name} steht jetzt in der Liste.` });
      })
      .catch((problem: unknown) =>
        setMessage({ kind: "alert", text: errorText(problem, "Konnte nicht hinzugefügt werden.") }),
      );
  return (
    <section className="panel project-full" aria-labelledby="sw-nutzer">
      <div className="panel-head">
        <h2 id="sw-nutzer">
          Nutzerliste <InfoTip term="software.nutzerliste" />
        </h2>
      </div>
      <div className="detail-body settings-form">
        {software.can_manage && (
          <ProjectPeoplePicker
            label="Person hinzufügen"
            exclude={users.map((entry) => entry.oid)}
            onPick={add}
            searchPeople={searchSoftwarePeople}
          />
        )}
        <SearchField
          label="In der Liste suchen"
          value={query}
          placeholder="Name, Stelle, Abteilung"
          onChange={setQuery}
        />
        <p className="small" role="status">
          {shown.length} von {users.length} Personen
        </p>
      </div>
      {shown.length > 0 && (
        <div
          className="table-wrap card-wrap table-sticky"
          tabIndex={0}
          role="region"
          aria-label="Personen in der Nutzerliste"
        >
          <table className="table-cards">
            <thead>
              <tr>
                <th scope="col">Person</th>
                <th scope="col">Stelle</th>
                <th scope="col">Seit</th>
                <th scope="col">Entra</th>
                {software.can_manage && (
                  <th scope="col">
                    <span className="visually-hidden">Aktionen</span>
                  </th>
                )}
              </tr>
            </thead>
            <tbody>
              {shown.map((entry) => (
                <tr key={entry.id}>
                  <th scope="row">
                    <PersonName oid={entry.oid} name={entry.name} size="small" />
                    {entry.upn && <span className="small tenant-part">{entry.upn}</span>}
                  </th>
                  <td data-label="Stelle">
                    {entry.position || <span className="small">ohne Stelle</span>}
                    {entry.department && (
                      <span className="small tenant-part">{entry.department}</span>
                    )}
                  </td>
                  <td data-label="Seit">{formatDay(entry.since)}</td>
                  <td data-label="Entra">
                    <span className={STATE_PILLS[entry.entra_state][0]}>
                      {STATE_PILLS[entry.entra_state][1]}
                    </span>{" "}
                    {entry.in_group === false && (
                      <span className="pill pill-todo">nicht in der Gruppe</span>
                    )}
                  </td>
                  {software.can_manage && (
                    <td data-label="Aktionen">
                      <div className="row-actions">
                        <ConfirmButton
                          className="button button-secondary"
                          confirm={{
                            title: `${entry.name} aus der Liste nehmen?`,
                            text: "Die Person steht danach nicht mehr in der Nutzerliste. In Entra ändert sich nichts.",
                            action: "Aus der Liste nehmen",
                          }}
                          onConfirm={() =>
                            removeUser(software.id, quotaId, entry.id).then(
                              (next) => {
                                onUsers(next.items);
                                onChanged();
                                setMessage({
                                  kind: "status",
                                  text: `${entry.name} ist aus der Liste genommen.`,
                                });
                              },
                              (problem: unknown) =>
                                setMessage({
                                  kind: "alert",
                                  text: errorText(problem, "Konnte nicht entfernt werden."),
                                }),
                            )
                          }
                        >
                          Entfernen
                        </ConfirmButton>
                      </div>
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

/** Reiter „Nutzer & Lizenzen“: Kontingent wählen, Gruppen, Abgleich und Nutzerliste. */
export function SoftwareUsersTab({
  software,
  onReload,
  setMessage,
}: {
  software: Software;
  onReload: () => void;
  setMessage: SetMessage;
}) {
  const [quotaId, setQuotaId] = useState<number | null>(software.quotas[0]?.id ?? null);
  const [groups, setGroups] = useState<Group[] | null>(null);
  const [items, setItems] = useState<Mismatch[]>([]);
  const [users, setUsers] = useState<SoftwareUser[] | null>(null);
  const [round, setRound] = useState(0);
  const quota = software.quotas.find((entry) => entry.id === quotaId) ?? null;

  useEffect(() => {
    let active = true;
    fetchGroups(software.id).then(
      (next) => active && setGroups(next),
      () => active && setGroups([]),
    );
    fetchMismatches(software.id).then(
      (next) => active && setItems(next),
      () => active && setItems([]),
    );
    return () => {
      active = false;
    };
  }, [software.id, round]);

  useEffect(() => {
    let active = true;
    if (quotaId !== null) {
      fetchUsers(software.id, quotaId).then(
        (next) => active && setUsers(next.items),
        () => active && setUsers([]),
      );
    }
    return () => {
      active = false;
    };
  }, [software.id, quotaId, round]);

  const changed = () => {
    setRound((value) => value + 1);
    onReload();
  };

  if (software.quotas.length === 0 || quota === null) {
    return (
      <p className="panel panel-empty">
        Noch kein Kontingent eingetragen. Leg in der Übersicht unter „Kontingente“ eins an.
      </p>
    );
  }
  const quotaItems = items.filter((item) => item.quota_id === quota.id);
  return (
    <div className="project-grid">
      {software.quotas.length > 1 && (
        <section className="panel project-full" aria-labelledby="sw-kontingent-wahl">
          <h2 id="sw-kontingent-wahl" className="visually-hidden">
            Kontingent wählen
          </h2>
          <div className="detail-body settings-form">
            {software.quotas.length <= 4 ? (
              <Segmented
                label="Kontingent"
                value={String(quota.id)}
                options={software.quotas.map((entry) => ({
                  value: String(entry.id),
                  label: `${entry.name} ${usageText(entry.assigned, entry.quantity)}`,
                }))}
                onChange={(value) => setQuotaId(Number(value))}
              />
            ) : (
              <Field label="Kontingent">
                {(control) => (
                  <select
                    {...control}
                    value={quota.id}
                    onChange={(e) => setQuotaId(Number(e.target.value))}
                  >
                    {software.quotas.map((entry) => (
                      <option key={entry.id} value={entry.id}>
                        {entry.name} · {usageText(entry.assigned, entry.quantity)}
                      </option>
                    ))}
                  </select>
                )}
              </Field>
            )}
          </div>
        </section>
      )}
      <section className="panel project-wide" aria-labelledby="sw-kontingent-info">
        <div className="panel-head">
          <h2 id="sw-kontingent-info">
            {software.is_package ? `Kontingent „${quota.name}“` : "Lizenz"}
          </h2>
        </div>
        <div className="detail-body">
          <dl className="facts">
            <div>
              <dt>Modell</dt>
              <dd>
                {MODEL_LABELS[quota.model]} · {ACQUISITION_LABELS[quota.acquisition]}
              </dd>
            </div>
            <div>
              <dt>Vergeben</dt>
              <dd>
                {usageText(quota.assigned, quota.quantity)}
                <UsageBar assigned={quota.assigned} quantity={quota.quantity} />
              </dd>
            </div>
            <div>
              <dt>Offene Abweichungen</dt>
              <dd>{quotaItems.filter((item) => !item.decided).length}</dd>
            </div>
          </dl>
        </div>
      </section>
      {groups && (
        <GroupsPanel
          software={software}
          groups={groups}
          quotaId={quota.id}
          onGroups={setGroups}
          onSynced={changed}
          setMessage={setMessage}
        />
      )}
      <CredentialsPanel software={software} />
      <MismatchesPanel
        software={software}
        items={quotaItems}
        onItems={(next) => {
          setItems(next);
          changed();
        }}
        setMessage={setMessage}
      />
      {users && (
        <UsersPanel
          software={software}
          quotaId={quota.id}
          users={users}
          onUsers={setUsers}
          onChanged={changed}
          setMessage={setMessage}
        />
      )}
    </div>
  );
}
