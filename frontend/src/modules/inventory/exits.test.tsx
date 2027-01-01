import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ExitsPage } from "./ExitsPage";
import type { Exit, ExitSummary } from "./exitsApi";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  window.history.replaceState(null, "", "/");
});

const summary: ExitSummary = {
  id: 5,
  person_oid: "aaaaaaaa-2222-3333-4444-555555555555",
  person_name: "Pia Beispiel",
  person_upn: "pia@example.com",
  reason: "deaktiviert",
  since: "2026-12-01T08:00:00Z",
  state: "offen",
  note: "",
  parts: [
    { kind: "stelle", done: false },
    { kind: "geraete", done: true },
    { kind: "software", done: false },
  ],
  mine: true,
  closed_at: null,
};
const closed: ExitSummary = {
  ...summary,
  id: 6,
  person_name: "Nils Nachbar",
  person_upn: "nils@example.com",
  state: "kein_austritt",
  note: "kommt zurück",
  mine: false,
};
const part = { visible: true, can_edit: true, done: false, done_at: null, done_by: "" };
const exit: Exit = {
  ...summary,
  details: [
    { ...part, kind: "stelle" },
    {
      ...part,
      kind: "geraete",
      done: true,
      done_at: "2026-12-02T08:00:00Z",
      done_by: "Alex Beispiel",
    },
    { ...part, kind: "software", visible: false, can_edit: false },
  ],
  closed_by: "",
  can_decide: true,
  positions: [
    {
      id: 4,
      number: "ST-004",
      name: "Einkauf",
      department: "Technik",
      department_ref: { id: 1, name: "Technik", color: "rot", short: "TE" },
      license_id: null,
      kept: false,
    },
  ],
  returns: [],
  packages: [],
  quotas: [],
  software: [],
};

function stub(detail: Exit, rows: ExitSummary[] = [summary, closed]) {
  const calls: { url: string; body: unknown }[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn((url: string, init?: RequestInit) => {
      if (init?.method === "POST") {
        calls.push({ url, body: init.body ? JSON.parse(init.body as string) : null });
      }
      const list = url === "/api/inventory/exits";
      return Promise.resolve(
        new Response(JSON.stringify(list ? { exits: rows } : detail), {
          status: 200,
          headers: { "content-type": "application/json" },
        }),
      );
    }),
  );
  return calls;
}

function openSheet(roles = ["Bestand.Editor"]) {
  window.history.replaceState(null, "", "/bestand/austritte?auswahl=5");
  render(<ExitsPage roles={roles} />);
  return screen.findByRole("heading", { name: "Stelle" });
}

async function confirm(action: string) {
  const dialog = await screen.findByRole("alertdialog");
  fireEvent.click(within(dialog).getByRole("button", { name: action }));
}

describe("Austritte: Liste", () => {
  it("zeigt nur offene Austritte mit den Teilen, die noch fehlen", async () => {
    stub(exit);
    render(<ExitsPage roles={["Bestand.Editor"]} />);
    const row = (await screen.findByRole("button", { name: "Pia Beispiel" })).closest("tr")!;
    expect(within(row).getByText("Stelle")).toBeTruthy();
    expect(within(row).getByText("Software")).toBeTruthy();
    expect(within(row).queryByText("Geräte")).toBeNull();
    expect(screen.queryByRole("button", { name: "Nils Nachbar" })).toBeNull();
  });

  it("sagt, wenn es keinen Austritt gibt", async () => {
    stub(exit, []);
    render(<ExitsPage roles={["Bestand.Reader"]} />);
    expect(await screen.findByText("Bisher gibt es keinen Austritt.")).toBeTruthy();
  });
});

describe("Austritte: Blatt", () => {
  it("macht die Stelle nach Rückfrage frei", async () => {
    const calls = stub(exit);
    await openSheet();
    fireEvent.click(screen.getByRole("button", { name: "Stelle frei machen: ST-004 Einkauf" }));
    expect(calls).toEqual([]);
    await confirm("Frei machen");
    await vi.waitFor(() =>
      expect(calls).toEqual([
        { url: "/api/inventory/exits/5/position/free", body: { position_id: 4 } },
      ]),
    );
  });

  it("zeigt zu fremden Bereichen keine Einzelheiten und nennt, wer erledigt hat", async () => {
    stub(exit);
    await openSheet();
    expect(screen.getByText(/Einzelheiten sieht nur/)).toBeTruthy();
    expect(screen.getByText(/Erledigt von Alex Beispiel/)).toBeTruthy();
  });

  it("schließt als „Kein Austritt“ nur mit Grund", async () => {
    const calls = stub(exit);
    await openSheet();
    const button = screen.getByRole<HTMLButtonElement>("button", {
      name: "Als kein Austritt schließen",
      hidden: true,
    });
    expect(button.disabled).toBe(true);
    fireEvent.change(screen.getByLabelText("Grund"), { target: { value: " kommt zurück " } });
    expect(button.disabled).toBe(false);
    fireEvent.click(button);
    await confirm("Schließen");
    await vi.waitFor(() =>
      expect(calls).toEqual([
        { url: "/api/inventory/exits/5/none", body: { reason: "kommt zurück" } },
      ]),
    );
  });

  it("bietet Lesenden keine Knöpfe an", async () => {
    stub({
      ...exit,
      can_decide: false,
      details: exit.details.map((entry) => ({ ...entry, can_edit: false })),
    });
    await openSheet(["Bestand.Reader"]);
    expect(
      screen.queryByRole("button", { name: /frei machen|so lassen|kein Austritt/ }),
    ).toBeNull();
  });
});
