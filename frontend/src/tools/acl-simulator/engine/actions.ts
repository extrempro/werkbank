/**
 * Aktionen für „Prüfen“: je Aktion eine feste Zuordnung zu Rechten an Objekt und/oder
 * Elternordner (Tabellen WINDOWS_NEEDS und LINUX_NEEDS) und die Prüfung mit Erklärkette.
 */

import { decideLinux, stickyAllows, type Bit, type LinuxDecision } from "./linux";
import {
  RIGHTS,
  inheritanceShort,
  principalName,
  rightSetLabel,
  type Ace,
  type NodeKind,
  type Platform,
  type Right,
  type Scenario,
  type ScenarioNode,
} from "./model";
import { ancestors, groupsOf, indexOf, nodeOf } from "./tree";
import {
  DSM_RULES,
  decideRights,
  decideShare,
  dsmAppAllowed,
  isAdmin,
  shareNodeOf,
  type EffectiveEntry,
} from "./windows";

export type Action =
  | "enter"
  | "list"
  | "read_file"
  | "create_file"
  | "create_folder"
  | "modify_file"
  | "rename"
  | "delete"
  | "change_perm"
  | "take_ownership";

/** `on`: wofür die Aktion gilt; bei „Datei anlegen“ ist das Objekt der Ordner, in dem angelegt wird. */
export const ACTIONS: readonly { id: Action; label: string; on: NodeKind | "any" }[] = [
  { id: "enter", label: "Betreten", on: "folder" },
  { id: "list", label: "Auflisten", on: "folder" },
  { id: "read_file", label: "Datei lesen", on: "file" },
  { id: "create_file", label: "Datei anlegen", on: "folder" },
  { id: "create_folder", label: "Ordner anlegen", on: "folder" },
  { id: "modify_file", label: "Datei ändern", on: "file" },
  { id: "rename", label: "Umbenennen", on: "any" },
  { id: "delete", label: "Löschen", on: "any" },
  { id: "change_perm", label: "Rechte ändern", on: "any" },
  { id: "take_ownership", label: "Besitz übernehmen", on: "any" },
];

export const ACTION_LABELS = Object.fromEntries(ACTIONS.map((a) => [a.id, a.label])) as Record<
  Action,
  string
>;

/** Rechte an Objekt oder Elternordner; eine Bedingung ist erfüllt, wenn eine ihrer Möglichkeiten reicht. */
export interface Need {
  at: "object" | "parent";
  rights: readonly Right[];
}

/** Windows und DSM: alle Bedingungen müssen erfüllt sein; je Bedingung reicht eine Möglichkeit. */
export const WINDOWS_NEEDS: Record<Action, (kind: NodeKind) => Need[][]> = {
  enter: () => [[{ at: "object", rights: ["traverse"] }]],
  list: () => [[{ at: "object", rights: ["list"] }]],
  read_file: () => [[{ at: "object", rights: ["list"] }]],
  create_file: () => [[{ at: "object", rights: ["write"] }]],
  create_folder: () => [[{ at: "object", rights: ["append"] }]],
  modify_file: () => [[{ at: "object", rights: ["write"] }]],
  rename: (kind) => [
    [
      { at: "object", rights: ["delete"] },
      { at: "parent", rights: ["delete_child"] },
    ],
    [{ at: "parent", rights: [kind === "folder" ? "append" : "write"] }],
  ],
  delete: () => [
    [
      { at: "object", rights: ["delete"] },
      { at: "parent", rights: ["delete_child"] },
    ],
  ],
  change_perm: () => [[{ at: "object", rights: ["change_perm"] }]],
  take_ownership: () => [[{ at: "object", rights: ["take_ownership"] }]],
};

/** Linux: Bits an Objekt oder Elternordner, oder eine Sonderregel. */
export type LinuxNeed =
  | { at: "object" | "parent"; bits: readonly Bit[]; sticky?: boolean }
  | { special: "owner_or_root" | "root" };

export const LINUX_NEEDS: Record<Action, LinuxNeed> = {
  enter: { at: "object", bits: ["x"] },
  list: { at: "object", bits: ["r"] },
  read_file: { at: "object", bits: ["r"] },
  create_file: { at: "object", bits: ["w", "x"] },
  create_folder: { at: "object", bits: ["w", "x"] },
  modify_file: { at: "object", bits: ["w"] },
  rename: { at: "parent", bits: ["w", "x"], sticky: true },
  delete: { at: "parent", bits: ["w", "x"], sticky: true },
  change_perm: { special: "owner_or_root" },
  take_ownership: { special: "root" },
};

export interface CheckRequest {
  node: string;
  action: Action;
  principal: string;
}

export interface Step {
  text: string;
  tone: "ok" | "bad" | "info";
}

export interface CheckResult {
  platform: Platform;
  allowed: boolean;
  /** Ein Satz mit dem Grund. */
  summary: string;
  steps: Step[];
  /** Der entscheidende Eintrag, wenn es einen gibt. */
  decisive: { node: string; entry: string | null; text: string } | null;
  notes: string[];
}

const BITS_LABEL: Record<Bit, string> = { r: "r", w: "w", x: "x" };

function rightLabel(right: Right): string {
  return RIGHTS.find((entry) => entry.id === right)?.label ?? right;
}

/** Kurzform eines Eintrags, z. B. „Erlauben Einkauf-Lesen: Lesen/Ausführen (OI)(CI)“. */
export function aceText(scenario: Scenario, ace: Ace, kind: NodeKind = "folder"): string {
  const type = ace.type === "allow" ? "Erlauben" : "Verweigern";
  let set = rightSetLabel(ace.rights, kind);
  if (set === "Lesen/Ausführen" && ace.ci && !ace.oi) set = "Ordnerinhalt anzeigen";
  return `${type} ${principalName(scenario, ace.principal)}: ${set} ${inheritanceShort(ace)}`;
}

function origin(scenario: Scenario, entry: EffectiveEntry): string {
  const source = nodeOf(scenario, entry.source).name;
  if (entry.fromShare) return `aus der Freigabe an ${source}`;
  if (entry.distance === 0) return "explizit";
  const levels = entry.distance === 1 ? "1 Ebene" : `${entry.distance} Ebenen`;
  return `geerbt von ${source} (${levels})${entry.creatorOwner ? ", ERSTELLER-BESITZER als Besitzer" : ""}`;
}

function windowsTarget(scenario: Scenario, node: ScenarioNode, need: Need): ScenarioNode | null {
  if (need.at === "object") return node;
  return node.parent === null ? null : nodeOf(scenario, node.parent);
}

function kindMismatch(node: ScenarioNode, action: Action): string | null {
  const on = ACTIONS.find((entry) => entry.id === action)?.on;
  if (on === "folder" && node.kind !== "folder") return "Diese Aktion gibt es nur für Ordner.";
  if (on === "file" && node.kind !== "file") return "Diese Aktion gibt es nur für Dateien.";
  return null;
}

/** Prüft eine Aktion auf einer Plattform und erklärt Schritt für Schritt, welcher Eintrag greift. */
export function check(scenario: Scenario, platform: Platform, request: CheckRequest): CheckResult {
  const node = nodeOf(scenario, request.node);
  const mismatch = kindMismatch(node, request.action);
  if (mismatch) {
    return { platform, allowed: false, summary: mismatch, steps: [], decisive: null, notes: [] };
  }
  return platform === "linux"
    ? checkLinux(scenario, node, request)
    : checkWindows(scenario, platform, node, request);
}

/** Dasselbe Szenario auf allen Plattformen. */
export function checkAll(scenario: Scenario, request: CheckRequest): Record<Platform, CheckResult> {
  return {
    windows: check(scenario, "windows", request),
    dsm: check(scenario, "dsm", request),
    linux: check(scenario, "linux", request),
  };
}

function tokenStep(scenario: Scenario, principalId: string): Step {
  const groups = [...groupsOf(scenario, principalId)].map((id) => principalName(scenario, id));
  const name = principalName(scenario, principalId);
  return {
    text: groups.length
      ? `${name} ist Mitglied in: ${groups.join(", ")}.`
      : `${name} ist in keiner Gruppe.`,
    tone: "info",
  };
}

function checkWindows(
  scenario: Scenario,
  platform: "windows" | "dsm",
  node: ScenarioNode,
  request: CheckRequest,
): CheckResult {
  const steps: Step[] = [tokenStep(scenario, request.principal)];
  const notes: string[] = [];
  const dsm = platform === "dsm";
  const network = !dsm && scenario.settings.network;
  const deny = (summary: string, decisive: CheckResult["decisive"] = null): CheckResult => ({
    platform,
    allowed: false,
    summary,
    steps,
    decisive,
    notes,
  });

  if (dsm) {
    if (scenario.settings.deny_always_wins) {
      steps.push({
        text: `DSM: Alle Verweigern-Einträge werden vor allen Erlauben geprüft (${DSM_RULES.denyAlwaysWinsSource}).`,
        tone: "info",
      });
    }
    const app = dsmAppAllowed(scenario, request.principal);
    if (!app.allowed) {
      steps.push({
        text: "Das Anwendungsrecht für den gewählten Zugriffsweg ist verweigert.",
        tone: "bad",
      });
      return deny(
        "Das Anwendungsrecht verweigert den Zugriff, bevor die Einträge geprüft werden.",
        {
          node: node.id,
          entry: app.rule,
          text: "Anwendungsrecht verweigert",
        },
      );
    }
    steps.push({ text: "Anwendungsrecht für den Zugriffsweg: erlaubt.", tone: "ok" });
  }

  // Freigabe (nur Windows über das Netz)
  const shareNode = network ? shareNodeOf(scenario, node.id) : null;
  if (network && !shareNode) {
    steps.push({ text: "Auf dem Pfad gibt es keine Freigabe.", tone: "bad" });
    return deny("Über das Netz gibt es ohne Freigabe keinen Zugriff.");
  }
  if (!dsm) {
    steps.push({
      text: network
        ? `Zugriff über das Netz: Es zählt die Schnittmenge aus Freigabe (${shareNode?.name}) und NTFS.`
        : "Lokaler Zugriff: Es zählt nur NTFS, die Freigabe spielt keine Rolle.",
      tone: "info",
    });
  }

  // Ordner durchsuchen auf dem Pfad
  const object = node;
  const pathNodes = ancestors(scenario, object.id).reverse();
  if (scenario.settings.bypass_traverse) {
    steps.push({
      text: "„Auslassen der durchsuchenden Überprüfung“ ist an: „Ordner durchsuchen“ auf dem Pfad wird nicht geprüft.",
      tone: "info",
    });
  } else {
    for (const parent of pathNodes) {
      const [decision] = decideRights(scenario, parent.id, platform, request.principal, [
        "traverse",
      ]);
      if (!decision?.granted) {
        steps.push({ text: `„Ordner durchsuchen“ fehlt an ${parent.name}.`, tone: "bad" });
        return deny(`Der Weg ist versperrt: „Ordner durchsuchen“ fehlt an ${parent.name}.`, {
          node: parent.id,
          entry: decision?.entry?.ace.id ?? null,
          text: decision?.entry ? aceText(scenario, decision.entry.ace) : "kein passender Eintrag",
        });
      }
    }
    steps.push({ text: "„Ordner durchsuchen“ ist auf dem ganzen Pfad erlaubt.", tone: "ok" });
  }

  const groups = WINDOWS_NEEDS[request.action](node.kind);
  let decisive: CheckResult["decisive"] = null;
  for (const group of groups) {
    let satisfied = false;
    let firstFail: CheckResult["decisive"] = null;
    for (const need of group) {
      const target = windowsTarget(scenario, object, need);
      if (!target) {
        steps.push({ text: "Am obersten Ordner gibt es keinen Elternordner.", tone: "info" });
        continue;
      }
      const decisions = decideRights(scenario, target.id, platform, request.principal, need.rights);
      const shares = shareNode
        ? decideShare(scenario, shareNode, request.principal, need.rights)
        : null;
      let ok = true;
      for (const decision of decisions) {
        const where = target.id === object.id ? target.name : `${target.name} (Elternordner)`;
        const label = `„${rightLabel(decision.right)}“ an ${where}`;
        if (decision.owner) {
          steps.push({ text: `${label}: erlaubt, weil die Person Besitzer ist.`, tone: "ok" });
        } else if (decision.entry) {
          const text = `${aceText(scenario, decision.entry.ace, target.kind)} – ${origin(scenario, decision.entry)}`;
          steps.push({
            text: `${label}: ${decision.granted ? "erlaubt" : "verweigert"} durch ${text}.`,
            tone: decision.granted ? "ok" : "bad",
          });
        } else {
          steps.push({ text: `${label}: kein passender Eintrag, daher verweigert.`, tone: "bad" });
        }
        const decisiveHere = {
          node: decision.entry?.source ?? target.id,
          entry: decision.entry?.ace.id ?? null,
          text: decision.owner
            ? "Besitzer"
            : decision.entry
              ? `${aceText(scenario, decision.entry.ace, target.kind)} – ${origin(scenario, decision.entry)}`
              : "kein passender Eintrag",
        };
        let granted = decision.granted;
        const share = shares?.find((entry) => entry.right === decision.right);
        if (granted && share && !share.granted) {
          granted = false;
          steps.push({
            text: share.entry
              ? `Die Freigabe verweigert „${rightLabel(decision.right)}“ (${share.entry.type === "deny" ? "Verweigern" : "Erlauben"} ${principalName(scenario, share.entry.principal)}).`
              : `Die Freigabe erlaubt „${rightLabel(decision.right)}“ nicht.`,
            tone: "bad",
          });
          decisiveHere.text = "Freigabe-Rechte";
          decisiveHere.node = shareNode?.id ?? target.id;
          decisiveHere.entry = share.entry?.id ?? null;
        }
        if (!granted) {
          ok = false;
          firstFail ??= decisiveHere;
          break;
        }
        decisive = decisiveHere;
      }
      if (ok) {
        satisfied = true;
        if (request.action === "delete" || request.action === "rename") {
          if (need.at === "parent") {
            notes.push(
              "Gelöscht werden darf auch über „Unterordner und Dateien löschen“ am Elternordner – selbst wenn „Löschen“ am Objekt verweigert ist.",
            );
          }
        }
        break;
      }
    }
    if (!satisfied) {
      return deny(
        firstFail ? `Verweigert: ${firstFail.text}.` : "Verweigert: Es fehlt ein nötiges Recht.",
        firstFail,
      );
    }
  }

  if (dsm && request.action === "list" && scenario.settings.hide_no_access) {
    notes.push(
      "Ordner und Dateien ohne Berechtigung werden beim Auflisten ausgeblendet; am Ergebnis ändert das nichts.",
    );
  }
  if (!dsm && isAdmin(scenario, request.principal)) {
    notes.push(
      "Hinweis: Administratoren dürfen Besitz immer übernehmen (Privileg); mit der Benutzerkontensteuerung (UAC) wirkt die Gruppe lokal erst nach Rückfrage.",
    );
  }
  return {
    platform,
    allowed: true,
    summary: decisive ? `Erlaubt: ${decisive.text}.` : "Erlaubt.",
    steps,
    decisive,
    notes,
  };
}

const CLASS_LABELS: Record<LinuxDecision["klass"], string> = {
  root: "root",
  owner: "Besitzer",
  named_user: "benannter Benutzer",
  group: "Gruppen",
  other: "other",
};

function linuxStep(node: ScenarioNode, need: readonly Bit[], decision: LinuxDecision): Step {
  const bits = need.map((bit) => BITS_LABEL[bit]).join("");
  if (decision.klass === "root") {
    return {
      text: decision.allowed
        ? `${node.name}: root darf ${bits}.`
        : `${node.name}: Auch root darf eine Datei nur ausführen, wenn irgendein x gesetzt ist.`,
      tone: decision.allowed ? "ok" : "bad",
    };
  }
  const entries = decision.matched
    .map((entry) =>
      entry.perm === entry.effective
        ? entry.label
        : `${entry.label} (nach Maske ${entry.effective})`,
    )
    .join(", ");
  const extra =
    decision.klass === "group" && !decision.allowed && decision.otherWouldAllow
      ? " „other“ hätte gereicht, zählt aber nicht: Die Gruppenklasse hat schon gepasst."
      : "";
  return {
    text: `${node.name}: Klasse ${CLASS_LABELS[decision.klass]} – ${entries} – ${bits} ${decision.allowed ? "erlaubt" : "verweigert"}.${extra}`,
    tone: decision.allowed ? "ok" : "bad",
  };
}

function checkLinux(scenario: Scenario, node: ScenarioNode, request: CheckRequest): CheckResult {
  const steps: Step[] = [tokenStep(scenario, request.principal)];
  const notes: string[] = [];
  const principal = indexOf(scenario).principals.get(request.principal);
  const isRoot = Boolean(principal?.root);
  const result = (
    allowed: boolean,
    summary: string,
    decisive: CheckResult["decisive"] = null,
  ): CheckResult => ({
    platform: "linux",
    allowed,
    summary,
    steps,
    decisive,
    notes,
  });
  if (isRoot)
    steps.push({
      text: "root darf alles (Ausführen einer Datei nur, wenn irgendein x gesetzt ist).",
      tone: "info",
    });

  // Jeder Ordner auf dem Pfad braucht x.
  for (const parent of ancestors(scenario, node.id).reverse()) {
    const decision = decideLinux(scenario, parent.id, request.principal, ["x"]);
    if (!decision.allowed) {
      steps.push(linuxStep(parent, ["x"], decision));
      return result(
        false,
        `Der Weg ist versperrt: Ordner ${parent.name} lässt sich nicht betreten (x fehlt).`,
        {
          node: parent.id,
          entry: decision.matched[0]?.label ?? null,
          text: decision.matched[0]?.label ?? "x fehlt",
        },
      );
    }
  }
  if (node.parent !== null)
    steps.push({ text: "Alle Ordner auf dem Pfad lassen sich betreten (x).", tone: "ok" });

  const need = LINUX_NEEDS[request.action];
  if ("special" in need) {
    const allowed =
      isRoot || (need.special === "owner_or_root" && node.linux.owner === request.principal);
    const text =
      need.special === "root"
        ? "Den Besitz ändern (chown) darf nur root."
        : "Rechte ändern darf nur der Besitzer oder root.";
    steps.push({ text, tone: allowed ? "ok" : "bad" });
    return result(
      allowed,
      allowed ? `Erlaubt: ${isRoot ? "root" : "Besitzer"}.` : `Verweigert: ${text}`,
      {
        node: node.id,
        entry: null,
        text: isRoot ? "root" : node.linux.owner === request.principal ? "Besitzer" : text,
      },
    );
  }
  const target =
    need.at === "object" ? node : node.parent === null ? null : nodeOf(scenario, node.parent);
  if (!target) {
    steps.push({ text: "Der oberste Ordner hat keinen Elternordner.", tone: "bad" });
    return result(false, "Verweigert: Am obersten Ordner geht das nicht.");
  }
  const decision = decideLinux(scenario, target.id, request.principal, need.bits);
  steps.push(linuxStep(target, need.bits, decision));
  const decisive = {
    node: target.id,
    entry: decision.matched.find((entry) => entry.effective.length > 0)?.label ?? null,
    text:
      decision.klass === "root"
        ? "root"
        : `${CLASS_LABELS[decision.klass]}: ${decision.matched.map((entry) => entry.label).join(", ")}`,
  };
  if (!decision.allowed) {
    if (need.at === "parent")
      notes.push("Löschen und Umbenennen hängen unter Linux am Elternordner (w und x).");
    return result(
      false,
      `Verweigert: ${decisive.text}${decision.mask && decision.klass !== "owner" ? ` (Maske ${decision.mask})` : ""}.`,
      decisive,
    );
  }
  if (need.at === "parent" && "sticky" in need && need.sticky && target.linux.sticky) {
    if (!stickyAllows(scenario, node, target, request.principal)) {
      steps.push({
        text: `Sticky-Bit an ${target.name}: Nur Besitzer der Datei, des Ordners oder root dürfen löschen und umbenennen.`,
        tone: "bad",
      });
      return result(false, "Verweigert: Sticky-Bit am Elternordner.", {
        node: target.id,
        entry: null,
        text: "Sticky-Bit",
      });
    }
    steps.push({ text: `Sticky-Bit an ${target.name}: erfüllt.`, tone: "ok" });
  }
  if (need.at === "parent")
    notes.push("Löschen und Umbenennen hängen unter Linux am Elternordner (w und x).");
  return result(true, `Erlaubt: ${decisive.text}.`, decisive);
}
