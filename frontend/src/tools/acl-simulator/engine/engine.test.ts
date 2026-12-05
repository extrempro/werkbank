import { describe, expect, it } from "vitest";
import {
  ACTIONS,
  LINUX_NEEDS,
  RIGHT_SETS,
  SPECIAL,
  WINDOWS_NEEDS,
  arrival,
  arrivalMap,
  check,
  checkAll,
  createLinuxChild,
  decideLinux,
  effectiveEntries,
  exampleScenario,
  getfaclLines,
  levelOf,
  matrix,
  setfaclModify,
  validateScenario,
  type Ace,
  type Level,
  type Platform,
  type Scenario,
  type ScenarioNode,
} from "./index";

function edit(fn: (scenario: Scenario) => void): Scenario {
  const scenario = structuredClone(exampleScenario());
  fn(scenario);
  return scenario;
}

function node(scenario: Scenario, id: string): ScenarioNode {
  const found = scenario.nodes.find((entry) => entry.id === id);
  if (!found) throw new Error(id);
  return found;
}

function ace(
  id: string,
  type: Ace["type"],
  principal: string,
  rights: readonly Ace["rights"][number][],
  flags: Partial<Ace> = {},
): Ace {
  return {
    id,
    type,
    principal,
    rights: [...rights],
    oi: true,
    ci: true,
    io: false,
    np: false,
    ...flags,
  };
}

const allowed = (
  scenario: Scenario,
  platform: Platform,
  nodeId: string,
  action: Parameters<typeof check>[2]["action"],
  principal: string,
) => check(scenario, platform, { node: nodeId, action, principal }).allowed;

describe("Beispiel „Ablage mit Schreibschutz“", () => {
  it("ist gültig", () => {
    expect(validateScenario(exampleScenario()).errors).toEqual([]);
  });

  it("Windows: Ina darf in Angebote Dateien anlegen, Max nicht", () => {
    const scenario = exampleScenario();
    const ina = check(scenario, "windows", {
      node: "n-angebote",
      action: "create_file",
      principal: "u-ina",
    });
    expect(ina.allowed).toBe(true);
    expect(ina.decisive?.entry).toBe("a-angebote-bearbeiten");
    expect(ina.summary).toContain("explizit");
    const max = check(scenario, "windows", {
      node: "n-angebote",
      action: "create_file",
      principal: "u-max",
    });
    expect(max.allowed).toBe(false);
    expect(max.decisive?.entry).toBe("a-einkauf-schreibschutz");
    expect(max.summary).toContain("geerbt von Einkauf");
  });

  it("DSM: Verweigern immer vorrangig – Ina darf nicht; ohne die Regel wie Windows", () => {
    const scenario = exampleScenario();
    const ina = check(scenario, "dsm", {
      node: "n-angebote",
      action: "create_file",
      principal: "u-ina",
    });
    expect(ina.allowed).toBe(false);
    expect(ina.steps.some((step) => step.text.includes("Regel aus eigenem Test"))).toBe(true);
    const off = edit((s) => (s.settings.deny_always_wins = false));
    expect(allowed(off, "dsm", "n-angebote", "create_file", "u-ina")).toBe(true);
    expect(allowed(off, "dsm", "n-angebote", "create_file", "u-max")).toBe(false);
  });

  it("Linux: Ina darf anlegen, Max nicht – auch wenn other mehr hätte", () => {
    const scenario = exampleScenario();
    expect(allowed(scenario, "linux", "n-angebote", "create_file", "u-ina")).toBe(true);
    expect(allowed(scenario, "linux", "n-angebote", "create_file", "u-max")).toBe(false);
    const open = edit((s) => {
      node(s, "n-angebote").linux.access.other = "rwx";
      node(s, "n-einkauf").linux.access.other = "rwx";
    });
    const max = check(open, "linux", {
      node: "n-angebote",
      action: "create_file",
      principal: "u-max",
    });
    expect(max.allowed).toBe(false);
    expect(max.steps.some((step) => step.text.includes("„other“ hätte gereicht"))).toBe(true);
    // Ben ist in keiner passenden Gruppe: other zählt
    expect(allowed(open, "linux", "n-angebote", "create_file", "u-ben")).toBe(true);
  });

  it("vergleicht dieselbe Prüfung auf allen Plattformen", () => {
    const all = checkAll(exampleScenario(), {
      node: "n-angebote",
      action: "create_file",
      principal: "u-ina",
    });
    expect([all.windows.allowed, all.dsm.allowed, all.linux.allowed]).toEqual([true, false, true]);
  });

  const EXPECTED: Record<Platform, Record<string, Level[]>> = {
    // Ablage, Einkauf, Angebote, Archiv, Verträge, Technik (Baumreihenfolge)
    windows: {
      "u-ina": ["list", "none", "modify", "modify", "modify", "none"],
      "u-max": ["list", "read", "read", "read", "none", "none"],
      "u-ben": ["list", "none", "none", "none", "none", "none"],
    },
    dsm: {
      "u-ina": ["modify", "read", "read", "read", "modify", "modify"],
      "u-max": ["modify", "read", "read", "read", "none", "modify"],
      "u-ben": ["modify", "read", "read", "read", "none", "modify"],
    },
    linux: {
      "u-ina": ["read", "modify", "modify", "modify", "read", "none"],
      "u-max": ["read", "read", "read", "read", "read", "none"],
      "u-ben": ["read", "none", "none", "none", "none", "none"],
    },
  };

  it.each(["windows", "dsm", "linux"] as Platform[])("Matrix %s", (platform) => {
    const scenario = exampleScenario();
    const rows = matrix(scenario, platform);
    const names = rows[0]?.cells.map((cell) => node(scenario, cell.node).name);
    expect(names).toEqual(["Ablage", "Einkauf", "Angebote", "Archiv", "Verträge", "Technik"]);
    const got = Object.fromEntries(
      rows.map((row) => [row.principal, row.cells.map((cell) => cell.level)]),
    );
    expect(got).toEqual(EXPECTED[platform]);
  });
});

describe("Linux", () => {
  it("die Maske r-x begrenzt die Gruppe rwx", () => {
    const scenario = exampleScenario();
    const decision = decideLinux(scenario, "n-vertraege", "u-ina", ["w", "x"]);
    expect(decision.klass).toBe("group");
    expect(decision.matched[0]?.effective).toBe("r-x");
    expect(decision.allowed).toBe(false);
    expect(allowed(scenario, "linux", "n-vertraege", "create_file", "u-ina")).toBe(false);
  });

  it("Besitzer mit --- bleibt verweigert, auch wenn other rwx hat", () => {
    const scenario = edit((s) => {
      const target = node(s, "n-technik");
      target.linux.owner = "u-ben";
      target.linux.access = {
        user_obj: "---",
        group_obj: "rwx",
        other: "rwx",
        mask: null,
        entries: [],
      };
    });
    const decision = decideLinux(scenario, "n-technik", "u-ben", ["r"]);
    expect(decision.klass).toBe("owner");
    expect(decision.allowed).toBe(false);
  });

  it("Löschen hängt am Elternordner, mit Sticky-Bit nur für Besitzer", () => {
    const scenario = edit((s) => {
      node(s, "n-angebot-a").linux.access = {
        user_obj: "---",
        group_obj: "---",
        other: "---",
        mask: null,
        entries: [],
      };
    });
    // Datei selbst ohne Rechte – Löschen geht über w+x am Ordner
    expect(allowed(scenario, "linux", "n-angebot-a", "delete", "u-ina")).toBe(true);
    expect(allowed(scenario, "linux", "n-angebot-a", "delete", "u-max")).toBe(false);
    const sticky = edit((s) => {
      node(s, "n-angebote").linux.sticky = true;
    });
    const result = check(sticky, "linux", {
      node: "n-angebot-a",
      action: "delete",
      principal: "u-ina",
    });
    expect(result.allowed).toBe(false);
    expect(result.summary).toContain("Sticky-Bit");
    const own = edit((s) => {
      node(s, "n-angebote").linux.sticky = true;
      node(s, "n-angebot-a").linux.owner = "u-ina";
    });
    expect(allowed(own, "linux", "n-angebot-a", "delete", "u-ina")).toBe(true);
    expect(allowed(own, "linux", "n-angebot-a", "delete", "u-root")).toBe(true);
  });

  it("Default-ACL wirkt nur beim Anlegen, nie auf Bestehendes", () => {
    const scenario = exampleScenario();
    const before = structuredClone(node(scenario, "n-angebot-a").linux);
    const changed = edit((s) => {
      const parent = node(s, "n-angebote");
      if (parent.linux.default) parent.linux.default.other = "rwx";
    });
    expect(node(changed, "n-angebot-a").linux).toEqual(before);
    // Neue Datei: Default-ACL als ACL, umask wirkt nicht, Gruppe über setgid
    const created = createLinuxChild(changed, "n-angebote", "file", "u-ina");
    expect(created.access.other).toBe("rw-");
    expect(created.access.entries.map((entry) => entry.perm)).toEqual(["r-x"]);
    expect(created.access.mask).toBe("rw-");
    expect(created.group).toBe("g-einkauf-bearbeiten");
    expect(created.default).toBeNull();
    const folder = createLinuxChild(changed, "n-angebote", "folder", "u-ina");
    expect(folder.default?.other).toBe("rwx");
    expect(folder.setgid).toBe(true);
  });

  it("ohne Default-ACL: Modus mit umask, Gruppe ohne setgid die primäre", () => {
    const scenario = edit((s) => {
      s.settings.umask = "027";
      node(s, "n-ablage").linux.setgid = false;
    });
    const created = createLinuxChild(scenario, "n-ablage", "file", "u-ina");
    expect(created.access).toEqual({
      user_obj: "rw-",
      group_obj: "r--",
      other: "---",
      mask: null,
      entries: [],
    });
    expect(created.group).toBe("g-domaenen-benutzer");
  });

  it("setfacl -m berechnet die Maske neu", () => {
    const scenario = exampleScenario();
    const acl = node(scenario, "n-vertraege").linux.access;
    const next = setfaclModify(acl, { id: "neu", tag: "user", principal: "u-ben", perm: "rwx" });
    expect(next.mask).toBe("rwx");
    expect(getfaclLines(scenario, next)).toEqual([
      "user::rwx",
      "user:ben:rwx",
      "group::rwx",
      "group:einkauf-lesen:r-x",
      "mask::rwx",
      "other::---",
    ]);
  });

  it("root darf alles, eine Datei ausführen nur mit irgendeinem x", () => {
    const scenario = exampleScenario();
    expect(decideLinux(scenario, "n-technik", "u-root", ["r", "w", "x"]).allowed).toBe(true);
    expect(decideLinux(scenario, "n-angebot-a", "u-root", ["x"]).allowed).toBe(false);
    expect(levelOf(scenario, "linux", "n-technik", "u-root")).toBe("full");
  });
});

describe("Windows", () => {
  it("Löschen über „Unterordner und Dateien löschen“ am Elternordner trotz Verweigern „Löschen“", () => {
    const scenario = edit((s) => {
      node(s, "n-angebote").aces.push(
        ace("a-del-child", "allow", "u-ben", ["delete_child"], { oi: false, ci: false }),
      );
      node(s, "n-angebot-a").aces.push(ace("a-no-del", "deny", "u-ben", ["delete"]));
    });
    const result = check(scenario, "windows", {
      node: "n-angebot-a",
      action: "delete",
      principal: "u-ben",
    });
    expect(result.allowed).toBe(true);
    expect(result.notes.join(" ")).toContain("Unterordner und Dateien löschen");
  });

  it("Freigabe Lesen und NTFS Ändern: über das Netz nur lesen, lokal ändern", () => {
    const scenario = edit((s) => {
      node(s, "n-ablage").share = [
        { id: "f", type: "allow", principal: "g-domaenen-benutzer", level: "read" },
      ];
    });
    const net = check(scenario, "windows", {
      node: "n-angebot-a",
      action: "modify_file",
      principal: "u-ina",
    });
    expect(net.allowed).toBe(false);
    expect(net.decisive?.text).toBe("Freigabe-Rechte");
    expect(allowed(scenario, "windows", "n-angebot-a", "read_file", "u-ina")).toBe(true);
    const local = edit((s) => {
      node(s, "n-ablage").share = [
        { id: "f", type: "allow", principal: "g-domaenen-benutzer", level: "read" },
      ];
      s.settings.network = false;
    });
    expect(allowed(local, "windows", "n-angebot-a", "modify_file", "u-ina")).toBe(true);
  });

  it("Vererbung aus stoppt das geerbte Verweigern", () => {
    const scenario = edit((s) => {
      node(s, "n-vertraege").aces.push(ace("a-max", "allow", "u-max", RIGHT_SETS.modify.rights));
    });
    // Einkauf verweigert Domänen-Benutzer „Schreiben“; in Verträge kommt das nicht an
    expect(allowed(scenario, "windows", "n-vertraege", "create_file", "u-max")).toBe(true);
    expect(
      effectiveEntries(scenario, "n-vertraege", "windows").some(
        (entry) => entry.source === "n-einkauf",
      ),
    ).toBe(false);
  });

  it("ERSTELLER-BESITZER wird beim Kind durch dessen Besitzer ersetzt", () => {
    const scenario = edit((s) => {
      node(s, "n-technik").aces.push(
        ace("a-co", "allow", SPECIAL.creatorOwner, RIGHT_SETS.full.rights, { io: true }),
      );
      s.nodes.push({
        ...structuredClone(node(s, "n-angebot-a")),
        id: "n-plan",
        parent: "n-technik",
        name: "Plan.txt",
        owner: "u-ben",
      });
    });
    const entries = effectiveEntries(scenario, "n-plan", "windows");
    expect(entries.find((entry) => entry.ace.id === "a-co")?.ace.principal).toBe("u-ben");
    expect(allowed(scenario, "windows", "n-plan", "modify_file", "u-ben")).toBe(true);
    expect(allowed(scenario, "windows", "n-plan", "modify_file", "u-ina")).toBe(false);
    // Am Ordner selbst gilt ERSTELLER-BESITZER für niemanden
    expect(
      effectiveEntries(scenario, "n-technik", "windows").some((entry) => entry.ace.id === "a-co"),
    ).toBe(false);
  });

  it("verschachtelte Gruppen zählen mit", () => {
    const scenario = edit((s) => {
      s.principals.push({
        id: "g-team",
        kind: "group",
        name: "Team",
        member_of: ["g-einkauf-bearbeiten"],
        linux_name: "team",
      });
      const ben = s.principals.find((p) => p.id === "u-ben");
      if (ben) ben.member_of = ["g-team", "g-domaenen-benutzer"];
    });
    expect(allowed(scenario, "windows", "n-angebote", "create_file", "u-ben")).toBe(true);
    expect(
      check(scenario, "windows", { node: "n-angebote", action: "create_file", principal: "u-ben" })
        .steps[0]?.text,
    ).toContain("Einkauf-Bearbeiten");
  });

  it("Besitzer darf Berechtigungen ändern, außer BESITZERRECHTE ist gesetzt", () => {
    // Über das Netz begrenzt die Freigabe (Ändern) das Recht; lokal zählt nur NTFS
    const viaShare = edit((s) => {
      node(s, "n-technik").owner = "u-ben";
    });
    expect(allowed(viaShare, "windows", "n-technik", "change_perm", "u-ben")).toBe(false);
    const scenario = edit((s) => {
      node(s, "n-technik").owner = "u-ben";
      s.settings.network = false;
    });
    expect(allowed(scenario, "windows", "n-technik", "change_perm", "u-ben")).toBe(true);
    const limited = edit((s) => {
      node(s, "n-technik").owner = "u-ben";
      s.settings.network = false;
      node(s, "n-technik").aces.push(ace("a-or", "allow", SPECIAL.ownerRights, ["read_perm"]));
    });
    expect(allowed(limited, "windows", "n-technik", "change_perm", "u-ben")).toBe(false);
  });

  it("ohne „Auslassen der durchsuchenden Überprüfung“ zählt „Ordner durchsuchen“ auf dem Pfad", () => {
    const scenario = edit((s) => {
      s.settings.bypass_traverse = false;
    });
    const result = check(scenario, "windows", {
      node: "n-angebote",
      action: "create_file",
      principal: "u-ina",
    });
    expect(result.allowed).toBe(false);
    expect(result.summary).toContain("Einkauf");
  });
});

describe("Wo kommt der Eintrag an?", () => {
  const folder = { kind: "folder" as const };
  const fileNode = { kind: "file" as const };
  type Row = {
    flags: Pick<Ace, "oi" | "ci" | "io">;
    self: string;
    folder: string;
    file: string;
    npFolder: string;
    npFile: string;
  };
  // A = gilt, P = reicht nur weiter, N = kommt nicht an; je Tiefe 1, 2, 3
  const rows: Record<string, Row> = {
    "Nur dieser Ordner": {
      flags: { oi: false, ci: false, io: false },
      self: "self",
      folder: "NNN",
      file: "NNN",
      npFolder: "NNN",
      npFile: "NNN",
    },
    "Dieser Ordner, Unterordner und Dateien": {
      flags: { oi: true, ci: true, io: false },
      self: "self",
      folder: "AAA",
      file: "AAA",
      npFolder: "ANN",
      npFile: "ANN",
    },
    "Dieser Ordner und Unterordner": {
      flags: { oi: false, ci: true, io: false },
      self: "self",
      folder: "AAA",
      file: "NNN",
      npFolder: "ANN",
      npFile: "NNN",
    },
    "Dieser Ordner und Dateien": {
      flags: { oi: true, ci: false, io: false },
      self: "self",
      folder: "PPP",
      file: "AAA",
      npFolder: "NNN",
      npFile: "ANN",
    },
    "Nur Unterordner und Dateien": {
      flags: { oi: true, ci: true, io: true },
      self: "none",
      folder: "AAA",
      file: "AAA",
      npFolder: "ANN",
      npFile: "ANN",
    },
    "Nur Unterordner": {
      flags: { oi: false, ci: true, io: true },
      self: "none",
      folder: "AAA",
      file: "NNN",
      npFolder: "ANN",
      npFile: "NNN",
    },
    "Nur Dateien": {
      flags: { oi: true, ci: false, io: true },
      self: "none",
      folder: "PPP",
      file: "AAA",
      npFolder: "NNN",
      npFile: "ANN",
    },
  };
  const code = { A: "applies", P: "passes", N: "none" } as const;

  for (const [label, row] of Object.entries(rows)) {
    it(label, () => {
      for (const np of [false, true]) {
        const ace = { ...row.flags, np };
        expect(arrival(ace, folder, folder, 0)).toBe(row.self);
        for (const depth of [1, 2, 3]) {
          const f = (np ? row.npFolder : row.folder)[depth - 1] as keyof typeof code;
          const d = (np ? row.npFile : row.file)[depth - 1] as keyof typeof code;
          expect([label, np, depth, "Ordner", arrival(ace, folder, folder, depth)]).toEqual([
            label,
            np,
            depth,
            "Ordner",
            code[f],
          ]);
          expect([label, np, depth, "Datei", arrival(ace, folder, fileNode, depth)]).toEqual([
            label,
            np,
            depth,
            "Datei",
            code[d],
          ]);
        }
      }
    });
  }

  it("markiert „Vererbung aus“ und Nicht-Betroffenes im Baum", () => {
    const scenario = exampleScenario();
    const map = arrivalMap(scenario, "n-einkauf", { oi: true, ci: true, io: false, np: false });
    expect(map.get("n-einkauf")).toBe("self");
    expect(map.get("n-angebote")).toBe("applies");
    expect(map.get("n-archiv-datei")).toBe("applies");
    expect(map.get("n-vertraege")).toBe("blocked");
    expect(map.get("n-rahmenvertrag")).toBe("blocked");
    expect(map.get("n-technik")).toBe("unaffected");
    expect(map.get("n-ablage")).toBe("unaffected");
  });
});

describe("Aktionen", () => {
  it("haben eine feste Zuordnung zu Rechten (Windows/DSM und Linux)", () => {
    const table = Object.fromEntries(
      ACTIONS.map((action) => [
        action.id,
        WINDOWS_NEEDS[action.id]("file")
          .map((group) => group.map((need) => `${need.at}:${need.rights.join("+")}`).join(" oder "))
          .join(" und "),
      ]),
    );
    expect(table).toEqual({
      enter: "object:traverse",
      list: "object:list",
      read_file: "object:list",
      create_file: "object:write",
      create_folder: "object:append",
      modify_file: "object:write",
      rename: "object:delete oder parent:delete_child und parent:write",
      delete: "object:delete oder parent:delete_child",
      change_perm: "object:change_perm",
      take_ownership: "object:take_ownership",
    });
    expect(WINDOWS_NEEDS.rename("folder")[1]?.[0]?.rights).toEqual(["append"]);
    expect(LINUX_NEEDS).toEqual({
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
    });
  });

  it("weist Aktionen für die falsche Art ab", () => {
    const result = check(exampleScenario(), "windows", {
      node: "n-angebot-a",
      action: "create_file",
      principal: "u-ina",
    });
    expect(result.allowed).toBe(false);
    expect(result.summary).toBe("Diese Aktion gibt es nur für Ordner.");
  });
});

describe("Prüfung des Szenarios", () => {
  it("findet Fehler mit Ort", () => {
    const broken = edit((s) => {
      s.nodes.push({ ...structuredClone(node(s, "n-technik")), id: "n-technik-2" });
      node(s, "n-angebote").aces.push(ace("a-x", "allow", "niemand", ["list"]));
      node(s, "n-einkauf").linux.access.mask = null;
    });
    const { errors, scenario } = validateScenario(broken);
    expect(scenario).toBeNull();
    expect(errors).toContain("Technik: Name gibt es im selben Ordner schon.");
    expect(errors).toContain("Angebote, Eintrag 2: Person oder Gruppe ist unbekannt.");
    expect(errors).toContain("Einkauf, ACL: Mit benannten Einträgen ist eine Maske nötig.");
  });

  it("lehnt unbekannte Felder, falsche Version und zu viele Knoten ab", () => {
    expect(validateScenario({ ...exampleScenario(), extra: 1 }).errors).toContain(
      "Szenario: unbekanntes Feld „extra“.",
    );
    expect(validateScenario({ ...exampleScenario(), schema: 2 }).errors[0]).toContain(
      "Schema-Version 1",
    );
    const many = edit((s) => {
      for (let i = 0; i < 2000; i += 1)
        s.nodes.push({
          ...structuredClone(node(s, "n-technik")),
          id: `x${i}`,
          name: `x${i}`,
          parent: "n-technik",
        });
    });
    expect(validateScenario(many).errors).toEqual(["Höchstens 2000 Ordner und Dateien."]);
    expect(validateScenario("Text").errors).toEqual(["Die Datei enthält kein Szenario."]);
  });
});

describe("Beispiel für die Tests des Servers", () => {
  it("entspricht dem mitgelieferten Beispiel", async () => {
    const { readFileSync } = await import("node:fs");
    const fixture: unknown = JSON.parse(
      readFileSync("../backend/tests/fixtures/acl_beispiel.json", "utf8"),
    );
    expect(fixture).toEqual(exampleScenario());
  });
});
