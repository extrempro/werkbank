// @vitest-environment node
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { licenseTexts, manualNotices, packageDir, packageNotice, renderNotices } from "./collect";

let root: string;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "lizenzen-"));
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

function addPackage(name: string, files: Record<string, string>): string {
  const dir = `${root}/node_modules/${name}`;
  for (const [file, text] of Object.entries(files)) {
    mkdirSync(join(dir, file, ".."), { recursive: true });
    writeFileSync(join(dir, file), text);
  }
  return dir;
}

describe("packageDir", () => {
  it("findet das Paket zu einem Modul, auch mit Scope, Vorsilbe und Anhang", () => {
    expect(packageDir("/a/node_modules/three/build/three.js")).toBe("/a/node_modules/three");
    expect(packageDir("/a/node_modules/@x/y/dist/i.js?url")).toBe("/a/node_modules/@x/y");
    expect(packageDir("\0/a/node_modules/react/index.js?commonjs")).toBe("/a/node_modules/react");
  });

  it("nimmt bei verschachtelten Paketen das innere", () => {
    expect(packageDir("/a/node_modules/b/node_modules/c/i.js")).toBe(
      "/a/node_modules/b/node_modules/c",
    );
  });

  it("lässt eigenen Code aus", () => {
    expect(packageDir("/a/src/main.tsx")).toBeNull();
    expect(packageDir("\0rolldown/runtime.js")).toBeNull();
  });
});

describe("packageNotice", () => {
  it("nimmt alle Lizenz- und Hinweisdateien, keine Skripte", () => {
    const dir = addPackage("a", {
      "package.json": "{}",
      LICENSE: "Text A",
      "LICENSE-MPL": "Text B",
      NOTICE: "Text C",
      "THIRD_PARTY_LICENSES.md": "Text D",
      "license-update.mjs": "nein",
      "README.md": "nein",
    });
    expect(licenseTexts(dir)).toEqual(["Text A", "Text B", "Text C", "Text D"]);
  });

  it("nennt Lizenz und Quelle und nimmt weitere Ordner dazu", () => {
    const dir = addPackage("@x/y", {
      "package.json": JSON.stringify({
        license: "MIT",
        repository: { url: "git+https://github.com/x/y.git" },
      }),
      LICENSE: "Eigener Text",
      "wasm/LICENSE_TEIL": "Text des Teils",
    });
    expect(packageNotice(dir, ["wasm"])).toEqual({
      name: "@x/y",
      license: "MIT",
      source: "https://github.com/x/y",
      text: "Eigener Text\n\nText des Teils",
    });
  });

  it.each([
    ["github:x/y", "https://github.com/x/y"],
    ["x/y", "https://github.com/x/y"],
    [{ url: "git://github.com/x/y.git" }, "https://github.com/x/y"],
    [{ url: "git+ssh://git@github.com/x/y.git" }, "https://github.com/x/y"],
  ])("macht aus der Quelle %j eine Adresse", (repository, expected) => {
    const dir = addPackage("a", {
      "package.json": JSON.stringify({ repository }),
      LICENSE: "Text",
    });
    expect(packageNotice(dir).source).toBe(expected);
  });

  it("bricht ab, wenn ein Paket keinen Lizenztext hat", () => {
    const dir = addPackage("@x/ohne", { "package.json": "{}" });
    expect(() => packageNotice(dir)).toThrow(/@x\/ohne.*frontend\/licenses\/texte\/@x__ohne\.txt/);
  });
});

describe("renderNotices", () => {
  it("fasst gleiche Texte zusammen und behält verschiedene", () => {
    const base = { license: "MIT", source: "" };
    const out = renderNotices([
      { ...base, name: "b", text: "Gleich" },
      { ...base, name: "c", text: "Anders" },
      { ...base, name: "a", text: "Gleich" },
    ]);
    expect(out.match(/Gleich/g)).toHaveLength(1);
    expect(out).toContain("a · MIT\nb · MIT\n\nGleich");
    expect(out).toContain("c · MIT\n\nAnders");
  });
});

it("hat zu Schriften und übernommenem Code die Texte", () => {
  const texts = new Map(manualNotices().map((notice) => [notice.name, notice.text]));
  expect(texts.get("Inter (Schrift)")).toContain("SIL OPEN FONT LICENSE");
  expect(texts.get("JetBrains Mono (Schrift)")).toContain("SIL OPEN FONT LICENSE");
  expect(texts.get("ZXing-C++ (in zxing-wasm enthalten)")).toContain("Apache License");
  expect(texts.get("AutopilotQR (Vorlage der Gerätezuordnung)")).toContain("Simon Eriksen");
});
