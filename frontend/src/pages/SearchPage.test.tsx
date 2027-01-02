import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { SearchPage, searchUrl } from "./SearchPage";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  window.history.replaceState(null, "", "/");
});

const hits = [
  {
    module: "M365-Konfiguration",
    kind: "Einstellung",
    title: "MFA für alle: State",
    subtitle: "entra/conditionalaccesspolicy/p1/State",
    link: "/m365/einstellungen/3",
  },
  {
    module: "Evergreen",
    kind: "Vorgang",
    title: "MFA-Abfrage in Teams",
    subtitle: "EV-2026-014 · Betriebsrat",
    link: "/evergreen/14",
  },
];

function stubFetch(result: unknown[], more: unknown[] = [], incomplete = false) {
  const urls: string[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) => {
      urls.push(url);
      return new Response(JSON.stringify({ query: "MFA", hits: result, more, incomplete }), {
        status: 200,
      });
    }),
  );
  return urls;
}

describe("SearchPage", () => {
  it("zeigt mit der Rolle für IT-Tools auch passende Tools, ohne sie nicht", async () => {
    window.history.replaceState(null, "", searchUrl("subnetz"));
    stubFetch([]);
    const { unmount } = render(<SearchPage roles={["Tools.User"]} />);
    expect(await screen.findByRole("link", { name: "Subnetz-Rechner" })).toHaveAttribute(
      "href",
      "/it-tools/subnetz",
    );
    expect(screen.getByRole("heading", { name: /^IT-Tools\s+Tool$/ })).toBeVisible();
    expect(screen.getAllByText("Netzwerk").length).toBeGreaterThan(0);
    unmount();
    render(<SearchPage roles={["Config.Reader"]} />);
    expect(await screen.findByText("Keine Treffer für „subnetz“.")).toBeVisible();
    expect(screen.queryByRole("link", { name: "Subnetz-Rechner" })).toBeNull();
  });

  it("zeigt Tools auch, wenn die Suche in den Modulen fehlschlägt", async () => {
    window.history.replaceState(null, "", searchUrl("dns"));
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response("{}", { status: 500 })),
    );
    render(<SearchPage roles={["Tools.User"]} />);
    expect(await screen.findByRole("link", { name: "DNS Lookup" })).toHaveAttribute(
      "href",
      "/it-tools/dns-lookup",
    );
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "IT-Tools und im Handbuch stehen trotzdem da",
    );
  });

  it("findet Themen im Handbuch, die zu den Rollen passen", async () => {
    window.history.replaceState(null, "", searchUrl("Kündigungstermin"));
    stubFetch([]);
    const { unmount } = render(<SearchPage roles={["Budget.Editor"]} />);
    expect(await screen.findByRole("link", { name: "Verträge" })).toHaveAttribute(
      "href",
      "/handbuch/it-budget/vertraege",
    );
    unmount();
    render(<SearchPage roles={["Evergreen.GF"]} />);
    expect(await screen.findByText("Keine Treffer für „Kündigungstermin“.")).toBeVisible();
  });

  it("sucht nach dem Begriff aus der Adresse und zeigt Treffer mit Modul", async () => {
    window.history.replaceState(null, "", searchUrl("MFA"));
    const urls = stubFetch(hits);
    render(<SearchPage />);
    expect(screen.getByLabelText("Suchbegriff")).toHaveValue("MFA");
    expect(await screen.findByRole("link", { name: "MFA für alle: State" })).toHaveAttribute(
      "href",
      "/m365/einstellungen/3",
    );
    expect(screen.getByRole("link", { name: "MFA-Abfrage in Teams" })).toHaveAttribute(
      "href",
      "/evergreen/14",
    );
    expect(screen.getByText("2 Treffer für „MFA“")).toBeVisible();
    expect(screen.getByText("EV-2026-014 · Betriebsrat")).toBeVisible();
    expect(urls[0]).toBe("/api/search?q=MFA");
  });

  it("gruppiert nach Art, zeigt zuerst fünf und sagt, wenn es noch mehr gibt", async () => {
    window.history.replaceState(null, "", searchUrl("switch"));
    const devices = Array.from({ length: 7 }, (_, index) => ({
      module: "Racks & Kabel",
      kind: "Infrastruktur-Gerät",
      title: `Switch ${index + 1}`,
      subtitle: "Switch · nicht eingebaut",
      link: `/bestand/racks/geraete/${index + 1}`,
    }));
    const page = {
      module: "Dokumentation",
      kind: "Seite",
      title: "Notfallplan",
      subtitle: "IT · Eingebunden: Switch 1",
      link: "/doku/seite/1",
    };
    stubFetch([...devices, page], [{ module: "Racks & Kabel", kind: "Infrastruktur-Gerät" }]);
    render(<SearchPage />);
    const group = await screen.findByRole("region", { name: "Racks & Kabel Infrastruktur-Gerät" });
    expect(within(group).getAllByRole("link")).toHaveLength(5);
    expect(within(group).getByText("Mehr als 7 Treffer")).toBeVisible();
    expect(screen.getByRole("status")).toHaveTextContent("Mehr als 8 Treffer für „switch“");
    const pages = screen.getByRole("region", { name: "Dokumentation Seite" });
    expect(within(pages).getByRole("link", { name: "Notfallplan" })).toHaveAttribute(
      "href",
      "/doku/seite/1",
    );
    expect(within(pages).queryByRole("button")).toBeNull();

    fireEvent.click(within(group).getByRole("button", { name: /Weitere 2 anzeigen/ }));
    expect(within(group).getAllByRole("link")).toHaveLength(7);
    expect(within(group).queryByRole("button")).toBeNull();
    expect(within(group).getByText(/Mit einem weiteren Wort/)).toBeVisible();
  });

  it("sagt, wenn ein Bereich nicht geantwortet hat, und zeigt die übrigen Treffer", async () => {
    window.history.replaceState(null, "", searchUrl("MFA"));
    stubFetch(hits, [], true);
    render(<SearchPage />);
    expect(await screen.findByRole("alert")).toHaveTextContent("Ein Bereich hat nicht geantwortet");
    expect(screen.getByRole("link", { name: "MFA-Abfrage in Teams" })).toBeVisible();
  });

  it("sagt, wenn es keine Treffer gibt", async () => {
    window.history.replaceState(null, "", searchUrl("Zeppelin"));
    stubFetch([]);
    render(<SearchPage />);
    expect(await screen.findByText(/Keine Treffer für/)).toBeVisible();
  });

  it("sucht erst ab zwei Zeichen und übernimmt den Begriff in die Adresse", async () => {
    const urls = stubFetch(hits);
    render(<SearchPage />);
    fireEvent.change(screen.getByLabelText("Suchbegriff"), { target: { value: "M" } });
    fireEvent.click(screen.getByRole("button", { name: "Suchen" }));
    expect(urls).toHaveLength(0);

    fireEvent.change(screen.getByLabelText("Suchbegriff"), { target: { value: "MFA für" } });
    fireEvent.click(screen.getByRole("button", { name: "Suchen" }));
    await waitFor(() => expect(urls).toHaveLength(1));
    expect(window.location.search).toBe("?q=MFA+f%C3%BCr");
  });
});
