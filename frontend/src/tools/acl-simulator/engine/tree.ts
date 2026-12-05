/** Hilfen für den Baum und die Mitgliedschaften eines Szenarios. */

import { SPECIAL, type Principal, type Scenario, type ScenarioNode } from "./model";

export interface Index {
  nodes: Map<string, ScenarioNode>;
  children: Map<string, ScenarioNode[]>;
  principals: Map<string, Principal>;
}

const cache = new WeakMap<Scenario, Index>();

/** Nachschlagetabellen (je Szenario-Objekt einmal berechnet; Szenarien werden nicht verändert). */
export function indexOf(scenario: Scenario): Index {
  const known = cache.get(scenario);
  if (known) return known;
  const nodes = new Map(scenario.nodes.map((node) => [node.id, node]));
  const children = new Map<string, ScenarioNode[]>();
  for (const node of scenario.nodes) {
    if (node.parent === null) continue;
    const list = children.get(node.parent) ?? [];
    list.push(node);
    children.set(node.parent, list);
  }
  const principals = new Map(scenario.principals.map((principal) => [principal.id, principal]));
  const index = { nodes, children, principals };
  cache.set(scenario, index);
  return index;
}

export function nodeOf(scenario: Scenario, id: string): ScenarioNode {
  const node = indexOf(scenario).nodes.get(id);
  if (!node) throw new Error(`Unbekannter Knoten: ${id}`);
  return node;
}

/** Vorfahren vom Elternordner bis zur Wurzel. */
export function ancestors(scenario: Scenario, id: string): ScenarioNode[] {
  const out: ScenarioNode[] = [];
  const { nodes } = indexOf(scenario);
  let current = nodes.get(id);
  while (current && current.parent !== null) {
    const parent = nodes.get(current.parent);
    if (!parent) break;
    out.push(parent);
    current = parent;
  }
  return out;
}

/** Pfad von der Wurzel bis zum Knoten, z. B. „Ablage/Einkauf/Angebote“. */
export function pathOf(scenario: Scenario, id: string): string {
  return [...ancestors(scenario, id).reverse(), nodeOf(scenario, id)]
    .map((node) => node.name)
    .join("/");
}

/** Alle Nachfahren in Baumreihenfolge, mit Tiefe unter dem Knoten. */
export function descendants(
  scenario: Scenario,
  id: string,
): { node: ScenarioNode; depth: number }[] {
  const out: { node: ScenarioNode; depth: number }[] = [];
  const { children } = indexOf(scenario);
  const walk = (parent: string, depth: number) => {
    for (const child of sortedChildren(children.get(parent) ?? [])) {
      out.push({ node: child, depth });
      walk(child.id, depth + 1);
    }
  };
  walk(id, 1);
  return out;
}

/** Ordner vor Dateien, sonst nach Namen. */
export function sortedChildren(list: ScenarioNode[]): ScenarioNode[] {
  return [...list].sort((a, b) =>
    a.kind === b.kind ? a.name.localeCompare(b.name, "de") : a.kind === "folder" ? -1 : 1,
  );
}

/** Der ganze Baum in Reihenfolge (Wurzel zuerst), mit Tiefe ab der Wurzel. */
export function flatTree(scenario: Scenario): { node: ScenarioNode; depth: number }[] {
  const root = scenario.nodes.find((node) => node.parent === null);
  if (!root) return [];
  return [{ node: root, depth: 0 }, ...descendants(scenario, root.id)];
}

/** Gruppen einer Person, auch über verschachtelte Gruppen. */
export function groupsOf(scenario: Scenario, principalId: string): Set<string> {
  const { principals } = indexOf(scenario);
  const seen = new Set<string>();
  const queue = [...(principals.get(principalId)?.member_of ?? [])];
  while (queue.length > 0) {
    const id = queue.shift() as string;
    if (seen.has(id)) continue;
    seen.add(id);
    queue.push(...(principals.get(id)?.member_of ?? []));
  }
  return seen;
}

/** Windows-Token: Person, Gruppen (auch verschachtelt), Jeder, Authentifizierte Benutzer. */
export function tokenOf(scenario: Scenario, principalId: string): Set<string> {
  return new Set([
    principalId,
    ...groupsOf(scenario, principalId),
    SPECIAL.everyone,
    SPECIAL.authenticated,
  ]);
}
