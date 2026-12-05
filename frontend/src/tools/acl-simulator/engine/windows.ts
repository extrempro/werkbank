/** Windows: NTFS-Einträge mit Vererbung und die Freigabe als eigene Ebene. */

import {
  RIGHT_IDS,
  RIGHT_SETS,
  SPECIAL,
  type Ace,
  type Right,
  type Scenario,
  type ScenarioNode,
  type ShareEntry,
  type ShareLevel,
} from "./model";
import { ancestors, descendants, indexOf, nodeOf, tokenOf } from "./tree";

export type Arrival = "self" | "applies" | "passes" | "none" | "blocked" | "unaffected";

export const ARRIVAL_LABELS: Record<Arrival, string> = {
  self: "gilt (Eintrag steht hier)",
  applies: "gilt",
  passes: "reicht nur weiter",
  none: "kommt nicht an",
  blocked: "Vererbung aus",
  unaffected: "nicht betroffen",
};

/**
 * Kommt ein Eintrag des Ordners `source` bei einem Nachfahren an?
 * `depth`: Ebenen unter dem Ordner (1 = direkt darin); `blocked`: Vererbung aus auf dem Weg.
 */
export function arrival(
  ace: Pick<Ace, "oi" | "ci" | "io" | "np">,
  source: Pick<ScenarioNode, "kind">,
  target: Pick<ScenarioNode, "kind">,
  depth: number,
  blocked = false,
): Arrival {
  if (depth === 0) {
    // An einer Datei gibt es kein „Gilt für“; am Ordner selbst gilt alles außer IO.
    return source.kind === "file" || !ace.io ? "self" : "none";
  }
  if (source.kind === "file") return "unaffected";
  if (blocked) return "blocked";
  const reach = depth === 1 || !ace.np;
  if (target.kind === "file") return ace.oi && reach ? "applies" : "none";
  if (ace.ci && reach) return "applies";
  if (ace.oi && !ace.ci && !ace.np) return "passes";
  return "none";
}

/** „Wo kommt der Eintrag an?“ für den ganzen Baum. */
export function arrivalMap(
  scenario: Scenario,
  sourceId: string,
  ace: Pick<Ace, "oi" | "ci" | "io" | "np">,
): Map<string, Arrival> {
  const source = nodeOf(scenario, sourceId);
  const result = new Map<string, Arrival>();
  for (const node of scenario.nodes) result.set(node.id, "unaffected");
  result.set(sourceId, arrival(ace, source, source, 0));
  if (source.kind === "folder") {
    for (const { node, depth } of descendants(scenario, sourceId)) {
      const between = ancestors(scenario, node.id).filter(
        (parent) => parent.id !== sourceId && depth > 1 && isBelow(scenario, parent.id, sourceId),
      );
      const blocked = !node.inherit || between.some((parent) => !parent.inherit);
      result.set(node.id, arrival(ace, source, node, depth, blocked));
    }
  }
  return result;
}

function isBelow(scenario: Scenario, id: string, ancestorId: string): boolean {
  return ancestors(scenario, id).some((node) => node.id === ancestorId);
}

/** Ein Eintrag, wie er an einem Knoten wirkt. */
export interface EffectiveEntry {
  ace: Ace;
  /** Knoten, an dem der Eintrag steht. */
  source: string;
  /** 0 = explizit, sonst Ebenen bis zum Ordner mit dem Eintrag. */
  distance: number;
  /** ERSTELLER-BESITZER, durch den Besitzer des Kinds ersetzt. */
  creatorOwner: boolean;
}

/** Alle Einträge, die an einem Knoten gelten, in der Reihenfolge der Prüfung. */
export function effectiveEntries(scenario: Scenario, nodeId: string): EffectiveEntry[] {
  const node = nodeOf(scenario, nodeId);
  const list: EffectiveEntry[] = [];
  for (const ace of node.aces) {
    if (arrival(ace, node, node, 0) !== "self") continue;
    // ERSTELLER-BESITZER am Ordner selbst ist nur Vorlage für neue Kinder
    if (ace.principal === SPECIAL.creatorOwner) continue;
    list.push({ ace, source: node.id, distance: 0, creatorOwner: false });
  }
  if (node.inherit) {
    let distance = 0;
    for (const parent of ancestors(scenario, nodeId)) {
      distance += 1;
      for (const ace of parent.aces) {
        if (arrival(ace, parent, node, distance) !== "applies") continue;
        const creatorOwner = ace.principal === SPECIAL.creatorOwner;
        list.push({
          ace: creatorOwner ? { ...ace, principal: node.owner } : ace,
          source: parent.id,
          distance,
          creatorOwner,
        });
      }
      if (!parent.inherit) break;
    }
  }
  return order(list);
}

/**
 * Explizit Verweigern, explizit Erlauben, dann geerbt nach Abstand (je Ebene Verweigern vor
 * Erlauben). Folge: explizites Erlauben schlägt geerbtes Verweigern.
 */
function order(list: EffectiveEntry[]): EffectiveEntry[] {
  const rank = (entry: EffectiveEntry) => entry.distance * 2 + (entry.ace.type === "deny" ? 0 : 1);
  return list
    .map((entry, position) => ({ entry, position }))
    .sort((a, b) => rank(a.entry) - rank(b.entry) || a.position - b.position)
    .map(({ entry }) => entry);
}

export interface RightDecision {
  right: Right;
  granted: boolean;
  /** Entscheidender Eintrag; null bei Besitzer-Recht oder wenn nichts passt. */
  entry: EffectiveEntry | null;
  /** Besitzer: Berechtigungen lesen und ändern ohne Eintrag. */
  owner: boolean;
}

/** Je Einzelrecht der erste passende Eintrag; passt keiner, ist das Recht verweigert. */
export function decideRights(
  scenario: Scenario,
  nodeId: string,
  principalId: string,
  rights: readonly Right[],
): RightDecision[] {
  const node = nodeOf(scenario, nodeId);
  const token = tokenOf(scenario, principalId);
  const entries = effectiveEntries(scenario, nodeId);
  const isOwner = token.has(node.owner);
  const ownerRightsSet = entries.some((entry) => entry.ace.principal === SPECIAL.ownerRights);
  const matches = (entry: EffectiveEntry) =>
    token.has(entry.ace.principal) || (entry.ace.principal === SPECIAL.ownerRights && isOwner);
  return rights.map((right) => {
    if (isOwner && !ownerRightsSet && (right === "read_perm" || right === "change_perm")) {
      return { right, granted: true, entry: null, owner: true };
    }
    const entry = entries.find(
      (candidate) => candidate.ace.rights.includes(right) && matches(candidate),
    );
    return { right, granted: entry?.ace.type === "allow", entry: entry ?? null, owner: false };
  });
}

/** Windows: nächste Freigabe auf dem Pfad (der Knoten selbst oder ein Vorfahre). */
export function shareNodeOf(scenario: Scenario, nodeId: string): ScenarioNode | null {
  const node = nodeOf(scenario, nodeId);
  if (node.share?.length) return node;
  return ancestors(scenario, nodeId).find((parent) => parent.share?.length) ?? null;
}

const SHARE_RIGHTS: Record<ShareLevel, readonly Right[]> = {
  read: RIGHT_SETS.read_execute.rights,
  change: [...RIGHT_SETS.modify.rights, "delete_child"],
  full: RIGHT_IDS,
};

export interface ShareDecision {
  right: Right;
  granted: boolean;
  entry: ShareEntry | null;
}

/** Windows: Freigabe-Rechte je Einzelrecht (Verweigern schlägt Erlauben). */
export function decideShare(
  scenario: Scenario,
  share: ScenarioNode,
  principalId: string,
  rights: readonly Right[],
): ShareDecision[] {
  const token = tokenOf(scenario, principalId);
  const entries = (share.share ?? []).filter((entry) => token.has(entry.principal));
  return rights.map((right) => {
    const deny = entries.find(
      (entry) => entry.type === "deny" && SHARE_RIGHTS[entry.level].includes(right),
    );
    if (deny) return { right, granted: false, entry: deny };
    const allow = entries.find(
      (entry) => entry.type === "allow" && SHARE_RIGHTS[entry.level].includes(right),
    );
    return { right, granted: Boolean(allow), entry: allow ?? null };
  });
}

/** Ist die Person in einer Gruppe mit Administratoren-Kennzeichen? */
export function isAdmin(scenario: Scenario, principalId: string): boolean {
  const { principals } = indexOf(scenario);
  return [...tokenOf(scenario, principalId)].some((id) => principals.get(id)?.admin);
}
