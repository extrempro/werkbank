import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ProcessTickets, TicketLabels } from "./ProcessTickets";
import { TicketProcessesPanel } from "./TicketProcessesPanel";
import {
  newFromTicketPath,
  processPath,
  ticketFromAddress,
  type LinkedTicket,
} from "./ticketLinks";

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
      const key = Object.keys(routes)
        .filter(
          (route) => `${method} ${url}` === route || `${method} ${url}`.startsWith(`${route}?`),
        )
        .sort((left, right) => right.length - left.length)[0];
      return key
        ? new Response(JSON.stringify(routes[key]), { status: 200 })
        : new Response(JSON.stringify({ detail: "Nicht gefunden" }), { status: 404 });
    }),
  );
  return calls;
}

const TICKET: LinkedTicket = {
  number: 1234,
  label: "T-1234",
  subject: "Laptop fürs Homeoffice",
  status: "in_progress",
  status_label: "In Arbeit",
  open: true,
  readable: true,
  can_edit: true,
  expected_status: "in_progress",
  expected_assignee_oid: null,
  linked_by: "Ada Admin",
  linked_by_oid: "00000000-0000-0000-0000-0000000000a1",
  linked_at: "2026-12-07T08:00:00Z",
};

const HIDDEN: LinkedTicket = {
  ...TICKET,
  number: 1240,
  label: "T-1240",
  subject: null,
  status: null,
  status_label: null,
  readable: false,
  can_edit: false,
  expected_status: null,
};

describe("Tickets im IT-Bestand: Adressen", () => {
  it("baut Adressen zum Anlegen aus dem Ticket und liest sie wieder", () => {
    expect(processPath("verleih", 5)).toBe("/bestand/verleih/5");
    expect(newFromTicketPath("verleih", 12, "ina@example.com")).toBe(
      "/bestand/verleih/neu?ticket=12&melder=ina%40example.com",
    );
    // Ein Eintritt öffnet im Blatt; der Melder ist nicht die neue Person
    expect(processPath("eintritt", 5)).toBe("/bestand/eintritte?auswahl=5");
    expect(newFromTicketPath("eintritt", 12, "ina@example.com")).toBe(
      "/bestand/eintritte?neu=1&ticket=12",
    );
    // Rückgabe startet in der Liste
    expect(newFromTicketPath("rueckgabe", 12, "")).toBe("/bestand/rueckgaben?ticket=12");
    expect(ticketFromAddress("?ticket=12&melder=ina%40example.com")).toEqual({
      ticket: 12,
      mail: "ina@example.com",
    });
    expect(ticketFromAddress("?ticket=abc")).toEqual({ ticket: null, mail: "" });
  });

  it("zeigt in Listen das erste Ticket und die Zahl weiterer", () => {
    const { container, rerender } = render(<TicketLabels tickets={["T-1", "T-2", "T-3"]} />);
    expect(container).toHaveTextContent("Ticket T-1 + 2");
    rerender(<TicketLabels tickets={[]} />);
    expect(container).toBeEmptyDOMElement();
  });
});

describe("Abschnitt Tickets am Vorgang", () => {
  it("zeigt Tickets, ohne Zugriff nur die Nummer, und löst nach Bestätigung", async () => {
    const calls = stubFetch({
      "GET /api/inventory/verleih/7/tickets": { tickets: [TICKET, HIDDEN], done: false },
      "DELETE /api/inventory/verleih/7/tickets/1234": { tickets: [HIDDEN], done: false },
    });
    render(<ProcessTickets kind="verleih" id={7} number="V-0007" mail="" canEdit />);
    const section = await screen.findByRole("region", { name: /Tickets/ });
    expect(await within(section).findByText("Laptop fürs Homeoffice")).toBeInTheDocument();
    expect(within(section).getByRole("link", { name: "T-1234" })).toHaveAttribute(
      "href",
      "/tickets/1234",
    );
    expect(within(section).getByText("kein Zugriff auf diesen Ticket-Bereich")).toBeVisible();
    expect(within(section).queryByRole("link", { name: "T-1240" })).toBeNull();

    fireEvent.click(within(section).getAllByRole("button", { name: "Lösen" })[0]!);
    fireEvent.click(await screen.findByRole("button", { name: "Verknüpfung lösen" }));
    expect(await screen.findByText(/Verknüpfung mit T-1234 ist gelöst/)).toBeInTheDocument();
    expect(calls.some((call) => call.method === "DELETE")).toBe(true);
  });

  it("bietet bei fertigem Vorgang an, das offene Ticket als gelöst zu markieren", async () => {
    const calls = stubFetch({
      "GET /api/inventory/verleih/7/tickets": { tickets: [TICKET], done: true },
      "PATCH /api/tickets/1234": {},
    });
    render(<ProcessTickets kind="verleih" id={7} number="V-0007" mail="" canEdit />);
    fireEvent.click(await screen.findByRole("button", { name: "Als gelöst markieren …" }));
    fireEvent.click(await screen.findByRole("button", { name: "Als gelöst markieren" }));
    await screen.findByText(/T-1234 ist gelöst/);
    const patch = calls.find((call) => call.method === "PATCH");
    expect(patch?.body).toEqual({
      expected_status: "in_progress",
      expected_assignee_oid: null,
      status: "solved",
    });
  });

  it("ohne Bearbeiten im IT-Bestand weder Lösen noch Verknüpfen", async () => {
    stubFetch({ "GET /api/inventory/ausgabe/3/tickets": { tickets: [TICKET], done: false } });
    render(<ProcessTickets kind="ausgabe" id={3} number="A-0003" mail="" canEdit={false} />);
    await screen.findByText("Laptop fürs Homeoffice");
    expect(screen.queryByRole("button", { name: "Lösen" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Ticket verknüpfen" })).toBeNull();
  });
});

describe("Kasten am Ticket", () => {
  it("zeigt Vorgänge mit Stand und Knöpfe zum Anlegen mit Ticket und Melder", async () => {
    stubFetch({
      "GET /api/inventory/tickets/1234/processes": {
        processes: [
          {
            kind: "verleih",
            kind_label: "Verleih",
            id: 7,
            number: "V-0007",
            state_label: "zurück",
            done: true,
            detail: "08.12. bis 21.12.2026",
          },
        ],
        can_create: true,
        can_create_entry: true,
        reporter_mail: "ina@example.com",
      },
    });
    render(<TicketProcessesPanel number={1234} headingId="t-vorgaenge" />);
    expect(await screen.findByRole("link", { name: "V-0007" })).toHaveAttribute(
      "href",
      "/bestand/verleih/7",
    );
    expect(screen.getByText("zurück")).toBeVisible();
    expect(screen.getByRole("link", { name: "Ausgabe anlegen" })).toHaveAttribute(
      "href",
      "/bestand/ausgaben/neu?ticket=1234&melder=ina%40example.com",
    );
  });

  it("bietet der Lizenzverwaltung nur den Eintritt an", async () => {
    stubFetch({
      "GET /api/inventory/tickets/9/processes": {
        processes: [],
        can_create: false,
        can_create_entry: true,
        reporter_mail: "",
      },
    });
    render(<TicketProcessesPanel number={9} headingId="x" />);
    // Ein Fenster über dem Ticket, keine andere Seite
    expect(await screen.findByRole("button", { name: "Eintritt anlegen" })).toBeVisible();
    expect(screen.queryByRole("link", { name: "Ausgabe anlegen" })).toBeNull();
  });

  it("bleibt ohne Vorgänge und ohne Rechte leer", async () => {
    const calls = stubFetch({
      "GET /api/inventory/tickets/9/processes": {
        processes: [],
        can_create: false,
        can_create_entry: false,
        reporter_mail: "",
      },
    });
    const { container } = render(<TicketProcessesPanel number={9} headingId="x" />);
    await vi.waitFor(() => expect(calls.length).toBe(1));
    expect(container).toBeEmptyDOMElement();
  });
});
