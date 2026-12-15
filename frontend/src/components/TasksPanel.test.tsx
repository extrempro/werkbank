import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Task } from "../api";
import { viewParam } from "../router";
import { taskLine } from "./TaskList";
import { TasksButton, TasksSheet } from "./TasksPanel";

const navigate = vi.hoisted(() => vi.fn());
vi.mock("../router", async (original) => ({
  ...(await original<typeof import("../router")>()),
  navigate,
}));

afterEach(() => {
  cleanup();
  navigate.mockReset();
  window.history.replaceState(null, "", "/");
});

const tasks: Task[] = [
  {
    module: "Microsoft 365",
    area: "Zertifikate & Secrets",
    title: "Zugangsdaten erneuern",
    subtitle: "1 abgelaufen",
    link: "/m365/zugangsdaten",
    count: 1,
    group: "frist",
  },
  {
    module: "Tickets",
    area: null,
    title: "Tickets bearbeiten",
    subtitle: "Dir zugewiesen",
    link: "/tickets?ansicht=mine",
    count: 3,
    group: "dich",
  },
  {
    module: "Verwaltung",
    area: "Rückmeldungen",
    title: "Antwort auf Rückmeldung lesen",
    subtitle: "Die Person hat geantwortet",
    link: "/verwaltung/rueckmeldungen?ansicht=antwort",
    count: 1,
  },
];

describe("Aufgaben in der Kopfzeile", () => {
  it("zeigt Zahl, Gruppen und Unterbereich und führt zur Aufgabe", () => {
    render(<TasksButton tasks={tasks} />);
    const button = screen.getByRole("button", { name: "Meine Aufgaben: 5 offen" });
    fireEvent.click(button);
    const panel = screen.getByRole("region", { name: "Meine Aufgaben" });
    const headings = within(panel)
      .getAllByRole("heading", { level: 3 })
      .map((heading) => heading.textContent);
    expect(headings).toEqual(["Mit Frist", "Für dich", "Zum Abarbeiten"]);
    expect(within(panel).getByText("Rückmeldungen · Die Person hat geantwortet")).toBeTruthy();
    fireEvent.click(within(panel).getByRole("link", { name: "Antwort auf Rückmeldung lesen" }));
    expect(navigate).toHaveBeenCalledWith("/verwaltung/rueckmeldungen?ansicht=antwort");
    expect(button).toHaveAttribute("aria-expanded", "false");
  });

  it("lässt Strg- und Mittelklick ein neues Tab öffnen", () => {
    render(<TasksButton tasks={tasks} />);
    const button = screen.getByRole("button", { name: "Meine Aufgaben: 5 offen" });
    fireEvent.click(button);
    const link = screen.getByRole("link", { name: "Tickets bearbeiten" });
    expect(fireEvent.click(link, { ctrlKey: true })).toBe(true);
    expect(fireEvent.click(link, { button: 1 })).toBe(true);
    expect(navigate).not.toHaveBeenCalled();
    expect(button).toHaveAttribute("aria-expanded", "true");
  });

  it("sagt, wenn nichts zu tun ist", () => {
    render(<TasksButton tasks={[]} />);
    fireEvent.click(screen.getByRole("button", { name: "Meine Aufgaben" }));
    expect(screen.getByText("Gerade gibt es nichts zu tun.")).toBeTruthy();
  });

  it("öffnet am Handy ein Blatt, das sich schließen lässt", () => {
    const onClose = vi.fn();
    render(<TasksSheet tasks={tasks} onClose={onClose} />);
    const sheet = screen.getByRole("dialog", { name: "Meine Aufgaben" });
    expect(within(sheet).getByRole("link", { name: "Zugangsdaten erneuern" })).toBeTruthy();
    fireEvent.click(within(sheet).getByRole("button", { name: "Aufgaben schließen" }));
    expect(onClose).toHaveBeenCalled();
  });
});

describe("Hilfen", () => {
  it("setzt die Unterzeile aus Unterbereich und Satz zusammen", () => {
    expect(taskLine(tasks[0]!)).toBe("Zertifikate & Secrets · 1 abgelaufen");
    expect(taskLine(tasks[1]!)).toBe("Dir zugewiesen");
  });

  it("liest die Ansicht aus der Adresse, nur erlaubte Werte", () => {
    window.history.replaceState(null, "", "/budget/vertraege?ansicht=bald");
    expect(viewParam(["laufend", "bald"], "laufend")).toBe("bald");
    window.history.replaceState(null, "", "/budget/vertraege?ansicht=<script>");
    expect(viewParam(["laufend", "bald"], "laufend")).toBe("laufend");
  });
});
