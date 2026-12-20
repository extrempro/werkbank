import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { IconButton } from "./IconButton";

afterEach(cleanup);

describe("IconButton", () => {
  it("trägt die Beschriftung als Namen und Tooltip, das Symbol ist schmückend", () => {
    const onClick = vi.fn();
    render(<IconButton icon="schliessen" label="Detail schließen" onClick={onClick} />);
    const button = screen.getByRole("button", { name: "Detail schließen" });
    expect(button).toHaveAttribute("title", "Detail schließen");
    expect(button).toHaveAttribute("type", "button");
    expect(button).toHaveClass("button", "button-secondary", "icon-button");
    expect(button.querySelector("svg")).toHaveAttribute("aria-hidden", "true");
    expect(button.textContent).toBe("");
    fireEvent.click(button);
    expect(onClick).toHaveBeenCalledOnce();
  });

  it("nimmt einen eigenen Tooltip, Varianten und die kleine Größe", () => {
    render(
      <IconButton
        icon="loeschen"
        label="Löschen"
        title="Löschen (Entf)"
        variant="danger"
        small
        className="extra"
        disabled
      />,
    );
    const button = screen.getByRole("button", { name: "Löschen" });
    expect(button).toHaveAttribute("title", "Löschen (Entf)");
    expect(button).toHaveClass("button-danger", "icon-button-small", "extra");
    expect(button).toBeDisabled();
  });
});

// Keine Schriftzeichen als Symbol auf Knöpfen und Links (design.md, „Symbole auf Knöpfen“).
const SOURCES = import.meta.glob<string>("../**/*.tsx", {
  query: "?raw",
  import: "default",
  eager: true,
});
const ONLY_SYMBOL = /^(×|✕|✖|↑|↓|←|→|‹|›|▾|▸|▴|◂|\+|−|⋯)$/;
const SYMBOL_IN_TAG = />\s*(×|✕|✖|↑|↓|‹|›|▾|▸|\+|−)\s*</;
const LEADING = /^(‹|←|↑|↓|\+) [A-ZÄÖÜ{]/;
const TRAILING = /[a-zäöüß}] (›|→|↓)$/;
// Zeichen als Text in Anführungszeichen, z. B. die Sortierrichtung im Spaltenkopf
const QUOTED = /["'`]\s*(×|✕|▲|▼|▴|▾|↑|↓)\s*["'`]/;
// Zeichen als Inhalt, nicht als Knopf: Kreuzprodukt im SQL-Diagramm, Menüpfad im Fließtext
const ALLOWED = ["tools/sql-format/SqlTool.tsx", "tools/cert-decode/CertDecodeTool.tsx"];

describe("Symbole auf Knöpfen", () => {
  it("nutzt keine Schriftzeichen als Symbol", () => {
    const found: string[] = [];
    for (const [path, text] of Object.entries(SOURCES)) {
      if (path.includes(".test.") || ALLOWED.some((allowed) => path.endsWith(allowed))) continue;
      text.split("\n").forEach((line, index) => {
        const trimmed = line.trim();
        if (trimmed.startsWith("//") || trimmed.startsWith("*") || trimmed.startsWith("/*")) {
          return;
        }
        if (
          ONLY_SYMBOL.test(trimmed) ||
          SYMBOL_IN_TAG.test(line) ||
          LEADING.test(trimmed) ||
          TRAILING.test(trimmed) ||
          QUOTED.test(line)
        ) {
          found.push(`${path}:${index + 1}: ${trimmed}`);
        }
      });
    }
    expect(found).toEqual([]);
  });
});

// Aktionen sind nie Textlinks: `button-link` nur für Titel einer Listenzeile (`link-title`),
// sonst leiser Knopf, Nebenaktion oder Gefahr (design.md, „Buttons und Aktionen“).
// Geprüft werden feste Klassennamen (`className="…"`); zusammengesetzte Klassen sieht der Test nicht.
describe("Textlinks als Knopf", () => {
  it("nutzt button-link nur für Titel", () => {
    const found: string[] = [];
    for (const [path, text] of Object.entries(SOURCES)) {
      if (path.includes(".test.")) continue;
      text.split("\n").forEach((line, index) => {
        for (const match of line.matchAll(/className="([^"]*)"/g)) {
          const classes = (match[1] ?? "").split(/\s+/);
          if (classes.includes("button-link") && !classes.includes("link-title")) {
            found.push(`${path}:${index + 1}: ${line.trim()}`);
          }
        }
      });
    }
    expect(found).toEqual([]);
  });
});

// Eine Tabelle mit `visually-hidden` wird so hoch wie ihre Zeilen und verlängert die Seite;
// verstecken nur über einen Kasten darum (`<div className="visually-hidden"><table>`).
describe("Versteckte Tabellen", () => {
  it("versteckt Tabellen nur über einen Kasten", () => {
    const found = Object.entries(SOURCES)
      .filter(([path]) => !path.includes(".test."))
      .flatMap(([path, text]) =>
        text
          .split("\n")
          .map((line, index) => ({ line, index }))
          .filter(({ line }) => /<table[^>]*className="[^"]*\bvisually-hidden\b/.test(line))
          .map(({ line, index }) => `${path}:${index + 1}: ${line.trim()}`),
      );
    expect(found).toEqual([]);
  });
});
