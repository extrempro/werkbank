import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { applyBranding, DEFAULT_BRANDING, setBranding } from "./branding";
import {
  applyColorTheme,
  COLOR_THEME_KEY,
  effectiveColorTheme,
  setPersonalColorTheme,
  watchColorTheme,
} from "./colorTheme";
import { ColorThemeChoice } from "./components/ColorThemeChoice";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  setBranding(DEFAULT_BRANDING);
  setPersonalColorTheme(null);
  window.localStorage.clear();
});

describe("Farbtheme", () => {
  it("nimmt das eigene Theme nur, wenn die Wahl erlaubt ist", () => {
    const allowed = { color_theme: "graphit", color_theme_choice: true };
    expect(effectiveColorTheme("petrol", allowed)).toBe("petrol");
    expect(effectiveColorTheme(null, allowed)).toBe("graphit");
    expect(effectiveColorTheme("petrol", { ...allowed, color_theme_choice: false })).toBe(
      "graphit",
    );
    expect(effectiveColorTheme(null, { color_theme: "unbekannt" })).toBe("werkbank");
  });

  it("setzt data-farben, merkt es und folgt dem Standard der Verwaltung", () => {
    applyColorTheme("kontrast");
    expect(document.documentElement.dataset.farben).toBe("kontrast");
    expect(window.localStorage.getItem(COLOR_THEME_KEY)).toBe("kontrast");
    applyColorTheme("werkbank");
    expect(document.documentElement.dataset.farben).toBeUndefined();
    const stop = watchColorTheme();
    setBranding({ ...DEFAULT_BRANDING, color_theme: "petrol" });
    expect(document.documentElement.dataset.farben).toBe("petrol");
    setPersonalColorTheme("aubergine");
    expect(document.documentElement.dataset.farben).toBe("aubergine");
    setBranding({ ...DEFAULT_BRANDING, color_theme: "petrol", color_theme_choice: false });
    expect(document.documentElement.dataset.farben).toBe("petrol");
    stop();
  });

  it("nimmt die eigene Akzentfarbe nur im Theme Werkbank", () => {
    applyColorTheme("werkbank");
    applyBranding({ ...DEFAULT_BRANDING, accent: "#0a7d5a" });
    expect(document.documentElement.style.getPropertyValue("--farbe-primaer")).not.toBe("");
    applyColorTheme("graphit");
    applyBranding({ ...DEFAULT_BRANDING, accent: "#0a7d5a" });
    expect(document.documentElement.style.getPropertyValue("--farbe-primaer")).toBe("");
    applyColorTheme("werkbank");
  });
});

describe("Auswahl im Konto", () => {
  it("speichert die Wahl, der Standard wird als leer gespeichert", async () => {
    const calls: unknown[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url: string, init?: RequestInit) => {
        calls.push(JSON.parse(String(init?.body)));
        return new Response(JSON.stringify({ color_theme: null }), { status: 200 });
      }),
    );
    const stop = watchColorTheme();
    render(<ColorThemeChoice />);
    expect(screen.getByRole("radio", { name: /Werkbank \(Standard\)/ })).toHaveProperty(
      "checked",
      true,
    );
    fireEvent.click(screen.getByRole("radio", { name: /Hoher Kontrast/ }));
    await screen.findByText("Farben: Hoher Kontrast. Gespeichert.");
    expect(document.documentElement.dataset.farben).toBe("kontrast");
    fireEvent.click(screen.getByRole("radio", { name: /Werkbank/ }));
    await waitFor(() =>
      expect(calls).toEqual([{ color_theme: "kontrast" }, { color_theme: null }]),
    );
    stop();
  });

  it("zeigt nur den Standard, wenn die Verwaltung die Wahl abgeschaltet hat", () => {
    setBranding({ ...DEFAULT_BRANDING, color_theme: "petrol", color_theme_choice: false });
    render(<ColorThemeChoice />);
    expect(screen.queryByRole("radio")).toBeNull();
    expect(screen.getByText(/Farben: Petrol/)).toBeTruthy();
  });
});
