import { describe, expect, it } from "vitest";
import { icaclsCommand, icaclsRights, setfaclCommand } from "./commands";
import {
  RIGHT_SETS,
  check,
  effectiveEntries,
  exampleScenario,
  validateScenario,
  type Ace,
} from "./engine";
import {
  addNode,
  deleteNode,
  emptyScenario,
  inheritedCopies,
  linuxNameOf,
  nameProblem,
  referencesOf,
  removeLinuxEntry,
  removeShareEntry,
  resolveCapitalX,
  saveAce,
  setInheritance,
  setLinuxEntry,
} from "./ops";

const node = (scenario: ReturnType<typeof exampleScenario>, id: string) => {
  const found = scenario.nodes.find((entry) => entry.id === id);
  if (!found) throw new Error(id);
  return found;
};

describe("Änderungen am Szenario", () => {
  it("ein leeres Szenario ist gültig", () => {
    expect(validateScenario(emptyScenario()).errors).toEqual([]);
  });

  it("legt Ordner und Dateien an, unter Linux mit der Default-ACL des Elternordners", () => {
    const { scenario, id } = addNode(exampleScenario(), "n-angebote", "file", "Neu.txt");
    const created = node(scenario, id);
    expect(created.inherit).toBe(true);
    expect(created.linux.access.entries[0]?.perm).toBe("r-x");
    expect(created.linux.group).toBe("g-einkauf-bearbeiten");
    expect(validateScenario(scenario).errors).toEqual([]);
    expect(nameProblem(scenario, "n-angebote", "neu.TXT")).toBe(
      "Diesen Namen gibt es im Ordner schon.",
    );
    expect(nameProblem(scenario, "n-angebote", "a/b")).toContain("/");
  });

  it("löscht einen Ordner mit allem darunter", () => {
    const scenario = deleteNode(exampleScenario(), "n-angebote");
    expect(scenario.nodes.map((entry) => entry.id)).not.toContain("n-archiv-datei");
    expect(validateScenario(scenario).errors).toEqual([]);
  });

  it("Vererbung aus: geerbte Einträge übernehmen oder entfernen", () => {
    const base = exampleScenario();
    const copies = inheritedCopies(base, "n-angebote");
    // von Einkauf: Schreibschutz, Lesen, Bearbeiten (IO wird beim Kind zu normal); von Ablage: IT-Admins
    expect(copies).toHaveLength(4);
    expect(copies.every((ace) => !ace.io && ace.oi && ace.ci)).toBe(true);
    const kept = setInheritance(base, "n-angebote", false, "copy");
    // Als explizite Kopien steht der Schreibschutz (Verweigern) vor jedem Erlauben: Ina darf jetzt
    // auch nicht mehr anlegen. So verhält sich Windows beim Übernehmen.
    for (const principal of ["u-max", "u-ina"]) {
      expect(
        check(kept, "windows", { node: "n-angebote", action: "create_file", principal }).allowed,
      ).toBe(false);
    }
    const removed = setInheritance(base, "n-angebote", false, "remove");
    expect(effectiveEntries(removed, "n-angebote").map((entry) => entry.ace.id)).toEqual([
      "a-angebote-bearbeiten",
    ]);
    expect(
      check(removed, "windows", { node: "n-angebote", action: "create_file", principal: "u-max" })
        .allowed,
    ).toBe(false);
  });

  it("setzt Einträge und berechnet unter Linux die Maske neu", () => {
    const ace: Ace = {
      id: "a-neu",
      type: "allow",
      principal: "u-ben",
      rights: [...RIGHT_SETS.read.rights],
      oi: true,
      ci: true,
      io: false,
      np: false,
    };
    const scenario = saveAce(exampleScenario(), "n-technik", ace);
    expect(node(scenario, "n-technik").aces).toHaveLength(1);
    const linux = setLinuxEntry(exampleScenario(), "n-vertraege", "access", {
      id: "e",
      tag: "user",
      principal: "u-ben",
      perm: "rwx",
    });
    expect(node(linux, "n-vertraege").linux.access.mask).toBe("rwx");
    const back = removeLinuxEntry(linux, "n-vertraege", "access", "e");
    expect(node(back, "n-vertraege").linux.access.mask).toBe("rwx");
    const none = removeLinuxEntry(back, "n-vertraege", "access", "e-einkauf-lesen");
    expect(node(none, "n-vertraege").linux.access.mask).toBeNull();
  });

  it("entfernt Freigabe-Einträge und das Feld, wenn keiner bleibt", () => {
    let scenario = removeShareEntry(exampleScenario(), "n-ablage", "f-admins");
    scenario = removeShareEntry(scenario, "n-ablage", "f-benutzer");
    expect(node(scenario, "n-ablage").share).toBeUndefined();
    expect(validateScenario(scenario).errors).toEqual([]);
  });

  it("zählt Verweise auf Personen und Gruppen", () => {
    expect(referencesOf(exampleScenario(), "u-ben")).toBe(0);
    expect(referencesOf(exampleScenario(), "g-einkauf-lesen")).toBeGreaterThan(3);
  });

  it("X wird nur bei Ordnern oder schon ausführbaren Dateien zu x", () => {
    const scenario = exampleScenario();
    const perm = { r: true, w: false, x: false, X: true };
    expect(resolveCapitalX(perm, node(scenario, "n-angebote"))).toBe("r-x");
    // die Datei hat über group:einkauf-lesen:r-x schon ein x
    expect(resolveCapitalX(perm, node(scenario, "n-angebot-a"))).toBe("r-x");
    expect(
      resolveCapitalX(perm, {
        ...node(scenario, "n-angebot-a"),
        linux: {
          ...node(scenario, "n-angebot-a").linux,
          access: { user_obj: "rw-", group_obj: "r--", other: "---", mask: null, entries: [] },
        },
      }),
    ).toBe("r--");
  });

  it("macht Linux-Namen aus Anzeigenamen", () => {
    expect(linuxNameOf("Einkauf-Lesen")).toBe("einkauf-lesen");
    expect(linuxNameOf("Jörg Größe")).toBe("joerg-groesse");
  });
});

describe("Befehle zum Kopieren", () => {
  const scenario = exampleScenario();

  it("icacls mit Standardsatz, Kürzeln und SIDs", () => {
    const einkauf = node(scenario, "n-einkauf");
    expect(icaclsCommand(scenario, "n-einkauf", einkauf.aces[0] as Ace)).toBe(
      'icacls "\\\\server-a\\Ablage\\Einkauf" /deny "FIRMA-A\\Domänen-Benutzer:(OI)(CI)W"',
    );
    expect(icaclsCommand(scenario, "n-einkauf", einkauf.aces[2] as Ace)).toBe(
      'icacls "\\\\server-a\\Ablage\\Einkauf" /grant "FIRMA-A\\Einkauf-Bearbeiten:(OI)(CI)(IO)M"',
    );
    const jeder: Ace = {
      id: "x",
      type: "allow",
      principal: "jeder",
      rights: ["traverse", "list"],
      oi: false,
      ci: false,
      io: false,
      np: true,
    };
    expect(icaclsCommand(scenario, "n-ablage", jeder)).toBe(
      'icacls "\\\\server-a\\Ablage" /grant "*S-1-1-0:(NP)(X,RD)"',
    );
    expect(icaclsRights(RIGHT_SETS.full.rights)).toBe("F");
  });

  it("setfacl für ACL, Default-ACL und beides", () => {
    const entry = { tag: "group" as const, principal: "g-einkauf-lesen", perm: "r-x" };
    expect(setfaclCommand(scenario, "n-einkauf", entry, "access")).toBe(
      'setfacl -m g:einkauf-lesen:r-x "/srv/Ablage/Einkauf"',
    );
    expect(setfaclCommand(scenario, "n-einkauf", entry, "default")).toBe(
      'setfacl -d -m g:einkauf-lesen:r-x "/srv/Ablage/Einkauf"',
    );
    expect(setfaclCommand(scenario, "n-einkauf", entry, "both")).toBe(
      'setfacl -m g:einkauf-lesen:r-x -m d:g:einkauf-lesen:r-x "/srv/Ablage/Einkauf"',
    );
    expect(setfaclCommand(scenario, "n-vertraege", { tag: "mask", perm: "r-x" }, "access")).toBe(
      'setfacl -m m::r-x "/srv/Ablage/Einkauf/Verträge"',
    );
  });
});
