/**
 * ACL-Simulator: Datenmodell eines Szenarios (Schema-Version 1).
 *
 * Ein Szenario beschreibt Ordner und Dateien, Personen und Gruppen und ihre Rechte. Windows und
 * Synology DSM nutzen dieselben Einträge (ACEs), Linux eine POSIX-ACL je Knoten. Die Plattform ist
 * nur die Ansicht; Umschalten ändert das Szenario nicht. Gerechnet wird nur im Browser.
 */

export const SCHEMA_VERSION = 1;

export type Platform = "windows" | "dsm" | "linux";
export const PLATFORMS: readonly Platform[] = ["windows", "dsm", "linux"];
export const PLATFORM_LABELS: Record<Platform, string> = {
  windows: "Windows",
  dsm: "Synology DSM",
  linux: "Linux",
};

/** Grenzen je Szenario (auch auf dem Server geprüft). */
export const LIMITS = {
  nodes: 2000,
  principals: 500,
  entriesPerNode: 64,
  bytes: 1_000_000,
  nameLength: 120,
} as const;

// --- Windows und DSM ---------------------------------------------------------------------

/** Die 13 Einzelrechte wie im deutschen Windows (erweiterte Berechtigungen). */
export type Right =
  | "traverse"
  | "list"
  | "read_attr"
  | "read_ea"
  | "write"
  | "append"
  | "write_attr"
  | "write_ea"
  | "delete_child"
  | "delete"
  | "read_perm"
  | "change_perm"
  | "take_ownership";

export const RIGHTS: readonly { id: Right; label: string }[] = [
  { id: "traverse", label: "Ordner durchsuchen / Datei ausführen" },
  { id: "list", label: "Ordner auflisten / Daten lesen" },
  { id: "read_attr", label: "Attribute lesen" },
  { id: "read_ea", label: "Erweiterte Attribute lesen" },
  { id: "write", label: "Dateien erstellen / Daten schreiben" },
  { id: "append", label: "Ordner erstellen / Daten anhängen" },
  { id: "write_attr", label: "Attribute schreiben" },
  { id: "write_ea", label: "Erweiterte Attribute schreiben" },
  { id: "delete_child", label: "Unterordner und Dateien löschen" },
  { id: "delete", label: "Löschen" },
  { id: "read_perm", label: "Berechtigungen lesen" },
  { id: "change_perm", label: "Berechtigungen ändern" },
  { id: "take_ownership", label: "Besitz übernehmen" },
];
export const RIGHT_IDS: readonly Right[] = RIGHTS.map((right) => right.id);

export type RightSet = "full" | "modify" | "read_execute" | "list_folder" | "read" | "write";

const READ: Right[] = ["list", "read_attr", "read_ea", "read_perm"];
const WRITE: Right[] = ["write", "append", "write_attr", "write_ea"];

/** Standardsätze. „Ordnerinhalt anzeigen“ hat dieselben Einzelrechte wie „Lesen/Ausführen“. */
export const RIGHT_SETS: Record<RightSet, { label: string; rights: readonly Right[] }> = {
  full: { label: "Vollzugriff", rights: RIGHT_IDS },
  modify: { label: "Ändern", rights: ["traverse", ...READ, ...WRITE, "delete"] },
  read_execute: { label: "Lesen/Ausführen", rights: ["traverse", ...READ] },
  list_folder: { label: "Ordnerinhalt anzeigen", rights: ["traverse", ...READ] },
  read: { label: "Lesen", rights: READ },
  write: { label: "Schreiben", rights: WRITE },
};

/** „Gilt für“: wohin ein Eintrag vererbt wird (OI, CI, IO), plus „eine Ebene“ (NP) extra. */
export type AppliesTo =
  "this" | "this_sub_files" | "this_sub" | "this_files" | "sub_files" | "sub" | "files";

export const APPLIES_TO: readonly {
  id: AppliesTo;
  label: string;
  short: string;
  oi: boolean;
  ci: boolean;
  io: boolean;
}[] = [
  { id: "this", label: "Nur dieser Ordner", short: "–", oi: false, ci: false, io: false },
  {
    id: "this_sub_files",
    label: "Dieser Ordner, Unterordner und Dateien",
    short: "(OI)(CI)",
    oi: true,
    ci: true,
    io: false,
  },
  {
    id: "this_sub",
    label: "Dieser Ordner und Unterordner",
    short: "(CI)",
    oi: false,
    ci: true,
    io: false,
  },
  {
    id: "this_files",
    label: "Dieser Ordner und Dateien",
    short: "(OI)",
    oi: true,
    ci: false,
    io: false,
  },
  {
    id: "sub_files",
    label: "Nur Unterordner und Dateien",
    short: "(OI)(CI)(IO)",
    oi: true,
    ci: true,
    io: true,
  },
  { id: "sub", label: "Nur Unterordner", short: "(CI)(IO)", oi: false, ci: true, io: true },
  { id: "files", label: "Nur Dateien", short: "(OI)(IO)", oi: true, ci: false, io: true },
];

export type AceType = "allow" | "deny";

/** Ein Eintrag (ACE) an einem Ordner oder einer Datei. An Dateien wirken OI, CI, IO, NP nicht. */
export interface Ace {
  id: string;
  type: AceType;
  /** Kennung eines Prinzipals oder einer festen Identität (SPECIAL). */
  principal: string;
  rights: Right[];
  oi: boolean;
  ci: boolean;
  io: boolean;
  /** „Nur auf Objekte in diesem Container anwenden“ (eine Ebene). */
  np: boolean;
}

export type ShareLevel = "read" | "change" | "full";

/**
 * Freigabe-Recht. Windows: eigene Ebene (Lesen, Ändern, Vollzugriff; Erlauben oder Verweigern).
 * DSM: Einträge am Stammordner der Freigabe (Verweigern = „Kein Zugriff“, Ändern und Vollzugriff
 * = „Lesen/Schreiben“, Lesen = „Nur lesen“).
 */
export interface ShareEntry {
  id: string;
  type: AceType;
  principal: string;
  level: ShareLevel;
}

export const SHARE_LEVEL_LABELS: Record<ShareLevel, string> = {
  read: "Lesen",
  change: "Ändern",
  full: "Vollzugriff",
};

/** Feste Identitäten, die es in jedem Szenario gibt. */
export const SPECIAL = {
  everyone: "jeder",
  authenticated: "authentifizierte-benutzer",
  creatorOwner: "ersteller-besitzer",
  ownerRights: "besitzerrechte",
} as const;

export const SPECIAL_LABELS: Record<string, string> = {
  [SPECIAL.everyone]: "Jeder",
  [SPECIAL.authenticated]: "Authentifizierte Benutzer",
  [SPECIAL.creatorOwner]: "ERSTELLER-BESITZER",
  [SPECIAL.ownerRights]: "BESITZERRECHTE",
};

export const SPECIAL_IDS: ReadonlySet<string> = new Set(Object.values(SPECIAL));

/** DSM: Anwendungsrechte (vorgeschaltete Prüfung, z. B. SMB, File Station). */
export type DsmApp = "smb" | "file_station" | "ftp" | "webdav" | "afp";

export const DSM_APP_LABELS: Record<DsmApp, string> = {
  smb: "SMB",
  file_station: "File Station",
  ftp: "FTP",
  webdav: "WebDAV",
  afp: "AFP",
};

export interface DsmAppRule {
  id: string;
  app: DsmApp;
  principal: string;
  type: AceType;
}

// --- Linux -------------------------------------------------------------------------------

/** Rechte einer POSIX-Klasse, z. B. „r-x“. */
export type Perm = string;
export const PERM_PATTERN = /^[r-][w-][x-]$/;

export interface PosixEntry {
  id: string;
  /** Benannter Benutzer oder benannte Gruppe. */
  tag: "user" | "group";
  principal: string;
  perm: Perm;
}

export interface PosixAcl {
  user_obj: Perm;
  group_obj: Perm;
  other: Perm;
  /** Nur nötig, sobald es benannte Einträge gibt. */
  mask: Perm | null;
  entries: PosixEntry[];
}

export interface LinuxNode {
  /** Besitzer (Person) und besitzende Gruppe. */
  owner: string;
  group: string;
  setgid: boolean;
  sticky: boolean;
  access: PosixAcl;
  /** Default-ACL (nur Ordner); wirkt nur beim Anlegen. */
  default: PosixAcl | null;
}

// --- Szenario ----------------------------------------------------------------------------

export interface Principal {
  id: string;
  kind: "user" | "group";
  name: string;
  /** Direkte Mitgliedschaften (Gruppen-Kennungen); Gruppen dürfen in Gruppen stecken. */
  member_of: string[];
  /** Name unter Linux, z. B. „ina“ oder „einkauf-lesen“. */
  linux_name: string;
  /** Linux: Superuser. */
  root?: boolean;
  /** Windows: lokale Administratoren (nur Hinweis zu UAC und Besitz übernehmen). */
  admin?: boolean;
  /** Linux: primäre Gruppe einer Person (beim Anlegen ohne setgid). */
  primary_group?: string;
}

export type NodeKind = "folder" | "file";

export interface ScenarioNode {
  id: string;
  parent: string | null;
  kind: NodeKind;
  name: string;
  /** Windows/DSM: Besitzer (Person oder Gruppe). */
  owner: string;
  /** Windows/DSM: Vererbung aktiv („Vererbung aus“ = false). */
  inherit: boolean;
  aces: Ace[];
  /** Freigabe (nur an einem Ordner). */
  share?: ShareEntry[];
  linux: LinuxNode;
}

export interface Settings {
  /** Windows: Zugriff über das Netz (Freigabe ∩ NTFS); aus = lokal, nur NTFS. */
  network: boolean;
  /** Windows/DSM: „Auslassen der durchsuchenden Überprüfung“ (Standard an). */
  bypass_traverse: boolean;
  /** DSM: alle Verweigern-Einträge vor allen Erlauben (Regel aus eigenem Test). */
  deny_always_wins: boolean;
  /** DSM: Zugriffsweg für die Anwendungsrechte. */
  dsm_app: DsmApp;
  /** DSM: „Unterordner und Dateien ohne Berechtigung ausblenden“ (nur Auflisten). */
  hide_no_access: boolean;
  /** Linux: umask beim Anlegen ohne Default-ACL, oktal, z. B. „022“. */
  umask: string;
}

export const DEFAULT_SETTINGS: Settings = {
  network: true,
  bypass_traverse: true,
  deny_always_wins: true,
  dsm_app: "smb",
  hide_no_access: false,
  umask: "022",
};

export interface Scenario {
  schema: typeof SCHEMA_VERSION;
  name: string;
  platform: Platform;
  settings: Settings;
  principals: Principal[];
  nodes: ScenarioNode[];
  dsm_apps: DsmAppRule[];
}

/** Anzeigename eines Prinzipals oder einer festen Identität. */
export function principalName(scenario: Scenario, id: string): string {
  if (SPECIAL_LABELS[id]) return SPECIAL_LABELS[id];
  return scenario.principals.find((principal) => principal.id === id)?.name ?? id;
}

/** „Gilt für“ zu den Kennzeichen eines Eintrags. */
export function appliesToOf(ace: Pick<Ace, "oi" | "ci" | "io">): (typeof APPLIES_TO)[number] {
  return (
    APPLIES_TO.find((entry) => entry.oi === ace.oi && entry.ci === ace.ci && entry.io === ace.io) ??
    // IO ohne OI und CI ist nicht sinnvoll: wie „Nur dieser Ordner“ behandeln
    (APPLIES_TO[0] as (typeof APPLIES_TO)[number])
  );
}

/** Kürzel eines Eintrags wie bei icacls, z. B. „(OI)(CI)(NP)“. */
export function inheritanceShort(ace: Pick<Ace, "oi" | "ci" | "io" | "np">): string {
  const parts = [
    ace.oi ? "(OI)" : "",
    ace.ci ? "(CI)" : "",
    ace.io ? "(IO)" : "",
    ace.np ? "(NP)" : "",
  ];
  return parts.join("") || "–";
}

/** Name eines Standardsatzes, wenn die Rechte genau einem entsprechen, sonst „Besondere Berechtigungen“. */
export function rightSetLabel(rights: readonly Right[], kind: NodeKind = "folder"): string {
  const have = new Set(rights);
  const order: RightSet[] = ["full", "modify", "read_execute", "read", "write"];
  for (const id of order) {
    const set = RIGHT_SETS[id].rights;
    if (set.length === have.size && set.every((right) => have.has(right))) {
      return id === "read_execute" && kind === "folder" ? "Lesen/Ausführen" : RIGHT_SETS[id].label;
    }
  }
  return "Besondere Berechtigungen";
}
