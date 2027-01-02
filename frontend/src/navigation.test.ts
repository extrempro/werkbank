import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  activeNavPath,
  allNavItems,
  areaForPath,
  areasFor,
  findNavEntry,
  navigationFor,
  searchPages,
} from "./navigation";
import { pageTabs } from "./components/PageTabs";

describe("navigationFor", () => {
  it("zeigt Evergreen-Lesern nur Start und Microsoft 365 › Neuerungen", () => {
    const groups = navigationFor(["Evergreen.Reader"]);
    expect(allNavItems(groups).map((item) => item.path)).toEqual([
      "/",
      "/suche",
      "/m365/neuerungen",
    ]);
  });

  it("zeigt dem Admin die Verwaltung und das Audit-Log", () => {
    const labels = allNavItems(navigationFor(["Werkbank.Admin"])).map((item) => item.label);
    expect(labels).toContain("Allgemein");
    expect(labels).toContain("Berechtigungen");
    expect(labels).toContain("Audit-Log");
  });

  it("zeigt Lesern der Konfiguration kein Audit-Log", () => {
    const labels = allNavItems(navigationFor(["Config.Reader"])).map((item) => item.label);
    expect(labels).toContain("Änderungen");
    expect(labels).not.toContain("Audit-Log");
  });

  it("zeigt Lesern und Bearbeitern von Evergreen dieselben Seiten", () => {
    const paths = (roles: string[]) => allNavItems(navigationFor(roles)).map((item) => item.path);
    expect(paths(["Evergreen.Editor"])).toEqual(paths(["Evergreen.Reader"]));
  });

  it("ignoriert unbekannte Rollen", () => {
    expect(navigationFor(["Irgendwas"])).toHaveLength(2);
  });

  it("gibt jedem Eintrag ein Symbol und führt Neuigkeiten nicht mehr als Menüpunkt", () => {
    const items = allNavItems(
      navigationFor(["Werkbank.Admin", "Config.Reader", "Evergreen.Editor"]),
    );
    expect(items.every((item) => item.icon.length > 0)).toBe(true);
    expect(items.map((item) => item.label)).not.toContain("Neuigkeiten");
  });
});

describe("areasFor", () => {
  it("zeigt FortiGate auch ohne Monitoring.Reader, Admins nur mit dem Recht", () => {
    const only = areasFor(["FortiGate.Reader"]).find((area) => area.id === "monitoring");
    expect(only?.home).toBe("/monitoring/fortigate");
    expect(only?.groups.map((group) => group.title)).toEqual(["FortiGate"]);
    const both = areasFor(["Monitoring.Reader", "FortiGate.Reader"]).find(
      (area) => area.id === "monitoring",
    );
    expect(both?.groups.map((group) => group.title)).toEqual(["Zabbix", "FortiGate"]);
    expect(areasFor(["Werkbank.Admin"]).some((area) => area.id === "monitoring")).toBe(false);
  });

  it("führt DNS-Zonen, DNS-Abgleich, IP-Adressen, VLANs und öffentliche IPs unter IT-Bestand › Netz", () => {
    const area = areasFor(["Netz.Reader"]).find((entry) => entry.id === "bestand");
    expect(area?.home).toBe("/bestand/netz/dns");
    const netz = area?.groups.find((group) => group.title === "Netz");
    expect(allNavItems(netz ? [netz] : []).map((item) => item.path)).toEqual([
      "/bestand/netz/dns",
      "/bestand/netz/abgleich",
      "/bestand/netz/netze",
      "/bestand/netz/vlans",
      "/bestand/netz/ips",
    ]);
    // Der Abgleich ist ein Reiter der DNS-Zonen, kein eigener Menüpunkt
    expect(netz?.items.map((item) => item.label)).toEqual([
      "DNS-Zonen",
      "IP-Adressen",
      "VLANs",
      "Öffentliche IPs",
    ]);
    const tabs = pageTabs(allNavItems(netz ? [netz] : []), "/bestand/netz/abgleich", () => 0);
    expect(tabs.map((tab) => tab.label)).toEqual(["Zonen", "Abgleich"]);
    expect(areasFor(["Monitoring.Reader"]).find((entry) => entry.id === "bestand")).toBeUndefined();
  });

  it("zeigt die Pflegebereiche nur mit „Verwalten“", () => {
    const paths = (role: string) =>
      allNavItems(areasFor([role]).find((entry) => entry.id === "bestand")?.groups ?? []).map(
        (item) => item.path,
      );
    expect(paths("Netz.Editor")).not.toContain("/bestand/netz/bereiche");
    expect(paths("Netz.Admin")).toContain("/bestand/netz/bereiche");
  });

  it("führt mit „Racks & Kabel“ allein in die Racks", () => {
    const area = areasFor(["Racks.Reader"]).find((entry) => entry.id === "bestand");
    expect(area?.home).toBe("/bestand/racks");
    expect(allNavItems(area?.groups ?? []).map((item) => item.path)).toEqual([
      "/bestand/statistik",
      "/bestand/standorte",
      "/bestand/racks/topologie",
      "/bestand/racks",
      "/bestand/racks/geraete",
      "/bestand/racks/kabel",
      "/bestand/racks/access-points",
      "/bestand/racks/modelle",
      "/bestand/import-export",
    ]);
    // Ohne den Bestand ist das Menü kurz, „Verwaltung“ bleibt offen
    expect(area?.groups.map((group) => [group.title, group.collapsed ?? false])).toEqual([
      [null, false],
      ["Racks & Kabel", false],
      ["Verwaltung", false],
    ]);
    const others = areasFor(["Bestand.Editor", "Netz.Admin"]).find((e) => e.id === "bestand");
    expect(others?.groups.some((group) => group.title === "Racks & Kabel")).toBe(false);
  });

  it("zeigt „Standorte“ mit Bestand oder Racks genau einmal, oben ohne Gruppe", () => {
    const groups = (roles: string[]) =>
      (areasFor(roles).find((entry) => entry.id === "bestand")?.groups ?? [])
        .filter((group) => group.items.some((item) => item.path === "/bestand/standorte"))
        .map((group) => group.title);
    expect(groups(["Racks.Reader"])).toEqual([null]);
    expect(groups(["Bestand.Reader"])).toEqual([null]);
    expect(groups(["Bestand.Editor", "Racks.Admin"])).toEqual([null]);
    expect(groups(["Standorte.Reader", "Software.Reader"])).toEqual([null]);
    expect(groups(["Netz.Admin", "Software.Reader"])).toEqual([]);
  });

  it("führt mit „Standorte“ allein direkt zu den Standorten", () => {
    const area = areasFor(["Standorte.Reader"]).find((entry) => entry.id === "bestand");
    expect(area?.home).toBe("/bestand/standorte");
    expect(allNavItems(area?.groups ?? []).map((item) => item.path)).toEqual([
      "/bestand/standorte",
    ]);
  });

  const all = ["Werkbank.Admin", "Config.Reader", "Evergreen.Editor"];

  it("führt die Neuerungen unter Microsoft 365, ohne eigenen Bereich Evergreen", () => {
    const areas = areasFor(all);
    expect(areas.map((area) => area.label)).toEqual(["Start", "Microsoft 365", "Verwaltung"]);
    expect(areas.map((area) => area.home)).toEqual(["/", "/m365", "/verwaltung"]);
    const paths = (index: number) => allNavItems(areas[index]?.groups ?? []).map((i) => i.path);
    expect(paths(0)).toEqual(["/", "/suche"]);
    expect(paths(2)).toEqual([
      "/verwaltung",
      "/verwaltung/berechtigungen",
      "/verwaltung/mail-teams",
      "/verwaltung/verbindungen",
      "/verwaltung/zabbix",
      "/verwaltung/fortigate",
      "/verwaltung/fortigate-regelwerk",
      "/verwaltung/netbird",
      "/verwaltung/datensicherung",
      "/verwaltung/rueckmeldungen",
      "/audit",
    ]);
    expect(paths(1).every((path) => path.startsWith("/m365"))).toBe(true);
    expect(paths(1)).toContain("/m365/neuerungen");
  });

  it("zeigt Admins das IT-Monitoring nur mit Monitoring.Reader", () => {
    expect(areasFor(["Werkbank.Admin"]).some((area) => area.id === "monitoring")).toBe(false);
    const monitoring = areasFor(["Werkbank.Admin", "Monitoring.Reader"]).find(
      (area) => area.id === "monitoring",
    )!;
    expect(allNavItems(monitoring.groups).map((item) => item.path)).not.toContain(
      "/verwaltung/zabbix",
    );
  });

  it("zeigt nur Bereiche, für die es eine Rolle gibt", () => {
    expect(areasFor(["Evergreen.Reader"]).map((area) => area.id)).toEqual(["werkbank", "m365"]);
    expect(areasFor(["Evergreen.Reader"])[1]?.home).toBe("/m365/neuerungen");
    expect(areasFor(["Config.Reader"]).map((area) => area.id)).toEqual(["werkbank", "m365"]);
    expect(areasFor(["Monitoring.Reader"]).map((area) => area.id)).toEqual([
      "werkbank",
      "monitoring",
    ]);
    expect(areasFor(["Projekte.Reader"]).map((area) => area.id)).toEqual(["werkbank", "projekte"]);
    expect(areasFor(["Budget.Reader"]).map((area) => area.id)).not.toContain("projekte");
    expect(areasFor(["Bestand.Reader"]).map((area) => area.id)).toEqual(["werkbank", "bestand"]);
    expect(areasFor(["Projekte.Reader"]).map((area) => area.id)).not.toContain("bestand");
  });

  it("zeigt mit Monitoring.Berichte nur die Berichte", () => {
    const reports = areasFor(["Monitoring.Berichte"]).find((area) => area.id === "monitoring")!;
    expect(reports.home).toBe("/monitoring/zabbix/berichte");
    expect(reports.groups.flatMap((group) => group.items.map((item) => item.path))).toEqual([
      "/monitoring/zabbix/berichte",
    ]);
    const full = areasFor(["Monitoring.Reader", "Monitoring.Berichte"]).filter(
      (area) => area.id === "monitoring",
    );
    expect(full).toHaveLength(1);
    expect(full[0]!.home).toBe("/monitoring/zabbix");
  });

  it("ordnet die Seiten eines Projekts dem Bereich IT-Projekte zu", () => {
    const areas = areasFor(["Projekte.Editor"]);
    const id = (path: string) => areaForPath(areas, path)?.id;
    expect(id("/projekte")).toBe("projekte");
    expect(id("/projekte/12")).toBe("projekte");
    expect(id("/projekte/12/jour-fixe")).toBe("projekte");
  });

  it("ordnet die Seiten des IT-Bestands dem Bereich zu", () => {
    const areas = areasFor(["Bestand.Reader", "Projekte.Reader"]);
    const id = (path: string) => areaForPath(areas, path)?.id;
    expect(id("/bestand/hardware")).toBe("bestand");
    expect(id("/bestand/hardware/7")).toBe("bestand");
    expect(id("/bestand/stammdaten")).toBe("bestand");
    expect(id("/bestand/standorte")).toBe("bestand");
    expect(id("/bestand/standorte/etage/3/raum/4")).toBe("bestand");
    expect(id("/bestand/stellen/7/verlauf")).toBe("bestand");
    expect(id("/bestand/arbeitsplaetze/2")).toBe("bestand");
    expect(id("/bestand/vorgaenge/12")).toBe("bestand");
  });

  it("ordnet jede Seite ihrem Bereich zu", () => {
    const areas = areasFor(all);
    const id = (path: string) => areaForPath(areas, path)?.id;
    expect(id("/")).toBe("werkbank");
    expect(id("/konto")).toBe("werkbank");
    expect(id("/m365/einstellungen/12")).toBe("m365");
    expect(id("/m365/empfehlungen")).toBe("m365");
    expect(id("/m365/neuerungen/7")).toBe("m365");
    expect(id("/verwaltung")).toBe("verwaltung");
    expect(id("/verwaltung/berechtigungen")).toBe("verwaltung");
    expect(id("/audit")).toBe("verwaltung");
  });

  it("zeigt Benutzer nur mit der Rolle für den Tenant, gekaufte Lizenzen nur mit Lizenz-Rolle", () => {
    const config = areasFor(["Config.Reader"]).find((area) => area.id === "m365");
    expect(allNavItems(config?.groups ?? []).map((item) => item.label)).not.toContain("Lizenzen");
    const tenant = areasFor(["Tenant.Reader"]).find((area) => area.id === "m365");
    expect(tenant?.home).toBe("/m365/benutzer");
    expect(allNavItems(tenant?.groups ?? []).map((item) => item.label)).toEqual([
      "Benutzer",
      "Zertifikate & Secrets",
      "Dienststatus",
      "Nutzung",
    ]);
    const both = areasFor(["Config.Reader", "Tenant.Reader"]).find((area) => area.id === "m365");
    expect(both?.home).toBe("/m365");
    expect(both?.groups.map((group) => group.title)).toEqual(["Konfiguration", "Tenant"]);
  });

  it("zeigt die Gerätezuordnung nur mit ihrer Rolle", () => {
    const only = areasFor(["Geraete.Zuordnung"]).find((area) => area.id === "m365");
    expect(only?.home).toBe("/m365/geraete/zuordnung");
    expect(only?.groups.map((group) => group.title)).toEqual(["Geräte"]);
    const config = areasFor(["Config.Reader"]).find((area) => area.id === "m365");
    expect(config?.groups.map((group) => group.title)).not.toContain("Geräte");
    const all = areasFor(["Config.Reader", "Tenant.Reader", "Geraete.Zuordnung"]).find(
      (area) => area.id === "m365",
    );
    expect(all?.groups.map((group) => group.title)).toEqual(["Konfiguration", "Tenant", "Geräte"]);
  });

  it("führt die Kategorien der IT-Tools als eigene Einträge", () => {
    const areas = areasFor(["Tools.User"]);
    const tools = areas.find((area) => area.id === "it-tools");
    const items = allNavItems(tools?.groups ?? []);
    expect(items[0]).toMatchObject({ path: "/it-tools", label: "Alle Tools" });
    expect(items.map((item) => item.label)).toEqual(
      expect.arrayContaining(["Netzwerk", "Encoding", "Formatter", "Konverter", "Text"]),
    );
    expect(items.find((item) => item.label === "Netzwerk")?.path).toBe(
      "/it-tools/kategorie/netzwerk",
    );
    // Seiten einer Kategorie und einzelne Tools gehören zum Bereich IT-Tools.
    expect(areaForPath(areas, "/it-tools/kategorie/text")?.id).toBe("it-tools");
    expect(areaForPath(areas, "/it-tools/chmod")?.id).toBe("it-tools");
  });

  it("gibt dem IT-Budget einen eigenen Bereich, Einstellungen nur für den Budgetverwalter", () => {
    const paths = (roles: string[]) =>
      allNavItems(areasFor(roles).find((area) => area.id === "budget")?.groups ?? []).map(
        (item) => item.path,
      );
    const shared = [
      "/budget",
      "/budget/jahresplanung",
      "/budget/planung",
      "/budget/statistik",
      "/budget/posten",
      "/budget/rechnungen",
      "/budget/vertraege",
      "/budget/partner",
      "/budget/konten",
    ];
    expect(paths(["Budget.Reader"])).toEqual(shared);
    expect(paths(["Budget.Editor"])).toEqual(shared);
    expect(paths(["Budget.Manager"])).toEqual([
      ...shared,
      "/budget/import",
      "/budget/einstellungen",
    ]);
    expect(paths(["Tenant.Reader"])).toEqual([]);
    const areas = areasFor(["Budget.Manager"]);
    expect(areaForPath(areas, "/budget/konten")?.id).toBe("budget");
  });

  it("gruppiert das IT-Budget; die Verwaltung ist anfangs eingeklappt", () => {
    const budget = (roles: string[]) => areasFor(roles).find((area) => area.id === "budget");
    expect(budget(["Budget.Reader"])?.groups.map((group) => group.title)).toEqual([
      "Überblick",
      "Ausgaben",
      "Stammdaten",
    ]);
    const manager = budget(["Budget.Manager"]);
    expect(manager?.groups.map((group) => [group.title, group.collapsed ?? false])).toEqual([
      ["Überblick", false],
      ["Ausgaben", false],
      ["Stammdaten", false],
      ["Verwaltung", true],
    ]);
  });

  it("gruppiert den IT-Bestand", () => {
    const bestand = areasFor(["Bestand.Reader"]).find((area) => area.id === "bestand");
    expect(
      bestand?.groups.map((group) => [group.title, group.items.map((item) => item.label)]),
    ).toEqual([
      [null, ["Vorgänge", "Eintritte", "Austritte", "Statistik", "Standorte"]],
      ["Geräte & Software", ["Hardware", "Zuständigkeiten"]],
      ["Ausgabe & Verleih", ["Ausgabe", "Rückgabe", "Verleih"]],
      ["Stellen & Plätze", ["Stellen", "Arbeitsplätze", "Abteilungen"]],
      ["Verwaltung", ["Stammdaten"]],
    ]);
    expect(bestand?.groups[4]?.collapsed).toBe(true);
  });

  it("sammelt in „Verwaltung“, was mehrere Themen im IT-Bestand betrifft", () => {
    const bestand = areasFor([
      "Bestand.Editor",
      "Software.Manager",
      "Netz.Admin",
      "Netz.Editor",
      "Netz.Reader",
      "Racks.Admin",
      "Racks.Editor",
      "Racks.Reader",
    ]).find((area) => area.id === "bestand");
    expect(bestand?.groups.map((group) => group.title)).toEqual([
      null,
      "Geräte & Software",
      "Ausgabe & Verleih",
      "Stellen & Plätze",
      "Netz",
      "Racks & Kabel",
      "Verwaltung",
    ]);
    expect(bestand?.groups.at(-1)?.items.map((item) => [item.label, item.path])).toEqual([
      ["Stammdaten", "/bestand/stammdaten"],
      ["Rack-Modelle", "/bestand/racks/modelle"],
      ["Pflegebereiche", "/bestand/netz/bereiche"],
      ["Import und Export", "/bestand/import-export"],
      ["Vorlagen für Eintritte", "/bestand/eintrittsvorlagen"],
      ["Mails für Eintritte", "/bestand/eintrittsmails"],
      ["Abgleich Personalliste", "/bestand/personalliste"],
      ["Zusammenführung prüfen", "/bestand/stellen/zusammenfuehrung"],
    ]);
  });

  it("kennt jede Seite auch auf dem Server, sonst ließe sie sich nicht anheften", () => {
    const server = readFileSync(
      join(process.cwd(), "../backend/werkbank/core/navigation.py"),
      "utf8",
    );
    const source = readFileSync(join(process.cwd(), "src/navigation.ts"), "utf8");
    const roles = [...new Set(source.match(/"[A-Z][A-Za-z0-9]+\.[A-Z][A-Za-z]+"/g) ?? [])];
    const areas = areasFor([
      ...roles.map((role) => role.slice(1, -1)),
      "tickets:bereich",
      "tickets:einstellungen",
    ]);
    // Die Kategorien der IT-Tools baut der Server aus einer eigenen Liste
    const missing = areas
      .flatMap((area) => allNavItems(area.groups))
      .map((item) => item.path)
      .filter((path) => !path.startsWith("/it-tools/kategorie/"))
      .filter((path) => !server.includes(`"${path}":`));
    expect(missing).toEqual([]);
  });

  it("gibt jedem Bereich Kurzname, Symbol und Abschnitt der Leiste in der richtigen Reihenfolge", () => {
    const areas = areasFor([
      "Werkbank.Admin",
      "Monitoring.Reader",
      "Config.Reader",
      "Evergreen.Editor",
      "Budget.Manager",
      "Tools.User",
      "Projekte.Reader",
      "Bestand.Reader",
    ]);
    expect(areas.map((area) => [area.short, area.section])).toEqual([
      ["Start", "start"],
      ["M365", "anwendungen"],
      ["Monitoring", "betrieb"],
      ["Bestand", "betrieb"],
      ["Budget", "planung"],
      ["Projekte", "planung"],
      ["Tools", "werkzeuge"],
      ["Verwaltung", "unten"],
    ]);
    expect(new Set(areas.map((area) => area.icon)).size).toBe(areas.length);
    expect(areas.every((area) => area.short.length <= 10)).toBe(true);
  });

  it("zeigt den Start-Bereich mit Start und Suche", () => {
    const start = areasFor([])[0];
    expect(start?.id).toBe("werkbank");
    expect(allNavItems(start?.groups ?? []).map((item) => item.path)).toEqual(["/", "/suche"]);
  });
});

describe("activeNavPath", () => {
  const items = allNavItems(navigationFor(["Bestand.Reader", "Budget.Reader"]));

  it("findet den Menüpunkt, unter dem eine Seite liegt", () => {
    expect(activeNavPath(items, "/bestand/hardware")).toBe("/bestand/hardware");
    expect(activeNavPath(items, "/bestand/hardware/7/verlauf")).toBe("/bestand/hardware");
    expect(activeNavPath(items, "/budget/vertraege/3")).toBe("/budget/vertraege");
    // Der längste Pfad gewinnt: /budget/partner, nicht /budget
    expect(activeNavPath(items, "/budget/partner/4")).toBe("/budget/partner");
    expect(activeNavPath(items, "/konto")).toBeUndefined();
    expect(activeNavPath(items, "/")).toBe("/");
  });
});

describe("Anheften und Suche nach Seiten", () => {
  it("findet Seiten nur mit Recht", () => {
    const reader = areasFor(["Budget.Reader"]);
    expect(findNavEntry(reader, "/budget/rechnungen")?.area.short).toBe("Budget");
    expect(findNavEntry(reader, "/budget/rechnungen")?.group).toBe("Ausgaben");
    // Pfade ohne Recht lassen sich nicht anheften: Es gibt keinen Menüpunkt dafür.
    expect(findNavEntry(reader, "/budget/import")).toBeUndefined();
    expect(findNavEntry(reader, "/verwaltung")).toBeUndefined();
    expect(findNavEntry(reader, "/budget/rechnungen/12")).toBeUndefined();
    expect(findNavEntry(areasFor(["Budget.Manager"]), "/budget/import")?.group).toBe("Verwaltung");
  });

  it("sucht nach Name, Gruppe und Bereich, Treffer im Namen zuerst", () => {
    const areas = areasFor(["Budget.Manager", "Bestand.Reader", "Tools.User"]);
    const labels = (query: string) =>
      searchPages(areas, query).map((entry) => `${entry.item.label} (${entry.area.short})`);
    expect(labels("statistik")).toEqual(["Statistik (Bestand)", "Statistik (Budget)"]);
    expect(labels("budget statistik")).toEqual(["Statistik (Budget)"]);
    expect(labels("ausgaben")).toEqual([
      "Budgetposten (Budget)",
      "Rechnungen (Budget)",
      "Verträge (Budget)",
    ]);
    // Umlaute: „vertrage“ findet nichts, „vertraege“ und „verträ“ schon
    expect(labels("vertraege")).toEqual(["Verträge (Budget)"]);
    expect(labels("verträ")).toEqual(["Verträge (Budget)"]);
    expect(labels("arbeitspl")).toEqual(["Arbeitsplätze (Bestand)"]);
    expect(labels("")).toEqual([]);
    expect(labels("dns")).toEqual([]);
  });

  it("findet eine umbenannte Seite auch unter ihrem früheren Namen", () => {
    const labels = (query: string) =>
      searchPages(areasFor(["Racks.Reader"]), query).map((entry) => entry.item.label);
    expect(labels("infrastr")).toEqual(["Infrastruktur"]);
    expect(labels("Rack-Geräte")).toEqual(["Infrastruktur"]);
    expect(labels("rack-geraet")).toEqual(["Infrastruktur"]);
  });
});
