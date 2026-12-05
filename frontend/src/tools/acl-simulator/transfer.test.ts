import { describe, expect, it } from "vitest";
import { check, exampleScenario, hints, levelOf, validateScenario } from "./engine";
import { saveAce, emptyScenario, addNode } from "./ops";
import {
  applyAgdlp,
  applyFreeze,
  applyTraverseOnly,
  transfer,
  transferCommands,
  transferPreview,
} from "./transfer";

const node = (scenario: ReturnType<typeof exampleScenario>, id: string) => {
  const found = scenario.nodes.find((entry) => entry.id === id);
  if (!found) throw new Error(id);
  return found;
};

describe("Hinweise", () => {
  it("findet im Beispiel unter Windows Verweigern, Erlauben darunter und Vererbung aus", () => {
    const kinds = hints(exampleScenario(), "windows").map((hint) => `${hint.kind}@${hint.node}`);
    expect(kinds).toEqual([
      "deny_broad@n-einkauf",
      "allow_under_deny@n-angebote",
      "inheritance_off@n-vertraege",
    ]);
  });

  it("findet unter Linux schneidende Masken und das fehlende Verweigern", () => {
    const list = hints(exampleScenario(), "linux");
    expect(list.filter((hint) => hint.kind === "mask_cuts").map((hint) => hint.node)).toEqual([
      "n-vertraege",
      "n-rahmenvertrag",
    ]);
    expect(list.at(-1)).toMatchObject({ kind: "no_deny", node: null });
  });

  it("meldet Rechte an Personen, Vollzugriff für Jeder und Ordner ohne Admin-Gruppe", () => {
    let scenario = emptyScenario();
    const root = scenario.nodes[0]!.id;
    const created = addNode(scenario, root, "folder", "Team");
    scenario = saveAce(created.scenario, created.id, {
      id: "a1",
      type: "allow",
      principal: "jeder",
      rights: [
        "traverse",
        "list",
        "read_attr",
        "read_ea",
        "write",
        "append",
        "write_attr",
        "write_ea",
        "delete_child",
        "delete",
        "read_perm",
        "change_perm",
        "take_ownership",
      ],
      oi: true,
      ci: false,
      io: false,
      np: false,
    });
    const kinds = new Set(hints(scenario, "windows").map((hint) => hint.kind));
    expect(kinds.has("full_everyone")).toBe(true);
    expect(kinds.has("deny_broad")).toBe(false);
    expect(kinds.has("files_no_np")).toBe(true);
  });

  it("meldet die fehlende Default-ACL bei benannten Einträgen", () => {
    const scenario = exampleScenario();
    const target = node(scenario, "n-angebote");
    const changed = {
      ...scenario,
      nodes: scenario.nodes.map((entry) =>
        entry.id === target.id ? { ...entry, linux: { ...entry.linux, default: null } } : entry,
      ),
    };
    expect(
      hints(changed, "linux").some(
        (hint) => hint.kind === "no_default" && hint.node === "n-angebote",
      ),
    ).toBe(true);
  });
});

describe("Auf Untergeordnete übertragen", () => {
  it("Windows: entfernt explizite Einträge darunter und schaltet die Vererbung ein", () => {
    const after = transfer(exampleScenario(), "n-einkauf", "windows");
    expect(node(after, "n-angebote").aces).toEqual([]);
    expect(node(after, "n-vertraege").inherit).toBe(true);
    // ohne das Erlauben an Angebote greift das Verweigern auch für Ina
    expect(
      check(after, "windows", { node: "n-angebote", action: "create_file", principal: "u-ina" })
        .allowed,
    ).toBe(false);
    const preview = transferPreview(exampleScenario(), "n-einkauf", "windows");
    expect(preview.map((change) => change.node)).toEqual(["n-angebote", "n-vertraege"]);
    expect(preview[1]!.before[0]).toBe("Vererbung aus");
    expect(transferCommands(exampleScenario(), "n-einkauf", "windows")[0]).toBe(
      'icacls "\\\\server-a\\Ablage\\Einkauf\\*" /reset /T /C',
    );
  });

  it("Linux: setzt die benannten Einträge darunter, x bei Dateien nur wie „X“", () => {
    const scenario = exampleScenario();
    const after = transfer(scenario, "n-einkauf", "linux", { linuxDefault: true });
    const file = node(after, "n-rahmenvertrag").linux.access;
    expect(file.entries.find((entry) => entry.tag === "group")?.perm).toBe("r--");
    expect(file.mask).toBe("rw-");
    expect(validateScenario(after).errors).toEqual([]);
    expect(transferCommands(scenario, "n-einkauf", "linux", { linuxDefault: true })).toEqual([
      'setfacl -R -m g:einkauf-lesen:r-X "/srv/Ablage/Einkauf"',
      'find "/srv/Ablage/Einkauf" -mindepth 1 -type d -exec setfacl -d -m g:einkauf-lesen:r-X {} +',
    ]);
  });
});

describe("Vorlagen", () => {
  it("nur durchgehen: oben Durchsuchen, in den Unterordnern Ändern", () => {
    const after = applyTraverseOnly(exampleScenario(), "n-ablage", "g-domaenen-benutzer");
    expect(levelOf(after, "windows", "n-technik", "u-ben")).toBe("modify");
    expect(validateScenario(after).errors).toEqual([]);
  });

  it("Schreibschutz: Verweigern unter Windows, Maske r-x unter Linux", () => {
    const after = applyFreeze(exampleScenario(), "n-angebote", "g-einkauf-bearbeiten");
    expect(
      check(after, "windows", { node: "n-archiv", action: "create_file", principal: "u-ina" })
        .allowed,
    ).toBe(false);
    expect(
      check(after, "linux", { node: "n-archiv", action: "create_file", principal: "u-ina" })
        .allowed,
    ).toBe(false);
    expect(
      check(after, "linux", { node: "n-angebot-a", action: "read_file", principal: "u-ina" })
        .allowed,
    ).toBe(true);
    expect(validateScenario(after).errors).toEqual([]);
  });

  it("AGDLP: legt drei Gruppen und den Ordner an", () => {
    const { scenario, id } = applyAgdlp(exampleScenario(), "n-ablage", "Personal");
    const names = scenario.principals.map((p) => p.name);
    expect(names).toEqual(
      expect.arrayContaining(["GG-Personal", "DL-Personal-Lesen", "DL-Personal-Bearbeiten"]),
    );
    expect(node(scenario, id).aces).toHaveLength(2);
    expect(node(scenario, id).linux.setgid).toBe(true);
    expect(validateScenario(scenario).errors).toEqual([]);
  });
});
