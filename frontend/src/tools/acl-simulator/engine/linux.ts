/**
 * Linux mit POSIX-ACL nach acl(5).
 *
 * Die erste passende Klasse entscheidet, nichts addiert sich: Besitzer (ohne Maske), benannter
 * Benutzer ∩ Maske, Gruppen (besitzende und benannte; erlaubt, wenn ein passender Eintrag ∩ Maske
 * reicht, sonst verweigert, kein Rückfall auf „other“), sonst „other“. root darf alles, Ausführen
 * einer Datei nur, wenn irgendein x gesetzt ist.
 */

import type { LinuxNode, PosixAcl, PosixEntry, Perm, Scenario, ScenarioNode } from "./model";
import { groupsOf, indexOf, nodeOf } from "./tree";

export type Bit = "r" | "w" | "x";

export function has(perm: Perm, bit: Bit): boolean {
  return perm.includes(bit);
}

export function intersect(a: Perm, b: Perm): Perm {
  return (
    (has(a, "r") && has(b, "r") ? "r" : "-") +
    (has(a, "w") && has(b, "w") ? "w" : "-") +
    (has(a, "x") && has(b, "x") ? "x" : "-")
  );
}

export function union(...perms: Perm[]): Perm {
  const any = (bit: Bit) => perms.some((perm) => has(perm, bit));
  return (any("r") ? "r" : "-") + (any("w") ? "w" : "-") + (any("x") ? "x" : "-");
}

function covers(perm: Perm, need: readonly Bit[]): boolean {
  return need.every((bit) => has(perm, bit));
}

/** Wirksame Maske: gesetzte Maske, sonst wirkt die Gruppe ohne Maske. */
export function maskOf(acl: PosixAcl): Perm | null {
  return acl.mask;
}

/** setfacl -m: Eintrag setzen und die Maske neu berechnen (Vereinigung der Gruppenklasse). */
export function setfaclModify(acl: PosixAcl, entry: PosixEntry): PosixAcl {
  const entries = [
    ...acl.entries.filter(
      (other) => !(other.tag === entry.tag && other.principal === entry.principal),
    ),
    entry,
  ];
  return { ...acl, entries, mask: recalcMask({ ...acl, entries }) };
}

/** Maske = Vereinigung von besitzender Gruppe, benannten Benutzern und Gruppen. */
export function recalcMask(acl: PosixAcl): Perm | null {
  if (acl.entries.length === 0 && acl.mask === null) return null;
  return union(acl.group_obj, ...acl.entries.map((entry) => entry.perm));
}

export type LinuxClass = "root" | "owner" | "named_user" | "group" | "other";

export interface LinuxDecision {
  allowed: boolean;
  klass: LinuxClass;
  /** Passende Einträge der Klasse mit wirksamen Rechten (nach Maske). */
  matched: { label: string; perm: Perm; effective: Perm }[];
  mask: Perm | null;
  /** Bei „Gruppe“: hätte „other“ gereicht? */
  otherWouldAllow: boolean;
}

function nameOf(scenario: Scenario, id: string): string {
  const principal = indexOf(scenario).principals.get(id);
  return principal?.linux_name || principal?.name || id;
}

/** Prüft die Bits `need` für eine Person an einem Knoten. */
export function decideLinux(
  scenario: Scenario,
  nodeId: string,
  principalId: string,
  need: readonly Bit[],
): LinuxDecision {
  const node = nodeOf(scenario, nodeId);
  const { principals } = indexOf(scenario);
  const acl = node.linux.access;
  const mask = maskOf(acl);
  const masked = (perm: Perm) => (mask === null ? perm : intersect(perm, mask));
  const other = { label: `other::${acl.other}`, perm: acl.other, effective: acl.other };
  const otherWouldAllow = covers(acl.other, need);
  if (principals.get(principalId)?.root) {
    let allowed = true;
    if (node.kind === "file" && need.includes("x")) {
      const groupClass = mask ?? acl.group_obj;
      allowed = has(acl.user_obj, "x") || has(groupClass, "x") || has(acl.other, "x");
    }
    return { allowed, klass: "root", matched: [], mask, otherWouldAllow };
  }
  if (node.linux.owner === principalId) {
    const entry = { label: `user::${acl.user_obj}`, perm: acl.user_obj, effective: acl.user_obj };
    return {
      allowed: covers(acl.user_obj, need),
      klass: "owner",
      matched: [entry],
      mask,
      otherWouldAllow,
    };
  }
  const named = acl.entries.find(
    (entry) => entry.tag === "user" && entry.principal === principalId,
  );
  if (named) {
    const effective = masked(named.perm);
    const entry = {
      label: `user:${nameOf(scenario, principalId)}:${named.perm}`,
      perm: named.perm,
      effective,
    };
    return {
      allowed: covers(effective, need),
      klass: "named_user",
      matched: [entry],
      mask,
      otherWouldAllow,
    };
  }
  const groups = groupsOf(scenario, principalId);
  const candidates: LinuxDecision["matched"] = [];
  if (groups.has(node.linux.group)) {
    candidates.push({
      label: `group::${acl.group_obj}`,
      perm: acl.group_obj,
      effective: masked(acl.group_obj),
    });
  }
  for (const entry of acl.entries) {
    if (entry.tag === "group" && groups.has(entry.principal)) {
      candidates.push({
        label: `group:${nameOf(scenario, entry.principal)}:${entry.perm}`,
        perm: entry.perm,
        effective: masked(entry.perm),
      });
    }
  }
  if (candidates.length > 0) {
    return {
      allowed: candidates.some((candidate) => covers(candidate.effective, need)),
      klass: "group",
      matched: candidates,
      mask,
      otherWouldAllow,
    };
  }
  return { allowed: otherWouldAllow, klass: "other", matched: [other], mask, otherWouldAllow };
}

/** Sticky-Bit am Elternordner: nur Besitzer der Datei, des Ordners oder root. */
export function stickyAllows(
  scenario: Scenario,
  node: ScenarioNode,
  parent: ScenarioNode,
  principalId: string,
): boolean {
  if (!parent.linux.sticky) return true;
  const principal = indexOf(scenario).principals.get(principalId);
  return (
    Boolean(principal?.root) ||
    node.linux.owner === principalId ||
    parent.linux.owner === principalId
  );
}

const FILE_MODE = "rw-";
const FOLDER_MODE = "rwx";

function umaskPerms(umask: string): [Perm, Perm, Perm] {
  const digits = umask
    .padStart(3, "0")
    .slice(-3)
    .split("")
    .map((digit) => Number.parseInt(digit, 8));
  return digits.map((value) => {
    const bits = 7 - value;
    return (bits & 4 ? "r" : "-") + (bits & 2 ? "w" : "-") + (bits & 1 ? "x" : "-");
  }) as [Perm, Perm, Perm];
}

/**
 * Neu anlegen: Mit Default-ACL am Elternordner bekommt das Objekt sie als ACL (umask wirkt nicht),
 * neue Ordner auch als Default-ACL. Ohne Default-ACL: Modus mit umask. setgid vererbt die Gruppe
 * (und bei Ordnern das setgid-Bit).
 */
export function createLinuxChild(
  scenario: Scenario,
  parentId: string,
  kind: "folder" | "file",
  principalId: string,
): LinuxNode {
  const parent = nodeOf(scenario, parentId);
  const principal = indexOf(scenario).principals.get(principalId);
  const primary = principal?.primary_group ?? principal?.member_of[0] ?? parent.linux.group;
  const group = parent.linux.setgid ? parent.linux.group : primary;
  const create = kind === "folder" ? FOLDER_MODE : FILE_MODE;
  const setgid = kind === "folder" && parent.linux.setgid;
  const template = parent.linux.default;
  if (template) {
    const access: PosixAcl = {
      user_obj: intersect(template.user_obj, create),
      group_obj:
        template.mask === null ? intersect(template.group_obj, create) : template.group_obj,
      other: intersect(template.other, create),
      mask: template.mask === null ? null : intersect(template.mask, create),
      entries: template.entries.map((entry) => ({ ...entry })),
    };
    return {
      owner: principalId,
      group,
      setgid,
      sticky: false,
      access,
      default: kind === "folder" ? structuredCloneAcl(template) : null,
    };
  }
  const [u, g, o] = umaskPerms(scenario.settings.umask);
  return {
    owner: principalId,
    group,
    setgid,
    sticky: false,
    access: {
      user_obj: intersect(create, u),
      group_obj: intersect(create, g),
      other: intersect(create, o),
      mask: null,
      entries: [],
    },
    default: null,
  };
}

function structuredCloneAcl(acl: PosixAcl): PosixAcl {
  return { ...acl, entries: acl.entries.map((entry) => ({ ...entry })) };
}

/** getfacl-Zeilen einer ACL, z. B. „user::rwx“, „group:einkauf-lesen:r-x“, „mask::r-x“. */
export function getfaclLines(scenario: Scenario, acl: PosixAcl, prefix = ""): string[] {
  const lines = [`${prefix}user::${acl.user_obj}`];
  for (const entry of acl.entries.filter((e) => e.tag === "user")) {
    lines.push(`${prefix}user:${nameOf(scenario, entry.principal)}:${entry.perm}`);
  }
  lines.push(`${prefix}group::${acl.group_obj}`);
  for (const entry of acl.entries.filter((e) => e.tag === "group")) {
    lines.push(`${prefix}group:${nameOf(scenario, entry.principal)}:${entry.perm}`);
  }
  if (acl.mask !== null) lines.push(`${prefix}mask::${acl.mask}`);
  lines.push(`${prefix}other::${acl.other}`);
  return lines;
}
