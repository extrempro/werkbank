/** Reiter „Matrix“ und „Hinweise“ sowie die Blätter „Vorlage“ und „Auf Untergeordnete übertragen“. */

import { useMemo, useState, type FormEvent } from "react";
import { downloadFile } from "../../api";
import { ChoiceCards, Field } from "../../components/Field";
import { CopyButton } from "../../components/CopyButton";
import { DetailSheet } from "../../components/DetailSheet";
import { Icon } from "../../components/Icon";
import { InfoTip } from "../../components/InfoTip";
import { linuxPath, windowsPath } from "./commands";
import {
  HINT_LABELS,
  LEVEL_LABELS,
  descendants,
  flatTree,
  matrix,
  nodeOf,
  principalName,
  type Action,
  type Hint,
  type Level,
  type Platform,
  type Scenario,
} from "./engine";
import { nameProblem } from "./ops";
import {
  TEMPLATES,
  transferCommands,
  transferPreview,
  type TemplateId,
  type TransferOptions,
} from "./transfer";

/** Aktion, die eine Stufe am besten erklärt: das Nächste, was nicht mehr geht. */
const EXPLAIN: Record<Level, Action> = {
  none: "enter",
  traverse: "list",
  list: "create_file",
  read: "create_file",
  modify: "change_perm",
  full: "change_perm",
};

export function MatrixView({
  scenario,
  view,
  onPick,
  onError,
}: {
  scenario: Scenario;
  view: Platform;
  onPick: (request: { node: string; action: Action; principal: string }) => void;
  onError: (text: string) => void;
}) {
  const rows = useMemo(() => matrix(scenario, view), [scenario, view]);
  const folders = useMemo(
    () => flatTree(scenario).filter(({ node }) => node.kind === "folder"),
    [scenario],
  );
  const [busy, setBusy] = useState(false);
  const path = (id: string) =>
    view === "windows" ? windowsPath(scenario, id) : linuxPath(scenario, id);
  const exportExcel = async () => {
    setBusy(true);
    try {
      await downloadFile(
        "/api/tools/acl/matrix.xlsx",
        {
          name: scenario.name,
          platform: view,
          network: scenario.settings.network,
          folders: folders.map(({ node }) => path(node.id)),
          rows: rows.map((row) => ({
            person: principalName(scenario, row.principal),
            levels: row.cells.map((cell) => cell.level),
          })),
        },
        "acl-matrix.xlsx",
      );
    } catch {
      onError("Die Excel-Datei konnte nicht erstellt werden.");
    } finally {
      setBusy(false);
    }
  };
  if (rows.length === 0) {
    return (
      <p className="small">Lege zuerst Personen an, dann zeigt die Matrix ihr Recht je Ordner.</p>
    );
  }
  return (
    <section className="acl-panel" aria-labelledby="acl-matrix-title">
      <div className="acl-entries-head">
        <h3 id="acl-matrix-title">
          Wer darf wo was? <InfoTip term="acl.matrix" />
        </h3>
        <button
          type="button"
          className="button button-secondary with-icon"
          disabled={busy}
          onClick={() => void exportExcel()}
        >
          <Icon name="herunterladen" small />
          Excel-Export
        </button>
      </div>
      <p className="small">
        {view === "windows"
          ? scenario.settings.network
            ? "Über das Netz: Freigabe und NTFS zusammen."
            : "Lokal: nur NTFS."
          : "Linux: Klassen und Maske."}{" "}
        Ein Klick auf ein Feld zeigt unter „Bearbeiten & prüfen“, warum.
      </p>
      <div className="acl-matrix-wrap">
        <table className="table table-sticky acl-matrix">
          <thead>
            <tr>
              <th scope="col">Ordner</th>
              {rows.map((row) => (
                <th key={row.principal} scope="col">
                  {principalName(scenario, row.principal)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {folders.map(({ node, depth }, index) => (
              <tr key={node.id}>
                <th scope="row" style={{ paddingLeft: `${8 + depth * 14}px` }}>
                  {node.name}
                </th>
                {rows.map((row) => {
                  const level = row.cells[index]?.level ?? "none";
                  const person = principalName(scenario, row.principal);
                  return (
                    <td key={row.principal}>
                      <button
                        type="button"
                        className={`acl-level acl-level-${level}`}
                        aria-label={`${person} in ${node.name}: ${LEVEL_LABELS[level]}, prüfen`}
                        onClick={() =>
                          onPick({
                            node: node.id,
                            principal: row.principal,
                            action: EXPLAIN[level],
                          })
                        }
                      >
                        {LEVEL_LABELS[level]}
                      </button>
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

export function HintsView({
  scenario,
  list,
  onJump,
}: {
  scenario: Scenario;
  list: Hint[];
  onJump: (node: string) => void;
}) {
  if (list.length === 0) {
    return (
      <section className="acl-panel">
        <p>Keine Auffälligkeiten in diesem Szenario.</p>
      </section>
    );
  }
  return (
    <section className="acl-panel" aria-labelledby="acl-hints-title">
      <h3 id="acl-hints-title">
        Auffälligkeiten <InfoTip term="acl.hinweise" />
      </h3>
      <ul className="acl-hints">
        {list.map((hint, index) => (
          <li key={`${hint.kind}-${hint.node ?? ""}-${index}`} className="acl-hint">
            <div>
              <strong>{HINT_LABELS[hint.kind]}</strong>
              <p>{hint.text}</p>
            </div>
            {hint.node && (
              <button
                type="button"
                className="button button-secondary with-icon"
                onClick={() => onJump(hint.node as string)}
                aria-label={`Zur Stelle: ${nodeOf(scenario, hint.node).name}`}
              >
                <Icon name="pfeil-rechts" small />
                Zur Stelle
              </button>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}

export function TemplateSheet({
  scenario,
  nodeId,
  onApply,
  onClose,
}: {
  scenario: Scenario;
  nodeId: string;
  onApply: (template: TemplateId, value: string) => void;
  onClose: () => void;
}) {
  const node = nodeOf(scenario, nodeId);
  const groups = scenario.principals.filter((p) => p.kind === "group");
  const [template, setTemplate] = useState<TemplateId>("traverse_only");
  const [group, setGroup] = useState(groups[0]?.id ?? "");
  const [name, setName] = useState("");
  const [problem, setProblem] = useState<string | null>(null);
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (template === "agdlp") {
      const issue = nameProblem(scenario, nodeId, name);
      if (issue) return setProblem(issue);
      return onApply(template, name.trim());
    }
    if (!group) return setProblem("Lege zuerst eine Gruppe an.");
    onApply(template, group);
  };
  return (
    <DetailSheet label="Vorlage anwenden" onClose={onClose}>
      <form className="detail-body settings-form" onSubmit={submit} noValidate>
        <p className="module-label">{node.name}</p>
        <h2>
          Vorlage anwenden <InfoTip term="acl.vorlage" />
        </h2>
        <ChoiceCards
          legend="Vorlage"
          value={template}
          options={TEMPLATES.map((entry) => ({
            value: entry.id,
            label: entry.label,
            hint: entry.text,
          }))}
          onChange={(value) => {
            setTemplate(value);
            setProblem(null);
          }}
        />
        {template === "agdlp" ? (
          <Field label="Name der Abteilung" error={problem} required>
            {(control) => (
              <input
                {...control}
                type="text"
                value={name}
                maxLength={60}
                onChange={(event) => setName(event.target.value)}
              />
            )}
          </Field>
        ) : (
          <Field label="Gruppe" error={problem}>
            {(control) => (
              <select {...control} value={group} onChange={(event) => setGroup(event.target.value)}>
                {groups.map((entry) => (
                  <option key={entry.id} value={entry.id}>
                    {entry.name}
                  </option>
                ))}
              </select>
            )}
          </Field>
        )}
        <p className="small">
          Die Vorlage gilt für Windows und Linux zugleich. Danach kannst du alles einzeln anpassen.
        </p>
        <div className="actions acl-actions">
          <button type="submit" className="button button-primary">
            Anwenden
          </button>
          <button type="button" className="button button-secondary" onClick={onClose}>
            Abbrechen
          </button>
        </div>
      </form>
    </DetailSheet>
  );
}

export function TransferSheet({
  scenario,
  nodeId,
  view,
  onApply,
  onClose,
}: {
  scenario: Scenario;
  nodeId: string;
  view: Platform;
  onApply: (options: TransferOptions) => void;
  onClose: () => void;
}) {
  const node = nodeOf(scenario, nodeId);
  const [options, setOptions] = useState<TransferOptions>({ linuxDefault: true });
  const changes = transferPreview(scenario, nodeId, view, options);
  const commands = transferCommands(scenario, nodeId, view, options);
  const count = descendants(scenario, nodeId).length;
  return (
    <DetailSheet label="Auf Untergeordnete übertragen" onClose={onClose}>
      <div className="detail-body settings-form">
        <p className="module-label">{node.name}</p>
        <h2>
          Auf Untergeordnete übertragen <InfoTip term="acl.uebertragen" />
        </h2>
        <p>
          {view === "windows"
            ? `Bei allen ${count} Objekten darunter entfallen die expliziten Einträge, und die Vererbung wird eingeschaltet. Danach gilt dort nur, was von „${node.name}“ und darüber kommt.`
            : `Die benannten Einträge von „${node.name}“ werden bei allen ${count} Objekten darunter gesetzt. Andere Einträge bleiben, die Maske wird neu berechnet.`}
        </p>
        {view === "linux" && (
          <label className="check-label">
            <input
              type="checkbox"
              className="check"
              checked={options.linuxDefault}
              onChange={(event) => setOptions({ linuxDefault: event.target.checked })}
            />
            Auch die Default-ACL der Unterordner setzen (sonst bekommen neue Dateien die Einträge
            nicht)
          </label>
        )}
        <section aria-labelledby="acl-transfer-title">
          <h3 id="acl-transfer-title">
            {changes.length === 0
              ? "Es ändert sich nichts."
              : `Vorher und nachher (${changes.length})`}
          </h3>
          <ul className="acl-transfer">
            {changes.map((change) => (
              <li key={change.node}>
                <strong>{nodeOf(scenario, change.node).name}</strong>
                <div className="acl-transfer-pair">
                  <div>
                    <span className="field-label">Vorher</span>
                    <ul className="acl-transfer-lines mono small">
                      {change.before.map((line, index) => (
                        <li key={index}>{line}</li>
                      ))}
                    </ul>
                  </div>
                  <div>
                    <span className="field-label">Nachher</span>
                    <ul className="acl-transfer-lines mono small">
                      {change.after.map((line, index) => (
                        <li key={index}>{line}</li>
                      ))}
                    </ul>
                  </div>
                </div>
              </li>
            ))}
          </ul>
        </section>
        {commands.map((command) => (
          <div className="acl-command" key={command}>
            <span className="field-label">Entspricht</span>
            <code className="mono acl-command-text">{command}</code>
            <CopyButton value={command} label="Befehl kopieren" />
          </div>
        ))}
        <div className="actions acl-actions">
          <button
            type="button"
            className="button button-primary"
            disabled={changes.length === 0}
            onClick={() => onApply(options)}
          >
            Übertragen
          </button>
          <button type="button" className="button button-secondary" onClick={onClose}>
            Abbrechen
          </button>
        </div>
      </div>
    </DetailSheet>
  );
}
