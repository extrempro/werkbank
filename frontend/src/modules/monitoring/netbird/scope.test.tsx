import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { NbAreaPicker } from "./NetbirdArea";
import { NetbirdScopePage } from "./NetbirdScopePage";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  window.history.replaceState(null, "", "/");
});

const AREAS = "/api/monitoring/netbird/areas";
const me = {
  legacy: false,
  admin: false,
  others: false,
  areas: [
    { id: 1, name: "IT", role: "bestaetigen", own: true },
    { id: 2, name: "Labor", role: "lesen", own: true },
  ],
};
const scope = {
  id: 1,
  name: "IT",
  all_groups: false,
  groups: [{ id: "g-it", name: "grp-it" }],
  prefixes: [],
  prefix_groups: [],
  policy_prefixes: [],
  prefix_policies: [],
  catalog: [
    { id: "g-it", name: "grp-it", peers: 3, taken: false },
    { id: "g-router", name: "grp-router", peers: 1, taken: false },
    { id: "g-vertrieb", name: "grp-vertrieb", peers: 2, taken: true },
  ],
  policies: [{ id: "p1", name: "pol-it" }],
  taken_policies: [],
};

function stub(put: (body: unknown) => Response) {
  const calls: { method: string; url: string; body?: unknown }[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      const method = init?.method ?? "GET";
      const body = init?.body ? JSON.parse(String(init.body)) : undefined;
      calls.push({ method, url, body });
      if (url === `${AREAS}/me`) return new Response(JSON.stringify(me));
      if (url === `${AREAS}/1/scope` && method === "GET")
        return new Response(JSON.stringify(scope));
      if (url === `${AREAS}/1/scope` && method === "PUT") return put(body);
      return new Response(JSON.stringify({ detail: "unerwartet" }), { status: 500 });
    }),
  );
  return calls;
}

describe("Bereich pflegen (Bestätigen)", () => {
  it("bietet nur freie Gruppen an und speichert nach Bestätigung", async () => {
    const calls = stub(
      (body) =>
        new Response(
          JSON.stringify({ ...scope, ...(body as object), groups: (body as typeof scope).groups }),
        ),
    );
    render(<NetbirdScopePage />);
    expect(await screen.findByRole("heading", { level: 2, name: "IT" })).toBeTruthy();
    const combo = screen.getByRole("combobox", { name: "Gruppe hinzufügen" });
    fireEvent.focus(combo);
    fireEvent.change(combo, { target: { value: "grp" } });
    const options = await screen.findAllByRole("option");
    // Vergebene Gruppe fehlt, schon gewählte auch
    expect(options.map((o) => o.textContent)).toEqual([expect.stringContaining("grp-router")]);
    expect(screen.getByText(/1 Gruppe gehört schon zu einem/)).toBeTruthy();
    fireEvent.click(options[0]!);
    fireEvent.click(screen.getByRole("button", { name: "Speichern" }));
    const dialog = await screen.findByRole("alertdialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "Speichern" }));
    await waitFor(() => expect(calls.some((c) => c.method === "PUT")).toBe(true));
    expect(calls.find((c) => c.method === "PUT")?.body).toEqual({
      groups: [
        { id: "g-it", name: "grp-it" },
        { id: "g-router", name: "grp-router" },
      ],
      prefixes: [],
      policy_prefixes: [],
    });
    expect(await screen.findByText("Der Bereich „IT“ wurde gespeichert.")).toBeTruthy();
  });

  it("zeigt den Grund, wenn der Server eine Überschneidung ablehnt", async () => {
    stub(
      () =>
        new Response(
          JSON.stringify({
            detail: "Präfix „grp-“ trifft Gruppen anderer Bereiche: grp-vertrieb.",
          }),
          { status: 422 },
        ),
    );
    render(<NetbirdScopePage />);
    await screen.findByRole("heading", { level: 2, name: "IT" });
    fireEvent.change(screen.getByLabelText(/^Präfix hinzufügen/), { target: { value: "grp-" } });
    fireEvent.click(screen.getByRole("button", { name: "Hinzufügen – Präfix für Gruppen" }));
    fireEvent.click(screen.getByRole("button", { name: "Speichern" }));
    fireEvent.click(
      within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Speichern" }),
    );
    expect(await screen.findByText(/trifft Gruppen anderer Bereiche/)).toBeTruthy();
  });

  it("verlinkt die Pflege aus der Bereichsauswahl nur für Bestätigende", () => {
    const setArea = vi.fn();
    const { rerender } = render(<NbAreaPicker choice={{ me, area: "", setArea }} />);
    expect(screen.getByRole("link", { name: "Bereich „IT“ pflegen" }).getAttribute("href")).toBe(
      "/monitoring/netbird/bereich-pflegen?bereich=1",
    );
    rerender(<NbAreaPicker choice={{ me: { ...me, admin: true }, area: "", setArea }} />);
    expect(screen.queryByRole("link", { name: /pflegen/ })).toBeNull();
  });
});
