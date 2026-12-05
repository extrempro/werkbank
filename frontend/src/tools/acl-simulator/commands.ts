/**
 * Befehle zum Kopieren: icacls für einen Windows-Eintrag, setfacl für einen Linux-Eintrag.
 * Pfade sind Beispiele (\\server-a\…, /srv/…); Gruppen und Personen mit Domäne FIRMA-A.
 */

import {
  RIGHT_IDS,
  RIGHT_SETS,
  SPECIAL,
  ancestors,
  indexOf,
  nodeOf,
  type Ace,
  type Right,
  type Scenario,
} from "./engine";

export const WINDOWS_ROOT = "\\\\server-a";
export const LINUX_ROOT = "/srv";
export const DOMAIN = "FIRMA-A";

const SIDS: Record<string, string> = {
  [SPECIAL.everyone]: "*S-1-1-0",
  [SPECIAL.authenticated]: "*S-1-5-11",
  [SPECIAL.creatorOwner]: "*S-1-3-0",
  [SPECIAL.ownerRights]: "*S-1-3-4",
};

const SHORT: Record<Right, string> = {
  traverse: "X",
  list: "RD",
  read_attr: "RA",
  read_ea: "REA",
  write: "WD",
  append: "AD",
  write_attr: "WA",
  write_ea: "WEA",
  delete_child: "DC",
  delete: "D",
  read_perm: "RC",
  change_perm: "WDAC",
  take_ownership: "WO",
};

function names(scenario: Scenario, nodeId: string): string[] {
  return [...ancestors(scenario, nodeId).reverse(), nodeOf(scenario, nodeId)].map(
    (node) => node.name,
  );
}

export function windowsPath(scenario: Scenario, nodeId: string): string {
  return `${WINDOWS_ROOT}\\${names(scenario, nodeId).join("\\")}`;
}

export function linuxPath(scenario: Scenario, nodeId: string): string {
  return `${LINUX_ROOT}/${names(scenario, nodeId).join("/")}`;
}

/** Rechte als icacls-Kürzel: Standardsatz (F, M, RX, R, W) oder Liste der Einzelrechte. */
export function icaclsRights(rights: readonly Right[]): string {
  const have = new Set(rights);
  const sets: [string, readonly Right[]][] = [
    ["F", RIGHT_IDS],
    ["M", RIGHT_SETS.modify.rights],
    ["RX", RIGHT_SETS.read_execute.rights],
    ["R", RIGHT_SETS.read.rights],
    ["W", RIGHT_SETS.write.rights],
  ];
  for (const [code, list] of sets) {
    if (list.length === have.size && list.every((right) => have.has(right))) return code;
  }
  return `(${RIGHT_IDS.filter((right) => have.has(right))
    .map((right) => SHORT[right])
    .join(",")})`;
}

/** icacls-Befehl für einen Eintrag, z. B. icacls "\\server-a\Ablage" /grant "FIRMA-A\IT-Admins:(OI)(CI)F". */
export function icaclsCommand(scenario: Scenario, nodeId: string, ace: Ace): string {
  const node = nodeOf(scenario, nodeId);
  const principal = indexOf(scenario).principals.get(ace.principal);
  const who = SIDS[ace.principal] ?? `${DOMAIN}\\${principal?.name ?? ace.principal}`;
  const flags =
    node.kind === "folder"
      ? `${ace.oi ? "(OI)" : ""}${ace.ci ? "(CI)" : ""}${ace.io ? "(IO)" : ""}${ace.np ? "(NP)" : ""}`
      : "";
  const rights = icaclsRights(ace.rights);
  const verb = ace.type === "allow" ? "/grant" : "/deny";
  return `icacls "${windowsPath(scenario, nodeId)}" ${verb} "${who}:${flags}${rights}"`;
}

/** setfacl-Befehl für einen benannten Eintrag; `scope` „both“ setzt ACL und Default-ACL. */
export function setfaclCommand(
  scenario: Scenario,
  nodeId: string,
  entry: {
    tag: "user" | "group" | "user_obj" | "group_obj" | "other" | "mask";
    principal?: string;
    perm: string;
  },
  scope: "access" | "default" | "both",
): string {
  const principal = entry.principal ? indexOf(scenario).principals.get(entry.principal) : undefined;
  const name = principal?.linux_name ?? "";
  const spec =
    entry.tag === "user"
      ? `u:${name}:${entry.perm}`
      : entry.tag === "group"
        ? `g:${name}:${entry.perm}`
        : entry.tag === "user_obj"
          ? `u::${entry.perm}`
          : entry.tag === "group_obj"
            ? `g::${entry.perm}`
            : entry.tag === "mask"
              ? `m::${entry.perm}`
              : `o::${entry.perm}`;
  const path = `"${linuxPath(scenario, nodeId)}"`;
  if (scope === "default") return `setfacl -d -m ${spec} ${path}`;
  if (scope === "both") return `setfacl -m ${spec} -m d:${spec} ${path}`;
  return `setfacl -m ${spec} ${path}`;
}
