import { useMemo, useState, type FormEvent } from "react";
import { errorText } from "../../api";
import { useLeaveGuard } from "../../components/LeaveGuard";
import { useConfirm } from "../../components/ConfirmDialog";
import { DetailSheet } from "../../components/DetailSheet";
import { Feedback, type FeedbackMessage } from "../../components/Feedback";
import { Field, Segmented } from "../../components/Field";
import { FileDrop } from "../../components/FileDrop";
import { Icon } from "../../components/Icon";
import { InfoTip } from "../../components/InfoTip";
import { Tabs, tabIds } from "../../components/Tabs";
import { downloadBlob } from "../download";
import {
  ACTIONS,
  ACTION_LABELS,
  LIMITS,
  PLATFORM_LABELS,
  RIGHTS,
  SHARE_LEVEL_LABELS,
  check,
  effectiveEntries,
  exampleScenario,
  flatTree,
  getfaclLines,
  hints,
  intersect,
  inheritanceShort,
  appliesToOf,
  nodeOf,
  pathOf,
  principalName,
  rightSetLabel,
  validateScenario,
  type Action,
  type Ace,
  type CheckResult,
  type Perm,
  type Platform,
  type Scenario,
  type ScenarioNode,
  type ShareLevel,
} from "./engine";
import {
  addNode,
  copyScenario,
  deleteNode,
  emptyScenario,
  nameProblem,
  newId,
  removeAce,
  removeLinuxEntry,
  removePrincipal,
  removeShareEntry,
  renameNode,
  saveAce,
  savePrincipal,
  saveShareEntry,
  setDefaultAcl,
  setInheritance,
  setLinuxBase,
  setLinuxEntry,
  setLinuxNode,
  setOwner,
  type AclScope,
} from "./ops";
import { AceSheet, InheritanceSheet, LinuxSheet, PrincipalSheet, type LinuxTarget } from "./sheets";
import { applyAgdlp, applyFreeze, applyTraverseOnly, transfer, type TemplateId } from "./transfer";
import { HintsView, MatrixView, TemplateSheet, TransferSheet } from "./views";
import {
  SaveAsSheet,
  ScenariosSheet,
  VersionsSheet,
  saveScenario,
  type Loaded,
  type SavedRef,
} from "./store";

const PLATFORM_RULES: Record<Platform, string> = {
  windows:
    "Verweigern vor Erlauben, explizit vor geerbt – ein explizites Erlauben schlägt also ein geerbtes Verweigern. Über das Netz zählt zusätzlich die Freigabe.",
  linux:
    "Die erste passende Klasse entscheidet: Besitzer, benannter Benutzer, Gruppen, other. Die Maske begrenzt alles außer dem Besitzer, und nichts addiert sich.",
};

type Tab = "bearbeiten" | "matrix" | "hinweise";

type Sheet =
  | { kind: "ace"; nodeId: string; ace: Ace | null }
  | { kind: "linux"; nodeId: string; target: LinuxTarget }
  | { kind: "principal"; principalKind: "user" | "group"; id: string | null }
  | { kind: "inherit"; nodeId: string }
  | { kind: "import" }
  | { kind: "scenarios" }
  | { kind: "save_as" }
  | { kind: "versions" }
  | { kind: "template"; nodeId: string }
  | { kind: "transfer"; nodeId: string }
  | null;

function meaning(perm: Perm, folder: boolean): string {
  const parts: string[] = [];
  if (folder) {
    if (perm.includes("r")) parts.push("auflisten");
    if (perm.includes("x")) parts.push("betreten");
    if (perm.includes("w") && perm.includes("x")) parts.push("anlegen, löschen, umbenennen darin");
    else if (perm.includes("w")) parts.push("w ohne x wirkt nicht");
  } else {
    if (perm.includes("r")) parts.push("lesen");
    if (perm.includes("w")) parts.push("ändern");
    if (perm.includes("x")) parts.push("ausführen");
  }
  return parts.join(", ") || "nichts";
}

function rightsText(rights: readonly string[]): string {
  return RIGHTS.filter((right) => rights.includes(right.id))
    .map((right) => right.label)
    .join(", ");
}

function fileName(name: string): string {
  return `${name.replace(/[^\p{L}\p{N}_-]+/gu, "-").replace(/^-+|-+$/g, "") || "szenario"}.json`;
}

export default function AclSimulatorTool() {
  const [scenario, setScenario] = useState<Scenario>(exampleScenario);
  const [readOnly, setReadOnly] = useState(true);
  const [edited, setEdited] = useState(false);
  const [view, setView] = useState<Platform>("windows");
  const [selected, setSelected] = useState("n-einkauf");
  const [sheet, setSheet] = useState<Sheet>(null);
  const [message, setMessage] = useState<FeedbackMessage | null>(null);
  const [tab, setTab] = useState<Tab>("bearbeiten");
  const [saved, setSaved] = useState<SavedRef | null>(null);
  const [saving, setSaving] = useState(false);
  const [ask, dialog] = useConfirm();
  const [request, setRequest] = useState<{ node: string; action: Action; principal: string }>({
    node: "n-angebote",
    action: "create_file",
    principal: "u-ina",
  });

  const change = (next: Scenario) => {
    setScenario(next);
    setEdited(true);
  };
  const leaveDialog = useLeaveGuard(edited);
  const replace = (
    next: Scenario,
    editable: boolean,
    text: string,
    ref: SavedRef | null = null,
  ) => {
    const run = () => {
      setScenario(next);
      setSaved(ref);
      setReadOnly(!editable);
      setEdited(false);
      setView(next.platform);
      const root = next.nodes.find((node) => node.parent === null);
      const keepNode = next.nodes.some((node) => node.id === selected);
      setSelected(keepNode ? selected : (root?.id ?? ""));
      const keepRequest =
        next.nodes.some((node) => node.id === request.node) &&
        next.principals.some((p) => p.id === request.principal);
      if (!keepRequest) {
        const user = next.principals.find((p) => p.kind === "user" && !p.root);
        setRequest({ node: root?.id ?? "", action: "list", principal: user?.id ?? "" });
      }
      setSheet(null);
      setMessage({ kind: "status", text });
    };
    if (edited) {
      ask(
        {
          title: "Änderungen verwerfen?",
          text: "Deine Änderungen an diesem Szenario sind noch nicht gespeichert und gehen verloren.",
          action: "Verwerfen",
        },
        run,
      );
    } else {
      run();
    }
  };

  const node = scenario.nodes.find((entry) => entry.id === selected) ?? scenario.nodes[0];
  const result = useMemo(() => {
    if (
      !scenario.nodes.some((n) => n.id === request.node) ||
      !scenario.principals.some((p) => p.id === request.principal)
    ) {
      return null;
    }
    return {
      main: check(scenario, view, request),
      other: check(scenario, view === "windows" ? "linux" : "windows", request),
    };
  }, [scenario, view, request]);

  const hintList = useMemo(() => hints(scenario, view), [scenario, view]);
  const tabs = [
    { id: "bearbeiten" as const, label: "Bearbeiten & prüfen" },
    { id: "matrix" as const, label: "Matrix" },
    { id: "hinweise" as const, label: `Hinweise (${hintList.length})` },
  ];

  const applyTemplate = (nodeId: string, template: TemplateId, value: string) => {
    const label = {
      traverse_only: "Durchgehen und Bearbeiten",
      freeze: "Schreibschutz",
      agdlp: "AGDLP",
    }[template];
    ask(
      {
        title: "Vorlage anwenden?",
        text:
          template === "agdlp"
            ? `Es entstehen der Ordner „${value}“ und drei Gruppen.`
            : `„${label}“ ergänzt Einträge für ${principalName(scenario, value)} an „${nodeOf(scenario, nodeId).name}“${template === "freeze" ? " und setzt darunter die Linux-Maske auf r-x" : " und den Unterordnern"}.`,
        action: "Anwenden",
      },
      () => {
        if (template === "agdlp") {
          const created = applyAgdlp(scenario, nodeId, value);
          change(created.scenario);
          setSelected(created.id);
        } else {
          change(
            (template === "freeze" ? applyFreeze : applyTraverseOnly)(scenario, nodeId, value),
          );
        }
        setSheet(null);
        setMessage({ kind: "status", text: "Die Vorlage ist angewendet." });
      },
    );
  };

  const afterSave = (result: Loaded, text: string) => {
    setScenario(result.scenario);
    setSaved(result.ref);
    setReadOnly(false);
    setEdited(false);
    setSheet(null);
    setMessage({ kind: "status", text });
  };
  const save = async () => {
    if (!saved) return setSheet({ kind: "save_as" });
    setSaving(true);
    try {
      afterSave(
        await saveScenario({ ...scenario, platform: view }, saved),
        "Das Szenario ist gespeichert.",
      );
    } catch (error) {
      setMessage({
        kind: "alert",
        text: errorText(error, "Das Szenario konnte nicht gespeichert werden."),
      });
    } finally {
      setSaving(false);
    }
  };

  const exportJson = () => {
    const content = JSON.stringify({ ...scenario, platform: view }, null, 2);
    downloadBlob(new Blob([content], { type: "application/json" }), fileName(scenario.name));
  };

  return (
    <div className="tool-body acl">
      <div className="acl-bar">
        <div className="acl-bar-title">
          <strong>{scenario.name}</strong>
          {readOnly && <span className="pill pill-info">Beispiel, nicht änderbar</span>}
          {!readOnly && edited && <span className="pill pill-todo">nicht gespeichert</span>}
          {saved && !edited && <span className="pill pill-ok">gespeichert</span>}
        </div>
        <div className="actions acl-bar-actions">
          {readOnly && (
            <button
              type="button"
              className="button button-primary"
              onClick={() =>
                replace(
                  copyScenario(scenario, `Kopie von ${scenario.name}`),
                  true,
                  "Du bearbeitest jetzt eine Kopie.",
                )
              }
            >
              Als Kopie bearbeiten
            </button>
          )}
          {!readOnly && (
            <button
              type="button"
              className="button button-primary"
              disabled={saving || (saved !== null && !edited)}
              onClick={() => void save()}
            >
              Speichern
            </button>
          )}
          <button
            type="button"
            className="button button-secondary"
            onClick={() => setSheet({ kind: "save_as" })}
          >
            Speichern unter
          </button>
          {saved && (
            <button
              type="button"
              className="button button-secondary"
              onClick={() => setSheet({ kind: "versions" })}
            >
              Verlauf
            </button>
          )}
          <button
            type="button"
            className="button button-secondary"
            onClick={() => setSheet({ kind: "scenarios" })}
          >
            Szenarien
          </button>
          <button
            type="button"
            className="button button-secondary"
            onClick={() => replace(emptyScenario(), true, "Ein neues Szenario ist angelegt.")}
          >
            Neues Szenario
          </button>
          <button type="button" className="button button-secondary with-icon" onClick={exportJson}>
            <Icon name="herunterladen" small />
            Exportieren
          </button>
          <button
            type="button"
            className="button button-secondary"
            onClick={() => setSheet({ kind: "import" })}
          >
            Importieren
          </button>
        </div>
      </div>

      <div className="acl-platform">
        <Segmented
          label="Plattform"
          value={view}
          options={[
            { value: "windows", label: PLATFORM_LABELS.windows },
            { value: "linux", label: PLATFORM_LABELS.linux },
          ]}
          onChange={setView}
        />
        <p className="small acl-rule">{PLATFORM_RULES[view]}</p>
      </div>

      <Tabs label="Ansichten" prefix="acl" tabs={tabs} value={tab} onChange={setTab} />
      {tab === "matrix" && (
        <div
          role="tabpanel"
          id={tabIds("acl", "matrix").panel}
          aria-labelledby={tabIds("acl", "matrix").tab}
        >
          <MatrixView
            scenario={scenario}
            view={view}
            onPick={(next) => {
              setRequest(next);
              setSelected(next.node);
              setTab("bearbeiten");
            }}
            onError={(text) => setMessage({ kind: "alert", text })}
          />
        </div>
      )}
      {tab === "hinweise" && (
        <div
          role="tabpanel"
          id={tabIds("acl", "hinweise").panel}
          aria-labelledby={tabIds("acl", "hinweise").tab}
        >
          <HintsView
            scenario={scenario}
            list={hintList}
            onJump={(id) => {
              setSelected(id);
              setTab("bearbeiten");
            }}
          />
        </div>
      )}
      {tab === "bearbeiten" && (
        <div
          className="acl-grid"
          role="tabpanel"
          id={tabIds("acl", "bearbeiten").panel}
          aria-labelledby={tabIds("acl", "bearbeiten").tab}
        >
          <div className="acl-col">
            <TreePanel
              scenario={scenario}
              selected={node?.id ?? ""}
              readOnly={readOnly}
              onSelect={setSelected}
              onChange={change}
              onMessage={setMessage}
            />
            <PrincipalsPanel
              scenario={scenario}
              readOnly={readOnly}
              onOpen={(principalKind, id) => setSheet({ kind: "principal", principalKind, id })}
            />
          </div>
          <div className="acl-col">
            {node && (
              <NodePanel
                scenario={scenario}
                node={node}
                view={view}
                readOnly={readOnly}
                onChange={change}
                onSheet={setSheet}
                onDelete={() =>
                  ask(
                    {
                      title: `${node.kind === "folder" ? "Ordner" : "Datei"} löschen?`,
                      text:
                        node.kind === "folder"
                          ? `„${node.name}“ wird mit allem darin aus dem Szenario entfernt.`
                          : `„${node.name}“ wird aus dem Szenario entfernt.`,
                      action: "Löschen",
                    },
                    () => {
                      change(deleteNode(scenario, node.id));
                      setSelected(node.parent ?? "");
                      setMessage({ kind: "status", text: `„${node.name}“ ist entfernt.` });
                    },
                  )
                }
              />
            )}
          </div>
          <div className="acl-col">
            <CheckPanel
              scenario={scenario}
              view={view}
              request={request}
              result={result}
              readOnly={readOnly}
              onRequest={setRequest}
              onChange={change}
            />
          </div>
        </div>
      )}

      {sheet?.kind === "ace" && (
        <AceSheet
          scenario={scenario}
          nodeId={sheet.nodeId}
          ace={sheet.ace}
          readOnly={readOnly}
          onClose={() => setSheet(null)}
          onSave={(ace) => {
            change(saveAce(scenario, sheet.nodeId, ace));
            setSheet(null);
            setMessage({ kind: "status", text: "Der Eintrag ist übernommen." });
          }}
          onRemove={(id) => {
            change(removeAce(scenario, sheet.nodeId, id));
            setSheet(null);
            setMessage({ kind: "status", text: "Der Eintrag ist entfernt." });
          }}
        />
      )}
      {sheet?.kind === "linux" && (
        <LinuxSheet
          scenario={scenario}
          nodeId={sheet.nodeId}
          target={sheet.target}
          readOnly={readOnly}
          onClose={() => setSheet(null)}
          onSaveBase={(field, scopes, perm) => {
            let next = scenario;
            for (const scope of scopes) {
              if (scope === "default" && !nodeOf(next, sheet.nodeId).linux.default)
                next = setDefaultAcl(next, sheet.nodeId, true);
              next = setLinuxBase(next, sheet.nodeId, scope, field, perm);
            }
            change(next);
            setSheet(null);
            setMessage({ kind: "status", text: "Der Eintrag ist übernommen." });
          }}
          onSaveNamed={(entry, scopes) => {
            let next = scenario;
            for (const scope of scopes) {
              if (scope === "default" && !nodeOf(next, sheet.nodeId).linux.default)
                next = setDefaultAcl(next, sheet.nodeId, true);
              next = setLinuxEntry(
                next,
                sheet.nodeId,
                scope,
                scope === "default" && scopes.length > 1 ? { ...entry, id: newId("e") } : entry,
              );
            }
            change(next);
            setSheet(null);
            setMessage({
              kind: "status",
              text: "Der Eintrag ist übernommen; die Maske ist neu berechnet.",
            });
          }}
          onRemove={(id, scope) => {
            change(removeLinuxEntry(scenario, sheet.nodeId, scope, id));
            setSheet(null);
            setMessage({ kind: "status", text: "Der Eintrag ist entfernt." });
          }}
        />
      )}
      {sheet?.kind === "principal" && (
        <PrincipalSheet
          scenario={scenario}
          principal={scenario.principals.find((p) => p.id === sheet.id) ?? null}
          kind={sheet.principalKind}
          readOnly={readOnly}
          onClose={() => setSheet(null)}
          onSave={(principal) => {
            change(savePrincipal(scenario, principal));
            setSheet(null);
            setMessage({ kind: "status", text: `„${principal.name}“ ist übernommen.` });
          }}
          onRemove={(id) => {
            const name = principalName(scenario, id);
            change(removePrincipal(scenario, id));
            setSheet(null);
            setMessage({ kind: "status", text: `„${name}“ ist entfernt.` });
          }}
        />
      )}
      {sheet?.kind === "inherit" && (
        <InheritanceSheet
          scenario={scenario}
          nodeId={sheet.nodeId}
          onClose={() => setSheet(null)}
          onApply={(on, keep) => {
            change(setInheritance(scenario, sheet.nodeId, on, keep));
            setSheet(null);
            setMessage({
              kind: "status",
              text: on ? "Die Vererbung ist an." : "Die Vererbung ist aus.",
            });
          }}
        />
      )}
      {sheet?.kind === "template" && (
        <TemplateSheet
          scenario={scenario}
          nodeId={sheet.nodeId}
          onClose={() => setSheet(null)}
          onApply={(template, value) => applyTemplate(sheet.nodeId, template, value)}
        />
      )}
      {sheet?.kind === "transfer" && (
        <TransferSheet
          scenario={scenario}
          nodeId={sheet.nodeId}
          view={view}
          onClose={() => setSheet(null)}
          onApply={(options) =>
            ask(
              {
                title: "Auf Untergeordnete übertragen?",
                text:
                  view === "windows"
                    ? "Alle expliziten Einträge darunter werden entfernt, und die Vererbung wird überall eingeschaltet."
                    : "Die benannten Einträge werden darunter überall gesetzt; die Maske wird neu berechnet.",
                action: "Übertragen",
              },
              () => {
                change(transfer(scenario, sheet.nodeId, view, options));
                setSheet(null);
                setMessage({ kind: "status", text: "Die Einträge sind übertragen." });
              },
            )
          }
        />
      )}
      {sheet?.kind === "scenarios" && (
        <ScenariosSheet
          current={saved?.id ?? null}
          onClose={() => setSheet(null)}
          onOpen={(result) =>
            replace(result.scenario, true, `„${result.scenario.name}“ ist geöffnet.`, result.ref)
          }
          onExample={() => replace(exampleScenario(), false, "Das Beispiel ist geladen.")}
          onDeleted={(id, name) => {
            if (saved?.id === id) {
              setSaved(null);
              setEdited(true);
            }
            setMessage({ kind: "status", text: `„${name}“ ist gelöscht.` });
          }}
        />
      )}
      {sheet?.kind === "save_as" && (
        <SaveAsSheet
          scenario={{ ...scenario, platform: view }}
          onClose={() => setSheet(null)}
          onSaved={(result) => afterSave(result, `„${result.scenario.name}“ ist gespeichert.`)}
        />
      )}
      {sheet?.kind === "versions" && saved && (
        <VersionsSheet
          current={saved}
          onClose={() => setSheet(null)}
          onRestored={(result) =>
            afterSave(result, `Stand ist zurückgeholt; jetzt Stand ${result.ref.revision}.`)
          }
        />
      )}
      {sheet?.kind === "import" && (
        <ImportSheet
          onClose={() => setSheet(null)}
          onLoad={(next) => replace(next, true, `„${next.name}“ ist importiert.`)}
        />
      )}
      {dialog}
      {leaveDialog}
      <Feedback message={message} onClose={() => setMessage(null)} />
    </div>
  );
}

function TreePanel({
  scenario,
  selected,
  readOnly,
  onSelect,
  onChange,
  onMessage,
}: {
  scenario: Scenario;
  selected: string;
  readOnly: boolean;
  onSelect: (id: string) => void;
  onChange: (scenario: Scenario) => void;
  onMessage: (message: FeedbackMessage) => void;
}) {
  const [name, setName] = useState("");
  const [problem, setProblem] = useState<string | null>(null);
  const current = scenario.nodes.find((node) => node.id === selected);
  const parent =
    current?.kind === "folder"
      ? current
      : current?.parent
        ? nodeOf(scenario, current.parent)
        : null;
  const add = (kind: "folder" | "file") => {
    if (!parent) return;
    if (scenario.nodes.length >= LIMITS.nodes)
      return setProblem(`Höchstens ${LIMITS.nodes} Ordner und Dateien.`);
    const issue = nameProblem(scenario, parent.id, name);
    if (issue) return setProblem(issue);
    const result = addNode(scenario, parent.id, kind, name.trim());
    onChange(result.scenario);
    onSelect(result.id);
    setName("");
    setProblem(null);
    onMessage({
      kind: "status",
      text: `${kind === "folder" ? "Ordner" : "Datei"} „${name.trim()}“ ist angelegt.`,
    });
  };
  const submit = (event: FormEvent) => {
    event.preventDefault();
    add("folder");
  };
  return (
    <section className="acl-panel" aria-labelledby="acl-tree-title">
      <h3 id="acl-tree-title">Ordner und Dateien</h3>
      <ul className="acl-tree">
        {flatTree(scenario).map(({ node, depth }) => (
          <li key={node.id} style={{ paddingLeft: `${depth * 16}px` }}>
            <button
              type="button"
              className="acl-tree-item with-icon"
              aria-current={node.id === selected ? "true" : undefined}
              onClick={() => onSelect(node.id)}
            >
              <Icon name={node.kind === "folder" ? "ordner" : "datei"} small />
              <span>{node.name}</span>
              {!node.inherit && <span className="pill pill-neutral">Vererbung aus</span>}
            </button>
          </li>
        ))}
      </ul>
      {!readOnly && parent && (
        <form className="acl-add settings-form" onSubmit={submit} noValidate>
          <Field label={`Neu in „${parent.name}“`} error={problem}>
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
          <div className="actions acl-actions">
            <button type="submit" className="button button-secondary with-icon">
              <Icon name="plus" small />
              Ordner
            </button>
            <button
              type="button"
              className="button button-secondary with-icon"
              onClick={() => add("file")}
            >
              <Icon name="plus" small />
              Datei
            </button>
          </div>
        </form>
      )}
    </section>
  );
}

function PrincipalsPanel({
  scenario,
  readOnly,
  onOpen,
}: {
  scenario: Scenario;
  readOnly: boolean;
  onOpen: (kind: "user" | "group", id: string | null) => void;
}) {
  const groups = scenario.principals.filter((p) => p.kind === "group");
  const users = scenario.principals.filter((p) => p.kind === "user");
  const row = (principal: Scenario["principals"][number]) => (
    <li key={principal.id}>
      <button
        type="button"
        className="acl-principal"
        onClick={() => onOpen(principal.kind, principal.id)}
      >
        <span>
          {principal.name}
          {principal.root && <span className="pill pill-neutral">root</span>}
          {principal.admin && <span className="pill pill-neutral">Administratoren</span>}
        </span>
        <span className="small">
          {principal.member_of.length
            ? `in ${principal.member_of.map((id) => principalName(scenario, id)).join(", ")}`
            : "in keiner Gruppe"}
        </span>
      </button>
    </li>
  );
  return (
    <section className="acl-panel" aria-labelledby="acl-principals-title">
      <h3 id="acl-principals-title">Personen und Gruppen</h3>
      <h4 className="small">Gruppen</h4>
      <ul className="acl-principals">{groups.map(row)}</ul>
      <h4 className="small">Personen</h4>
      <ul className="acl-principals">{users.map(row)}</ul>
      {!readOnly && (
        <div className="actions acl-actions">
          <button
            type="button"
            className="button button-secondary with-icon"
            onClick={() => onOpen("user", null)}
          >
            <Icon name="plus" small />
            Person
          </button>
          <button
            type="button"
            className="button button-secondary with-icon"
            onClick={() => onOpen("group", null)}
          >
            <Icon name="plus" small />
            Gruppe
          </button>
        </div>
      )}
    </section>
  );
}

function NodePanel({
  scenario,
  node,
  view,
  readOnly,
  onChange,
  onSheet,
  onDelete,
}: {
  scenario: Scenario;
  node: ScenarioNode;
  view: Platform;
  readOnly: boolean;
  onChange: (scenario: Scenario) => void;
  onSheet: (sheet: Sheet) => void;
  onDelete: () => void;
}) {
  const [renaming, setRenaming] = useState<string | null>(null);
  const [renameProblem, setRenameProblem] = useState<string | null>(null);
  const rename = (event: FormEvent) => {
    event.preventDefault();
    if (renaming === null) return;
    const issue = node.parent
      ? nameProblem(scenario, node.parent, renaming, node.id)
      : renaming.trim()
        ? null
        : "Bitte gib einen Namen ein.";
    if (issue) return setRenameProblem(issue);
    onChange(renameNode(scenario, node.id, renaming.trim()));
    setRenaming(null);
    setRenameProblem(null);
  };
  return (
    <section className="acl-panel" aria-labelledby="acl-node-title">
      <h3 id="acl-node-title" className="with-icon">
        <Icon name={node.kind === "folder" ? "ordner" : "datei"} small />
        {node.name}
      </h3>
      <p className="small mono acl-path">{pathOf(scenario, node.id)}</p>
      {!readOnly && (
        <div className="actions acl-actions">
          {renaming === null ? (
            <button
              type="button"
              className="button button-secondary"
              onClick={() => setRenaming(node.name)}
            >
              Umbenennen
            </button>
          ) : (
            <form className="acl-rename settings-form" onSubmit={rename} noValidate>
              <Field label="Neuer Name" error={renameProblem}>
                {(control) => (
                  <input
                    {...control}
                    type="text"
                    value={renaming}
                    maxLength={120}
                    onChange={(event) => setRenaming(event.target.value)}
                  />
                )}
              </Field>
              <button type="submit" className="button button-primary">
                Übernehmen
              </button>
              <button
                type="button"
                className="button button-secondary"
                onClick={() => setRenaming(null)}
              >
                Abbrechen
              </button>
            </form>
          )}
          {node.kind === "folder" && (
            <button
              type="button"
              className="button button-secondary"
              onClick={() => onSheet({ kind: "template", nodeId: node.id })}
            >
              Vorlage anwenden
            </button>
          )}
          {scenario.nodes.some((entry) => entry.parent === node.id) && (
            <button
              type="button"
              className="button button-secondary"
              onClick={() => onSheet({ kind: "transfer", nodeId: node.id })}
            >
              Auf Untergeordnete übertragen
            </button>
          )}
          {node.parent !== null && (
            <button type="button" className="button button-danger" onClick={onDelete}>
              Löschen
            </button>
          )}
        </div>
      )}
      {view === "windows" ? (
        <WindowsEntries
          scenario={scenario}
          node={node}
          readOnly={readOnly}
          onChange={onChange}
          onSheet={onSheet}
        />
      ) : (
        <LinuxEntries
          scenario={scenario}
          node={node}
          readOnly={readOnly}
          onChange={onChange}
          onSheet={onSheet}
        />
      )}
    </section>
  );
}

function WindowsEntries({
  scenario,
  node,
  readOnly,
  onChange,
  onSheet,
}: {
  scenario: Scenario;
  node: ScenarioNode;
  readOnly: boolean;
  onChange: (scenario: Scenario) => void;
  onSheet: (sheet: Sheet) => void;
}) {
  const inherited = effectiveEntries(scenario, node.id).filter((entry) => entry.distance > 0);
  const rows = [
    ...node.aces.map((ace) => ({ ace, origin: "explizit", inherited: false })),
    ...inherited.map((entry) => ({
      ace: entry.ace,
      origin: `geerbt von ${nodeOf(scenario, entry.source).name}${entry.creatorOwner ? " (ERSTELLER-BESITZER)" : ""}`,
      inherited: true,
    })),
  ];
  const owners = scenario.principals.filter((p) => !p.root);
  return (
    <>
      <Field label="Besitzer" className="narrow">
        {(control) => (
          <select
            {...control}
            value={node.owner}
            disabled={readOnly}
            onChange={(event) => onChange(setOwner(scenario, node.id, event.target.value))}
          >
            {owners.map((principal) => (
              <option key={principal.id} value={principal.id}>
                {principal.name}
              </option>
            ))}
          </select>
        )}
      </Field>
      <div className="acl-entries-head">
        <h4>
          Einträge <InfoTip term="acl.verweigern" />
        </h4>
        <div className="actions acl-actions">
          <button
            type="button"
            className="button button-secondary"
            onClick={() => onSheet({ kind: "inherit", nodeId: node.id })}
            disabled={readOnly || node.parent === null}
          >
            Vererbung …
          </button>
          {!readOnly && (
            <button
              type="button"
              className="button button-primary with-icon"
              onClick={() => onSheet({ kind: "ace", nodeId: node.id, ace: null })}
            >
              <Icon name="plus" small />
              Eintrag
            </button>
          )}
        </div>
      </div>
      {!node.inherit && <p className="hint-box">Vererbung aus: Von oben kommt hier nichts an.</p>}
      {rows.length === 0 ? (
        <p className="small">
          Keine Einträge – niemand hat hier Rechte (außer dem Besitzer: Berechtigungen lesen und
          ändern).
        </p>
      ) : (
        <div className="table-wrap acl-table-wrap" role="region" aria-label="Einträge" tabIndex={0}>
          <table className="table acl-table">
            <thead>
              <tr>
                <th scope="col">#</th>
                <th scope="col">
                  Eintrag, Gilt für, Herkunft <InfoTip term="acl.gilt-fuer" />
                </th>
                <th scope="col">
                  <span className="visually-hidden">Aktion</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row, index) => {
                const set = rightSetLabel(row.ace.rights, node.kind);
                return (
                  <tr
                    key={`${row.ace.id}-${index}`}
                    className={row.inherited ? "acl-inherited" : undefined}
                  >
                    <td>{index + 1}</td>
                    <td>
                      <span className={row.ace.type === "allow" ? "pill pill-ok" : "pill pill-bad"}>
                        {row.ace.type === "allow" ? "Erlauben" : "Verweigern"}
                      </span>{" "}
                      <strong>{principalName(scenario, row.ace.principal)}</strong>
                      <span className="acl-sub">
                        {set === "Lesen/Ausführen" && row.ace.ci && !row.ace.oi
                          ? "Ordnerinhalt anzeigen"
                          : set === "Besondere Berechtigungen"
                            ? rightsText(row.ace.rights)
                            : set}
                      </span>
                      <span className="acl-sub">
                        {node.kind === "folder" ? (
                          <>
                            {appliesToOf(row.ace).label}
                            {row.ace.np ? ", nur eine Ebene" : ""}{" "}
                            <span className="mono">{inheritanceShort(row.ace)}</span>
                          </>
                        ) : (
                          "nur diese Datei"
                        )}
                        {" · "}
                        {row.origin}
                      </span>
                    </td>
                    <td>
                      {!row.inherited && (
                        <button
                          type="button"
                          className="button button-secondary"
                          onClick={() => onSheet({ kind: "ace", nodeId: node.id, ace: row.ace })}
                        >
                          {readOnly ? "Ansehen" : "Bearbeiten"}
                        </button>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      {node.kind === "folder" && (
        <ShareEditor scenario={scenario} node={node} readOnly={readOnly} onChange={onChange} />
      )}
    </>
  );
}

function ShareEditor({
  scenario,
  node,
  readOnly,
  onChange,
}: {
  scenario: Scenario;
  node: ScenarioNode;
  readOnly: boolean;
  onChange: (scenario: Scenario) => void;
}) {
  const [principal, setPrincipal] = useState(
    scenario.principals.find((p) => p.kind === "group")?.id ?? "jeder",
  );
  const [type, setType] = useState<"allow" | "deny">("allow");
  const [level, setLevel] = useState<ShareLevel>("read");
  const entries = node.share ?? [];
  if (readOnly && entries.length === 0) return null;
  const options = [
    ...scenario.principals.filter((p) => !p.root).map((p) => ({ value: p.id, label: p.name })),
    { value: "jeder", label: "Jeder" },
    { value: "authentifizierte-benutzer", label: "Authentifizierte Benutzer" },
  ];
  return (
    <details className="acl-details" open={entries.length > 0}>
      <summary>Freigabe {entries.length ? `(${entries.length})` : ""}</summary>
      <p className="small">
        Über das Netz zählt nur, was Freigabe und NTFS beide erlauben.{" "}
        <InfoTip term="acl.freigabe" />
      </p>
      {entries.length > 0 ? (
        <ul className="acl-share">
          {entries.map((entry) => (
            <li key={entry.id}>
              <span>
                {entry.type === "allow" ? "Erlauben" : "Verweigern"}{" "}
                {principalName(scenario, entry.principal)}: {SHARE_LEVEL_LABELS[entry.level]}
              </span>
              {!readOnly && (
                <button
                  type="button"
                  className="button button-secondary"
                  onClick={() => onChange(removeShareEntry(scenario, node.id, entry.id))}
                >
                  Entfernen
                </button>
              )}
            </li>
          ))}
        </ul>
      ) : (
        <p className="small">Dieser Ordner ist nicht freigegeben.</p>
      )}
      {!readOnly && (
        <div className="acl-share-add settings-form">
          <Field label="Wer">
            {(control) => (
              <select
                {...control}
                value={principal}
                onChange={(event) => setPrincipal(event.target.value)}
              >
                {options.map((option) => (
                  <option key={option.value} value={option.value}>
                    {option.label}
                  </option>
                ))}
              </select>
            )}
          </Field>
          <Field label="Typ" className="narrow">
            {(control) => (
              <select
                {...control}
                value={type}
                onChange={(event) => setType(event.target.value as "allow" | "deny")}
              >
                <option value="allow">Erlauben</option>
                <option value="deny">Verweigern</option>
              </select>
            )}
          </Field>
          <Field label="Stufe" className="narrow">
            {(control) => (
              <select
                {...control}
                value={level}
                onChange={(event) => setLevel(event.target.value as ShareLevel)}
              >
                {(Object.keys(SHARE_LEVEL_LABELS) as ShareLevel[]).map((key) => (
                  <option key={key} value={key}>
                    {SHARE_LEVEL_LABELS[key]}
                  </option>
                ))}
              </select>
            )}
          </Field>
          <button
            type="button"
            className="button button-secondary with-icon"
            onClick={() =>
              onChange(
                saveShareEntry(scenario, node.id, { id: newId("f"), type, principal, level }),
              )
            }
          >
            <Icon name="plus" small />
            Freigabe-Eintrag
          </button>
        </div>
      )}
    </details>
  );
}

function LinuxEntries({
  scenario,
  node,
  readOnly,
  onChange,
  onSheet,
}: {
  scenario: Scenario;
  node: ScenarioNode;
  readOnly: boolean;
  onChange: (scenario: Scenario) => void;
  onSheet: (sheet: Sheet) => void;
}) {
  const folder = node.kind === "folder";
  const users = scenario.principals.filter((p) => p.kind === "user");
  const groups = scenario.principals.filter((p) => p.kind === "group");
  const table = (scope: AclScope) => {
    const acl = scope === "default" ? node.linux.default : node.linux.access;
    if (!acl) return null;
    const masked = (perm: Perm) => (acl.mask ? intersect(perm, acl.mask) : perm);
    const name = (id: string) => scenario.principals.find((p) => p.id === id)?.linux_name ?? id;
    type Row = { line: string; klass: string; effective: Perm; target: LinuxTarget };
    const rows: Row[] = [
      {
        line: `user::${acl.user_obj}`,
        klass: "Besitzer",
        effective: acl.user_obj,
        target: { kind: "base", field: "user_obj", scope },
      },
      ...acl.entries
        .filter((entry) => entry.tag === "user")
        .map((entry) => ({
          line: `user:${name(entry.principal)}:${entry.perm}`,
          klass: "benannter Benutzer",
          effective: masked(entry.perm),
          target: { kind: "named", id: entry.id, scope } as LinuxTarget,
        })),
      {
        line: `group::${acl.group_obj}`,
        klass: "besitzende Gruppe",
        effective: masked(acl.group_obj),
        target: { kind: "base", field: "group_obj", scope },
      },
      ...acl.entries
        .filter((entry) => entry.tag === "group")
        .map((entry) => ({
          line: `group:${name(entry.principal)}:${entry.perm}`,
          klass: "benannte Gruppe",
          effective: masked(entry.perm),
          target: { kind: "named", id: entry.id, scope } as LinuxTarget,
        })),
      ...(acl.mask
        ? [
            {
              line: `mask::${acl.mask}`,
              klass: "Maske",
              effective: acl.mask,
              target: { kind: "base", field: "mask", scope } as LinuxTarget,
            },
          ]
        : []),
      {
        line: `other::${acl.other}`,
        klass: "other",
        effective: acl.other,
        target: { kind: "base", field: "other", scope },
      },
    ];
    return (
      <div
        className="table-wrap acl-table-wrap"
        role="region"
        aria-label={scope === "default" ? "Default-ACL" : "ACL"}
        tabIndex={0}
      >
        <table className="table acl-table">
          <thead>
            <tr>
              <th scope="col">Eintrag</th>
              <th scope="col">Klasse</th>
              <th scope="col">
                Wirksam <InfoTip term="acl.maske" />
              </th>
              <th scope="col">Bedeutung</th>
              <th scope="col">
                <span className="visually-hidden">Aktion</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.line}>
                <td className="mono">{scope === "default" ? `default:${row.line}` : row.line}</td>
                <td>{row.klass}</td>
                <td className="mono">{row.klass === "Maske" ? "–" : row.effective}</td>
                <td>
                  {row.klass === "Maske"
                    ? "Obergrenze für Gruppen und benannte Benutzer"
                    : scope === "default"
                      ? `für Neues: ${meaning(row.effective, true)}`
                      : meaning(row.effective, folder)}
                </td>
                <td>
                  <button
                    type="button"
                    className="button button-secondary"
                    onClick={() => onSheet({ kind: "linux", nodeId: node.id, target: row.target })}
                  >
                    {readOnly ? "Ansehen" : "Bearbeiten"}
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    );
  };
  return (
    <>
      <div className="acl-linux-owner settings-form">
        <Field label="Besitzer" className="narrow">
          {(control) => (
            <select
              {...control}
              value={node.linux.owner}
              disabled={readOnly}
              onChange={(event) =>
                onChange(setLinuxNode(scenario, node.id, { owner: event.target.value }))
              }
            >
              {users.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.linux_name}
                </option>
              ))}
            </select>
          )}
        </Field>
        <Field label="Gruppe" className="narrow">
          {(control) => (
            <select
              {...control}
              value={node.linux.group}
              disabled={readOnly}
              onChange={(event) =>
                onChange(setLinuxNode(scenario, node.id, { group: event.target.value }))
              }
            >
              {groups.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.linux_name}
                </option>
              ))}
            </select>
          )}
        </Field>
        {folder && (
          <>
            <label className="check-label">
              <input
                type="checkbox"
                className="check"
                checked={node.linux.setgid}
                disabled={readOnly}
                onChange={(event) =>
                  onChange(setLinuxNode(scenario, node.id, { setgid: event.target.checked }))
                }
              />
              <span>setgid (neue Inhalte bekommen die Gruppe)</span>
            </label>
            <label className="check-label">
              <input
                type="checkbox"
                className="check"
                checked={node.linux.sticky}
                disabled={readOnly}
                onChange={(event) =>
                  onChange(setLinuxNode(scenario, node.id, { sticky: event.target.checked }))
                }
              />
              <span>Sticky-Bit (löschen nur eigene Dateien)</span>
            </label>
          </>
        )}
      </div>
      <div className="acl-entries-head">
        <h4>ACL (getfacl)</h4>
        {!readOnly && (
          <button
            type="button"
            className="button button-primary with-icon"
            onClick={() =>
              onSheet({
                kind: "linux",
                nodeId: node.id,
                target: { kind: "named", id: null, scope: "access" },
              })
            }
          >
            <Icon name="plus" small />
            Eintrag
          </button>
        )}
      </div>
      {table("access")}
      {folder && (
        <>
          <div className="acl-entries-head">
            <h4>
              Default-ACL <InfoTip term="acl.default-acl" />
            </h4>
            {!readOnly && (
              <button
                type="button"
                className="button button-secondary"
                onClick={() => onChange(setDefaultAcl(scenario, node.id, !node.linux.default))}
              >
                {node.linux.default ? "Default-ACL entfernen" : "Default-ACL anlegen"}
              </button>
            )}
          </div>
          {node.linux.default ? (
            table("default")
          ) : (
            <p className="small">
              Keine Default-ACL: Neues bekommt den Modus mit umask {scenario.settings.umask}.
            </p>
          )}
        </>
      )}
      <details className="acl-details">
        <summary>Als Text (getfacl)</summary>
        <pre className="mono acl-getfacl">
          {[
            ...getfaclLines(scenario, node.linux.access),
            ...(node.linux.default ? getfaclLines(scenario, node.linux.default, "default:") : []),
          ].join("\n")}
        </pre>
      </details>
    </>
  );
}

function CheckPanel({
  scenario,
  view,
  request,
  result,
  readOnly,
  onRequest,
  onChange,
}: {
  scenario: Scenario;
  view: Platform;
  request: { node: string; action: Action; principal: string };
  result: { main: CheckResult; other: CheckResult } | null;
  readOnly: boolean;
  onRequest: (request: { node: string; action: Action; principal: string }) => void;
  onChange: (scenario: Scenario) => void;
}) {
  const tree = flatTree(scenario);
  const target = scenario.nodes.find((node) => node.id === request.node);
  const actions = ACTIONS.filter((action) => action.on === "any" || action.on === target?.kind);
  const users = scenario.principals.filter((p) => p.kind === "user");
  const set = (patch: Partial<typeof request>) => {
    const next = { ...request, ...patch };
    const kind = scenario.nodes.find((node) => node.id === next.node)?.kind;
    const action = ACTIONS.find((entry) => entry.id === next.action);
    if (action && action.on !== "any" && action.on !== kind)
      next.action = kind === "file" ? "read_file" : "list";
    onRequest(next);
  };
  const other: Platform = view === "windows" ? "linux" : "windows";
  return (
    <section className="acl-panel" aria-labelledby="acl-check-title">
      <h3 id="acl-check-title">Prüfen</h3>
      <div className="settings-form">
        <Field label="Ordner oder Datei">
          {(control) => (
            <select
              {...control}
              value={request.node}
              onChange={(event) => set({ node: event.target.value })}
            >
              {tree.map(({ node, depth }) => (
                <option key={node.id} value={node.id}>
                  {"  ".repeat(depth)}
                  {node.name}
                  {node.kind === "folder" ? "/" : ""}
                </option>
              ))}
            </select>
          )}
        </Field>
        <Field label="Aktion">
          {(control) => (
            <select
              {...control}
              value={request.action}
              onChange={(event) => set({ action: event.target.value as Action })}
            >
              {actions.map((action) => (
                <option key={action.id} value={action.id}>
                  {action.label}
                </option>
              ))}
            </select>
          )}
        </Field>
        <Field label="Person">
          {(control) => (
            <select
              {...control}
              value={request.principal}
              onChange={(event) => set({ principal: event.target.value })}
            >
              {users.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          )}
        </Field>
        {view === "windows" ? (
          <>
            <label className="check-label">
              <input
                type="checkbox"
                className="check"
                checked={scenario.settings.network}
                disabled={readOnly}
                onChange={(event) =>
                  onChange({
                    ...scenario,
                    settings: { ...scenario.settings, network: event.target.checked },
                  })
                }
              />
              <span>
                Über das Netz (Freigabe zählt mit) <InfoTip term="acl.freigabe" />
              </span>
            </label>
            <label className="check-label">
              <input
                type="checkbox"
                className="check"
                checked={scenario.settings.bypass_traverse}
                disabled={readOnly}
                onChange={(event) =>
                  onChange({
                    ...scenario,
                    settings: { ...scenario.settings, bypass_traverse: event.target.checked },
                  })
                }
              />
              <span>„Auslassen der durchsuchenden Überprüfung“ (Standard)</span>
            </label>
          </>
        ) : (
          <Field
            label="umask beim Anlegen"
            hint="Gilt nur, wenn der Ordner keine Default-ACL hat."
            className="narrow"
          >
            {(control) => (
              <input
                {...control}
                type="text"
                value={scenario.settings.umask}
                disabled={readOnly}
                maxLength={4}
                inputMode="numeric"
                onChange={(event) =>
                  /^[0-7]{0,4}$/.test(event.target.value) &&
                  onChange({
                    ...scenario,
                    settings: { ...scenario.settings, umask: event.target.value || "0" },
                  })
                }
              />
            )}
          </Field>
        )}
      </div>
      <div aria-live="polite">
        {result && (
          <div
            className={
              result.main.allowed ? "acl-result acl-result-ok" : "acl-result acl-result-bad"
            }
          >
            <p className="acl-result-head with-icon">
              <Icon name={result.main.allowed ? "haken" : "schliessen"} />
              <strong>{result.main.allowed ? "Erlaubt" : "Verweigert"}</strong>
              <span className="small">
                {ACTION_LABELS[request.action]} · {principalName(scenario, request.principal)} ·{" "}
                {PLATFORM_LABELS[view]}
              </span>
            </p>
            <p>{result.main.summary}</p>
            {result.main.steps.length > 0 && (
              <ol className="acl-steps">
                {result.main.steps.map((step, index) => (
                  <li key={index} className={`acl-step acl-step-${step.tone}`}>
                    {step.text}
                  </li>
                ))}
              </ol>
            )}
            {result.main.notes.map((note) => (
              <p key={note} className="small">
                {note}
              </p>
            ))}
          </div>
        )}
      </div>
      {result && (
        <div className="acl-other">
          <h4>Gleiches Szenario auf den anderen Plattformen</h4>
          <p>
            <strong>{PLATFORM_LABELS[other]}:</strong>{" "}
            <span className={result.other.allowed ? "pill pill-ok" : "pill pill-bad"}>
              {result.other.allowed ? "Erlaubt" : "Verweigert"}
            </span>{" "}
            {result.other.summary}
          </p>
        </div>
      )}
    </section>
  );
}

function ImportSheet({
  onClose,
  onLoad,
}: {
  onClose: () => void;
  onLoad: (scenario: Scenario) => void;
}) {
  const [file, setFile] = useState<{ name: string; size: number } | null>(null);
  const [errors, setErrors] = useState<string[]>([]);
  const [problem, setProblem] = useState<string | null>(null);
  const read = (chosen: File) => {
    setFile({ name: chosen.name, size: chosen.size });
    setErrors([]);
    setProblem(null);
    if (chosen.size > LIMITS.bytes) return setProblem("Die Datei ist größer als 1 MB.");
    chosen.text().then(
      (text) => {
        let parsed: unknown;
        try {
          parsed = JSON.parse(text);
        } catch {
          return setProblem("Die Datei ist kein gültiges JSON.");
        }
        const result = validateScenario(parsed);
        if (result.scenario) onLoad(result.scenario);
        else setErrors(result.errors);
      },
      () => setProblem("Die Datei konnte nicht gelesen werden."),
    );
  };
  return (
    <DetailSheet label="Szenario importieren" onClose={onClose}>
      <div className="detail-body settings-form">
        <p className="module-label">ACL-Simulator</p>
        <h2>Szenario importieren</h2>
        <FileDrop
          label="Szenario als JSON-Datei (.json, bis 1 MB)"
          accept=".json,application/json"
          file={file}
          error={problem}
          detail={errors.length ? `${errors.length} Fehler gefunden` : undefined}
          onFile={read}
          onClear={() => {
            setFile(null);
            setErrors([]);
            setProblem(null);
          }}
        />
        {errors.length > 0 && (
          <div role="alert" className="hint-box hint-bad">
            <p>Die Datei lässt sich nicht laden:</p>
            <ul>
              {errors.map((error) => (
                <li key={error}>{error}</li>
              ))}
            </ul>
          </div>
        )}
        <p className="small">
          Die Datei bleibt in deinem Browser; nichts davon geht an den Server.
        </p>
      </div>
    </DetailSheet>
  );
}
