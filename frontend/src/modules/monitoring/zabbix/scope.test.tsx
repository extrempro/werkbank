import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AreaScopeLink } from "../AreaPicker";
import { ZabbixScopePage } from "./ZabbixScopePage";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  window.history.replaceState(null, "", "/");
});

const AREAS = "/api/monitoring/zabbix/areas";
const me = {
  legacy: false,
  admin: false,
  others: false,
  areas: [
    { id: 4, name: "Haustechnik", role: "lesen", own: true, maintain: true },
    { id: 5, name: "Labor", role: "lesen", own: true, maintain: false },
  ],
};
const scope = {
  id: 4,
  name: "Haustechnik",
  all_groups: false,
  groups: [{ id: "22", name: "Gebäudetechnik" }],
  prefixes: [],
  prefix_groups: [],
  catalog: [
    { id: "11", name: "Server", hosts: 2, taken: true },
    { id: "22", name: "Gebäudetechnik", hosts: 2, taken: false },
    { id: "33", name: "Gebäude-Klima", hosts: 1, taken: false },
  ],
};

describe("Zabbix: Bereich pflegen", () => {
  it("bietet freie Hostgruppen an und schickt keine Policy-Präfixe", async () => {
    const calls: { method: string; body?: unknown }[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string, init?: RequestInit) => {
        const method = init?.method ?? "GET";
        const body = init?.body ? JSON.parse(String(init.body)) : undefined;
        calls.push({ method, body });
        if (url === `${AREAS}/me`) return new Response(JSON.stringify(me));
        if (url === `${AREAS}/4/scope` && method === "GET")
          return new Response(JSON.stringify(scope));
        if (url === `${AREAS}/4/scope` && method === "PUT")
          return new Response(JSON.stringify({ ...scope, ...body }));
        return new Response("{}", { status: 500 });
      }),
    );
    render(<ZabbixScopePage />);
    expect(await screen.findByRole("heading", { level: 2, name: "Haustechnik" })).toBeTruthy();
    // Nur ein Bereich zum Pflegen: keine Auswahl; keine Policies
    expect(screen.queryByLabelText("Bereich")).toBeNull();
    expect(screen.queryByText("Policies")).toBeNull();
    const combo = screen.getByRole("combobox", { name: "Hostgruppe hinzufügen" });
    fireEvent.focus(combo);
    fireEvent.change(combo, { target: { value: "e" } });
    const options = await screen.findAllByRole("option");
    expect(options.map((o) => o.textContent)).toEqual([expect.stringContaining("Gebäude-Klima")]);
    expect(options[0]!.textContent).toContain("1 Host");
    fireEvent.click(options[0]!);
    fireEvent.click(screen.getByRole("button", { name: "Speichern" }));
    const dialog = await screen.findByRole("alertdialog");
    expect(dialog.textContent).toContain("Hosts, Warnungen und Berichte");
    fireEvent.click(within(dialog).getByRole("button", { name: "Speichern" }));
    await waitFor(() => expect(calls.some((c) => c.method === "PUT")).toBe(true));
    expect(calls.find((c) => c.method === "PUT")?.body).toEqual({
      groups: [
        { id: "22", name: "Gebäudetechnik" },
        { id: "33", name: "Gebäude-Klima" },
      ],
      prefixes: [],
    });
  });

  it("Link nur für Bereiche mit „Pflegen“ und ohne die Stufe „Verwalten“", () => {
    const can = (entry: { maintain?: boolean }) => entry.maintain === true;
    const props = { area: "5", to: "/monitoring/zabbix/bereich-pflegen", can, what: "x" };
    const { rerender } = render(<AreaScopeLink me={me} {...props} />);
    // Gewählt ist Labor (ohne Pflegen): Link zum gepflegten Bereich
    expect(
      screen.getByRole("link", { name: "Bereich „Haustechnik“ pflegen" }).getAttribute("href"),
    ).toBe("/monitoring/zabbix/bereich-pflegen?bereich=4");
    rerender(<AreaScopeLink me={{ ...me, admin: true }} {...props} />);
    expect(screen.queryByRole("link")).toBeNull();
  });
});
