/** Hinweise zu einem Szenario: auffällige Einträge mit der Stelle, an der sie stehen. */

import { intersect } from "./linux";
import { RIGHT_IDS, SPECIAL, principalName, type Platform, type Scenario } from "./model";
import { flatTree, groupsOf, indexOf, tokenOf } from "./tree";
import { effectiveEntries } from "./windows";

export type HintKind =
  | "allow_under_deny"
  | "deny_broad"
  | "direct_person"
  | "inheritance_off"
  | "no_admin"
  | "full_everyone"
  | "files_no_np"
  | "mask_cuts"
  | "no_default"
  | "group_below_other"
  | "no_deny";

export const HINT_LABELS: Record<HintKind, string> = {
  allow_under_deny: "Explizites Erlauben unter geerbtem Verweigern",
  deny_broad: "Verweigern an einer breiten Gruppe",
  direct_person: "Rechte direkt an einer Person",
  inheritance_off: "Vererbung unterbrochen",
  no_admin: "Ordner ohne Admin-Gruppe",
  full_everyone: "Vollzugriff für alle",
  files_no_np: "Reicht unbemerkt bis ganz unten",
  mask_cuts: "Maske schneidet",
  no_default: "Default-ACL fehlt",
  group_below_other: "Gruppenklasse ohne Recht, obwohl other mehr hätte",
  no_deny: "Unter Linux gibt es kein Verweigern",
};

export interface Hint {
  kind: HintKind;
  /** Knoten, zu dem der Hinweis springt (fehlt bei Hinweisen zum ganzen Szenario). */
  node: string | null;
  text: string;
}

const BROAD = new Set<string>([SPECIAL.everyone, SPECIAL.authenticated]);

/** Personen (ohne root) und ob eine Gruppe sie alle enthält. */
function isBroad(scenario: Scenario, principal: string): boolean {
  if (BROAD.has(principal)) return true;
  const users = scenario.principals.filter((p) => p.kind === "user" && !p.root);
  const group = indexOf(scenario).principals.get(principal);
  if (!group || group.kind !== "group" || users.length < 2) return false;
  return users.every((user) => groupsOf(scenario, user.id).has(principal));
}

/** Admin-Gruppe: mit Kennzeichen „Administratoren“ oder „admin“ im Namen. */
function isAdminGroup(scenario: Scenario, principal: string): boolean {
  const entry = indexOf(scenario).principals.get(principal);
  return Boolean(entry && entry.kind === "group" && (entry.admin || /admin/i.test(entry.name)));
}

/** Gibt es eine Person, die von beiden Einträgen getroffen wird? */
function sharedUser(scenario: Scenario, a: string, b: string): boolean {
  return scenario.principals.some((p) => {
    if (p.kind !== "user") return false;
    const token = tokenOf(scenario, p.id);
    return token.has(a) && token.has(b);
  });
}

export function hints(scenario: Scenario, platform: Platform): Hint[] {
  return platform === "linux" ? linuxHints(scenario) : windowsHints(scenario);
}

function windowsHints(scenario: Scenario): Hint[] {
  const out: Hint[] = [];
  const name = (id: string) => principalName(scenario, id);
  for (const { node } of flatTree(scenario)) {
    const entries = effectiveEntries(scenario, node.id);
    const inheritedDenies = entries.filter(
      (entry) => entry.distance > 0 && entry.ace.type === "deny",
    );
    for (const ace of node.aces) {
      if (ace.type === "allow") {
        const beaten = inheritedDenies.find(
          (deny) =>
            deny.ace.rights.some((right) => ace.rights.includes(right)) &&
            sharedUser(scenario, ace.principal, deny.ace.principal),
        );
        if (beaten) {
          out.push({
            kind: "allow_under_deny",
            node: node.id,
            text: `${node.name}: Das explizite Erlauben für ${name(ace.principal)} schlägt das geerbte Verweigern für ${name(beaten.ace.principal)}.`,
          });
        }
        if (BROAD.has(ace.principal) && RIGHT_IDS.every((right) => ace.rights.includes(right))) {
          out.push({
            kind: "full_everyone",
            node: node.id,
            text: `${node.name}: ${name(ace.principal)} hat Vollzugriff.`,
          });
        }
      }
      if (ace.type === "deny" && isBroad(scenario, ace.principal)) {
        out.push({
          kind: "deny_broad",
          node: node.id,
          text: `${node.name}: Verweigern für ${name(ace.principal)} trifft alle, auch Admins und Bearbeitende; nur ein explizites Erlauben darunter hebt es auf.`,
        });
      }
      if (indexOf(scenario).principals.get(ace.principal)?.kind === "user") {
        out.push({
          kind: "direct_person",
          node: node.id,
          text: `${node.name}: Ein Eintrag gilt direkt für ${name(ace.principal)} statt für eine Gruppe.`,
        });
      }
      if (node.kind === "folder" && ace.oi && !ace.ci && !ace.np) {
        out.push({
          kind: "files_no_np",
          node: node.id,
          text: `${node.name}: Der Eintrag für ${name(ace.principal)} gilt für Dateien in allen Unterordnern, steht dort aber nicht sichtbar an den Ordnern. Mit „eine Ebene“ bleibt er im Ordner.`,
        });
      }
    }
    if (node.parent !== null && !node.inherit) {
      out.push({
        kind: "inheritance_off",
        node: node.id,
        text: `${node.name}: Die Vererbung ist aus; Änderungen weiter oben kommen hier nicht an.`,
      });
    }
    if (node.kind === "folder") {
      const hasAdmin = entries.some(
        (entry) =>
          entry.ace.type === "allow" &&
          isAdminGroup(scenario, entry.ace.principal) &&
          RIGHT_IDS.every((r) => entry.ace.rights.includes(r)),
      );
      if (!hasAdmin) {
        out.push({
          kind: "no_admin",
          node: node.id,
          text: `${node.name}: Keine Admin-Gruppe hat hier Vollzugriff.`,
        });
      }
    }
  }
  return out;
}

function linuxHints(scenario: Scenario): Hint[] {
  const out: Hint[] = [];
  const index = indexOf(scenario);
  const label = (id: string) => index.principals.get(id)?.linux_name ?? id;
  const has = (perm: string, bit: string) => perm.includes(bit);
  const subset = (a: string, b: string) => [..."rwx"].every((bit) => !has(a, bit) || has(b, bit));
  for (const { node } of flatTree(scenario)) {
    const acl = node.linux.access;
    if (acl.mask) {
      const cut = [
        { who: "group::", perm: acl.group_obj },
        ...acl.entries.map((entry) => ({
          who: `${entry.tag}:${label(entry.principal)}`,
          perm: entry.perm,
        })),
      ].filter((entry) => {
        // bei Dateien ist x meist ohnehin aus; nur r und w zählen
        const relevant = node.kind === "file" ? entry.perm.replace("x", "-") : entry.perm;
        return intersect(relevant, acl.mask as string) !== relevant;
      });
      for (const entry of cut) {
        out.push({
          kind: "mask_cuts",
          node: node.id,
          text: `${node.name}: Die Maske ${acl.mask} schneidet ${entry.who} ${entry.perm} auf ${intersect(entry.perm, acl.mask)}.`,
        });
      }
    }
    if (node.kind === "folder" && acl.entries.length > 0 && !node.linux.default) {
      out.push({
        kind: "no_default",
        node: node.id,
        text: `${node.name}: Benannte Einträge, aber keine Default-ACL – neue Dateien und Ordner bekommen sie nicht.`,
      });
    }
    const masked = (perm: string) => (acl.mask ? intersect(perm, acl.mask) : perm);
    const groupEntries = [
      { who: "group::", perm: masked(acl.group_obj) },
      ...acl.entries
        .filter((e) => e.tag === "group")
        .map((e) => ({ who: `group:${label(e.principal)}`, perm: masked(e.perm) })),
    ];
    for (const entry of groupEntries) {
      if (subset(entry.perm, acl.other) && entry.perm !== acl.other) {
        out.push({
          kind: "group_below_other",
          node: node.id,
          text: `${node.name}: Mitglieder von ${entry.who} bekommen nur ${entry.perm}, obwohl other ${acl.other} hätte – die Gruppenklasse fällt nicht auf other zurück.`,
        });
      }
    }
  }
  const denies = scenario.nodes.reduce(
    (sum, node) => sum + node.aces.filter((ace) => ace.type === "deny").length,
    0,
  );
  if (denies > 0) {
    out.push({
      kind: "no_deny",
      node: null,
      text: `In der Windows-Ansicht gibt es ${denies === 1 ? "einen Verweigern-Eintrag" : `${denies} Verweigern-Einträge`}. Unter Linux gibt es kein Verweigern: Einschränken geht nur über fehlende Rechte und die Maske.`,
    });
  }
  return out;
}
