/** Matrix: effektives Recht je Person und Ordner. */

import { decideLinux } from "./linux";
import { RIGHT_IDS, RIGHT_SETS, type Platform, type Right, type Scenario } from "./model";
import { ancestors, flatTree, indexOf } from "./tree";
import { decideRights, decideShare, dsmAppAllowed, shareNodeOf } from "./windows";

export type Level = "none" | "traverse" | "list" | "read" | "modify" | "full";

export const LEVELS: readonly Level[] = ["none", "traverse", "list", "read", "modify", "full"];

export const LEVEL_LABELS: Record<Level, string> = {
  none: "Kein Zugriff",
  traverse: "Durchgehen",
  list: "Auflisten",
  read: "Lesen",
  modify: "Ändern",
  full: "Vollzugriff",
};

/** Wirksame Einzelrechte (Windows: über das Netz ∩ Freigabe; DSM: nach Anwendungsrecht). */
export function effectiveRights(
  scenario: Scenario,
  platform: "windows" | "dsm",
  nodeId: string,
  principalId: string,
): Set<Right> {
  if (platform === "dsm" && !dsmAppAllowed(scenario, principalId).allowed) return new Set();
  const granted = new Set(
    decideRights(scenario, nodeId, platform, principalId, RIGHT_IDS)
      .filter((decision) => decision.granted)
      .map((decision) => decision.right),
  );
  if (platform === "windows" && scenario.settings.network) {
    const share = shareNodeOf(scenario, nodeId);
    if (!share) return new Set();
    for (const decision of decideShare(scenario, share, principalId, RIGHT_IDS)) {
      if (!decision.granted) granted.delete(decision.right);
    }
  }
  return granted;
}

function reachable(
  scenario: Scenario,
  platform: Platform,
  nodeId: string,
  principalId: string,
): boolean {
  const path = ancestors(scenario, nodeId);
  if (platform === "linux")
    return path.every((node) => decideLinux(scenario, node.id, principalId, ["x"]).allowed);
  if (scenario.settings.bypass_traverse) return true;
  return path.every((node) =>
    effectiveRights(scenario, platform, node.id, principalId).has("traverse"),
  );
}

/** Effektives Recht an einem Ordner. */
export function levelOf(
  scenario: Scenario,
  platform: Platform,
  nodeId: string,
  principalId: string,
): Level {
  if (!reachable(scenario, platform, nodeId, principalId)) return "none";
  if (platform === "linux") {
    const ok = (bits: ("r" | "w" | "x")[]) =>
      decideLinux(scenario, nodeId, principalId, bits).allowed;
    const principal = indexOf(scenario).principals.get(principalId);
    const node = indexOf(scenario).nodes.get(nodeId);
    if (ok(["r", "w", "x"])) {
      return principal?.root || node?.linux.owner === principalId ? "full" : "modify";
    }
    if (ok(["r", "x"])) return "read";
    if (ok(["r"])) return "list";
    if (ok(["x"])) return "traverse";
    return "none";
  }
  const rights = effectiveRights(scenario, platform, nodeId, principalId);
  const all = (list: readonly Right[]) => list.every((right) => rights.has(right));
  if (all(RIGHT_IDS)) return "full";
  if (all(RIGHT_SETS.modify.rights)) return "modify";
  if (all(RIGHT_SETS.read_execute.rights)) return "read";
  if (rights.has("list")) return "list";
  if (rights.has("traverse")) return "traverse";
  return "none";
}

export interface MatrixRow {
  principal: string;
  cells: { node: string; level: Level }[];
}

/** Personen × Ordner. */
export function matrix(scenario: Scenario, platform: Platform): MatrixRow[] {
  const folders = flatTree(scenario)
    .map((entry) => entry.node)
    .filter((node) => node.kind === "folder");
  return scenario.principals
    .filter((principal) => principal.kind === "user" && !principal.root)
    .map((principal) => ({
      principal: principal.id,
      cells: folders.map((node) => ({
        node: node.id,
        level: levelOf(scenario, platform, node.id, principal.id),
      })),
    }));
}
