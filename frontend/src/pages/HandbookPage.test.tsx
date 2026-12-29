import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import { topicsFor } from "../handbook";
import { HELP } from "../help/terms";
import { HandbookPage } from "./HandbookPage";
import { FLOW_BOXES } from "./handbook/HandbookFigures";

afterEach(() => {
  cleanup();
  window.history.replaceState(null, "", "/");
});

describe("HandbookPage", () => {
  it("zeigt nur die Bereiche der eigenen Rollen und sucht darin", () => {
    render(<HandbookPage roles={["Evergreen.Reader"]} areaId={null} topicId={null} />);
    expect(screen.getByRole("heading", { level: 1, name: "Handbuch" })).toBeVisible();
    expect(screen.getByRole("link", { name: "Evergreen" })).toHaveAttribute(
      "href",
      "/handbuch/evergreen",
    );
    expect(screen.queryByRole("link", { name: "IT-Budget" })).toBeNull();

    fireEvent.change(screen.getByLabelText("Im Handbuch suchen"), {
      target: { value: "Glocke" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Suchen" }));
    expect(screen.getByRole("link", { name: "Benachrichtigungen (Glocke)" })).toHaveAttribute(
      "href",
      "/handbuch/grundlagen/benachrichtigungen",
    );
  });

  it("zeigt einen Bereich mit seinen Teilen und Themen", () => {
    render(<HandbookPage roles={["Budget.Manager"]} areaId="it-budget" topicId={null} />);
    expect(screen.getByRole("heading", { level: 1, name: "IT-Budget" })).toBeVisible();
    const parts = screen.getAllByRole("heading", { level: 2 }).map((head) => head.textContent);
    expect(parts).toEqual(["Überblick", "Ausgaben", "Stammdaten", "Verwaltung"]);
    expect(screen.getByRole("link", { name: "Rechnungen prüfen und buchen" })).toHaveAttribute(
      "href",
      "/handbuch/it-budget/buchen",
    );
  });

  it("zeigt ein Thema mit Pfad, Rollen, Verweis, weiteren Themen und vor/zurück", () => {
    render(<HandbookPage roles={["Budget.Manager"]} areaId="it-budget" topicId="rechnungen" />);
    expect(screen.getByRole("heading", { level: 1, name: "Rechnungen erfassen" })).toBeVisible();
    expect(screen.getByText(/›\s*Ausgaben/)).toBeVisible();
    expect(screen.getByText(/^Für: .*IT-Budget: Verwalten/)).toBeVisible();
    expect(screen.getByRole("link", { name: "Zu den Rechnungen" })).toHaveAttribute(
      "href",
      "/budget/rechnungen",
    );
    const related = screen.getByRole("navigation", { name: "Weitere Themen in Ausgaben" });
    expect(within(related).getByRole("link", { name: "Verträge" })).toBeVisible();
    const pager = screen.getByRole("navigation", { name: "Vorheriges und nächstes Thema" });
    expect(within(pager).getByRole("link", { name: "Budgetposten" })).toBeVisible();
    expect(within(pager).getByRole("link", { name: "Rechnungen prüfen und buchen" })).toBeVisible();
  });

  it("blendet Themen anderer Rollen aus und kennt fremde Themen nicht", () => {
    const { container } = render(
      <HandbookPage roles={["Budget.Reader"]} areaId="it-budget" topicId="buchen" />,
    );
    expect(container.textContent).toBe("");
    cleanup();
    const other = render(
      <HandbookPage roles={["Budget.Reader"]} areaId="evergreen" topicId={null} />,
    );
    expect(other.container.textContent).toBe("");
  });

  it("sammelt unter Begriffe A–Z die Erklärungen der sichtbaren Themen", () => {
    render(<HandbookPage roles={["Budget.Reader"]} areaId="hilfe" topicId="begriffe" />);
    expect(screen.getByText(HELP["budget.noch-frei"].text, { exact: false })).toBeVisible();
    expect(screen.queryByText(HELP["evergreen.steuerbar"].text, { exact: false })).toBeNull();
    const terms = screen.getAllByRole("term").map((term) => term.textContent);
    expect(terms).toEqual([...terms].sort((a, b) => (a ?? "").localeCompare(b ?? "", "de")));
  });

  it("öffnet jedes Thema, das im Menü steht, auch mit Rechten je Ticket-Bereich", () => {
    // Ticket-Rechte kommen je Bereich vom Server (Kennzeichen wie in der Navigation)
    const roles = ["tickets:bereich"];
    const refs = topicsFor(roles);
    expect(refs.some((ref) => ref.area.id === "tickets")).toBe(true);
    for (const ref of refs) {
      const { unmount } = render(
        <HandbookPage roles={roles} areaId={ref.area.id} topicId={ref.topic.id} />,
      );
      expect(
        screen.getByRole("heading", { level: 1, name: ref.topic.title }),
        `${ref.area.id}/${ref.topic.id}`,
      ).toBeVisible();
      unmount();
    }
  });

  it("bekommt in der Anwendung dieselben Rollen wie das Menü", () => {
    // Menü und Seite müssen mit denselben Rollen filtern, sonst steht ein Thema im Baum,
    // öffnet aber nicht (Fehler bis 0.254.0)
    const layout = readFileSync("src/components/Layout.tsx", "utf8");
    const page = /<HandbookPage[\s\S]*?roles=\{(\w+(?:\.\w+)?)\}/.exec(layout)?.[1];
    const menu = /<HandbookMenu[\s\S]*?roles=\{(\w+(?:\.\w+)?)\}/.exec(layout)?.[1];
    expect(page).toBe("navRoles");
    expect(menu).toBe("navRoles");
  });

  it("zeigt den Ablauf als Grafik, ein Klick springt zum Schritt", () => {
    const scroll = vi.fn();
    Element.prototype.scrollIntoView = scroll;
    vi.stubGlobal("matchMedia", () => ({
      matches: true,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
    }));
    const { container } = render(
      <HandbookPage roles={["Netz.Editor"]} areaId="it-bestand" topicId="schritte" />,
    );
    const steps = container.querySelectorAll(".handbook-path > li");
    expect(steps).toHaveLength(FLOW_BOXES.length);
    // Breite und schmale Fassung der Grafik; sichtbar ist je nach Platz nur eine
    const links = screen.getAllByRole("link", { name: "4 VLANs, freiwillig" });
    expect(links).toHaveLength(2);
    fireEvent.click(links[0] as HTMLElement);
    expect(scroll).toHaveBeenCalledWith({ behavior: "auto" });
    expect(document.activeElement).toBe(steps[3]);
    expect(within(steps[3] as HTMLElement).getByText("Netz: Pflegen")).toBeVisible();
    vi.unstubAllGlobals();
  });

  it("verlinkt nur Themen, die die Person sehen darf", () => {
    render(<HandbookPage roles={["Netz.Reader"]} areaId="it-bestand" topicId="zusammenhang" />);
    expect(screen.getByRole("img", { name: /^Übersicht: Ein Standort hat Etagen/ })).toBeVisible();
    expect(screen.getByRole("link", { name: "VLAN" })).toHaveAttribute(
      "href",
      "/handbuch/it-bestand/vlans",
    );
    // Racks darf diese Person nicht lesen: der Begriff bleibt, ohne Verweis
    expect(screen.queryByRole("link", { name: "Rack" })).toBeNull();
    expect(screen.getByText("Rack", { selector: "dt" })).toBeVisible();
    // Viele Rechte: nur die Bereiche, nicht jede Stufe
    expect(screen.getByText("Für: Standorte, Netz, Racks & Kabel, IT-Bestand")).toBeVisible();
  });

  it("verweist nur auf Seiten, die die Person öffnen darf", () => {
    const show = (role: string) =>
      render(<HandbookPage roles={[role]} areaId="it-bestand" topicId="netz-bereiche" />);
    show("Netz.Admin");
    expect(screen.getByRole("link", { name: "Zu den Pflegebereichen" })).toHaveAttribute(
      "href",
      "/bestand/netz/bereiche",
    );
    cleanup();
    show("Racks.Reader");
    expect(screen.queryByRole("link", { name: "Zu den Pflegebereichen" })).toBeNull();
  });

  it("stellt Tabelle und Kabelweg als Tabelle und Liste dar", () => {
    const { container } = render(
      <HandbookPage roles={["Racks.Reader"]} areaId="it-bestand" topicId="beispiel" />,
    );
    const table = screen.getByRole("table", { name: "Geräte im Beispiel" });
    expect(
      within(table)
        .getAllByRole("columnheader")
        .map((cell) => cell.textContent),
    ).toEqual(["Gerät", "Modell", "Rack", "Platz"]);
    const way = [...container.querySelectorAll(".handbook-way > li")].map((li) => li.textContent);
    expect(way).toEqual([
      "sw-02 Anschluss 24 Kabel",
      "pf-02 Anschluss 1 Feste Leitung S1",
      "pf-01 Anschluss 1 Kabel",
      "sw-01 Anschluss 48 ",
    ]);
  });
});
