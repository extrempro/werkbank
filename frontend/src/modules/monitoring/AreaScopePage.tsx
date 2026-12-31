import { useEffect, useState } from "react";
import { errorText } from "../../api";
import { BackLink } from "../../components/BackLink";
import { ComboField, type ComboItem } from "../../components/ComboField";
import { useConfirm } from "../../components/ConfirmDialog";
import { Feedback, type FeedbackMessage } from "../../components/Feedback";
import { Field } from "../../components/Field";
import { IconButton } from "../../components/IconButton";
import { InfoTip } from "../../components/InfoTip";
import { Loading } from "../../components/Loading";
import type { HelpKey } from "../../help/terms";
import { PrefixEditor } from "./AreasAdminPage";
import type { AreaChoice, AreaChoices } from "./AreaPicker";

/* IT-Monitoring › Bereich pflegen (spec.md 8b): Wer im Bereich pflegen darf (NetBird:
   „Bestätigen“, Zabbix: „Pflegen“), ändert dessen Gruppen und Präfixe. Neues darf keinen anderen
   Bereich treffen; das prüft der Server und nennt den Grund. Name und Rechte bleiben bei der
   Verwaltung. Gemeinsame Seite, je Quelle über `AreaScopeConfig`. */

export interface ScopeRef {
  id: string;
  name: string;
}

export interface AreaScope {
  id: number;
  name: string;
  all_groups: boolean;
  groups: ScopeRef[];
  prefixes: string[];
  /** Gruppen aus der Quelle; count: Peers bzw. Hosts; taken: gehört zu einem anderen Bereich */
  catalog: (ScopeRef & { count: number; taken: boolean })[];
  /** nur NetBird */
  policy_prefixes?: string[];
  policies?: ScopeRef[];
}

export interface AreaScopeInput {
  groups: ScopeRef[];
  prefixes: string[];
  policy_prefixes?: string[];
}

export interface AreaScopeConfig {
  idPrefix: string;
  moduleLabel: string;
  backTo: string;
  backLabel: string;
  term: HelpKey;
  prefixTerm: HelpKey;
  group: { one: string; many: string; all: string };
  /** Einheit der Zahl je Gruppe */
  object: { one: string; many: string };
  prefixPlaceholder: string;
  /** Wer pflegt (für den Hinweis ohne Bereich) */
  whoMaintains: string;
  canMaintain: (area: AreaChoice) => boolean;
  fetchMe: () => Promise<AreaChoices>;
  fetchScope: (areaId: number) => Promise<AreaScope>;
  updateScope: (areaId: number, body: AreaScopeInput) => Promise<AreaScope>;
  /** Präfixe für Policies (NetBird) */
  policies?: { term: HelpKey; note: string; placeholder: string };
}

interface Draft {
  groups: ScopeRef[];
  prefixes: string[];
  policy_prefixes: string[];
}

const draftOf = (scope: AreaScope): Draft => ({
  groups: scope.groups,
  prefixes: scope.prefixes,
  policy_prefixes: scope.policy_prefixes ?? [],
});

const same = (a: Draft, b: Draft) => JSON.stringify(a) === JSON.stringify(b);

function wantedArea(): number | null {
  const value = new URLSearchParams(window.location.search).get("bereich") ?? "";
  return /^\d{1,9}$/.test(value) ? Number(value) : null;
}

interface GroupItem extends ComboItem {
  id: string;
}

export function AreaScopePage({ config }: { config: AreaScopeConfig }) {
  const [me, setMe] = useState<AreaChoices | null>(null);
  const [areaId, setAreaId] = useState<number | null>(wantedArea);
  const [scope, setScope] = useState<AreaScope | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<FeedbackMessage | null>(null);
  const [busy, setBusy] = useState(false);
  const [ask, dialog] = useConfirm();

  const mine = (me?.areas ?? []).filter((area) => area.own && config.canMaintain(area));

  useEffect(() => {
    let active = true;
    config.fetchMe().then(
      (value) => active && setMe(value),
      (caught: unknown) =>
        active && setError(errorText(caught, "Deine Bereiche konnten nicht geladen werden.")),
    );
    return () => {
      active = false;
    };
  }, [config]);

  // Ohne Wahl in der Adresse: der erste Bereich, den du pflegst
  const current = areaId ?? mine[0]?.id ?? null;

  useEffect(() => {
    if (current === null) {
      return;
    }
    let active = true;
    config.fetchScope(current).then(
      (value) => {
        if (active) {
          setScope(value);
          setDraft(draftOf(value));
          setError(null);
        }
      },
      (caught: unknown) =>
        active && setError(errorText(caught, "Der Bereich konnte nicht geladen werden.")),
    );
    return () => {
      active = false;
    };
  }, [current, config]);

  const choose = (next: number) => {
    setAreaId(next);
    const url = new URL(window.location.href);
    url.searchParams.set("bereich", String(next));
    window.history.replaceState(window.history.state, "", url);
  };

  const change = (patch: Partial<Draft>) =>
    setDraft((value) => (value ? { ...value, ...patch } : value));

  const save = () => {
    if (!scope || !draft) {
      return;
    }
    ask(
      {
        title: `Umfang von „${scope.name}“ speichern?`,
        text: `Was der Bereich zeigt (${config.object.many}${config.policies ? ", Policies und zu bestätigende Änderungen" : ", Warnungen und Berichte"}), richtet sich danach. Wer den Bereich sieht, sieht dann genau das.`,
        action: "Speichern",
      },
      () => {
        setBusy(true);
        return config
          .updateScope(
            scope.id,
            config.policies ? draft : { groups: draft.groups, prefixes: draft.prefixes },
          )
          .then((value) => {
            setScope(value);
            setDraft(draftOf(value));
            setMessage({ kind: "status", text: `Der Bereich „${value.name}“ wurde gespeichert.` });
          })
          .catch((caught: unknown) =>
            setMessage({
              kind: "alert",
              text: errorText(caught, "Der Bereich konnte nicht gespeichert werden."),
            }),
          )
          .finally(() => setBusy(false));
      },
    );
  };

  const groupItems: GroupItem[] = (scope?.catalog ?? [])
    .filter((group) => !group.taken)
    .map((group) => ({
      id: group.id,
      label: group.name,
      detail: group.count === 1 ? `1 ${config.object.one}` : `${group.count} ${config.object.many}`,
    }));
  const search = (query: string) => {
    const text = query.trim().toLowerCase();
    const found = text
      ? groupItems.filter((item) => item.label.toLowerCase().includes(text))
      : groupItems;
    return Promise.resolve({ items: found.slice(0, 50), total: found.length });
  };
  const takenCount = (scope?.catalog ?? []).filter((group) => group.taken).length;

  return (
    <div className="page">
      <BackLink to={config.backTo}>{config.backLabel}</BackLink>
      <header className="page-head">
        <div>
          <p className="module-label">{config.moduleLabel}</p>
          <h1>Bereich pflegen</h1>
          <p className="page-sub">
            {config.group.many} und Präfixe deines Bereichs. Was du ergänzt, darf zu keinem anderen
            Bereich gehören. <InfoTip term={config.term} />
          </p>
        </div>
      </header>
      <Feedback message={message} onClose={() => setMessage(null)} />
      {error && (
        <p role="alert" className="hint-box hint-bad">
          {error}
        </p>
      )}
      {me && mine.length === 0 && !error && <p className="hint-box">{config.whoMaintains}</p>}
      {mine.length > 1 && (
        <div className="filter-bar filter-bar-plain">
          <div className="filter-row">
            <Field label="Bereich" id={`${config.idPrefix}-area`}>
              {(control) => (
                <select
                  {...control}
                  value={current ?? ""}
                  onChange={(event) => choose(Number(event.target.value))}
                >
                  {mine.map((area) => (
                    <option key={area.id} value={area.id}>
                      {area.name}
                    </option>
                  ))}
                </select>
              )}
            </Field>
          </div>
        </div>
      )}
      {current !== null && scope?.id !== current && !error && <Loading page />}
      {scope && draft && scope.id === current && (
        <section className="panel" aria-labelledby={`${config.idPrefix}-title`}>
          <div className="panel-head">
            <h2 id={`${config.idPrefix}-title`}>{scope.name}</h2>
          </div>
          <div className="detail-body">
            {scope.all_groups ? (
              <p className="hint-box">
                Der Bereich umfasst „{config.group.all}“. Das ändert nur die Verwaltung.
              </p>
            ) : (
              <form
                noValidate
                onSubmit={(event) => {
                  event.preventDefault();
                  save();
                }}
              >
                <fieldset className="mon-area-set">
                  <legend className="field-label">{config.group.many}</legend>
                  <ComboField<GroupItem>
                    id={`${config.idPrefix}-groups`}
                    label={`${config.group.one} hinzufügen`}
                    value={null}
                    onChange={(item) =>
                      item &&
                      change({ groups: [...draft.groups, { id: item.id, name: item.label }] })
                    }
                    search={search}
                    exclude={draft.groups.map((group) => group.id)}
                    unit={config.group.many}
                    placeholder={`Name der ${config.group.one}`}
                    hint={
                      takenCount > 0
                        ? `Zur Wahl stehen nur ${config.group.many} ohne anderen Bereich; ${takenCount === 1 ? `1 ${config.group.one} gehört` : `${takenCount} ${config.group.many} gehören`} schon zu einem.`
                        : `Ein ${config.object.one} gehört zum Bereich, wenn er in einer dieser ${config.group.many} ist.`
                    }
                    nothingFound={() => `Keine freie ${config.group.one} gefunden.`}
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
                              change({
                                groups: draft.groups.filter((entry) => entry.id !== group.id),
                              })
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
                    catalog={scope.catalog}
                    noun={{ one: config.group.one, many: config.group.many }}
                    term={config.prefixTerm}
                    placeholder={config.prefixPlaceholder}
                  />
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
                      catalog={scope.policies ?? []}
                      noun={{ one: "Policy", many: "Policies" }}
                      term={config.policies.term}
                      placeholder={config.policies.placeholder}
                    />
                  </fieldset>
                )}
                <div className="form-actions">
                  <button
                    type="submit"
                    className="button button-primary"
                    disabled={busy || same(draft, draftOf(scope))}
                  >
                    Speichern
                  </button>
                  <button
                    type="button"
                    className="button button-secondary"
                    disabled={busy || same(draft, draftOf(scope))}
                    onClick={() => setDraft(draftOf(scope))}
                  >
                    Verwerfen
                  </button>
                </div>
              </form>
            )}
          </div>
        </section>
      )}
      {dialog}
    </div>
  );
}
