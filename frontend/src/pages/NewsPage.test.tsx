import { existsSync, readFileSync, statSync } from "node:fs";
import { cleanup, render, screen } from "@testing-library/react";
import { fireEvent, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CURRENT_VERSION, hasUnseenRelease, RELEASES } from "../release-notes";
import { HIGHLIGHTS, WHATS_NEW } from "../whats-new";
import { NewsPage } from "./NewsPage";

afterEach(() => {
  cleanup();
  window.localStorage.clear();
});

describe("Neuigkeiten", () => {
  it("zeigt die Versionen mit Datum und Einträgen", () => {
    render(<NewsPage />);
    expect(screen.getByRole("heading", { level: 1, name: "Neuigkeiten" })).toBeVisible();
    expect(screen.getByRole("heading", { level: 2, name: "Version 0.1.0" })).toBeVisible();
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

  it("zeigt Vorher und Nachher und öffnet ein Bild groß", () => {
    render(<NewsPage />);
    const [before] = screen.getAllByRole("button", { name: /^Vorher: .*\(groß anzeigen\)$/ });
    expect(screen.getAllByRole("button", { name: /^Nachher: / }).length).toBeGreaterThan(0);
    fireEvent.click(before!);
    const dialog = screen.getByRole("dialog");
    expect(within(dialog).getByRole("img")).toHaveAttribute("alt");
    fireEvent.click(within(dialog).getByRole("button", { name: "Schließen" }));
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("zeigt Highlights im Abschnitt ihrer Version, oben nur beim neuesten Release", () => {
    render(<NewsPage highlights roles={["Software.Reader", "Bestand.Reader"]} />);
    const old = screen.getByRole("region", { name: "Version 0.244.0" });
    expect(
      within(old).getByRole("button", { name: "Highlights von Version 0.244.0 ansehen" }),
    ).toBeVisible();
    // Versionen ohne Folien haben keinen Knopf
    const plain = screen.getByRole("region", { name: "Version 0.1.0" });
    expect(within(plain).queryByRole("button")).toBeNull();
    const newest = RELEASES[0]?.version === WHATS_NEW.version;
    expect(Boolean(screen.queryByText(`Großes Release · Version ${WHATS_NEW.version}`))).toBe(
      newest,
    );
    fireEvent.click(
      within(old).getByRole("button", { name: "Highlights von Version 0.244.0 ansehen" }),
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

  it("zeigt ohne eingeschaltete Release Notes keinen Knopf", () => {
    render(<NewsPage roles={["Software.Reader"]} />);
    expect(screen.queryByRole("button", { name: /Highlights/ })).toBeNull();
  });
});
