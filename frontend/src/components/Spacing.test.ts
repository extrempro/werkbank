import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const STYLES = readFileSync("src/styles.css", "utf-8");

/**
 * Abstände (docs/design.md, „Abstände“): Knöpfe stehen nur in Behältern mit festem Abstand.
 * Der E2E-Helfer `expectControlsApart` prüft das Ergebnis im Browser; dieser Test findet die
 * typischen Ursachen schon im Code.
 */
const SOURCES = import.meta.glob<string>("../**/*.tsx", {
  query: "?raw",
  import: "default",
  eager: true,
});

const sources = Object.entries(SOURCES).filter(([path]) => !path.includes(".test."));

describe("Abstände", () => {
  it("trennt Knöpfe nicht mit einem Leerzeichen", () => {
    const found = sources
      .filter(([, text]) => /<\/(button|ConfirmButton)>\{" "\}/.test(text))
      .map(([path]) => path);
    expect(found).toEqual([]);
  });

  it("hat für jeden Behälter von Aktionen eine Regel mit Abstand", () => {
    // Klassen, die in einer Regel mit „gap“ vorkommen
    const withGap = new Set<string>();
    for (const [, selector, body] of STYLES.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
      if (!/(^|[\s;])gap:/.test(body ?? "")) continue;
      for (const [, name] of (selector ?? "").matchAll(/\.([\w-]+)/g)) {
        withGap.add(name ?? "");
      }
    }
    const hasGap = (name: string) => withGap.has(name);
    const missing = new Set<string>();
    for (const [path, text] of sources) {
      for (const match of text.matchAll(/className="([^"]*)"/g)) {
        const names = (match[1] ?? "").split(/\s+/);
        // Zusätze (z. B. „project-actions feedback-actions“): ein Behälter mit Abstand genügt
        if (names.some((name) => name === "actions" || name === "row-actions" || hasGap(name))) {
          continue;
        }
        for (const name of names) {
          if (/(^|-)actions$/.test(name) && !hasGap(name)) {
            missing.add(`${path}: ${name}`);
          }
        }
      }
    }
    expect([...missing]).toEqual([]);
  });

  it("verbindet Gruppen nur an bekannten Stellen (data-abstand)", () => {
    // Jede neue Ausnahme fällt hier im Review auf: nur kleine, bewusst verbundene Gruppen
    const allowed = [
      "../modules/doku/DokuTable.tsx",
      "../modules/inventory/LocationsPage.tsx",
      "../modules/monitoring/zabbix/ZabbixPages.tsx",
      "../modules/racks/TopologyPlan.tsx",
      "./EmojiPicker.tsx",
      "./Field.tsx",
    ];
    const used = sources
      .filter(([, text]) => text.includes('data-abstand="verbunden"'))
      .map(([path]) => path)
      .sort();
    expect(used).toEqual([...allowed].sort());
  });

  it("nimmt für Lücken nur die Stufen", () => {
    // Seit 0.308.1 sind alle Lücken umgestellt; alte Zwischenwerte (6, 10, 14, 18, 20 px u. a.)
    // kommen nicht wieder dazu.
    const loose = [...STYLES.matchAll(/(?<![\w-])(?:row-|column-)?gap:\s*([^;{}]+);/g)]
      .map((match) => (match[1] ?? "").trim())
      .filter(
        (value) =>
          !value
            .split(/\s+/)
            .every((part) =>
              /^(0|1px|var\(--(abstand-[0-6]|lt-gap|nav-item-gap|nav-group-gap)\))$/.test(part),
            ),
      );
    expect(loose, "gap nur mit --abstand-0 bis --abstand-6").toEqual([]);
  });

  it("setzt Abstände zwischen Knöpfen nicht mit Außenabstand am Knopf", () => {
    expect(STYLES).not.toMatch(/\.button\s*\+\s*\.button/);
    const inline = sources
      .filter(([, text]) => /className="button[^"]*"[^>]*style=\{\{[^}]*margin/.test(text))
      .map(([path]) => path);
    expect(inline).toEqual([]);
  });
});
