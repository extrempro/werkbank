/**
 * Änderungen an einem Szenario für die Oberfläche. Alle Funktionen sind rein: Sie geben ein neues
 * Szenario zurück und ändern das übergebene nicht.
 */

import {
  DEFAULT_SETTINGS,
  SCHEMA_VERSION,
  SPECIAL,
  arrival,
  createLinuxChild,
  descendants,
  nodeOf,
  recalcMask,
  setfaclModify,
  ancestors,
  type Ace,
  type NodeKind,
  type Perm,
  type PosixAcl,
  type PosixEntry,
  type Principal,
  type Scenario,
  type ScenarioNode,
  type ShareEntry,
} from "./engine";

/** Neue, im Szenario eindeutige Kennung. */
export function newId(prefix: string): string {
  const random =
    typeof crypto !== "undefined" && "randomUUID" in crypto
      ? crypto.randomUUID().slice(0, 8)
      : Math.random().toString(36).slice(2, 10);
  return `${prefix}-${random}`;
}

function mapNode(
  scenario: Scenario,
  id: string,
  fn: (node: ScenarioNode) => ScenarioNode,
): Scenario {
  return { ...scenario, nodes: scenario.nodes.map((node) => (node.id === id ? fn(node) : node)) };
}

/** Ein leeres Szenario mit oberstem Ordner, Administratoren und root. */
export function emptyScenario(name = "Neues Szenario"): Scenario {
  return {
    schema: SCHEMA_VERSION,
    name,
    platform: "windows",
    settings: { ...DEFAULT_SETTINGS },
    principals: [
      {
        id: "g-admins",
        kind: "group",
        name: "Administratoren",
        member_of: [],
        linux_name: "admins",
        admin: true,
      },
      { id: "u-root", kind: "user", name: "root", member_of: [], linux_name: "root", root: true },
    ],
    nodes: [
      {
        id: "n-ablage",
        parent: null,
        kind: "folder",
        name: "Ablage",
        owner: "g-admins",
        inherit: true,
        aces: [
          {
            id: "a-admins",
            type: "allow",
            principal: "g-admins",
            rights: [
              "traverse",
              "list",
              "read_attr",
              "read_ea",
              "write",
              "append",
              "write_attr",
              "write_ea",
              "delete_child",
              "delete",
              "read_perm",
              "change_perm",
              "take_ownership",
            ],
            oi: true,
            ci: true,
            io: false,
            np: false,
          },
        ],
        share: [
          { id: "f-angemeldet", type: "allow", principal: SPECIAL.authenticated, level: "change" },
        ],
        linux: {
          owner: "u-root",
          group: "g-admins",
          setgid: false,
          sticky: false,
          access: { user_obj: "rwx", group_obj: "r-x", other: "r-x", mask: null, entries: [] },
          default: null,
        },
      },
    ],
  };
}

export function copyScenario(scenario: Scenario, name: string): Scenario {
  return { ...structuredClone(scenario), name };
}

/** Neuer Ordner oder neue Datei; unter Linux angelegt vom Besitzer des Elternordners. */
export function addNode(
  scenario: Scenario,
  parentId: string,
  kind: NodeKind,
  name: string,
): { scenario: Scenario; id: string } {
  const parent = nodeOf(scenario, parentId);
  const id = newId("n");
  const node: ScenarioNode = {
    id,
    parent: parentId,
    kind,
    name,
    owner: parent.owner,
    inherit: true,
    aces: [],
    linux: createLinuxChild(scenario, parentId, kind, parent.linux.owner),
  };
  return { scenario: { ...scenario, nodes: [...scenario.nodes, node] }, id };
}

export function renameNode(scenario: Scenario, id: string, name: string): Scenario {
  return mapNode(scenario, id, (node) => ({ ...node, name }));
}

/** Löscht den Knoten mit allem darunter. */
export function deleteNode(scenario: Scenario, id: string): Scenario {
  const gone = new Set([id, ...descendants(scenario, id).map((entry) => entry.node.id)]);
  return { ...scenario, nodes: scenario.nodes.filter((node) => !gone.has(node.id)) };
}

/** Name ist im Ordner noch frei (ohne Groß- und Kleinschreibung, ohne / und \). */
export function nameProblem(
  scenario: Scenario,
  parentId: string,
  name: string,
  ownId?: string,
): string | null {
  const trimmed = name.trim();
  if (!trimmed) return "Bitte gib einen Namen ein.";
  if (/[/\\]/.test(trimmed)) return "Der Name darf kein / oder \\ enthalten.";
  if (trimmed.length > 120) return "Der Name ist zu lang.";
  const taken = scenario.nodes.some(
    (node) =>
      node.parent === parentId &&
      node.id !== ownId &&
      node.name.toLowerCase() === trimmed.toLowerCase(),
  );
  return taken ? "Diesen Namen gibt es im Ordner schon." : null;
}

export function saveAce(scenario: Scenario, nodeId: string, ace: Ace): Scenario {
  return mapNode(scenario, nodeId, (node) => {
    const exists = node.aces.some((entry) => entry.id === ace.id);
    return {
      ...node,
      aces: exists
        ? node.aces.map((entry) => (entry.id === ace.id ? ace : entry))
        : [...node.aces, ace],
    };
  });
}

export function removeAce(scenario: Scenario, nodeId: string, aceId: string): Scenario {
  return mapNode(scenario, nodeId, (node) => ({
    ...node,
    aces: node.aces.filter((entry) => entry.id !== aceId),
  }));
}

/**
 * Geerbte Einträge als explizite Kopien, wie Windows beim Ausschalten der Vererbung mit
 * „übernehmen“: was gilt, wird ein normaler Eintrag; was nur weiterreicht, ein Eintrag mit IO.
 */
export function inheritedCopies(scenario: Scenario, nodeId: string): Ace[] {
  const node = nodeOf(scenario, nodeId);
  if (!node.inherit) return [];
  const copies: Ace[] = [];
  let depth = 0;
  for (const parent of ancestors(scenario, nodeId)) {
    depth += 1;
    for (const ace of parent.aces) {
      const how = arrival(ace, parent, node, depth);
      if (how !== "applies" && how !== "passes") continue;
      const stops = ace.np && depth === 1;
      const creator = ace.principal === SPECIAL.creatorOwner;
      copies.push({
        ...ace,
        id: newId("a"),
        principal: creator && how === "applies" ? node.owner : ace.principal,
        rights: [...ace.rights],
        oi: node.kind === "folder" && !stops && ace.oi,
        ci: node.kind === "folder" && !stops && ace.ci,
        io: how === "passes",
        np: node.kind === "folder" && !stops && ace.np,
      });
    }
    if (!parent.inherit) break;
  }
  return copies;
}

/** Vererbung an oder aus; beim Ausschalten geerbte Einträge übernehmen oder entfernen. */
export function setInheritance(
  scenario: Scenario,
  nodeId: string,
  on: boolean,
  keep: "copy" | "remove" = "copy",
): Scenario {
  const copies = !on && keep === "copy" ? inheritedCopies(scenario, nodeId) : [];
  return mapNode(scenario, nodeId, (node) => ({
    ...node,
    inherit: on,
    aces: [...node.aces, ...copies],
  }));
}

export function setOwner(scenario: Scenario, nodeId: string, owner: string): Scenario {
  return mapNode(scenario, nodeId, (node) => ({ ...node, owner }));
}

export function saveShareEntry(scenario: Scenario, nodeId: string, entry: ShareEntry): Scenario {
  return mapNode(scenario, nodeId, (node) => {
    const list = node.share ?? [];
    const exists = list.some((other) => other.id === entry.id);
    return {
      ...node,
      share: exists
        ? list.map((other) => (other.id === entry.id ? entry : other))
        : [...list, entry],
    };
  });
}

export function removeShareEntry(scenario: Scenario, nodeId: string, entryId: string): Scenario {
  return mapNode(scenario, nodeId, (node) => {
    const share = (node.share ?? []).filter((entry) => entry.id !== entryId);
    const rest = { ...node };
    delete rest.share;
    return share.length ? { ...rest, share } : rest;
  });
}

// --- Linux ---

export type AclScope = "access" | "default";

/** Basis-Eintrag (Besitzer, besitzende Gruppe, other, Maske) ändern. */
export function setLinuxBase(
  scenario: Scenario,
  nodeId: string,
  scope: AclScope,
  field: "user_obj" | "group_obj" | "other" | "mask",
  perm: Perm,
): Scenario {
  return mapNode(scenario, nodeId, (node) => {
    const acl = aclOf(node, scope);
    const next: PosixAcl = { ...acl, [field]: perm };
    return withAcl(node, scope, next);
  });
}

/** Benannten Eintrag setzen wie setfacl -m (berechnet die Maske neu). */
export function setLinuxEntry(
  scenario: Scenario,
  nodeId: string,
  scope: AclScope,
  entry: PosixEntry,
): Scenario {
  return mapNode(scenario, nodeId, (node) =>
    withAcl(node, scope, setfaclModify(aclOf(node, scope), entry)),
  );
}

export function removeLinuxEntry(
  scenario: Scenario,
  nodeId: string,
  scope: AclScope,
  entryId: string,
): Scenario {
  return mapNode(scenario, nodeId, (node) => {
    const acl = aclOf(node, scope);
    const entries = acl.entries.filter((entry) => entry.id !== entryId);
    const next = { ...acl, entries };
    return withAcl(node, scope, { ...next, mask: entries.length ? recalcMask(next) : null });
  });
}

/** Default-ACL anlegen (Kopie der ACL) oder entfernen. */
export function setDefaultAcl(scenario: Scenario, nodeId: string, on: boolean): Scenario {
  return mapNode(scenario, nodeId, (node) => ({
    ...node,
    linux: { ...node.linux, default: on ? structuredClone(node.linux.access) : null },
  }));
}

export function setLinuxNode(
  scenario: Scenario,
  nodeId: string,
  patch: Partial<Pick<ScenarioNode["linux"], "owner" | "group" | "setgid" | "sticky">>,
): Scenario {
  return mapNode(scenario, nodeId, (node) => ({ ...node, linux: { ...node.linux, ...patch } }));
}

function aclOf(node: ScenarioNode, scope: AclScope): PosixAcl {
  if (scope === "access") return node.linux.access;
  return node.linux.default ?? structuredClone(node.linux.access);
}

function withAcl(node: ScenarioNode, scope: AclScope, acl: PosixAcl): ScenarioNode {
  return { ...node, linux: { ...node.linux, [scope]: acl } };
}

/** setfacl „X“: x nur für Ordner oder wenn schon irgendein x gesetzt ist. */
export function resolveCapitalX(
  perm: { r: boolean; w: boolean; x: boolean; X: boolean },
  node: ScenarioNode,
): Perm {
  const acl = node.linux.access;
  const anyX = [
    acl.user_obj,
    acl.group_obj,
    acl.other,
    ...acl.entries.map((entry) => entry.perm),
  ].some((p) => p.includes("x"));
  const x = perm.x || (perm.X && (node.kind === "folder" || anyX));
  return `${perm.r ? "r" : "-"}${perm.w ? "w" : "-"}${x ? "x" : "-"}`;
}

// --- Personen und Gruppen ---

export function savePrincipal(scenario: Scenario, principal: Principal): Scenario {
  const exists = scenario.principals.some((entry) => entry.id === principal.id);
  return {
    ...scenario,
    principals: exists
      ? scenario.principals.map((entry) => (entry.id === principal.id ? principal : entry))
      : [...scenario.principals, principal],
  };
}

/** Wie oft ein Prinzipal verwendet wird (Einträge, Besitz, Mitgliedschaften). */
export function referencesOf(scenario: Scenario, id: string): number {
  let count = scenario.principals.filter(
    (entry) => entry.member_of.includes(id) || entry.primary_group === id,
  ).length;
  for (const node of scenario.nodes) {
    if (node.owner === id) count += 1;
    count += node.aces.filter((ace) => ace.principal === id).length;
    count += (node.share ?? []).filter((entry) => entry.principal === id).length;
    if (node.linux.owner === id || node.linux.group === id) count += 1;
    for (const acl of [node.linux.access, node.linux.default]) {
      count += (acl?.entries ?? []).filter((entry) => entry.principal === id).length;
    }
  }
  return count;
}

export function removePrincipal(scenario: Scenario, id: string): Scenario {
  return { ...scenario, principals: scenario.principals.filter((entry) => entry.id !== id) };
}

/** Linux-Name aus einem Anzeigenamen, z. B. „Einkauf-Lesen“ → „einkauf-lesen“. */
export function linuxNameOf(name: string): string {
  const base = name
    .toLowerCase()
    .replace(/ä/g, "ae")
    .replace(/ö/g, "oe")
    .replace(/ü/g, "ue")
    .replace(/ß/g, "ss")
    .replace(/[^a-z0-9_.-]+/g, "-")
    .replace(/^[^a-z_]+/, "")
    .slice(0, 32);
  return base || "name";
}
