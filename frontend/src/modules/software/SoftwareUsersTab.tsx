/** Reiter „Nutzer & Lizenzen“: Kontingent wählen, Stand, Personen und (zugeklappt) Einrichtung. */
import { useCallback, useEffect, useState, type FormEvent, type ReactNode } from "react";
import { errorText, formatDateTime } from "../../api";
import { ComboField, type ComboItem } from "../../components/ComboField";
import { ConfirmButton } from "../../components/ConfirmDialog";
import type { FeedbackMessage } from "../../components/Feedback";
import { ChoiceCards, Field, Segmented } from "../../components/Field";
import { PHONE_QUERY, useMediaQuery } from "../../components/FilterBar";
import { InfoTip } from "../../components/InfoTip";
import { Link } from "../../components/Link";
import { Loading } from "../../components/Loading";
import { LICENSING_PACKAGES_PATH } from "../../navigation";
import { useSearchParam } from "../../router";
import { replaceParams } from "../monitoring/fortigate/params";
import {
  acceptEmptyGroup,
  addGroup,
  fetchGroups,
  fetchPersons,
  MODEL_LABELS,
  PURPOSE_LABELS,
  removeGroup,
  searchGroups,
  softwarePath,
  syncSoftware,
  quotaUsage,
  usageText,
  type Group,
  type GroupPurpose,
  type Quota,
  type QuotaPersons,
  type Software,
} from "./api";
import { ChangeHistory } from "./ChangeHistory";
import { LeaderSection } from "./LeaderSection";
import { NumberPanel } from "./NumberPanel";
import { Dialog, UsageBar } from "./parts";
import { PersonsPanel } from "./PersonsPanel";
import { CredentialsPanel, useCredentials } from "./SoftwareLifecycle";

type SetMessage = (message: FeedbackMessage | null) => void;

/** „das Paket „E3““ oder, ohne Leserecht in der Lizenzverwaltung, „ein Paket“. */
const packageText = (name: string) => (name ? `das Paket „${name}“` : "ein Paket");

interface GroupItem extends ComboItem {
  oid: string;
  package: string | null;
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
  // Lizenzgruppen passen nur zu Kontingenten mit Personenliste
  const listed = software.quotas.filter((entry) => !entry.by_number);
  const [purpose, setPurpose] = useState<GroupPurpose>(listed.length > 0 ? "lizenz" : "sso");
  const [quota, setQuota] = useState<string>(
    listed.some((entry) => entry.id === quotaId) ? String(quotaId) : "",
  );
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const search = useCallback(
    (query: string) =>
      searchGroups(query.trim()).then((hits) => ({
        items: hits.map((hit): GroupItem => ({
          id: hit.oid,
          label: hit.name,
          detail: hit.m365_package == null ? "" : "schon ein M365-Paket",
          oid: hit.oid,
          package: hit.m365_package ?? null,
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
            ...(listed.length > 0
              ? [
                  {
                    value: "lizenz" as const,
                    label: PURPOSE_LABELS.lizenz,
                    hint: "Wird mit der Nutzerliste des Kontingents abgeglichen.",
                  },
                ]
              : []),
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
                {listed.map((entry) => (
                  <option key={entry.id} value={entry.id}>
                    {entry.name}
                  </option>
                ))}
              </select>
            )}
          </Field>
        )}
        {purpose === "lizenz" && group && group.package !== null && (
          <p role="status" className="hint-box hint-warn">
            Diese Gruppe ist in der M365-Lizenzverwaltung schon {packageText(group.package)}.
            Microsoft-Lizenzen führst du dort. Trägst du sie hier auch ein, gibt es zwei Listen und
            zwei Abgleiche.
          </p>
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

/** Kontingent wählen: am PC als Umschalter, am Handy und bei vielen als Auswahl. */
function QuotaChoice({
  software,
  quota,
  onChange,
}: {
  software: Software;
  quota: Quota;
  onChange: (id: number) => void;
}) {
  const phone = useMediaQuery(PHONE_QUERY);
  if (software.quotas.length < 2) {
    return null;
  }
  const label = (entry: Quota) => `${entry.name} · ${quotaUsage(entry)}`;
  return software.quotas.length <= 4 && !phone ? (
    <Segmented
      label="Kontingent"
      value={String(quota.id)}
      options={software.quotas.map((entry) => ({ value: String(entry.id), label: label(entry) }))}
      onChange={(value) => onChange(Number(value))}
    />
  ) : (
    <Field label="Kontingent">
      {(control) => (
        <select {...control} value={quota.id} onChange={(e) => onChange(Number(e.target.value))}>
          {software.quotas.map((entry) => (
            <option key={entry.id} value={entry.id}>
              {label(entry)}
            </option>
          ))}
        </select>
      )}
    </Field>
  );
}

/** Stand des Kontingents: vergeben, frei, zu klären und wann abgeglichen. */
function QuotaStand({
  quota,
  data,
  canManage,
  syncing,
  onSync,
}: {
  quota: Quota;
  data: QuotaPersons;
  canManage: boolean;
  syncing: boolean;
  onSync: () => void;
}) {
  const assigned = data.items.filter((person) => person.in_list).length;
  const open = data.items.filter((person) => person.status === "offen").length;
  const free = quota.quantity === null ? null : quota.quantity - assigned;
  const compared = data.compare === "abgeglichen";
  return (
    <section className="panel sw-stand" aria-label="Stand des Kontingents">
      <dl className="sw-stand-numbers">
        <div className="sw-stand-usage">
          <dt>Vergeben</dt>
          <dd>
            {usageText(assigned, quota.quantity)}
            <UsageBar assigned={assigned} quantity={quota.quantity} />
          </dd>
        </div>
        {free !== null && (
          <div>
            <dt>{free < 0 ? "Zu viel vergeben" : "Frei"}</dt>
            <dd>{Math.abs(free)}</dd>
          </div>
        )}
        <div className={open > 0 ? "sw-stand-open" : undefined}>
          <dt>
            Zu klären <InfoTip term="software.abgleich" />
          </dt>
          <dd>{open > 0 || compared ? open : "–"}</dd>
        </div>
      </dl>
      <div className="sw-stand-sync">
        {data.leader === "gruppe" && <span className="pill pill-neutral">folgt der Gruppe</span>}
        <p className="small">
          {compared ? (
            `Abgleich mit Entra, Stand ${formatDateTime(data.synced_at)}`
          ) : (
            <span className={data.compare === "fehler" ? "pill pill-bad" : "pill pill-neutral"}>
              nicht abgeglichen
            </span>
          )}
        </p>
        {canManage && data.compare !== "keine_gruppe" && (
          <button
            type="button"
            className="button button-secondary"
            disabled={syncing}
            onClick={onSync}
          >
            {compared ? "Jetzt abgleichen" : "Erneut versuchen"}
          </button>
        )}
      </div>
    </section>
  );
}

function GroupsSection({
  software,
  groups,
  onAdd,
  onGroups,
  setMessage,
}: {
  software: Software;
  groups: Group[];
  onAdd: () => void;
  onGroups: (next: Group[]) => void;
  setMessage: SetMessage;
}) {
  const quotaName = new Map(software.quotas.map((quota) => [quota.id, quota.name]));
  return (
    <section aria-labelledby="sw-gruppen">
      <h3 id="sw-gruppen">
        Entra-Gruppen <InfoTip term="software.gruppe" />
      </h3>
      {groups.length === 0 ? (
        <p className="small">Noch keine Gruppe eingetragen.</p>
      ) : (
        <ul className="sw-groups">
          {groups.map((group) => (
            <li key={group.id}>
              <div>
                <strong className="mono">{group.name || group.group_oid}</strong>
                <span className="fg-sub">
                  {[
                    PURPOSE_LABELS[group.purpose],
                    group.member_count === null ? "" : `${group.member_count} Mitglieder`,
                    group.quota_id && software.quotas.length > 1
                      ? `Kontingent „${quotaName.get(group.quota_id) ?? ""}“`
                      : "",
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                </span>
                {group.m365_package != null && (
                  <span className="fg-sub">
                    Doppelt geführt: In der M365-Lizenzverwaltung ist sie{" "}
                    {packageText(group.m365_package)}. Dort wird sie geführt
                    {group.m365_package ? (
                      <>
                        , siehe <Link to={LICENSING_PACKAGES_PATH}>Pakete</Link>.
                      </>
                    ) : (
                      "."
                    )}
                  </span>
                )}
                {group.sync_error && <span className="field-error">{group.sync_error}</span>}
              </div>
              {software.can_manage && (
                <ConfirmButton
                  className="button button-secondary"
                  aria-label={`Gruppe ${group.name} entfernen`}
                  confirm={{
                    title: `Gruppe „${group.name}“ entfernen?`,
                    text: "Die Gruppe steht danach nicht mehr bei der Software. In Entra bleibt sie unverändert.",
                    action: "Entfernen",
                  }}
                  onConfirm={() =>
                    removeGroup(software.id, group.id).then(
                      (next) => {
                        onGroups(next);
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
        Die Werkbank liest die Gruppen stündlich und mit „Jetzt abgleichen“. In Entra ändert sie
        nichts.
      </p>
      {software.can_manage && (
        <div className="actions">
          <button type="button" className="button button-secondary" onClick={onAdd}>
            Gruppe hinzufügen
          </button>
        </div>
      )}
    </section>
  );
}

/** Gruppen und Unternehmens-App; zugeklappt, solange nichts davon Aufmerksamkeit braucht. */
function SetupPanel({
  software,
  leader,
  groups,
  failed,
  ...actions
}: {
  software: Software;
  /** Abschnitt „Wer die Liste führt“ des gewählten Kontingents */
  leader: ReactNode;
  groups: Group[] | null;
  failed: boolean;
  onAdd: () => void;
  onGroups: (next: Group[]) => void;
  setMessage: SetMessage;
}) {
  const credentials = useCredentials(software);
  const expiring =
    credentials?.items.some((item) => ["abgelaufen", "dringend", "warnung"].includes(item.level)) ??
    false;
  const broken = groups?.some((group) => group.sync_error) ?? false;
  const [chosen, setChosen] = useState<boolean | null>(null);
  const open = chosen ?? (broken || expiring || failed);
  return (
    <details className="panel sw-setup" open={open}>
      <summary
        onClick={(event) => {
          event.preventDefault();
          setChosen(!open);
        }}
      >
        <span className="sw-setup-title">Einrichtung</span>
        <span className="small">
          {groups === null
            ? "Entra-Gruppen"
            : groups.length === 0
              ? "Keine Entra-Gruppe"
              : groups.length === 1
                ? "1 Entra-Gruppe"
                : `${groups.length} Entra-Gruppen`}{" "}
          und Unternehmens-App
        </span>
        {broken && <span className="pill pill-bad">Gruppe nicht lesbar</span>}
        {expiring && <span className="pill pill-todo">Zertifikat oder Secret läuft ab</span>}
      </summary>
      <div className="sw-setup-body">
        {failed && <p className="hint-box hint-bad">Die Gruppen ließen sich nicht laden.</p>}
        {groups && <GroupsSection software={software} groups={groups} {...actions} />}
        {leader}
        {credentials && <CredentialsPanel data={credentials} />}
      </div>
    </details>
  );
}

export function SoftwareUsersTab({
  software,
  onReload,
  setMessage,
}: {
  software: Software;
  onReload: () => void;
  setMessage: SetMessage;
}) {
  const wanted = useSearchParam("kontingent");
  const quota =
    software.quotas.find((entry) => String(entry.id) === wanted) ?? software.quotas[0] ?? null;
  const quotaId = quota?.id ?? null;
  const byNumber = quota?.by_number ?? false;
  const [groups, setGroups] = useState<Group[] | null>(null);
  const [groupsFailed, setGroupsFailed] = useState(false);
  const [persons, setPersons] = useState<QuotaPersons | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [round, setRound] = useState(0);
  const [syncing, setSyncing] = useState(false);
  const [adding, setAdding] = useState(false);
  // Den Verlauf erst laden, wenn ihn jemand aufklappt
  const [historyOpen, setHistoryOpen] = useState(false);

  useEffect(() => {
    let active = true;
    fetchGroups(software.id).then(
      (next) => {
        if (active) {
          setGroups(next);
          setGroupsFailed(false);
        }
      },
      () => active && setGroupsFailed(true),
    );
    return () => {
      active = false;
    };
  }, [software.id, round]);

  useEffect(() => {
    let active = true;
    if (quotaId !== null && !byNumber) {
      fetchPersons(software.id, quotaId).then(
        (next) => {
          if (active) {
            setPersons(next);
            setFailed(null);
          }
        },
        (problem: unknown) =>
          active && setFailed(errorText(problem, "Die Personen ließen sich nicht laden.")),
      );
    }
    return () => {
      active = false;
    };
  }, [software.id, quotaId, byNumber, round]);

  if (quota === null) {
    return (
      <p className="panel panel-empty">
        Noch kein Kontingent eingetragen. Leg in der Übersicht unter „Kontingente“ eins an.
      </p>
    );
  }

  const changed = () => {
    setRound((value) => value + 1);
    onReload();
  };
  const sync = () => {
    setSyncing(true);
    syncSoftware(software.id)
      .then((next) => {
        changed();
        const broken = next.filter((group) => group.sync_error);
        setMessage(
          broken.length > 0
            ? {
                kind: "alert",
                text: `Nicht lesbar: ${broken.map((group) => group.name || group.group_oid).join(", ")}.`,
              }
            : { kind: "status", text: "Gruppen und Konten sind neu gelesen." },
        );
      })
      .catch((problem: unknown) =>
        setMessage({ kind: "alert", text: errorText(problem, "Der Abgleich ist fehlgeschlagen.") }),
      )
      .finally(() => setSyncing(false));
  };
  // Beim Wechsel des Kontingents nie die Personen des vorigen zeigen
  const data = persons?.quota_id === quota.id ? persons : null;
  const canManage = software.can_manage;
  return (
    <div className="sw-tab">
      {!canManage && (
        <p className="hint-box">
          Du hast hier nur Lesezugriff: Du siehst alles, kannst aber nichts ändern.
        </p>
      )}
      <div className="sw-quota">
        <QuotaChoice
          software={software}
          quota={quota}
          onChange={(id) => replaceParams({ kontingent: String(id), auswahl: "" })}
        />
        <p className="small">
          {MODEL_LABELS[quota.model]}. Menge und Preis stehen in der{" "}
          <Link to={softwarePath(software.id)}>Übersicht</Link>.
        </p>
      </div>
      {byNumber && (
        <NumberPanel
          key={quota.id}
          softwareId={software.id}
          quota={quota}
          canManage={canManage}
          onChanged={changed}
          setMessage={setMessage}
        />
      )}
      {failed && !byNumber && (
        <div className="hint-box hint-bad sw-hint" role="alert">
          <p>{failed}</p>
          <button type="button" className="button button-secondary" onClick={changed}>
            Erneut laden
          </button>
        </div>
      )}
      {!data && !failed && !byNumber && <Loading page />}
      {data && !byNumber && (
        <>
          <QuotaStand
            quota={quota}
            data={data}
            canManage={canManage}
            syncing={syncing}
            onSync={sync}
          />
          {data.compare === "fehler" && (
            <p className="hint-box hint-bad" role="alert">
              <strong>
                {data.failed_groups.length === 1
                  ? `Die Gruppe „${data.failed_groups[0]}“ ließ sich nicht lesen.`
                  : `Diese Gruppen ließen sich nicht lesen: ${data.failed_groups.join(", ")}.`}
              </strong>{" "}
              {data.leader === "gruppe"
                ? "Die Liste bleibt auf dem letzten Stand, bis der Abgleich wieder klappt."
                : "Wer nicht zur Gruppe passt, ist deshalb gerade nicht zu sehen."}
            </p>
          )}
          {data.compare === "abgeglichen" && data.empty_since && (
            <div className="hint-box hint-bad sw-hint" role="alert">
              <p>
                <strong>Die Gruppe ist seit {formatDateTime(data.empty_since)} leer.</strong> Das
                kann ein Versehen sein, deshalb hat die Werkbank niemanden aus der Liste genommen.
              </p>
              {canManage && (
                <ConfirmButton
                  className="button button-danger"
                  confirm={{
                    title: "Ist die Gruppe wirklich leer?",
                    text: `Die Liste von „${quota.name}“ ist danach leer, alle Lizenzen sind frei. „Seit“ und Notizen gehen verloren.`,
                    action: "Liste leeren",
                    danger: true,
                  }}
                  onConfirm={() =>
                    acceptEmptyGroup(software.id, quota.id).then(
                      () => {
                        setMessage({ kind: "status", text: "Die Liste ist leer." });
                        changed();
                      },
                      (problem: unknown) =>
                        setMessage({
                          kind: "alert",
                          text: errorText(problem, "Die Liste ließ sich nicht leeren."),
                        }),
                    )
                  }
                >
                  Gruppe ist wirklich leer
                </ConfirmButton>
              )}
            </div>
          )}
          {data.compare === "keine_gruppe" && (
            <div className="hint-box sw-hint">
              <p>Ohne Lizenzgruppe prüft die Werkbank nur, ob die Konten noch aktiv sind.</p>
              {canManage && (
                <button
                  type="button"
                  className="button button-secondary"
                  onClick={() => setAdding(true)}
                >
                  Lizenzgruppe eintragen
                </button>
              )}
            </div>
          )}
          <PersonsPanel
            key={quota.id}
            softwareId={software.id}
            quota={quota}
            otherQuotas={software.quotas.filter(
              (entry) => entry.id !== quota.id && entry.leader !== "gruppe" && !entry.by_number,
            )}
            data={data}
            canManage={canManage}
            onChanged={changed}
            setMessage={setMessage}
          />
        </>
      )}
      {(data || byNumber) && (
        <details className="panel sw-setup" key={`verlauf-${quota.id}`}>
          <summary onClick={() => setHistoryOpen(true)}>
            <span className="sw-setup-title">Verlauf</span>
            <span className="small">
              {byNumber
                ? "Änderungen der letzten 12 Monate"
                : "Zu- und Abgänge der letzten 12 Monate"}
            </span>
          </summary>
          <div className="sw-history-body">
            {historyOpen && (
              <ChangeHistory
                softwareId={software.id}
                quotaId={quota.id}
                round={byNumber ? quota : data}
              />
            )}
          </div>
        </details>
      )}
      <SetupPanel
        software={software}
        leader={
          byNumber ? null : (
            <LeaderSection
              key={quota.id}
              softwareId={software.id}
              quota={quota}
              comparable={data?.compare === "abgeglichen"}
              canManage={canManage}
              onChanged={changed}
              setMessage={setMessage}
            />
          )
        }
        groups={groups}
        failed={groupsFailed}
        onAdd={() => setAdding(true)}
        onGroups={(next) => {
          setGroups(next);
          changed();
        }}
        setMessage={setMessage}
      />
      {adding && (
        <AddGroupDialog
          software={software}
          quotaId={quota.id}
          onClose={() => setAdding(false)}
          onSaved={(next) => {
            setGroups(next);
            changed();
            setAdding(false);
            setMessage({ kind: "status", text: "Die Gruppe ist hinzugefügt und gelesen." });
          }}
        />
      )}
    </div>
  );
}
