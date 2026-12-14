import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { LenovoSettings } from "./LenovoSettings";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

function stubFetch(routes: Record<string, unknown>) {
  const calls: { url: string; method: string; body: unknown }[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      const method = init?.method ?? "GET";
      const body = typeof init?.body === "string" ? JSON.parse(init.body) : undefined;
      calls.push({ url, method, body });
      const value = routes[`${method} ${url}`];
      return value === undefined
        ? new Response(JSON.stringify({ detail: "Nicht gefunden" }), { status: 404 })
        : new Response(JSON.stringify(value), { status: 200 });
    }),
  );
  return calls;
}

const stats = {
  devices: 3,
  checked: 3,
  ok: 2,
  not_found: 1,
  ambiguous: 0,
  errors: 0,
  last_checked_at: "2026-12-13T03:12:00Z",
  models_with_mtm: 2,
  models_in_psref: 1,
};

describe("Verwaltung › Lenovo", () => {
  it("speichert die Client-ID, zeigt sie nie und prüft die Verbindung", async () => {
    const stored = {
      enabled: false,
      client_id_set: false,
      secret_storage_available: true,
      stats,
    };
    const calls = stubFetch({
      "GET /api/admin/settings/lenovo": stored,
      "PUT /api/admin/settings/lenovo": { ...stored, enabled: true, client_id_set: true },
      "POST /api/admin/settings/lenovo/test": { serial_checked: true, status: "ok" },
    });
    render(<LenovoSettings />);
    const field = await screen.findByLabelText("Client-ID");
    expect(field).toHaveAttribute("type", "password");
    expect(screen.getByText("2, davon 1 in PSREF gefunden")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Verbindung prüfen" })).toBeDisabled();
    fireEvent.change(field, { target: { value: "id-aus-der-mail" } });
    fireEvent.click(screen.getByLabelText("Abruf der Garantie einschalten"));
    fireEvent.click(screen.getByRole("button", { name: "Lenovo speichern" }));
    expect(await screen.findByText("Die Anbindung an Lenovo ist gespeichert.")).toBeTruthy();
    expect(calls.find((call) => call.method === "PUT")?.body).toEqual({
      enabled: true,
      client_id: "id-aus-der-mail",
    });
    // Nach dem Speichern ist das Feld leer; die Client-ID steht nirgends.
    expect(screen.getByLabelText("Neue Client-ID")).toHaveValue("");
    expect(screen.queryByDisplayValue("id-aus-der-mail")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Verbindung prüfen" }));
    expect(await screen.findByText(/Lenovo hat die Garantie eines Geräts/)).toBeTruthy();
  });
});
