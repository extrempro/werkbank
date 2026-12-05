/**
 * „Auf Untergeordnete übertragen“ und Vorlagen. Rein wie ops.ts: Jede Funktion gibt ein neues
 * Szenario zurück.
 */

import {
  RIGHT_SETS,
  aceText,
  descendants,
  getfaclLines,
  indexOf,
  nodeOf,
  setfaclModify,
  type Ace,
  type Perm,
  type PosixAcl,
  type Principal,
  type Right,
  type Scenario,
  type ScenarioNode,
} from "./engine";
import { linuxPath, windowsPath } from "./commands";
import { addNode, linuxNameOf, newId, savePrincipal } from "./ops";

// --- Auf Untergeordnete übertragen ------------------------------------------------------

export interface TransferOptions {
  /** Linux: auch die Default-ACL der Unterordner setzen (setfacl -R -d -m). */
  linuxDefault: boolean;
}

export interface TransferChange {
  node: string;
  before: string[];
  after: string[];
}

/**
 * Windows wie „Alle Berechtigungseinträge für untergeordnete Objekte … ersetzen“ (icacls /reset
 * /T): Unten entfallen alle expliziten Einträge, die Vererbung wird eingeschaltet.
 * Linux wie setfacl -R -m mit den benannten Einträgen des Ordners: Andere Einträge bleiben, die
 * Maske wird neu berechnet; x bei Dateien nur, wo schon ein x gesetzt ist (wie „X“).
 */
export function transfer(
  scenario: Scenario,
  nodeId: string,
  platform: "windows" | "linux",
  options: TransferOptions = { linuxDefault: false },
): Scenario {
  const below = new Set(descendants(scenario, nodeId).map((entry) => entry.node.id));
  if (platform === "windows") {
    return {
      ...scenario,
      nodes: scenario.nodes.map((node) =>
        below.has(node.id) ? { ...node, inherit: true, aces: [] } : node,
      ),
    };
  }
  const source = nodeOf(scenario, nodeId).linux;
  return {
    ...scenario,
    nodes: scenario.nodes.map((node) => {
      if (!below.has(node.id)) return node;
      const access = applyEntries(node.linux.access, source.access, node);
      const fallback = source.default ?? source.access;
      const defaultAcl =
        options.linuxDefault && node.kind === "folder"
          ? applyEntries(node.linux.default ?? cloneAcl(node.linux.access), fallback, node, true)
          : node.linux.default;
      return { ...node, linux: { ...node.linux, access, default: defaultAcl } };
    }),
  };
}

function cloneAcl(acl: PosixAcl): PosixAcl {
  return { ...acl, entries: acl.entries.map((entry) => ({ ...entry })) };
}

function applyEntries(
  target: PosixAcl,
  source: PosixAcl,
  node: ScenarioNode,
  isDefault = false,
): PosixAcl {
  // „X“ schaut auf die Modus-Bits: Besitzer, Gruppe (bei ACL die Maske), other
  const anyX = [target.user_obj, target.mask ?? target.group_obj, target.other].some((perm) =>
    perm.includes("x"),
  );
  let acl = target;
  for (const entry of source.entries) {
    const keepX = isDefault || node.kind === "folder" || anyX;
    const perm: Perm = keepX ? entry.perm : `${entry.perm.slice(0, 2)}-`;
    const existing = acl.entries.find(
      (e) => e.tag === entry.tag && e.principal === entry.principal,
    );
    acl = setfaclModify(acl, { ...entry, id: existing?.id ?? newId("e"), perm });
  }
  return acl;
}

/** Vorher/Nachher je Knoten, nur Knoten mit Änderung. */
export function transferPreview(
  scenario: Scenario,
  nodeId: string,
  platform: "windows" | "linux",
  options: TransferOptions = { linuxDefault: false },
): TransferChange[] {
  const after = transfer(scenario, nodeId, platform, options);
  const describe = (s: Scenario, node: ScenarioNode): string[] => {
    if (platform === "linux") {
      return [
        ...getfaclLines(s, node.linux.access),
        ...(node.linux.default ? getfaclLines(s, node.linux.default, "default:") : []),
      ];
    }
    return [
      ...(node.inherit ? [] : ["Vererbung aus"]),
      ...node.aces.map((ace) => aceText(s, ace, node.kind)),
    ];
  };
  const changes: TransferChange[] = [];
  for (const { node } of descendants(scenario, nodeId)) {
    const before = describe(scenario, node);
    const now = describe(after, nodeOf(after, node.id));
    if (before.join("\n") !== now.join("\n")) {
      changes.push({
        node: node.id,
        before,
        after: platform === "windows" && now.length === 0 ? ["nur geerbte Einträge"] : now,
      });
    }
  }
  return changes;
}

/** Befehle zum Kopieren. */
export function transferCommands(
  scenario: Scenario,
  nodeId: string,
  platform: "windows" | "linux",
  options: TransferOptions = { linuxDefault: false },
): string[] {
  if (platform === "windows") {
    return [`icacls "${windowsPath(scenario, nodeId)}\\*" /reset /T /C`];
  }
  const node = nodeOf(scenario, nodeId);
  const names = indexOf(scenario).principals;
  const spec = (acl: PosixAcl) =>
    acl.entries
      .map((entry) => {
        const name = names.get(entry.principal)?.linux_name ?? entry.principal;
        const perm = entry.perm.replace("x", "X");
        return `${entry.tag === "user" ? "u" : "g"}:${name}:${perm}`;
      })
      .join(",");
  const path = `"${linuxPath(scenario, nodeId)}"`;
  const lines: string[] = [];
  if (node.linux.access.entries.length)
    lines.push(`setfacl -R -m ${spec(node.linux.access)} ${path}`);
  const fallback = node.linux.default ?? node.linux.access;
  if (options.linuxDefault && fallback.entries.length) {
    lines.push(`find ${path} -mindepth 1 -type d -exec setfacl -d -m ${spec(fallback)} {} +`);
  }
  return lines;
}

// --- Vorlagen ---------------------------------------------------------------------------

export type TemplateId = "traverse_only" | "freeze" | "agdlp";

export const TEMPLATES: { id: TemplateId; label: string; text: string }[] = [
  {
    id: "traverse_only",
    label: "Oberordner nur durchgehen, Unterordner bearbeiten",
    text: "Die Gruppe darf den gewählten Ordner nur durchgehen und in jedem direkten Unterordner bearbeiten.",
  },
  {
    id: "freeze",
    label: "Schreibschutz am Stichtag",
    text: "Windows: Verweigern von Schreiben und Löschen für die Gruppe ab dem gewählten Ordner. Linux: Maske r-x am Ordner und darunter.",
  },
  {
    id: "agdlp",
    label: "Abteilungsordner nach AGDLP",
    text: "Neuer Ordner mit globaler Abteilungsgruppe und je einer lokalen Gruppe für Lesen und Bearbeiten.",
  },
];

function allow(principal: string, rights: readonly Right[], flags: Partial<Ace> = {}): Ace {
  return {
    id: newId("a"),
    type: "allow",
    principal,
    rights: [...rights],
    oi: false,
    ci: false,
    io: false,
    np: false,
    ...flags,
  };
}

const WRITE_DELETE: Right[] = [
  "write",
  "append",
  "write_attr",
  "write_ea",
  "delete_child",
  "delete",
];

function mapNodes(
  scenario: Scenario,
  ids: Set<string>,
  fn: (node: ScenarioNode) => ScenarioNode,
): Scenario {
  return { ...scenario, nodes: scenario.nodes.map((node) => (ids.has(node.id) ? fn(node) : node)) };
}

function withNamed(
  node: ScenarioNode,
  group: string,
  perm: Perm,
  withDefault: boolean,
): ScenarioNode {
  const set = (acl: PosixAcl) => {
    const existing = acl.entries.find((e) => e.tag === "group" && e.principal === group);
    return setfaclModify(acl, {
      id: existing?.id ?? newId("e"),
      tag: "group",
      principal: group,
      perm,
    });
  };
  const access = set(node.linux.access);
  const defaultAcl =
    withDefault && node.kind === "folder"
      ? set(node.linux.default ?? cloneAcl(node.linux.access))
      : node.linux.default;
  return { ...node, linux: { ...node.linux, access, default: defaultAcl } };
}

/** Ordner nur durchgehen, direkte Unterordner bearbeiten (für beide Plattformen). */
export function applyTraverseOnly(scenario: Scenario, nodeId: string, group: string): Scenario {
  const children = scenario.nodes.filter(
    (node) => node.parent === nodeId && node.kind === "folder",
  );
  let next = mapNodes(scenario, new Set([nodeId]), (node) => ({
    ...withNamed(node, group, "--x", false),
    aces: [...node.aces, allow(group, ["traverse"])],
  }));
  next = mapNodes(next, new Set(children.map((child) => child.id)), (node) => ({
    ...withNamed(node, group, "rwx", true),
    aces: [...node.aces, allow(group, RIGHT_SETS.modify.rights, { oi: true, ci: true })],
  }));
  return next;
}

/** Schreibschutz: Windows per Verweigern, Linux per Maske r-x (ACL und Default-ACL). */
export function applyFreeze(scenario: Scenario, nodeId: string, group: string): Scenario {
  const below = new Set([nodeId, ...descendants(scenario, nodeId).map((entry) => entry.node.id)]);
  const cut = (acl: PosixAcl, kind: ScenarioNode["kind"]): PosixAcl => ({
    ...acl,
    mask: kind === "file" ? "r--" : "r-x",
  });
  return mapNodes(scenario, below, (node) => ({
    ...node,
    aces:
      node.id === nodeId
        ? [...node.aces, { ...allow(group, WRITE_DELETE, { oi: true, ci: true }), type: "deny" }]
        : node.aces,
    linux: {
      ...node.linux,
      access: cut(node.linux.access, node.kind),
      default: node.linux.default ? cut(node.linux.default, "folder") : null,
    },
  }));
}

/**
 * AGDLP: Konten in die globale Gruppe (GG), GG in die domänenlokalen Gruppen (DL), DL auf den
 * Ordner. Legt die Gruppen und den Ordner an; die globale Gruppe steckt in „Bearbeiten“.
 */
export function applyAgdlp(
  scenario: Scenario,
  parentId: string,
  name: string,
): { scenario: Scenario; id: string } {
  const group = (label: string, member_of: string[] = []): Principal => ({
    id: newId("g"),
    kind: "group",
    name: label,
    member_of,
    linux_name: linuxNameOf(label),
  });
  const reader = group(`DL-${name}-Lesen`);
  const editor = group(`DL-${name}-Bearbeiten`);
  const global = group(`GG-${name}`, [editor.id]);
  let next = [reader, editor, global].reduce(savePrincipal, scenario);
  const created = addNode(next, parentId, "folder", name);
  next = created.scenario;
  const acl: PosixAcl = {
    user_obj: "rwx",
    group_obj: "rwx",
    other: "---",
    mask: "rwx",
    entries: [{ id: newId("e"), tag: "group", principal: reader.id, perm: "r-x" }],
  };
  next = mapNodes(next, new Set([created.id]), (node) => ({
    ...node,
    aces: [
      allow(reader.id, RIGHT_SETS.read_execute.rights, { oi: true, ci: true }),
      allow(editor.id, RIGHT_SETS.modify.rights, { oi: true, ci: true }),
    ],
    linux: { ...node.linux, group: editor.id, setgid: true, access: acl, default: cloneAcl(acl) },
  }));
  return { scenario: next, id: created.id };
}
