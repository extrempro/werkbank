import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Topology } from "./topology";
import { NET } from "./topologyFixture";
import { TopologyPage } from "./TopologyPage";

let bodies: unknown[] = [];
let phone = false;

function serve(data: Topology | null) {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      if (url.endsWith("/export")) {
        bodies.push(JSON.parse(String(init?.body)));
        return new Response("{}", { status: 500 });
      }
      return new Response(JSON.stringify(data ?? {}), { status: data ? 200 : 500 });
    }),
  );
}
const open = async (query = "", data: Topology = NET) => {
  serve(data);
  window.history.replaceState(null, "", `/bestand/racks/topologie${query}`);
  render(<TopologyPage />);
  await screen.findByRole("group", { name: "Darstellung" });
};
const node = (name: string) => screen.getByRole("button", { name: new RegExp(`^${name},`) });
const tone = (name: string) => node(name).getAttribute("data-ton");
const place = (name: string) => node(name).getAttribute("transform");

beforeEach(() => {
  bodies = [];
  phone = false;
  window.localStorage.clear();
  vi.stubGlobal("matchMedia", (query: string) => ({
    matches: phone && query.includes("max-width"),
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  }));
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("Netzplan", () => {
  it("zeigt nach einem Klick Weg, Ausfall und Einzelheiten", async () => {
    await open();
    expect(document.querySelectorAll("[data-geraet]")).toHaveLength(NET.units.length);
    fireEvent.click(node("sw-2"));
    const card = screen.getByRole("region", { name: "sw-2" });
    expect(card).toHaveTextContent("sw-2 hängt an core-1 (Anschluss 49, dort 2).");
    expect(card).toHaveTextContent("Eingetragen ist core-1, der Switch meldet dort core-2.");
    expect(within(card).getByRole("heading", { name: "sw-2" })).toHaveFocus();
    expect(within(card).getByRole("link", { name: "Gerät öffnen" })).toHaveAttribute(
      "href",
      "/bestand/racks/geraete/5",
    );
    expect(window.location.search).toBe("?auswahl=5");
    expect(["sw-2", "core-1", "fw-1", "sw-3", "sw-1"].map(tone)).toEqual([
      "wahl",
      "weg",
      "weg",
      "aus",
      "blass",
    ]);
    fireEvent.keyDown(card, { key: "Escape" });
    expect(screen.queryByRole("region", { name: "sw-2" })).toBeNull();
    expect(window.location.search).toBe("");
  });

  it("findet Geräte über die Suche", async () => {
    await open();
    fireEvent.change(screen.getByLabelText("Gerät suchen"), { target: { value: "verteiler 2" } });
    const hits = within(await screen.findByRole("listbox")).getAllByRole("option");
    expect(hits).toHaveLength(1);
    fireEvent.click(hits[0]!);
    expect(await screen.findByRole("region", { name: "sw-3" })).toBeVisible();
  });

  it("hebt ein VLAN hervor", async () => {
    await open();
    fireEvent.change(screen.getByLabelText("VLAN"), { target: { value: "20" } });
    expect(window.location.search).toBe("?vlan=20");
    expect(["sw-1", "sw-3", "core-2", "lose"].map(tone)).toEqual([null, null, "blass", "blass"]);
  });

  it("listet auf, was zu klären ist", async () => {
    await open();
    const button = screen.getByRole("button", { name: "1 Punkt zu klären" });
    fireEvent.click(button);
    expect(button).toHaveAttribute("aria-expanded", "true");
    const card = screen.getByRole("region", { name: "Zu klären" });
    fireEvent.click(within(card).getByRole("button", { name: "sw-2" }));
    expect(screen.getByRole("region", { name: "sw-2" })).toBeVisible();
    expect(screen.queryByRole("region", { name: "Zu klären" })).toBeNull();
  });

  it("zeigt viele Punkte in Schritten", async () => {
    const issues = Array.from({ length: 45 }, (_, index) => ({
      ...NET.issues[0]!,
      port: String(index),
    }));
    await open("?auswahl=5", { ...NET, issues });
    expect(screen.getByRole("region", { name: "sw-2" })).toHaveTextContent("+ 40 weitere");
    fireEvent.click(screen.getByRole("button", { name: "45 Punkte zu klären" }));
    const rows = () =>
      within(screen.getByRole("region", { name: "Zu klären" })).getAllByRole("listitem");
    expect(rows()).toHaveLength(20);
    fireEvent.click(screen.getByRole("button", { name: "Weitere 20 anzeigen" }));
    fireEvent.click(screen.getByRole("button", { name: "Weitere 5 anzeigen" }));
    expect(rows()).toHaveLength(45);
  });

  it("lässt sich ohne Maus bedienen und merkt sich verschobene Geräte", async () => {
    await open();
    // Ein Tabulatorschritt für alle Geräte
    expect(document.querySelectorAll('[data-geraet][tabindex="0"]')).toHaveLength(1);
    const core = node("core-1");
    core.focus();
    fireEvent.keyDown(core, { key: "ArrowDown" });
    expect(node("core-2")).toHaveFocus();
    fireEvent.keyDown(node("core-2"), { key: "Enter" });
    expect(screen.getByRole("region", { name: "core-2" })).toBeVisible();

    expect(screen.queryByRole("button", { name: "Automatisch anordnen" })).toBeNull();
    const before = place("sw-1");
    fireEvent.keyDown(node("sw-1"), { key: "ArrowRight", shiftKey: true });
    const after = place("sw-1");
    expect(after).not.toBe(before);
    cleanup();
    await open();
    expect(place("sw-1")).toBe(after);
    fireEvent.click(screen.getByRole("button", { name: "Automatisch anordnen" }));
    expect(place("sw-1")).toBe(before);
  });

  it("verschiebt ohne Ziehen: Platz anklicken", async () => {
    vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (
      this: Element,
    ) {
      const box = this.getAttribute("viewBox")?.split(" ").map(Number);
      return box ? new DOMRect(0, 0, box[2], box[3]) : new DOMRect(0, 0, 900, 600);
    });
    await open("?auswahl=4");
    const before = place("sw-1");
    fireEvent.click(screen.getByRole("button", { name: "Verschieben" }));
    expect(screen.getByText(/Klicke auf die Stelle/)).toHaveTextContent("sw-1");
    fireEvent.keyDown(screen.getByRole("button", { name: "Abbrechen" }), { key: "Escape" });
    expect(screen.queryByText(/Klicke auf die Stelle/)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Verschieben" }));
    const plan = screen.getByRole("group", { name: /^Geräte und Leitungen/ });
    fireEvent.click(plan, { clientX: 5, clientY: 5 });
    expect(place("sw-1")).not.toBe(before);
    expect(screen.getByRole("region", { name: "sw-1" })).toBeVisible();
  });

  it("kommt mit kaputten gemerkten Plätzen zurecht", async () => {
    window.localStorage.setItem("werkbank-netzplan-lage", '{"4":["x",1],"5":3}');
    await open();
    expect(screen.queryByRole("button", { name: "Automatisch anordnen" })).toBeNull();
    cleanup();
    window.localStorage.setItem("werkbank-netzplan-lage", '{"4":[1e308,0]}');
    await open();
    expect(screen.queryByRole("button", { name: "Automatisch anordnen" })).toBeNull();
    cleanup();
    window.localStorage.setItem("werkbank-netzplan-lage", "kaputt");
    await open();
    expect(node("sw-1")).toBeVisible();
  });

  it("erklärt Lücken, statt sie zu verschweigen", async () => {
    await open("", { ...NET, links: [], issues: [], vlans: [], unplaced: 2 });
    expect(screen.getByText(/Noch sind keine Verbindungen bekannt/)).toBeVisible();
    expect(screen.getByText(/2 Switches melden Nachbarn/)).toBeVisible();
    expect(screen.queryByLabelText("VLAN")).toBeNull();
    expect(screen.queryByRole("button", { name: /zu klären/ })).toBeNull();
  });

  it("sagt, wenn es nichts gibt oder das Laden scheitert", async () => {
    serve({ ...NET, units: [], links: [], issues: [] });
    window.history.replaceState(null, "", "/bestand/racks/topologie");
    render(<TopologyPage />);
    expect(await screen.findByText(/noch kein Switch und keine Firewall/)).toBeVisible();
    cleanup();
    serve(null);
    render(<TopologyPage />);
    expect(await screen.findByRole("alert")).toHaveTextContent("konnte nicht geladen werden");
  });
});

describe("Netzplan als Liste", () => {
  const names = () =>
    screen
      .getAllByRole("rowheader")
      .filter((cell) => cell.getAttribute("scope") === "row")
      .map((cell) => within(cell).getByRole("button").textContent);
  const list = async (query = "") => {
    await open(`?darstellung=liste${query}`);
    return screen.findByRole("table");
  };

  it("nennt je Gerät beide Leitungen und die Folgen eines Ausfalls", async () => {
    await list();
    const row = (name: string) => screen.getByRole("row", { name: new RegExp(`^${name}`) });
    expect(row("sw-1")).toHaveTextContent("core-1");
    expect(row("sw-1")).toHaveTextContent("core-2");
    expect(row("sw-3")).toHaveTextContent("in Reihe");
    expect(row("sw-3")).toHaveTextContent("keine");
    expect(row("lose")).toHaveTextContent("nicht bekannt");
    expect(row("sw-2")).toHaveTextContent("1 zu klären");
  });

  it("filtert und sortiert", async () => {
    await list();
    fireEvent.change(screen.getByLabelText("Gruppieren"), { target: { value: "keine" } });
    fireEvent.click(screen.getByRole("button", { name: /^In Reihe/ }));
    expect(names()).toEqual(["sw-3"]);
    fireEvent.click(screen.getByRole("button", { name: /^Ohne Verbindung/ }));
    expect(names()).toEqual(["lose"]);
    fireEvent.click(screen.getByRole("button", { name: /^Alle/ }));
    fireEvent.click(screen.getByRole("button", { name: "Gerät" }));
    expect(names()).toEqual(["core-1", "core-2", "fw-1", "lose", "sw-1", "sw-2", "sw-3"]);
  });

  it("öffnet die Einzelheiten als Blatt und zeigt das Gerät im Netzplan", async () => {
    await list();
    fireEvent.click(screen.getByRole("button", { name: "sw-3" }));
    const sheet = await screen.findByRole("dialog", { name: "sw-3" });
    expect(sheet).toHaveTextContent("sw-3 hängt an sw-2");
    fireEvent.click(within(sheet).getByRole("button", { name: "Im Netzplan zeigen" }));
    expect(await screen.findByRole("region", { name: "sw-3" })).toBeVisible();
    expect(window.location.search).toBe("?auswahl=6");
  });

  it("exportiert mit VLAN nur dessen Geräte und meldet einen Fehler", async () => {
    await list("&vlan=20");
    expect(names()).toHaveLength(4);
    fireEvent.click(screen.getByRole("button", { name: "Excel-Export" }));
    await waitFor(() => expect(bodies).toHaveLength(1));
    expect(bodies[0]).toEqual({ ids: [2, 4, 5, 6] });
    expect(await screen.findByRole("alert")).toBeVisible();
  });
});
