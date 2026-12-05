/**
 * Prüfung eines Szenarios (Import, vor dem Speichern). Der Server prüft dieselben Regeln
 * (backend/werkbank/modules/tools/acl_schema.py). Fehler mit Ort, in einfacher Sprache.
 */

import {
  DSM_APP_LABELS,
  LIMITS,
  PERM_PATTERN,
  PLATFORMS,
  RIGHT_IDS,
  SCHEMA_VERSION,
  SPECIAL_IDS,
  type Scenario,
} from "./model";

export interface ValidationResult {
  scenario: Scenario | null;
  errors: string[];
}

const ID = /^[A-Za-z0-9_.:-]{1,64}$/;
const LINUX_NAME = /^[a-z_][a-z0-9_.-]{0,63}$/;
const UMASK = /^[0-7]{3,4}$/;
const MAX_ERRORS = 50;

type Obj = Record<string, unknown>;

function isObj(value: unknown): value is Obj {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Größe in Bytes, wie sie gespeichert würde. */
export function scenarioBytes(value: unknown): number {
  return new TextEncoder().encode(JSON.stringify(value)).length;
}

export function validateScenario(input: unknown): ValidationResult {
  const errors: string[] = [];
  const add = (text: string) => {
    if (errors.length < MAX_ERRORS) errors.push(text);
  };
  const only = (obj: Obj, allowed: string[], where: string) => {
    for (const key of Object.keys(obj)) {
      if (!allowed.includes(key)) add(`${where}: unbekanntes Feld „${key}“.`);
    }
  };
  const text = (value: unknown, where: string, max = LIMITS.nameLength) => {
    if (typeof value !== "string" || value.trim() === "" || value.length > max) {
      add(`${where}: Text fehlt oder ist länger als ${max} Zeichen.`);
      return false;
    }
    return true;
  };
  const bool = (value: unknown, where: string, optional = false) => {
    if (optional && value === undefined) return;
    if (typeof value !== "boolean") add(`${where}: muss ja oder nein sein.`);
  };

  if (!isObj(input)) return { scenario: null, errors: ["Die Datei enthält kein Szenario."] };
  if (scenarioBytes(input) > LIMITS.bytes) {
    return { scenario: null, errors: ["Das Szenario ist größer als 1 MB."] };
  }
  only(
    input,
    ["schema", "name", "platform", "settings", "principals", "nodes", "dsm_apps"],
    "Szenario",
  );
  if (input.schema !== SCHEMA_VERSION) add(`Szenario: Schema-Version ${SCHEMA_VERSION} erwartet.`);
  text(input.name, "Szenario, Name");
  if (!PLATFORMS.includes(input.platform as never)) add("Szenario: Plattform ist unbekannt.");

  const settings = input.settings;
  if (!isObj(settings)) {
    add("Einstellungen fehlen.");
  } else {
    only(
      settings,
      ["network", "bypass_traverse", "deny_always_wins", "dsm_app", "hide_no_access", "umask"],
      "Einstellungen",
    );
    bool(settings.network, "Einstellungen, Netz");
    bool(settings.bypass_traverse, "Einstellungen, Auslassen der durchsuchenden Überprüfung");
    bool(settings.deny_always_wins, "Einstellungen, Verweigern immer vorrangig");
    bool(settings.hide_no_access, "Einstellungen, ohne Berechtigung ausblenden");
    if (!(typeof settings.dsm_app === "string" && settings.dsm_app in DSM_APP_LABELS))
      add("Einstellungen: Zugriffsweg ist unbekannt.");
    if (typeof settings.umask !== "string" || !UMASK.test(settings.umask))
      add("Einstellungen: umask muss oktal sein, z. B. 022.");
  }

  // Prinzipale
  const principals = Array.isArray(input.principals) ? input.principals : null;
  const kinds = new Map<string, string>();
  if (!principals) add("Personen und Gruppen fehlen.");
  else if (principals.length > LIMITS.principals)
    add(`Höchstens ${LIMITS.principals} Personen und Gruppen.`);
  else {
    principals.forEach((p, i) => {
      const where = `Person/Gruppe ${i + 1}`;
      if (!isObj(p)) return add(`${where}: ungültig.`);
      if (typeof p.id !== "string" || !ID.test(p.id)) return add(`${where}: Kennung ist ungültig.`);
      if (kinds.has(p.id) || SPECIAL_IDS.has(p.id))
        add(`${where}: Kennung „${p.id}“ gibt es doppelt.`);
      if (p.kind !== "user" && p.kind !== "group")
        add(`${where}: Art muss Person oder Gruppe sein.`);
      kinds.set(p.id, String(p.kind));
    });
    principals.forEach((p, i) => {
      if (!isObj(p)) return;
      const where = `${String(p.name ?? `Person/Gruppe ${i + 1}`)}`;
      only(
        p,
        ["id", "kind", "name", "member_of", "linux_name", "root", "admin", "primary_group"],
        where,
      );
      text(p.name, `${where}, Name`);
      if (typeof p.linux_name !== "string" || !LINUX_NAME.test(p.linux_name))
        add(`${where}: Linux-Name ist ungültig (klein, ohne Leerzeichen).`);
      bool(p.root, `${where}, root`, true);
      bool(p.admin, `${where}, Administratoren`, true);
      if (!Array.isArray(p.member_of) || p.member_of.length > LIMITS.principals)
        add(`${where}: Mitgliedschaften fehlen.`);
      else
        for (const group of p.member_of) {
          if (kinds.get(group as string) !== "group" || group === p.id)
            add(`${where}: Mitglied in unbekannter Gruppe „${String(group)}“.`);
        }
      if (p.primary_group !== undefined && kinds.get(p.primary_group as string) !== "group")
        add(`${where}: primäre Gruppe ist unbekannt.`);
      if (p.root && p.kind !== "user") add(`${where}: root kann nur eine Person sein.`);
    });
  }
  const principalExists = (id: unknown, allowSpecial = true) =>
    typeof id === "string" && (kinds.has(id) || (allowSpecial && SPECIAL_IDS.has(id)));

  const checkAcl = (acl: unknown, where: string) => {
    if (!isObj(acl)) return add(`${where}: fehlt.`);
    only(acl, ["user_obj", "group_obj", "other", "mask", "entries"], where);
    for (const key of ["user_obj", "group_obj", "other"]) {
      if (typeof acl[key] !== "string" || !PERM_PATTERN.test(acl[key] as string))
        add(`${where}: ${key} muss wie „r-x“ aussehen.`);
    }
    if (acl.mask !== null && (typeof acl.mask !== "string" || !PERM_PATTERN.test(acl.mask)))
      add(`${where}: Maske muss wie „r-x“ aussehen.`);
    if (!Array.isArray(acl.entries) || acl.entries.length > LIMITS.entriesPerNode) {
      return add(`${where}: höchstens ${LIMITS.entriesPerNode} Einträge.`);
    }
    if (acl.entries.length > 0 && acl.mask === null)
      add(`${where}: Mit benannten Einträgen ist eine Maske nötig.`);
    const seen = new Set<string>();
    acl.entries.forEach((entry: unknown, j: number) => {
      const at = `${where}, Eintrag ${j + 1}`;
      if (!isObj(entry)) return add(`${at}: ungültig.`);
      only(entry, ["id", "tag", "principal", "perm"], at);
      if (typeof entry.id !== "string" || !ID.test(entry.id)) add(`${at}: Kennung ist ungültig.`);
      if (entry.tag !== "user" && entry.tag !== "group")
        add(`${at}: muss Benutzer oder Gruppe sein.`);
      if (kinds.get(entry.principal as string) !== entry.tag)
        add(`${at}: ${entry.tag === "user" ? "Person" : "Gruppe"} ist unbekannt.`);
      if (typeof entry.perm !== "string" || !PERM_PATTERN.test(entry.perm))
        add(`${at}: Rechte müssen wie „r-x“ aussehen.`);
      const key = `${String(entry.tag)}:${String(entry.principal)}`;
      if (seen.has(key)) add(`${at}: doppelt.`);
      seen.add(key);
    });
  };

  // Knoten
  const nodes = Array.isArray(input.nodes) ? input.nodes : null;
  if (!nodes || nodes.length === 0) add("Ordner und Dateien fehlen.");
  else if (nodes.length > LIMITS.nodes) add(`Höchstens ${LIMITS.nodes} Ordner und Dateien.`);
  else {
    const byId = new Map<string, Obj>();
    nodes.forEach((n, i) => {
      if (!isObj(n) || typeof n.id !== "string" || !ID.test(n.id))
        return add(`Knoten ${i + 1}: Kennung ist ungültig.`);
      if (byId.has(n.id)) add(`Knoten ${i + 1}: Kennung „${n.id}“ gibt es doppelt.`);
      byId.set(n.id, n);
    });
    const roots = nodes.filter((n) => isObj(n) && n.parent === null);
    if (roots.length !== 1) add("Es muss genau einen obersten Ordner geben.");
    const siblings = new Map<string, Set<string>>();
    nodes.forEach((n, i) => {
      if (!isObj(n)) return;
      const where = `${typeof n.name === "string" ? n.name : `Knoten ${i + 1}`}`;
      only(
        n,
        ["id", "parent", "kind", "name", "owner", "inherit", "aces", "share", "linux"],
        where,
      );
      if (n.kind !== "folder" && n.kind !== "file")
        add(`${where}: Art muss Ordner oder Datei sein.`);
      if (text(n.name, `${where}, Name`) && /[/\\]/.test(n.name as string))
        add(`${where}: Name ohne / und \\.`);
      if (n.parent !== null) {
        const parent = byId.get(n.parent as string);
        if (!parent) add(`${where}: Elternordner ist unbekannt.`);
        else if (parent.kind !== "folder") add(`${where}: liegt in einer Datei.`);
        // Kreise erkennen
        let current: Obj | undefined = n;
        const seen = new Set<string>();
        while (current && current.parent !== null) {
          if (seen.has(current.id as string)) {
            add(`${where}: Der Baum enthält einen Kreis.`);
            break;
          }
          seen.add(current.id as string);
          current = byId.get(current.parent as string);
        }
        const key = `${String(n.parent)}`;
        const names = siblings.get(key) ?? new Set<string>();
        const lower = String(n.name).toLowerCase();
        if (names.has(lower)) add(`${where}: Name gibt es im selben Ordner schon.`);
        names.add(lower);
        siblings.set(key, names);
      }
      if (!principalExists(n.owner, false)) add(`${where}: Besitzer ist unbekannt.`);
      bool(n.inherit, `${where}, Vererbung`);
      if (!Array.isArray(n.aces) || n.aces.length > LIMITS.entriesPerNode) {
        add(`${where}: höchstens ${LIMITS.entriesPerNode} Einträge.`);
      } else {
        const ids = new Set<string>();
        n.aces.forEach((ace: unknown, j: number) => {
          const at = `${where}, Eintrag ${j + 1}`;
          if (!isObj(ace)) return add(`${at}: ungültig.`);
          only(ace, ["id", "type", "principal", "rights", "oi", "ci", "io", "np"], at);
          if (typeof ace.id !== "string" || !ID.test(ace.id) || ids.has(ace.id))
            add(`${at}: Kennung ist ungültig oder doppelt.`);
          ids.add(String(ace.id));
          if (ace.type !== "allow" && ace.type !== "deny")
            add(`${at}: muss Erlauben oder Verweigern sein.`);
          if (!principalExists(ace.principal)) add(`${at}: Person oder Gruppe ist unbekannt.`);
          if (
            !Array.isArray(ace.rights) ||
            ace.rights.length === 0 ||
            new Set(ace.rights).size !== ace.rights.length ||
            ace.rights.some((right: unknown) => !RIGHT_IDS.includes(right as never))
          ) {
            add(`${at}: Rechte fehlen oder sind unbekannt.`);
          }
          for (const flag of ["oi", "ci", "io", "np"])
            bool(ace[flag], `${at}, ${flag.toUpperCase()}`);
        });
      }
      if (n.share !== undefined) {
        if (n.kind !== "folder") add(`${where}: Eine Freigabe gibt es nur an Ordnern.`);
        if (!Array.isArray(n.share) || n.share.length > LIMITS.entriesPerNode)
          add(`${where}: Freigabe ist ungültig.`);
        else
          n.share.forEach((entry: unknown, j: number) => {
            const at = `${where}, Freigabe ${j + 1}`;
            if (!isObj(entry)) return add(`${at}: ungültig.`);
            only(entry, ["id", "type", "principal", "level"], at);
            if (typeof entry.id !== "string" || !ID.test(entry.id))
              add(`${at}: Kennung ist ungültig.`);
            if (entry.type !== "allow" && entry.type !== "deny")
              add(`${at}: muss Erlauben oder Verweigern sein.`);
            if (!principalExists(entry.principal)) add(`${at}: Person oder Gruppe ist unbekannt.`);
            if (!["read", "change", "full"].includes(entry.level as string))
              add(`${at}: Stufe ist unbekannt.`);
          });
      }
      const l = n.linux;
      if (!isObj(l)) add(`${where}: Linux-Angaben fehlen.`);
      else {
        only(l, ["owner", "group", "setgid", "sticky", "access", "default"], `${where}, Linux`);
        if (kinds.get(l.owner as string) !== "user")
          add(`${where}: Linux-Besitzer muss eine Person sein.`);
        if (kinds.get(l.group as string) !== "group") add(`${where}: Linux-Gruppe ist unbekannt.`);
        bool(l.setgid, `${where}, setgid`);
        bool(l.sticky, `${where}, Sticky-Bit`);
        checkAcl(l.access, `${where}, ACL`);
        if (l.default !== null) {
          if (n.kind !== "folder") add(`${where}: Eine Default-ACL gibt es nur an Ordnern.`);
          checkAcl(l.default, `${where}, Default-ACL`);
        }
      }
    });
  }

  if (!Array.isArray(input.dsm_apps) || input.dsm_apps.length > LIMITS.principals)
    add("Anwendungsrechte fehlen.");
  else
    input.dsm_apps.forEach((rule: unknown, i: number) => {
      const at = `Anwendungsrecht ${i + 1}`;
      if (!isObj(rule)) return add(`${at}: ungültig.`);
      only(rule, ["id", "app", "principal", "type"], at);
      if (typeof rule.id !== "string" || !ID.test(rule.id)) add(`${at}: Kennung ist ungültig.`);
      if (!(typeof rule.app === "string" && rule.app in DSM_APP_LABELS))
        add(`${at}: Anwendung ist unbekannt.`);
      if (!principalExists(rule.principal)) add(`${at}: Person oder Gruppe ist unbekannt.`);
      if (rule.type !== "allow" && rule.type !== "deny")
        add(`${at}: muss Erlauben oder Verweigern sein.`);
    });

  return errors.length
    ? { scenario: null, errors }
    : { scenario: input as unknown as Scenario, errors };
}
