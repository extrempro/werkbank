import { act, cleanup, render, screen } from "@testing-library/react";
import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { LATE_MS, Loading } from "./Loading";

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("Loading", () => {
  it("meldet das Laden, das Bild ist nur Schmuck", () => {
    const { container } = render(<Loading />);
    expect(screen.getByRole("status")).toHaveTextContent(/^Wird geladen …$/);
    expect(container.querySelector("svg")).toHaveAttribute("aria-hidden", "true");
  });

  it("sagt auf ganzen Seiten erst nach der Wartezeit, dass es länger dauert", () => {
    vi.useFakeTimers();
    render(<Loading page text="Geräte werden geladen …" />);
    expect(screen.getByRole("status")).toHaveTextContent(/^Geräte werden geladen …$/);
    act(() => vi.advanceTimersByTime(LATE_MS));
    expect(screen.getByRole("status")).toHaveTextContent("Das dauert länger als sonst");
  });

  it("lässt den Zusatz in der kleinen Fassung weg", () => {
    vi.useFakeTimers();
    render(<Loading />);
    act(() => vi.advanceTimersByTime(LATE_MS));
    expect(screen.queryByText(/länger als sonst/)).toBeNull();
  });

  it("meldet sich nicht doppelt, wenn das Laden schon gemeldet wird", () => {
    render(<Loading silent />);
    expect(screen.queryByRole("status")).toBeNull();
    expect(screen.getByText("Wird geladen …")).toBeInTheDocument();
  });
});

/** Alle Oberflächen außer Tests, relativ zu src */
function sources(folder: string): string[] {
  return readdirSync(folder, { withFileTypes: true }).flatMap((entry) => {
    const path = join(folder, entry.name);
    if (entry.isDirectory()) {
      return sources(path);
    }
    return /\.tsx$/.test(entry.name) && !/\.test\.tsx$/.test(entry.name) ? [path] : [];
  });
}

/** Ein Absatz oder Kasten, der nur sagt, dass etwas lädt, statt `<Loading />` */
const OWN_LOADING =
  /<(?:p|div|li|section)\b[^>]*>\s*(?:\{[^{}<>]*")?[^<>{}"]*\b(?:geladen|gelesen|berechnet|gesucht|vorbereitet) ?…"?\}?\s*</g;

describe("Ladeanzeige überall gleich", () => {
  it("erkennt handgeschriebene Ladetexte", () => {
    expect('<p role="status">Wird geladen …</p>').toMatch(new RegExp(OWN_LOADING.source));
    expect('<p>{busy && "Bild wird geladen …"}</p>').toMatch(new RegExp(OWN_LOADING.source));
    expect("<button>Wird geladen …</button>").not.toMatch(new RegExp(OWN_LOADING.source));
  });

  it("kommt nur aus components/Loading.tsx", () => {
    const root = join(process.cwd(), "src");
    const found = sources(root).flatMap((path) =>
      [...readFileSync(path, "utf8").matchAll(OWN_LOADING)].map(
        (match) => `${relative(root, path)}: ${match[0].replace(/\s+/g, " ")}`,
      ),
    );
    expect(found).toEqual([]);
  });
});
