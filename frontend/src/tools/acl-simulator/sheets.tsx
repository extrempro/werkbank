/** Fenster des ACL-Simulators: Eintrag (Windows, Linux), Person oder Gruppe, Vererbung. */

import { useMemo, useState, type FormEvent } from "react";
import { CopyButton } from "../../components/CopyButton";
import { DetailSheet } from "../../components/DetailSheet";
import { CheckChips, ChoiceCards, Field, Segmented } from "../../components/Field";
import { InfoTip } from "../../components/InfoTip";
import { icaclsCommand, setfaclCommand } from "./commands";
import {
  APPLIES_TO,
  ARRIVAL_LABELS,
  RIGHTS,
  RIGHT_SETS,
  SPECIAL,
  SPECIAL_LABELS,
  appliesToOf,
  arrivalMap,
  descendants,
  flatTree,
  nodeOf,
  principalName,
  type Ace,
  type AppliesTo,
  type Perm,
  type Principal,
  type Right,
  type RightSet,
  type Scenario,
} from "./engine";
import {
  inheritedCopies,
  linuxNameOf,
  newId,
  referencesOf,
  resolveCapitalX,
  type AclScope,
} from "./ops";

/** Vorschau „Wo kommt der Eintrag an?“ für den ganzen Baum. */
function Preview({ scenario, labels }: { scenario: Scenario; labels: Map<string, string> }) {
  return (
    <section className="acl-preview" aria-labelledby="acl-preview-title">
      <h3 id="acl-preview-title">Wo kommt der Eintrag an?</h3>
      <ul className="acl-preview-list">
        {flatTree(scenario).map(({ node, depth }) => {
          const label = labels.get(node.id) ?? "nicht betroffen";
          return (
            <li
              key={node.id}
              style={{ paddingLeft: `${depth * 14}px` }}
              className={`acl-arrival acl-arrival-${toneOf(label)}`}
            >
              <span className="acl-preview-name">{node.name}</span>
              <span className="acl-arrival-label">{label}</span>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

function toneOf(label: string): string {
  if (label.startsWith("gilt")) return "gilt";
  if (label === "reicht nur weiter" || label === "nur neu Angelegtes") return "weiter";
  if (label === "Vererbung aus") return "aus";
  if (label === "kommt nicht an") return "nicht";
  return "keine";
}

function principalOptions(scenario: Scenario, withSpecial: boolean) {
  const list = scenario.principals
    .filter((principal) => !principal.root)
    .map((principal) => ({
      value: principal.id,
      label: `${principal.name} (${principal.kind === "group" ? "Gruppe" : "Person"})`,
    }));
  if (!withSpecial) return list;
  return [
    ...list,
    ...[SPECIAL.everyone, SPECIAL.authenticated, SPECIAL.creatorOwner, SPECIAL.ownerRights].map(
      (id) => ({
        value: id,
        label: SPECIAL_LABELS[id] ?? id,
      }),
    ),
  ];
}

const SET_ORDER: (RightSet | "special")[] = [
  "full",
  "modify",
  "read_execute",
  "list_folder",
  "read",
  "write",
  "special",
];

function setOf(rights: readonly Right[], ace: Pick<Ace, "oi" | "ci">): RightSet | "special" {
  const have = new Set(rights);
  for (const id of ["full", "modify", "read_execute", "read", "write"] as RightSet[]) {
    const list = RIGHT_SETS[id].rights;
    if (list.length === have.size && list.every((right) => have.has(right))) {
      return id === "read_execute" && ace.ci && !ace.oi ? "list_folder" : id;
    }
  }
  return "special";
}

/** Fenster „Eintrag bearbeiten“ für Windows. */
export function AceSheet({
  scenario,
  nodeId,
  ace,
  readOnly,
  onSave,
  onRemove,
  onClose,
}: {
  scenario: Scenario;
  nodeId: string;
  ace: Ace | null;
  readOnly: boolean;
  onSave: (ace: Ace) => void;
  onRemove: (aceId: string) => void;
  onClose: () => void;
}) {
  const node = nodeOf(scenario, nodeId);
  const folder = node.kind === "folder";
  const [draft, setDraft] = useState<Ace>(
    () =>
      ace ?? {
        id: newId("a"),
        type: "allow",
        principal: scenario.principals.find((p) => p.kind === "group")?.id ?? SPECIAL.everyone,
        rights: [...RIGHT_SETS.read_execute.rights],
        oi: folder,
        ci: folder,
        io: false,
        np: false,
      },
  );
  const set = (patch: Partial<Ace>) => setDraft((value) => ({ ...value, ...patch }));
  const applies = appliesToOf(draft).id;
  const rightSet = setOf(draft.rights, draft);
  const problem = draft.rights.length === 0 ? "Wähle mindestens ein Recht." : null;

  const labels = useMemo(() => {
    const map = arrivalMap(scenario, nodeId, draft);
    return new Map(
      [...map].map(([id, how]) => [id, how === "self" ? "gilt (hier)" : ARRIVAL_LABELS[how]]),
    );
  }, [scenario, nodeId, draft]);

  const chooseSet = (value: RightSet | "special") => {
    if (value === "special") return;
    const patch: Partial<Ace> = { rights: [...RIGHT_SETS[value].rights] };
    if (value === "list_folder" && folder) Object.assign(patch, { oi: false, ci: true, io: false });
    set(patch);
  };
  const chooseApplies = (value: AppliesTo) => {
    const entry = APPLIES_TO.find((option) => option.id === value);
    if (entry) set({ oi: entry.oi, ci: entry.ci, io: entry.io });
  };
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (problem || readOnly) return;
    onSave(folder ? draft : { ...draft, oi: false, ci: false, io: false, np: false });
  };

  return (
    <DetailSheet label={ace ? "Eintrag bearbeiten" : "Eintrag hinzufügen"} onClose={onClose}>
      <div className="detail-body acl-sheet">
        <p className="module-label">{node.name}</p>
        <h2>{ace ? "Eintrag bearbeiten" : "Eintrag hinzufügen"}</h2>
        <div className="acl-sheet-grid">
          <form className="settings-form" onSubmit={submit} noValidate>
            <fieldset className="acl-fieldset" disabled={readOnly}>
              <Segmented
                label="Typ"
                info={<InfoTip term="acl.verweigern" />}
                value={draft.type}
                options={[
                  { value: "allow", label: "Erlauben" },
                  { value: "deny", label: "Verweigern" },
                ]}
                onChange={(value) => set({ type: value })}
              />
              <Field label="Wer">
                {(control) => (
                  <select
                    {...control}
                    value={draft.principal}
                    onChange={(event) => set({ principal: event.target.value })}
                  >
                    {principalOptions(scenario, true).map((option) => (
                      <option key={option.value} value={option.value}>
                        {option.label}
                      </option>
                    ))}
                  </select>
                )}
              </Field>
              <Field
                label="Rechte"
                hint={
                  rightSet === "list_folder"
                    ? "„Ordnerinhalt anzeigen“ hat dieselben Einzelrechte wie „Lesen/Ausführen“, gilt aber nur für Ordner, nicht für Dateien."
                    : undefined
                }
              >
                {(control) => (
                  <select
                    {...control}
                    value={rightSet}
                    onChange={(event) => chooseSet(event.target.value as RightSet | "special")}
                  >
                    {SET_ORDER.filter((id) => folder || id !== "list_folder").map((id) => (
                      <option key={id} value={id} disabled={id === "special"}>
                        {id === "special" ? "Besondere Berechtigungen" : RIGHT_SETS[id].label}
                      </option>
                    ))}
                  </select>
                )}
              </Field>
              <details className="acl-details">
                <summary>Erweiterte Einzelrechte</summary>
                <CheckChips
                  legend="Einzelrechte"
                  value={draft.rights}
                  options={RIGHTS.map((right) => ({ value: right.id, label: right.label }))}
                  onChange={(rights) => set({ rights })}
                />
              </details>
              {folder ? (
                <>
                  <Field label="Gilt für" info={<InfoTip term="acl.gilt-fuer" />}>
                    {(control) => (
                      <select
                        {...control}
                        value={applies}
                        onChange={(event) => chooseApplies(event.target.value as AppliesTo)}
                      >
                        {APPLIES_TO.map((option) => (
                          <option key={option.id} value={option.id}>
                            {option.label} {option.short}
                          </option>
                        ))}
                      </select>
                    )}
                  </Field>
                  <label className="check-label">
                    <input
                      type="checkbox"
                      className="check"
                      checked={draft.np}
                      onChange={(event) => set({ np: event.target.checked })}
                    />
                    <span>
                      Nur eine Ebene (NP) <InfoTip term="acl.np" />
                    </span>
                  </label>
                </>
              ) : (
                <p className="hint-box">
                  An einer Datei gibt es kein „Gilt für“: Der Eintrag gilt nur für diese Datei.
                </p>
              )}
            </fieldset>
            {problem && (
              <p role="alert" className="hint-box hint-bad">
                {problem}
              </p>
            )}
            <div className="acl-command">
              <span className="field-label">Entspricht</span>
              <code className="mono acl-command-text">
                {icaclsCommand(scenario, nodeId, draft)}
              </code>
              <CopyButton value={icaclsCommand(scenario, nodeId, draft)} label="Befehl kopieren" />
            </div>
            {!readOnly && (
              <div className="actions acl-actions">
                <button type="submit" className="button button-primary">
                  Übernehmen
                </button>
                <button type="button" className="button button-secondary" onClick={onClose}>
                  Abbrechen
                </button>
                {ace && (
                  <button
                    type="button"
                    className="button button-danger"
                    onClick={() => onRemove(ace.id)}
                  >
                    Entfernen
                  </button>
                )}
              </div>
            )}
          </form>
          <Preview scenario={scenario} labels={labels} />
        </div>
      </div>
    </DetailSheet>
  );
}

/** Was ein Linux-Eintrag betrifft. */
export type LinuxTarget =
  | { kind: "base"; field: "user_obj" | "group_obj" | "other" | "mask"; scope: AclScope }
  | { kind: "named"; id: string | null; scope: AclScope };

const BASE_LABELS = {
  user_obj: "Besitzer (user::)",
  group_obj: "Besitzende Gruppe (group::)",
  other: "Alle anderen (other::)",
  mask: "Maske (mask::)",
} as const;

/** Fenster „Eintrag bearbeiten“ für Linux. */
export function LinuxSheet({
  scenario,
  nodeId,
  target,
  readOnly,
  onSaveBase,
  onSaveNamed,
  onRemove,
  onClose,
}: {
  scenario: Scenario;
  nodeId: string;
  target: LinuxTarget;
  readOnly: boolean;
  onSaveBase: (
    field: "user_obj" | "group_obj" | "other" | "mask",
    scopes: AclScope[],
    perm: Perm,
  ) => void;
  onSaveNamed: (
    entry: { id: string; tag: "user" | "group"; principal: string; perm: Perm },
    scopes: AclScope[],
  ) => void;
  onRemove: (entryId: string, scope: AclScope) => void;
  onClose: () => void;
}) {
  const node = nodeOf(scenario, nodeId);
  const folder = node.kind === "folder";
  const acl =
    target.scope === "default" && node.linux.default ? node.linux.default : node.linux.access;
  const existing =
    target.kind === "named" ? (acl.entries.find((entry) => entry.id === target.id) ?? null) : null;
  const initial: Perm =
    target.kind === "base"
      ? target.field === "mask"
        ? (acl.mask ?? "rwx")
        : acl[target.field]
      : (existing?.perm ?? "r-x");
  const [who, setWho] = useState<string>(
    existing?.principal ?? scenario.principals.find((p) => p.kind === "group" && !p.root)?.id ?? "",
  );
  const [bits, setBits] = useState(() => ({
    r: initial.includes("r"),
    w: initial.includes("w"),
    x: initial.includes("x"),
    X: false,
  }));
  const [scope, setScope] = useState<"access" | "default" | "both">(target.scope);
  const principal = scenario.principals.find((p) => p.id === who);
  const perm = resolveCapitalX(bits, node);
  const scopes: AclScope[] = !folder
    ? ["access"]
    : scope === "both"
      ? ["access", "default"]
      : [scope];
  const tagLabel = target.kind === "base" ? BASE_LABELS[target.field] : null;
  const command =
    target.kind === "base"
      ? setfaclCommand(scenario, nodeId, { tag: target.field, perm }, folder ? scope : "access")
      : principal
        ? setfaclCommand(
            scenario,
            nodeId,
            { tag: principal.kind, principal: principal.id, perm },
            folder ? scope : "access",
          )
        : "";
  const labels = new Map<string, string>();
  if (scopes.includes("access")) labels.set(nodeId, "gilt (hier)");
  if (scopes.includes("default")) {
    for (const { node: child } of descendants(scenario, nodeId))
      labels.set(child.id, "nur neu Angelegtes");
  }

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (readOnly) return;
    if (target.kind === "base") onSaveBase(target.field, scopes, perm);
    else if (principal)
      onSaveNamed(
        { id: existing?.id ?? newId("e"), tag: principal.kind, principal: principal.id, perm },
        scopes,
      );
  };

  return (
    <DetailSheet
      label={existing || target.kind === "base" ? "Eintrag bearbeiten" : "Eintrag hinzufügen"}
      onClose={onClose}
    >
      <div className="detail-body acl-sheet">
        <p className="module-label">{node.name}</p>
        <h2>{existing || target.kind === "base" ? "Eintrag bearbeiten" : "Eintrag hinzufügen"}</h2>
        <div className="acl-sheet-grid">
          <form className="settings-form" onSubmit={submit} noValidate>
            <fieldset className="acl-fieldset" disabled={readOnly}>
              {tagLabel ? (
                <p>
                  <strong>{tagLabel}</strong>
                  {target.kind === "base" && target.field === "mask" && (
                    <InfoTip term="acl.maske" />
                  )}
                </p>
              ) : (
                <Field label="Wer">
                  {(control) => (
                    <select
                      {...control}
                      value={who}
                      disabled={Boolean(existing)}
                      onChange={(event) => setWho(event.target.value)}
                    >
                      {principalOptions(scenario, false).map((option) => (
                        <option key={option.value} value={option.value}>
                          {option.label}
                        </option>
                      ))}
                    </select>
                  )}
                </Field>
              )}
              <CheckChips
                legend="Rechte"
                value={(["r", "w", "x", "X"] as const).filter((bit) => bits[bit])}
                options={[
                  { value: "r", label: "r – lesen" },
                  { value: "w", label: "w – schreiben" },
                  { value: "x", label: "x – ausführen" },
                  { value: "X", label: "X – x nur für Ordner" },
                ]}
                onChange={(list) =>
                  setBits({
                    r: list.includes("r"),
                    w: list.includes("w"),
                    x: list.includes("x"),
                    X: list.includes("X"),
                  })
                }
                hint={`Ergibt ${perm}.`}
              />
              {folder ? (
                <Segmented
                  label="Wirkt auf"
                  info={<InfoTip term="acl.default-acl" />}
                  value={scope}
                  options={[
                    { value: "access", label: "Diesen Ordner" },
                    { value: "default", label: "Neue Inhalte (Default-ACL)" },
                    { value: "both", label: "Beides" },
                  ]}
                  onChange={setScope}
                />
              ) : (
                <p className="hint-box">
                  An einer Datei gibt es kein „Wirkt auf“: Der Eintrag gilt nur für diese Datei.
                </p>
              )}
            </fieldset>
            {command && (
              <div className="acl-command">
                <span className="field-label">Entspricht</span>
                <code className="mono acl-command-text">{command}</code>
                <CopyButton value={command} label="Befehl kopieren" />
              </div>
            )}
            {target.kind === "named" && !existing && (
              <p className="small">
                Ein neuer benannter Eintrag berechnet die Maske neu, wie setfacl -m.
              </p>
            )}
            {!readOnly && (
              <div className="actions acl-actions">
                <button type="submit" className="button button-primary">
                  Übernehmen
                </button>
                <button type="button" className="button button-secondary" onClick={onClose}>
                  Abbrechen
                </button>
                {existing && (
                  <button
                    type="button"
                    className="button button-danger"
                    onClick={() => onRemove(existing.id, target.scope)}
                  >
                    Entfernen
                  </button>
                )}
              </div>
            )}
          </form>
          <Preview scenario={scenario} labels={labels} />
        </div>
      </div>
    </DetailSheet>
  );
}

/** Fenster für eine Person oder Gruppe. */
export function PrincipalSheet({
  scenario,
  principal,
  kind,
  readOnly,
  onSave,
  onRemove,
  onClose,
}: {
  scenario: Scenario;
  principal: Principal | null;
  kind: "user" | "group";
  readOnly: boolean;
  onSave: (principal: Principal) => void;
  onRemove: (id: string) => void;
  onClose: () => void;
}) {
  const [draft, setDraft] = useState<Principal>(
    () =>
      principal ?? {
        id: newId(kind === "user" ? "u" : "g"),
        kind,
        name: "",
        member_of: [],
        linux_name: "",
      },
  );
  const [linuxTouched, setLinuxTouched] = useState(Boolean(principal));
  const [problem, setProblem] = useState<string | null>(null);
  const set = (patch: Partial<Principal>) => setDraft((value) => ({ ...value, ...patch }));
  const groups = scenario.principals.filter((p) => p.kind === "group" && p.id !== draft.id);
  const references = principal ? referencesOf(scenario, principal.id) : 0;
  const noun = draft.kind === "user" ? "Person" : "Gruppe";

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (readOnly) return;
    const name = draft.name.trim();
    if (!name) return setProblem("Bitte gib einen Namen ein.");
    if (
      scenario.principals.some(
        (p) => p.id !== draft.id && p.name.toLowerCase() === name.toLowerCase(),
      )
    ) {
      return setProblem("Diesen Namen gibt es schon.");
    }
    if (!/^[a-z_][a-z0-9_.-]{0,63}$/.test(draft.linux_name)) {
      return setProblem("Der Linux-Name besteht aus Kleinbuchstaben, Ziffern, - und _.");
    }
    onSave({ ...draft, name });
  };

  return (
    <DetailSheet label={principal ? `${noun} bearbeiten` : `${noun} hinzufügen`} onClose={onClose}>
      <form className="detail-body settings-form" onSubmit={submit} noValidate>
        <p className="module-label">Personen und Gruppen</p>
        <h2>{principal ? `${noun} bearbeiten` : `${noun} hinzufügen`}</h2>
        <fieldset className="acl-fieldset" disabled={readOnly}>
          <Field label="Name" required>
            {(control) => (
              <input
                {...control}
                type="text"
                value={draft.name}
                maxLength={120}
                onChange={(event) =>
                  set({
                    name: event.target.value,
                    ...(linuxTouched ? {} : { linux_name: linuxNameOf(event.target.value) }),
                  })
                }
              />
            )}
          </Field>
          <Field
            label="Name unter Linux"
            hint="Kleinbuchstaben, z. B. „einkauf-lesen“."
            className="narrow"
          >
            {(control) => (
              <input
                {...control}
                type="text"
                value={draft.linux_name}
                maxLength={64}
                autoComplete="off"
                spellCheck={false}
                onChange={(event) => {
                  setLinuxTouched(true);
                  set({ linux_name: event.target.value });
                }}
              />
            )}
          </Field>
          {groups.length > 0 && (
            <CheckChips
              legend="Mitglied in"
              value={draft.member_of}
              options={groups.map((group) => ({ value: group.id, label: group.name }))}
              onChange={(member_of) =>
                set({
                  member_of,
                  ...(draft.primary_group && !member_of.includes(draft.primary_group)
                    ? { primary_group: undefined }
                    : {}),
                })
              }
              hint="Gruppen dürfen in Gruppen stecken; das zählt mit."
            />
          )}
          {draft.kind === "user" && draft.member_of.length > 0 && (
            <Field
              label="Primäre Gruppe (Linux)"
              hint="Bekommt neue Dateien, wenn der Ordner kein setgid hat."
            >
              {(control) => (
                <select
                  {...control}
                  value={draft.primary_group ?? ""}
                  onChange={(event) => set({ primary_group: event.target.value || undefined })}
                >
                  <option value="">erste Gruppe</option>
                  {draft.member_of.map((id) => (
                    <option key={id} value={id}>
                      {principalName(scenario, id)}
                    </option>
                  ))}
                </select>
              )}
            </Field>
          )}
          {draft.kind === "user" ? (
            <label className="check-label">
              <input
                type="checkbox"
                className="check"
                checked={Boolean(draft.root)}
                onChange={(event) => set({ root: event.target.checked || undefined })}
              />
              <span>root (Linux, darf alles)</span>
            </label>
          ) : (
            <label className="check-label">
              <input
                type="checkbox"
                className="check"
                checked={Boolean(draft.admin)}
                onChange={(event) => set({ admin: event.target.checked || undefined })}
              />
              <span>Administratoren (Windows, nur Hinweis zu Besitz übernehmen und UAC)</span>
            </label>
          )}
        </fieldset>
        {problem && (
          <p role="alert" className="hint-box hint-bad">
            {problem}
          </p>
        )}
        {principal && references > 0 && !readOnly && (
          <p className="small">
            Wird {references}-mal verwendet (Einträge, Besitz oder Mitgliedschaften); entfernen geht
            erst, wenn nichts mehr darauf verweist.
          </p>
        )}
        {!readOnly && (
          <div className="actions acl-actions">
            <button type="submit" className="button button-primary">
              Übernehmen
            </button>
            <button type="button" className="button button-secondary" onClick={onClose}>
              Abbrechen
            </button>
            {principal && (
              <button
                type="button"
                className="button button-danger"
                disabled={references > 0}
                onClick={() => onRemove(principal.id)}
              >
                Entfernen
              </button>
            )}
          </div>
        )}
      </form>
    </DetailSheet>
  );
}

/** Fenster „Vererbung“: aus (übernehmen oder entfernen) oder wieder an. */
export function InheritanceSheet({
  scenario,
  nodeId,
  onApply,
  onClose,
}: {
  scenario: Scenario;
  nodeId: string;
  onApply: (on: boolean, keep: "copy" | "remove") => void;
  onClose: () => void;
}) {
  const node = nodeOf(scenario, nodeId);
  const [keep, setKeep] = useState<"copy" | "remove">("copy");
  const copies = inheritedCopies(scenario, nodeId).length;
  return (
    <DetailSheet label="Vererbung" onClose={onClose}>
      <div className="detail-body settings-form">
        <p className="module-label">{node.name}</p>
        <h2>
          Vererbung <InfoTip term="acl.vererbung" />
        </h2>
        {node.inherit ? (
          <>
            <p>Die Vererbung ist an: Einträge von oben gelten hier, je nach „Gilt für“.</p>
            <ChoiceCards
              legend="Was passiert mit den geerbten Einträgen?"
              value={keep}
              options={[
                {
                  value: "copy",
                  label: "Übernehmen",
                  hint: `${copies} geerbte Einträge werden zu expliziten Einträgen dieses Knotens.`,
                },
                {
                  value: "remove",
                  label: "Entfernen",
                  hint: "Es bleiben nur die expliziten Einträge.",
                },
              ]}
              onChange={setKeep}
            />
            <p className="small">
              Achtung: Als explizite Einträge stehen Verweigern-Einträge vor jedem Erlauben. Ein
              übernommenes Verweigern kann so ein Erlauben schlagen, das vorher galt.
            </p>
            <div className="actions acl-actions">
              <button
                type="button"
                className="button button-primary"
                onClick={() => onApply(false, keep)}
              >
                Vererbung ausschalten
              </button>
              <button type="button" className="button button-secondary" onClick={onClose}>
                Abbrechen
              </button>
            </div>
          </>
        ) : (
          <>
            <p>
              Die Vererbung ist aus: Von oben kommt hier nichts an. Eingeschaltet gelten die
              Einträge der Ordner darüber wieder zusätzlich.
            </p>
            <div className="actions acl-actions">
              <button
                type="button"
                className="button button-primary"
                onClick={() => onApply(true, "copy")}
              >
                Vererbung einschalten
              </button>
              <button type="button" className="button button-secondary" onClick={onClose}>
                Abbrechen
              </button>
            </div>
          </>
        )}
      </div>
    </DetailSheet>
  );
}
