import {
  allNavItems,
  areasFor,
  DOKU_ADMIN_PATH,
  MONITORING_NETBIRD_AREAS_PATH,
  MONITORING_ZABBIX_AREAS_PATH,
  NETZ_AREAS_PATH,
  PROJECTS_PATH,
  TICKETS_MEMBER,
  TICKETS_SETTINGS,
  TICKETS_SETTINGS_PATH,
  type NavArea,
} from "../navigation";
import { ADMIN_ROLE } from "../user";
import type { ProfileArea } from "./PermissionProfiles";

/* Vorschau in Verwaltung › Berechtigungen: Menü und Seiten aus den gewählten Stufen. Das Menü
   kommt aus derselben Funktion wie das echte (`areasFor`), damit beide nie auseinanderlaufen. */

export type Levels = Record<string, number>;

/** Ein freigegebener Bereich, z. B. in Zabbix oder in den Tickets. */
export interface AreaGrant {
  name: string;
  right: string;
  /** Profil, aus dem die Freigabe kommt; null: direkt an der Person */
  profile: string | null;
  others: boolean;
}

/** Freigaben und Mitgliedschaften zu einem Bereich (Server: core/permission_grants.py). */
export interface Grant {
  /** Zahl; null: hängt an der Person, für ein Profil nicht zu beantworten */
  count: number | null;
  /** false: noch keine Bereiche angelegt, die Stufe gilt dann ohne Freigaben */
  areas_exist: boolean;
  /** Freigegebene Bereiche; bei Dokumentation und Projekten leer (nur die Zahl) */
  areas: readonly AreaGrant[];
  /** Nur Tickets: verwaltet mindestens einen Ticket-Bereich */
  manages?: boolean;
  /** Nur Tickets: Gruppen aus Entra gerade nicht abrufbar, Rollen über Gruppen fehlen */
  groups_missing?: boolean;
}

export type Grants = Record<string, Grant>;

export interface PreviewSubject {
  kind: "profile" | "person";
  /** Mitglied der Admin-Gruppe (nur Personen) */
  admin: boolean;
  /** null: noch nicht geladen oder nicht abrufbar */
  grants: Grants | null;
}

export interface PreviewPage {
  path: string;
  label: string;
  area: NavArea;
}

/** Was außer der Stufe nötig ist, wo es vergeben wird und was ohne es passiert. */
interface Extra {
  levels: readonly number[];
  need: string;
  where: string;
  without: string;
  /** Worauf die Stufe begrenzt ist, in einem Satz (Hinweis an der Stufe) */
  limit: string;
  /** Stufen, die ohne angelegte Bereiche für alles gelten; die Grenze greift erst danach */
  openWithoutAreas?: readonly number[];
  /** Seite, auf der die Freigabe vergeben wird */
  page: { path: string; label: string };
}

const EXTRAS: Record<string, Extra> = {
  tickets: {
    levels: [1, 2],
    need: "eine Rolle in mindestens einem Ticket-Bereich",
    where: "Tickets › Einstellungen, je Person oder Entra-Gruppe",
    without: "Ohne sie fehlen die Tickets im Menü.",
    limit: "Sieht nur Tickets aus eigenen Ticket-Bereichen",
    page: { path: TICKETS_SETTINGS_PATH, label: "Tickets › Einstellungen" },
  },
  doku: {
    levels: [1, 2],
    need: "die Mitgliedschaft in einem Arbeitsbereich oder eine freigegebene Seite",
    where: "Dokumentation, am Arbeitsbereich oder an der Seite, je Person",
    without: "Ohne sie ist die Übersicht der Dokumentation leer.",
    limit: "Sieht nur eigene Arbeitsbereiche und freigegebene Seiten",
    page: { path: DOKU_ADMIN_PATH, label: "Dokumentation › Arbeitsbereiche" },
  },
  projekte: {
    levels: [1, 2],
    need: "die Mitgliedschaft im Projekt",
    where: "im Projekt, je Person",
    without: "Ohne sie sind nur Projekte zu sehen, die für alle offen sind.",
    limit: "Sieht nur eigene und offene Projekte",
    page: { path: PROJECTS_PATH, label: "IT-Projekte" },
  },
  monitoring: {
    levels: [1],
    need: "eine Freigabe je Monitoring-Bereich",
    where: "Zabbix › Bereiche, je Profil oder Person",
    without: "Ohne sie bleibt Zabbix leer.",
    limit: "Sieht nur freigegebene Bereiche",
    openWithoutAreas: [1],
    page: { path: MONITORING_ZABBIX_AREAS_PATH, label: "Zabbix › Bereiche" },
  },
  netbird: {
    levels: [1],
    need: "eine Freigabe je NetBird-Bereich",
    where: "NetBird › Bereiche, je Profil oder Person",
    without: "Ohne sie bleibt NetBird leer.",
    limit: "Sieht nur freigegebene Bereiche",
    openWithoutAreas: [1],
    page: { path: MONITORING_NETBIRD_AREAS_PATH, label: "NetBird › Bereiche" },
  },
  netz: {
    levels: [1, 2],
    need: "eine Freigabe je Pflegebereich, um interne Netze zu ändern",
    where: "IT-Bestand › Verwaltung › Pflegebereiche, je Profil oder Person",
    without: "Ohne sie sind interne Netze nur zu lesen.",
    limit: "Ändert interne Netze nur in freigegebenen Bereichen",
    openWithoutAreas: [2],
    page: { path: NETZ_AREAS_PATH, label: "IT-Bestand › Pflegebereiche" },
  },
  racks: {
    levels: [1, 2],
    need: "eine Freigabe je Pflegebereich, um Racks und Geräte zu ändern",
    where: "IT-Bestand › Verwaltung › Pflegebereiche, je Profil oder Person",
    without: "Ohne sie sind Racks und Geräte nur zu lesen.",
    limit: "Ändert nur in freigegebenen Bereichen",
    openWithoutAreas: [2],
    page: { path: NETZ_AREAS_PATH, label: "IT-Bestand › Pflegebereiche" },
  },
};

/** Welche Rechte zu welchem Bereich des Menüs gehören. */
const PARTS: Record<string, readonly string[]> = {
  m365: ["m365", "evergreen", "lizenzen", "geraete"],
  monitoring: ["monitoring", "fortigate", "netbird"],
  bestand: ["bestand", "standorte", "software", "netz", "racks"],
  tickets: ["tickets"],
  doku: ["doku"],
  budget: ["budget"],
  projekte: ["projekte"],
  "it-tools": ["tools"],
};

export const partsOf = (navArea: string): readonly string[] => PARTS[navArea] ?? [];

export const levelOf = (levels: Levels, key: string): number => levels[key] ?? 0;

/** Rollen zu den Stufen, ergänzt um die Kennzeichen der Tickets wie in `ticketNavRoles`. */
function rolesFor(areas: readonly ProfileArea[], levels: Levels, subject: PreviewSubject) {
  const roles = new Set(
    areas.flatMap((area) => area.levels[levelOf(levels, area.key)]?.roles ?? []),
  );
  const tickets = subject.grants?.tickets;
  const level = levelOf(levels, "tickets");
  // Es braucht beides, Stufe und Rolle im Bereich. Unbekannt oder Profil: Tickets zeigen, der
  // Hinweis nennt, was noch nötig ist
  if (level > 0 && tickets?.count !== 0) {
    roles.add(TICKETS_MEMBER);
  }
  if (level > 1 || (level > 0 && tickets?.manages)) {
    roles.add(TICKETS_SETTINGS);
  }
  if (subject.admin) {
    roles.add(ADMIN_ROLE);
  }
  return [...roles];
}

/** Bereiche der Leiste links; die Verwaltung steht im Kontomenü und fehlt hier. */
export function previewMenu(
  areas: readonly ProfileArea[],
  levels: Levels,
  subject: PreviewSubject,
): NavArea[] {
  return areasFor(rolesFor(areas, levels, subject)).filter((area) => area.section !== "unten");
}

/** Alle Seiten eines Menüs. */
export function previewPages(menu: readonly NavArea[]): PreviewPage[] {
  return menu.flatMap((area) =>
    area.groups.flatMap((group) =>
      group.items
        .flatMap((item) => [item, ...(item.pages ?? [])])
        .map(({ path, label }) => ({ path, label, area })),
    ),
  );
}

/** Rechte, von denen jedes für sich allein die Seite sichtbar macht. */
export function reasonsFor(
  path: string,
  areas: readonly ProfileArea[],
  levels: Levels,
  subject: PreviewSubject,
): ProfileArea[] {
  const alone = { ...subject, admin: false };
  return areas.filter((area) => {
    const level = levelOf(levels, area.key);
    return (
      level > 0 &&
      previewPages(previewMenu(areas, { [area.key]: level }, alone)).some((p) => p.path === path)
    );
  });
}

/** Seiten, die in `a` stehen, aber nicht in `b`. */
export function pagesOnlyIn(a: readonly PreviewPage[], b: readonly PreviewPage[]): PreviewPage[] {
  const known = new Set(b.map((page) => page.path));
  return a.filter((page) => !known.has(page.path));
}

export type ExtraState = Extra & {
  state: "fehlt" | "da";
  count: number;
  areas: readonly AreaGrant[];
  groupsMissing: boolean;
};

/** Was zu einem Recht noch gehört; null, wenn die Stufe allein reicht oder nichts bekannt ist. */
export function extraFor(key: string, levels: Levels, subject: PreviewSubject): ExtraState | null {
  const extra = EXTRAS[key];
  const grant = subject.grants?.[key];
  if (!extra || !grant?.areas_exist || !extra.levels.includes(levelOf(levels, key))) {
    return null;
  }
  const count = grant.count ?? 0;
  return {
    ...extra,
    state: count > 0 ? "da" : "fehlt",
    count,
    areas: grant.areas,
    groupsMissing: grant.groups_missing ?? false,
  };
}

/** Worauf eine Stufe begrenzt ist und wo die Freigabe vergeben wird; null: ohne Grenze. */
export function limitOf(key: string, level: number): Pick<Extra, "limit" | "page"> | null {
  const extra = EXTRAS[key];
  if (!extra?.levels.includes(level)) {
    return null;
  }
  const later = extra.openWithoutAreas?.includes(level) ? ", sobald es Bereiche gibt" : "";
  return { limit: extra.limit + later, page: extra.page };
}

/** Darf jemand mit diesen Rollen die Seite öffnen? Fragt dasselbe Menü wie die Anwendung. */
export function canOpen(path: string, roles: readonly string[]): boolean {
  return allNavItems(areasFor(roles).flatMap((area) => area.groups)).some(
    (item) => item.path === path,
  );
}
