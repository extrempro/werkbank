import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { cleanup, render, screen } from "@testing-library/react";
import { fireEvent, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CURRENT_VERSION, hasUnseenRelease, RELEASES } from "../release-notes";
import { HIGHLIGHTS, WHATS_NEW } from "../whats-new";
import { initialCount, NEWS_STEP, NewsPage } from "./NewsPage";

afterEach(() => {
  cleanup();
  window.localStorage.clear();
  window.history.replaceState(null, "", "/");
});

/** Alle Versionen aufklappen (die Seite zeigt zuerst nur die neuesten). */
async function showAll() {
  fireEvent.click(await screen.findByRole("button", { name: "Alle anzeigen" }));
}

describe("Neuigkeiten", () => {
  it("zeigt zuerst die neuesten Versionen, dann auf Wunsch weitere", async () => {
    render(<NewsPage />);
    expect(screen.getByRole("heading", { level: 1, name: "Neuigkeiten" })).toBeVisible();
    await screen.findByRole("heading", { level: 2, name: `Version ${CURRENT_VERSION}` });
    expect(screen.getAllByRole("heading", { level: 2, name: /^Version / })).toHaveLength(NEWS_STEP);
    expect(screen.getByText(`${NEWS_STEP} von ${RELEASES.length}`)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Weitere anzeigen" }));
    expect(screen.getAllByRole("heading", { level: 2, name: /^Version / })).toHaveLength(
      2 * NEWS_STEP,
    );
    await showAll();
    expect(screen.getByRole("heading", { level: 2, name: "Version 0.1.0" })).toBeVisible();
    expect(screen.queryByRole("button", { name: "Weitere anzeigen" })).toBeNull();
    expect(screen.getAllByText("14. November 2026").length).toBeGreaterThan(0);
    expect(screen.getAllByRole("heading", { level: 3, name: "Evergreen" }).length).toBeGreaterThan(
      0,
    );
  });

  it("merkt sich, dass die aktuelle Version gesehen wurde", () => {
    expect(hasUnseenRelease()).toBe(true);
    const onSeen = vi.fn();
    render(<NewsPage onSeen={onSeen} />);
    expect(hasUnseenRelease()).toBe(false);
    expect(onSeen).toHaveBeenCalled();
  });

  it("führt die Version aus package.json als neueste Version", () => {
    const pkg = JSON.parse(readFileSync("package.json", "utf-8")) as { version: string };
    expect(CURRENT_VERSION).toBe(pkg.version);
    expect(RELEASES[0]?.version).toBe(pkg.version);
  });

  it("hat je Version ein gültiges Datum und mindestens einen Eintrag", () => {
    for (const release of RELEASES) {
      expect(release.version).toMatch(/^\d+\.\d+\.\d+$/);
      expect(release.date).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(release.sections.flatMap((section) => section.entries).length).toBeGreaterThan(0);
    }
  });

  it("hat zu jedem Bild die Datei (WebP, höchstens 150 KB) und einen Alternativtext", () => {
    const images = RELEASES.flatMap((release) =>
      release.sections.flatMap((section) => section.images ?? []),
    );
    expect(images.length).toBeGreaterThan(0);
    for (const image of images) {
      const path = `src/assets/neuigkeiten/${image.file}`;
      expect(existsSync(path), path).toBe(true);
      expect(image.file).toMatch(/^\d+\.\d+\.\d+-[a-z0-9-]+\.webp$/);
      expect(statSync(path).size, path).toBeLessThanOrEqual(150 * 1024);
      expect(image.alt.trim().length, image.file).toBeGreaterThan(10);
    }
  });

  it("sucht in allen Versionen und markiert die Treffer", async () => {
    render(<NewsPage />);
    await screen.findByRole("heading", { level: 2, name: `Version ${CURRENT_VERSION}` });
    fireEvent.change(screen.getByLabelText("In den Neuigkeiten suchen"), {
      target: { value: "Evergreen" },
    });
    expect(screen.getByRole("heading", { level: 2, name: "Version 0.1.0" })).toBeVisible();
    expect(screen.getAllByText("Evergreen", { selector: "mark" }).length).toBeGreaterThan(0);
    expect(screen.queryByRole("button", { name: "Weitere anzeigen" })).toBeNull();
    fireEvent.change(screen.getByLabelText("In den Neuigkeiten suchen"), {
      target: { value: "gibt es nicht xyz" },
    });
    expect(screen.getByText("Keine Version passt zur Suche.")).toBeTruthy();
  });

  it("öffnet bis zur verlinkten und bis zur zuletzt gesehenen Version", () => {
    const versions = RELEASES.map((release) => release.version);
    expect(initialCount(RELEASES, "", null)).toBe(NEWS_STEP);
    expect(initialCount(RELEASES, `#version-${versions[30]}`, null)).toBe(31);
    expect(initialCount(RELEASES, "#version-9.9.9", null)).toBe(NEWS_STEP);
    // Zuletzt gesehen war Version 25: alles Neuere ist offen
    expect(initialCount(RELEASES, "", versions[25] ?? null)).toBe(25);
    expect(initialCount(RELEASES, "", versions[3] ?? null)).toBe(NEWS_STEP);
  });

  it("springt bei einem Link auf eine ältere Version dorthin", async () => {
    window.history.replaceState(null, "", "/neuigkeiten#version-0.1.0");
    render(<NewsPage />);
    expect(await screen.findByRole("heading", { level: 2, name: "Version 0.1.0" })).toBeVisible();
  });

  it("lädt die Texte nur auf dieser Seite (nicht auf jeder Seite)", () => {
    const files: string[] = [];
    const walk = (dir: string) => {
      for (const name of readdirSync(dir, { withFileTypes: true })) {
        const path = join(dir, name.name);
        if (name.isDirectory()) walk(path);
        else if (/\.(ts|tsx)$/.test(name.name) && !/\.test\./.test(name.name)) files.push(path);
      }
    };
    walk("src");
    const direct = files.filter((file) =>
      /^import (?!type )[^;]*from "[./]*release-notes";/m.test(readFileSync(file, "utf-8")),
    );
    expect(direct).toEqual([]);
  });

  it("hat für jede Version mit Highlights das Datum aus den Neuigkeiten", () => {
    for (const entry of HIGHLIGHTS) {
      const release = RELEASES.find((item) => item.version === entry.version);
      if (release) {
        expect(entry.date, entry.version).toBe(release.date);
      }
    }
  });

  it("zeigt Vorher und Nachher und öffnet ein Bild groß", async () => {
    render(<NewsPage />);
    await showAll();
    const [before] = screen.getAllByRole("button", { name: /^Vorher: .*\(groß anzeigen\)$/ });
    expect(screen.getAllByRole("button", { name: /^Nachher: / }).length).toBeGreaterThan(0);
    fireEvent.click(before!);
    const dialog = screen.getByRole("dialog");
    expect(within(dialog).getByRole("img")).toHaveAttribute("alt");
    fireEvent.click(within(dialog).getByRole("button", { name: "Schließen" }));
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("zeigt Highlights im Abschnitt ihrer Version, oben nur beim neuesten Release", async () => {
    render(
      <NewsPage
        highlights
        roles={[
          "Software.Reader",
          "Bestand.Reader",
          "Budget.Reader",
          "Netz.Reader",
          "Racks.Reader",
        ]}
      />,
    );
    await showAll();
    const old = screen.getByRole("region", { name: "Version 0.244.0" });
    expect(
      within(old).getByRole("button", { name: "Highlights ansehen: Version 0.244.0" }),
    ).toBeVisible();
    // Versionen ohne Folien haben keinen Knopf
    const plain = screen.getByRole("region", { name: "Version 0.1.0" });
    expect(within(plain).queryByRole("button")).toBeNull();
    const newest = RELEASES[0]?.version === WHATS_NEW.version;
    expect(Boolean(screen.queryByText(`Großes Release · Version ${WHATS_NEW.version}`))).toBe(
      newest,
    );
    fireEvent.click(
      within(old).getByRole("button", { name: "Highlights ansehen: Version 0.244.0" }),
    );
    expect(screen.getByRole("dialog", { name: "Was ist neu in der Werkbank?" })).toBeVisible();
  });

  it("hat Highlights nur für Versionen, die es gibt, neueste zuerst", () => {
    expect(HIGHLIGHTS[0]).toBe(WHATS_NEW);
    const versions = RELEASES.map((release) => release.version);
    for (const entry of HIGHLIGHTS.slice(1)) {
      expect(versions).toContain(entry.version);
    }
  });

  it("zeigt ohne eingeschaltete Release Notes keinen Knopf", async () => {
    render(<NewsPage roles={["Software.Reader"]} />);
    await showAll();
    expect(screen.queryByRole("button", { name: /Highlights/ })).toBeNull();
  });
});
