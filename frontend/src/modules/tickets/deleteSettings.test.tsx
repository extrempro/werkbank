import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { TicketSettingsPage } from "./TicketSettingsPage";
import { CategoriesSection, SolutionTypesSection } from "./TicketWorkSettings";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });

interface Call {
  url: string;
  method: string;
}

/** fetch mit festen Antworten je Methode und Pfad (ohne Query); merkt sich die Aufrufe. */
function stub(answers: Record<string, unknown>, calls: Call[]) {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: string, init?: RequestInit) => {
      const method = init?.method ?? "GET";
      calls.push({ url: input, method });
      const key = `${method} ${input.split("?")[0]}`;
      if (key in answers) {
        return json(answers[key]);
      }
      return json({ detail: `unerwartet: ${key}` }, 500);
    }),
  );
}

const category = (id: number, name: string, tickets: number, active = true) => ({
  id,
  name,
  active,
  default_priority: "normal",
  tickets,
});

describe("Kategorien und Lösungsarten löschen", () => {
  it("löscht eine ungenutzte Kategorie ohne Ersatz", async () => {
    const calls: Call[] = [];
    const base = "/api/tickets/settings/areas/1/categories";
    stub(
      {
        [`GET ${base}`]: [category(1, "Drucker", 0), category(2, "Netz", 4)],
        [`DELETE ${base}/1`]: [category(2, "Netz", 4)],
      },
      calls,
    );
    const onMessage = vi.fn();
    render(<CategoriesSection areaId={1} onMessage={onMessage} />);
    fireEvent.click(await screen.findByRole("button", { name: "Kategorie Drucker löschen" }));
    const dialog = await screen.findByRole("alertdialog");
    expect(dialog.textContent).toContain("Kein Ticket hat die Kategorie.");
    expect(within(dialog).queryByRole("combobox")).toBeNull();
    fireEvent.click(within(dialog).getByRole("button", { name: "Löschen" }));
    await waitFor(() => expect(screen.queryByText("Drucker")).toBeNull());
    const del = calls.find((c) => c.method === "DELETE");
    expect(del?.url).toBe(`${base}/1`);
    expect(onMessage).toHaveBeenCalledWith({
      kind: "status",
      text: "Kategorie „Drucker“ wurde gelöscht.",
    });
  });

  it("fragt bei genutzter Kategorie nach dem Ersatz und schickt ihn mit", async () => {
    const calls: Call[] = [];
    const base = "/api/tickets/settings/areas/1/categories";
    stub(
      {
        [`GET ${base}`]: [
          category(1, "Drucker", 0),
          category(2, "Netz", 4),
          category(3, "Alt", 0, false),
        ],
        [`DELETE ${base}/2`]: [category(1, "Drucker", 4), category(3, "Alt", 0, false)],
      },
      calls,
    );
    render(<CategoriesSection areaId={1} onMessage={vi.fn()} />);
    fireEvent.click(await screen.findByRole("button", { name: "Kategorie Netz löschen" }));
    const dialog = await screen.findByRole("alertdialog");
    expect(dialog.textContent).toContain("4 Tickets haben die Kategorie.");
    const select = within(dialog).getByRole("combobox", {
      name: "Neue Kategorie für diese Tickets",
    });
    // Aktive zuerst, abgeschaltete gekennzeichnet
    expect(
      within(select)
        .getAllByRole("option")
        .map((o) => o.textContent),
    ).toEqual(["Drucker", "Alt (abgeschaltet)"]);
    fireEvent.change(select, { target: { value: "3" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Löschen" }));
    await waitFor(() => expect(calls.some((c) => c.method === "DELETE")).toBe(true));
    expect(calls.find((c) => c.method === "DELETE")?.url).toBe(`${base}/2?replacement=3`);
  });

  it("bietet ohne andere Lösungsart keinen Ersatz an, sondern erklärt es", async () => {
    const calls: Call[] = [];
    stub(
      {
        "GET /api/tickets/settings/areas/1/solution-types": [
          { id: 5, name: "Behoben", active: true, tickets: 2 },
        ],
      },
      calls,
    );
    const onMessage = vi.fn();
    render(<SolutionTypesSection areaId={1} onMessage={onMessage} />);
    fireEvent.click(await screen.findByRole("button", { name: "Lösungsart Behoben löschen" }));
    expect(screen.queryByRole("alertdialog")).toBeNull();
    expect(onMessage).toHaveBeenCalledWith(
      expect.objectContaining({ kind: "alert", text: expect.stringContaining("2 Tickets") }),
    );
    expect(calls.some((c) => c.method === "DELETE")).toBe(false);
  });
});

describe("Bereich löschen", () => {
  const area = (id: number, name: string, tickets: number) => ({
    id,
    name,
    mailbox: "",
    assignment: "first",
    active: true,
    manage: true,
    color: "blau",
    grants: [],
    tickets,
  });

  it("nur ohne Tickets und erst nach Eintippen des Namens", async () => {
    const calls: Call[] = [];
    stub(
      {
        "GET /api/tickets/settings": {
          manager: true,
          areas: [area(1, "IT", 12), area(2, "Test Bereich", 0)],
        },
        "DELETE /api/tickets/settings/areas/2": { id: 2 },
      },
      calls,
    );
    render(<TicketSettingsPage tab="bereiche" />);
    const buttons = await screen.findAllByRole("button", { name: "Bereich löschen" });
    // Nur der Bereich ohne Tickets bietet Löschen an
    expect(buttons).toHaveLength(1);
    expect(screen.getByText(/hat 12 Tickets und lässt sich nur abschalten/)).toBeTruthy();
    fireEvent.click(buttons[0]!);
    const dialog = await screen.findByRole("alertdialog");
    const confirm = within(dialog).getByRole("button", { name: "Bereich löschen" });
    expect((confirm as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(within(dialog).getByRole("textbox"), { target: { value: "Test Bereich" } });
    expect((confirm as HTMLButtonElement).disabled).toBe(false);
    fireEvent.click(confirm);
    await waitFor(() =>
      expect(screen.queryByRole("button", { name: "Bereich löschen" })).toBeNull(),
    );
    expect(calls.find((c) => c.method === "DELETE")?.url).toBe(
      "/api/tickets/settings/areas/2?name=Test%20Bereich",
    );
  });
});
