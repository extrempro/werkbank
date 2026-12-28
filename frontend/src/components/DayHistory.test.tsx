import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { DayHistory, historyLines } from "./DayHistory";

describe("DayHistory", () => {
  afterEach(cleanup);

  it("macht aus einer Änderung je Angabe eine Zeile und lässt anderes stehen", () => {
    expect(historyLines("Geändert: Hostname: a → b; Standort: 1.12 → 2.14")).toEqual([
      { title: "Hostname", before: "a", after: "b" },
      { title: "Standort", before: "1.12", after: "2.14" },
    ]);
    // Semikolon und Doppelpunkt im Wert trennen nichts ab
    expect(historyLines("Geändert: Notiz: alt; siehe unten → neu: ok")).toEqual([
      { title: "Notiz", before: "alt; siehe unten", after: "neu: ok" },
    ]);
    expect(historyLines("Geändert: Notiz")).toEqual([{ title: "Notiz" }]);
    expect(historyLines("Verliehen: VL-1; bis 3.5.")).toEqual([
      { title: "Verliehen: VL-1; bis 3.5." },
    ]);
  });

  it("gruppiert nach Tagen mit Uhrzeit und Person", () => {
    render(
      <DayHistory
        events={[
          {
            occurred_at: "2026-11-20T08:05:00Z",
            who: "Alex Beispiel",
            who_oid: "a1",
            text: "Geändert: Hostname: a → b",
          },
          { occurred_at: "2026-11-20T07:00:00Z", who: "Werkbank", text: "Von Hand erfasst" },
          { occurred_at: "2026-11-19T23:30:00Z", who: "Werkbank", text: "Früh am Tag danach" },
        ]}
      />,
    );
    // Der Tag gilt in deutscher Zeit: 23:30 Uhr UTC ist schon der 20.
    expect(screen.getAllByRole("heading")).toHaveLength(1);
    expect(screen.getByRole("heading", { name: /20\. November 2026/ })).toBeVisible();
    expect(screen.getByText("09:05")).toBeVisible();
    expect(screen.getByRole("link", { name: /Alex Beispiel/ })).toBeVisible();
    expect(screen.getByText("b").tagName).toBe("INS");
  });

  it("zeigt zuerst 20 Einträge", () => {
    const events = Array.from({ length: 25 }, (_, index) => ({
      occurred_at: "2026-11-20T08:00:00Z",
      who: "Werkbank",
      text: `Eintrag ${index}`,
    }));
    const { rerender } = render(<DayHistory events={events} />);
    expect(screen.queryByText("Eintrag 20")).toBeNull();
    expect(within(screen.getByRole("status")).getByText("20 von 25")).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Weitere anzeigen" }));
    expect(screen.getByText("Eintrag 24")).toBeVisible();
    rerender(<DayHistory events={[]} />);
    expect(screen.getByText("Noch keine Einträge.")).toBeVisible();
  });
});
