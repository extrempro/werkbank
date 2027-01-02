import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { navigate } from "../router";
import { BackLink } from "./BackLink";
import { Link } from "./Link";

afterEach(() => {
  cleanup();
  act(() => navigate("/"));
});

describe("BackLink", () => {
  it("zeigt Pfeil und Ziel; Screenreader hören „Zurück:“ davor", () => {
    render(<BackLink to="/tickets/einstellungen">Einstellungen</BackLink>);
    const link = screen.getByRole("link", { name: "Zurück: Einstellungen" });
    expect(link).toHaveAttribute("href", "/tickets/einstellungen");
    expect(link).toHaveClass("back-link");
    expect(link.querySelector("svg")).toHaveAttribute("aria-hidden", "true");
    fireEvent.click(link);
    expect(window.location.pathname).toBe("/tickets/einstellungen");
  });

  it("zeigt im kompakten Kopf nur den Pfeil, mit gleichem Namen", () => {
    render(
      <BackLink compact to="/bestand/racks">
        Racks
      </BackLink>,
    );
    const link = screen.getByRole("link", { name: "Zurück: Racks" });
    expect(link).toHaveAttribute("title", "Zurück: Racks");
    fireEvent.click(link);
    expect(window.location.pathname).toBe("/bestand/racks");
  });

  it("führt mit `toOrigin` dorthin, woher man über einen Link kam", () => {
    act(() => navigate("/bestand/racks/geraete/1?reiter=infos"));
    const { rerender } = render(
      <main>
        <h1>
          sw-1 <button type="button">Hilfe</button>
        </h1>
        <Link to="/bestand/netz/vlans/2">VLAN 20</Link>
      </main>,
    );
    fireEvent.click(screen.getByRole("link", { name: "VLAN 20" }));
    expect(window.location.pathname).toBe("/bestand/netz/vlans/2");
    const back = (
      <BackLink toOrigin to="/bestand/netz/vlans">
        VLANs
      </BackLink>
    );
    rerender(back);
    const link = screen.getByRole("link", { name: "Zurück: sw-1" });
    expect(link).toHaveAttribute("href", "/bestand/racks/geraete/1?reiter=infos");
    fireEvent.click(link);
    expect(window.location.search).toBe("?reiter=infos");
    // Dort gilt wieder, was vorher galt: Man kam nicht über einen Link
    rerender(
      <BackLink toOrigin to="/bestand/racks/geraete">
        Infrastruktur
      </BackLink>,
    );
    expect(screen.getByRole("link", { name: "Zurück: Infrastruktur" })).toBeVisible();
  });

  it("nennt die Liste wie gewohnt, wenn man aus ihr kam, und behält ihren Filter", () => {
    act(() => navigate("/bestand/netz/vlans?ansicht=klaeren"));
    const { rerender } = render(
      <main>
        <h1>Alle meine VLANs</h1>
        <Link to="/bestand/netz/vlans/2">VLAN 20</Link>
      </main>,
    );
    fireEvent.click(screen.getByRole("link", { name: "VLAN 20" }));
    rerender(
      <BackLink toOrigin to="/bestand/netz/vlans">
        VLANs
      </BackLink>,
    );
    expect(screen.getByRole("link", { name: "Zurück: VLANs" })).toHaveAttribute(
      "href",
      "/bestand/netz/vlans?ansicht=klaeren",
    );
  });

  it("schließt auf derselben Seite statt zu navigieren und behält Strg+Klick", () => {
    const onBack = vi.fn();
    render(
      <BackLink to="/bestand/ausleihen" onBack={onBack} className="case-back">
        Alle Ausleihen
      </BackLink>,
    );
    const link = screen.getByRole("link", { name: "Zurück: Alle Ausleihen" });
    expect(link).toHaveClass("back-link", "case-back");
    fireEvent.click(link);
    expect(onBack).toHaveBeenCalledOnce();
    expect(window.location.pathname).toBe("/");
    fireEvent.click(link, { ctrlKey: true });
    expect(onBack).toHaveBeenCalledOnce();
  });
});

// Rücksprünge nur über BackLink (design.md, „Zurück-Links“)
const SOURCES = import.meta.glob<string>("../**/*.tsx", {
  query: "?raw",
  import: "default",
  eager: true,
});
// Brotkrume „Konto › Seite“ statt Rücksprung über BackLink
const OLD = [
  /className="case-back/,
  />\s*Zurück zu (den|der|dem|allen) /,
  /^\s*Zur Liste\s*$/,
  /<\/Link>\s*›/,
];
// „Zur Liste“ als Knopf im Dialog nach dem Scannen (kein Rücksprung auf eine Seite);
// im Ticket-Kopf ein reiner Symbolknopf vor der Nummer (bewusst ausgenommen)
// im Handbuch ist der Pfad Bereich › Teil das Modul-Label einer Themenseite (kein Rücksprung)
const ALLOWED = [
  "modules/devices/DeviceAssociationPage.tsx",
  "modules/tickets/TicketPage.tsx",
  "pages/HandbookPage.tsx",
];

describe("Zurück-Links", () => {
  it("entstehen nur über BackLink", () => {
    const found: string[] = [];
    for (const [path, text] of Object.entries(SOURCES)) {
      if (path.includes(".test.") || ALLOWED.some((allowed) => path.endsWith(allowed))) continue;
      const lines = text.split("\n");
      lines.forEach((line, index) => {
        const near = lines.slice(Math.max(0, index - 2), index + 1).join(" ");
        if (OLD.some((pattern) => pattern.test(line)) && !near.includes("<BackLink")) {
          found.push(`${path}:${index + 1}: ${line.trim()}`);
        }
      });
    }
    expect(found).toEqual([]);
  });
});
