import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import type { Plugin } from "vite";

/** Unter dieser Adresse liefert die Werkbank die Lizenztexte aus (Link auf der Seite „Konto“). */
export const LICENSE_FILE = "lizenzen.txt";

/** LICENSE, license.txt, COPYING, NOTICE, THIRD_PARTY_LICENSES.md, LICENSE-MPL …, aber kein Skript */
const LICENSE_NAME =
  /^(licen[cs]es?|copying|notices?|third[-_]party[-_](licen[cs]es|notices))([-_.].*)?$/i;
const NO_TEXT = /\.(c|m)?(j|t)s$/i;

/** Ein mitgelieferter Baustein mit allem, was dazu mitgegeben werden muss */
export interface Notice {
  name: string;
  license: string;
  source: string;
  text: string;
}

interface Manifest {
  license?: string;
  homepage?: string;
  repository?: string | { url?: string };
}

/** Was kein Paket ist oder dessen Paket den Text nicht enthält; Pfade ab `frontend/` */
const MANUAL: (Omit<Notice, "text"> & { file: string })[] = [
  {
    name: "Inter (Schrift)",
    license: "OFL-1.1",
    source: "https://github.com/rsms/inter",
    file: "src/fonts/Inter-LICENSE.txt",
  },
  {
    name: "JetBrains Mono (Schrift)",
    license: "OFL-1.1",
    source: "https://github.com/JetBrains/JetBrainsMono",
    file: "src/fonts/JetBrainsMono-OFL.txt",
  },
  {
    name: "ZXing-C++ (in zxing-wasm enthalten)",
    license: "Apache-2.0",
    source: "https://github.com/zxing-cpp/zxing-cpp",
    file: "licenses/texte/zxing-cpp.txt",
  },
  {
    name: "AutopilotQR (Vorlage der Gerätezuordnung)",
    license: "MIT",
    source: "https://github.com/Simsen/AutopilotQR",
    file: "licenses/texte/autopilotqr.txt",
  },
];

/** Ordner des Pakets, aus dem ein Modul stammt; `null` bei eigenem Code */
export function packageDir(moduleId: string): string | null {
  const path = moduleId.replace(/^\0/, "").split("?")[0]?.replaceAll("\\", "/") ?? "";
  // Der letzte Treffer zählt: Pakete können eigene node_modules haben
  return /^(.*\/node_modules\/(?:@[^/]+\/)?[^/]+)\//.exec(path)?.[1] ?? null;
}

function packageName(dir: string): string {
  return dir.slice(dir.lastIndexOf("/node_modules/") + "/node_modules/".length);
}

export function licenseTexts(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true })
    .filter((entry) => entry.isFile() && LICENSE_NAME.test(entry.name))
    .filter((entry) => !NO_TEXT.test(entry.name))
    .map((entry) => entry.name)
    .sort()
    .map((name) => readFileSync(join(dir, name), "utf-8").replaceAll("\r\n", "\n").trim());
}

function sourceOf(manifest: Manifest): string {
  const { repository, homepage } = manifest;
  const url = typeof repository === "string" ? repository : repository?.url;
  if (!url) return homepage ?? "";
  const plain = url.replace(/^git\+/, "").replace(/^(git|ssh):\/\/(git@)?/, "https://");
  // Kurzform „name/projekt“ bzw. „github:name/projekt“ meint GitHub
  const short = /^(?:github:)?([\w.-]+\/[\w.-]+)$/.exec(plain)?.[1];
  return (short ? `https://github.com/${short}` : plain).replace(/\.git$/, "");
}

/** Text für ein Paket, das selbst keinen enthält (von Hand abgelegt) */
function fallbackFile(name: string): string {
  return `licenses/texte/${name.replaceAll("/", "__")}.txt`;
}

/**
 * Hinweis zu einem Paket. `extraDirs`: weitere Ordner mit Lizenztexten (enthaltener Fremdcode).
 * Fehlt der Text, bricht der Build ab, damit kein Baustein unbemerkt ohne ihn ausgeliefert wird.
 */
export function packageNotice(dir: string, extraDirs: string[] = []): Notice {
  const name = packageName(dir);
  const fallback = fallbackFile(name);
  const own = licenseTexts(dir);
  if (own.length === 0 && existsSync(resolve(fallback))) {
    own.push(readFileSync(resolve(fallback), "utf-8").trim());
  }
  if (own.length === 0) {
    throw new Error(
      `Kein Lizenztext im Paket „${name}“. Den Text aus dem Quellcode des Pakets unter ` +
        `frontend/${fallback} ablegen.`,
    );
  }
  const manifest = JSON.parse(readFileSync(join(dir, "package.json"), "utf-8")) as Manifest;
  return {
    name,
    license: manifest.license ?? "siehe Text",
    source: sourceOf(manifest),
    text: [...own, ...extraDirs.flatMap((extra) => licenseTexts(join(dir, extra)))].join("\n\n"),
  };
}

export function manualNotices(): Notice[] {
  return MANUAL.map(({ file, ...notice }) => ({
    ...notice,
    text: readFileSync(resolve(file), "utf-8").trim(),
  }));
}

const RULE = "=".repeat(80);

const INTRO = `Lizenzen

Die Werkbank enthält Bausteine anderer Entwickler. Hier stehen ihre Lizenzen und die Hinweise
auf die Urheber, dazu, wo es den Quellcode gibt. Pakete mit gleichem Text stehen zusammen.
Die Pakete, die nur auf dem Server laufen, bringen ihre Lizenztexte im Container-Image selbst mit
(Python: „*.dist-info/licenses“, System: „/usr/share/doc“).`;

/** Die ganze Datei; gleiche Texte nur einmal, darüber alle Bausteine, für die sie gelten */
export function renderNotices(notices: Notice[]): string {
  const groups = new Map<string, Set<string>>();
  for (const { name, license, source, text } of [...notices].sort((a, b) =>
    a.name.localeCompare(b.name, "en"),
  )) {
    const heads = groups.get(text) ?? new Set();
    // Zwei Versionen desselben Pakets mit gleichem Text ergeben eine Zeile
    heads.add([name, license, source].filter(Boolean).join(" · "));
    groups.set(text, heads);
  }
  const blocks = [...groups].map(([text, heads]) => `${[...heads].join("\n")}\n\n${text}`);
  return `${[INTRO, ...blocks].join(`\n\n${RULE}\n\n`)}\n`;
}

/**
 * Sammelt beim Bauen die Lizenztexte aller Pakete, die in der Oberfläche landen, in eine Datei.
 * Grundlage sind die gebündelten Module, nicht package.json: So sind auch mittelbare Pakete dabei
 * und reine Entwicklungswerkzeuge nicht.
 */
export function licenseNotices(extraDirs: Record<string, string[]>): Plugin {
  return {
    name: "werkbank-lizenzen",
    apply: "build",
    generateBundle(_options, bundle) {
      const dirs = new Set<string>();
      for (const file of Object.values(bundle)) {
        if (file.type !== "chunk") continue;
        for (const id of file.moduleIds) {
          const dir = packageDir(id);
          if (dir) dirs.add(dir);
        }
      }
      const packages = [...dirs].map((dir) => packageNotice(dir, extraDirs[packageName(dir)]));
      this.emitFile({
        type: "asset",
        fileName: LICENSE_FILE,
        source: renderNotices([...packages, ...manualNotices()]),
      });
    },
  };
}
