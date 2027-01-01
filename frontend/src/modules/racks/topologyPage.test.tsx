import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PointDetail, Topology, TunnelRow } from "./topology";
import { haNet, issue, link, NET, room, unit } from "./topologyFixture";
import { TopologyPage } from "./TopologyPage";

/** Punkt ohne etwas zu entscheiden */
const NOTHING: PointDetail = {
  can_take: false,
  problem: "",
  cable: "",
  removes: [],
  ends: [],
  gates: [],
  gate_problem: "",
  direct_problem: "",
  history: [],
};
let bodies: unknown[] = [];
let phone = false;
/** Was die Seite ändern wollte */
let sent: { url: string; body: unknown }[] = [];
/** Antwort auf Änderungen, wenn sie scheitern sollen */
let refuse = 0;
/** Antworten auf einzelne Adressen */
let answers: Record<string, unknown> = {};

/** Seite eines Geräts; ohne Eintrag in `answers` nicht zu lesen */
const DEVICE = /\/api\/racks\/geraete\/\d+$/;

function serve(data: Topology | null) {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      if (url.endsWith("/export")) {
        bodies.push(JSON.parse(String(init?.body)));
        return new Response("{}", { status: 500 });
      }
      if (init?.method && init.method !== "GET") {
        sent.push({ url, body: JSON.parse(String(init.body)) });
        return new Response(
          JSON.stringify(refuse ? { detail: "Nicht erlaubt." } : (answers[url] ?? {})),
          {
            status: refuse || 200,
          },
        );
      }
      if (DEVICE.test(url) && !(url in answers)) {
        return new Response("{}", { status: 404 });
      }
      if (url in answers) {
        return new Response(JSON.stringify(answers[url]));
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
const unlock = () => fireEvent.click(screen.getByRole("button", { name: "Anordnung ändern" }));

beforeEach(() => {
  bodies = [];
  sent = [];
  refuse = 0;
  answers = {};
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
    expect(card).toHaveTextContent("1 Gerät ohne Netz in Verteiler 2");
    expect(card).toHaveTextContent("Direkt daran: 12 Endgeräte und 1 Access Point");
    expect(card).toHaveTextContent("core-1HauptwegAnschluss 49, dort 2, Verteiler 1 weicht ab");
    expect(card).toHaveTextContent("core-2weiterer Weg");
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
    fireEvent.change(screen.getByLabelText("Gerät oder Raum suchen"), {
      target: { value: "verteiler 2" },
    });
    const hits = within(await screen.findByRole("listbox")).getAllByRole("option");
    // Erst der Raum selbst, dann seine Geräte
    expect(hits.map((hit) => hit.textContent)).toEqual([
      expect.stringContaining("Verteiler 2Raum"),
      expect.stringContaining("sw-3"),
    ]);
    fireEvent.click(hits[1]!);
    expect(await screen.findByRole("region", { name: "sw-3" })).toBeVisible();
  });

  it("hebt ein VLAN hervor", async () => {
    await open();
    fireEvent.change(screen.getByLabelText("VLAN"), { target: { value: "20" } });
    expect(window.location.search).toBe("?vlan=20");
    expect(["sw-1", "sw-3", "core-2", "lose"].map(tone)).toEqual([null, null, "blass", "blass"]);
  });

  it("listet auf, was zu klären ist", async () => {
    answers[`/api/racks/topologie/klaeren/${NET.issues[0]!.key}`] = NOTHING;
    await open();
    const button = screen.getByRole("button", { name: "1 Punkt zu klären" });
    fireEvent.click(button);
    expect(button).toHaveAttribute("aria-expanded", "true");
    const card = screen.getByRole("region", { name: "Zu klären" });
    fireEvent.click(within(card).getByRole("button", { name: "sw-2" }));
    expect(await screen.findByRole("dialog", { name: /^Zu klären: sw-2/ })).toBeVisible();
  });

  it("zeigt viele Punkte in Schritten", async () => {
    const issues = Array.from({ length: 45 }, (_, index) => ({
      ...NET.issues[0]!,
      key: String(index).padStart(32, "0"),
      port: String(index),
    }));
    await open("?auswahl=5", { ...NET, issues });
    expect(screen.getByRole("region", { name: "sw-2" })).toHaveTextContent("+ 44 weitere");
    fireEvent.click(screen.getByRole("button", { name: "45 Punkte zu klären" }));
    const rows = () =>
      within(screen.getByRole("region", { name: "Zu klären" })).getAllByRole("listitem");
    expect(rows()).toHaveLength(20);
    fireEvent.click(screen.getByRole("button", { name: "Weitere 20 anzeigen" }));
    fireEvent.click(screen.getByRole("button", { name: "Weitere 5 anzeigen" }));
    expect(rows()).toHaveLength(45);
  });

  it("lässt sich ohne Maus bedienen und speichert verschobene Geräte für alle", async () => {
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
    unlock();
    fireEvent.keyDown(node("sw-1"), { key: "ArrowRight", shiftKey: true });
    fireEvent.keyDown(node("sw-1"), { key: "ArrowRight", shiftKey: true });
    expect(place("sw-1")).not.toBe(before);
    await waitFor(() => expect(sent).toHaveLength(2));
    expect(sent[1]).toEqual({ url: "/api/racks/topologie/lage", body: { id: 4, x: 48, y: 0 } });

    fireEvent.click(screen.getByRole("button", { name: "Automatisch anordnen" }));
    const ask = await screen.findByRole("alertdialog", { name: "Automatisch anordnen?" });
    expect(ask).toHaveTextContent("gilt für alle");
    fireEvent.click(within(ask).getByRole("button", { name: "Automatisch anordnen" }));
    await waitFor(() => expect(place("sw-1")).toBe(before));
    expect(sent.at(-1)?.url).toBe("/api/racks/topologie/lage/automatisch");
  });

  it("stellt ein Gerät zurück, wenn der Platz sich nicht speichern lässt", async () => {
    await open();
    const before = place("sw-1");
    refuse = 403;
    unlock();
    fireEvent.keyDown(node("sw-1"), { key: "ArrowRight", shiftKey: true });
    expect(await screen.findByRole("alert")).toHaveTextContent("Nicht erlaubt.");
    expect(place("sw-1")).toBe(before);
  });

  it("lässt nur verschieben, was man pflegt", async () => {
    const units = NET.units.map((unit) => ({
      ...unit,
      can_move: false,
      x: unit.id === 4 ? 60 : 0,
    }));
    await open();
    const before = place("sw-1");
    cleanup();
    await open("?auswahl=4", { ...NET, units, can_edit: false, without_cable: 3 });
    const shared = place("sw-1");
    expect(shared).not.toBe(before);
    fireEvent.keyDown(node("sw-1"), { key: "ArrowRight", shiftKey: true });
    expect(place("sw-1")).toBe(shared);
    for (const name of [
      "Anordnung ändern",
      "Verschieben",
      "Automatisch anordnen",
      "Als Kabel übernehmen",
    ]) {
      expect(screen.queryByRole("button", { name })).toBeNull();
    }
    expect(sent).toHaveLength(0);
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
    unlock();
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

  it("sperrt das Verschieben, bis man „Anordnung ändern“ wählt", async () => {
    const units = NET.units.map((one) => ({ ...one, x: one.id === 5 ? 60 : 0 }));
    await open("?auswahl=4", { ...NET, units });
    const before = place("sw-1");
    const drag = () => {
      const [from, to] = [
        { clientX: 10, clientY: 10, button: 0, pointerType: "mouse" },
        { clientX: 80, clientY: 60, pointerType: "mouse" },
      ];
      fireEvent.pointerDown(node("sw-1"), from);
      fireEvent.pointerMove(window, to);
      fireEvent.pointerUp(window, to);
    };
    const locked = () => {
      drag();
      fireEvent.keyDown(node("sw-1"), { key: "ArrowRight", shiftKey: true });
      expect(sent).toHaveLength(0);
      for (const name of ["Verschieben", "Automatisch anordnen"]) {
        expect(screen.queryByRole("button", { name })).toBeNull();
      }
    };
    locked();
    expect(place("sw-1")).toBe(before);

    unlock();
    expect(screen.getByRole("button", { name: "Verschieben" })).toBeVisible();
    expect(screen.getByRole("button", { name: "Automatisch anordnen" })).toBeVisible();
    expect(screen.getByText(/gilt sofort für alle/)).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "Fertig" }));
    locked();

    // Esc beim Ziehen bricht nur das Ziehen ab, das Loslassen speichert nichts
    unlock();
    const at = (x: number, y: number) => ({
      clientX: x,
      clientY: y,
      button: 0,
      pointerType: "mouse",
    });
    fireEvent.pointerDown(node("sw-1"), at(10, 10));
    fireEvent.pointerMove(window, at(90, 60));
    expect(place("sw-1")).not.toBe(before);
    fireEvent.keyDown(node("sw-1"), { key: "Escape" });
    expect(place("sw-1")).toBe(before);
    fireEvent.pointerUp(window, at(90, 60));
    // Ebenso, wenn der Plan währenddessen gesperrt wird
    fireEvent.pointerDown(node("sw-1"), at(10, 10));
    fireEvent.pointerMove(window, at(90, 60));
    fireEvent.click(screen.getByRole("button", { name: "Fertig" }));
    fireEvent.pointerUp(window, at(90, 60));
    expect(place("sw-1")).toBe(before);
    expect(sent).toHaveLength(0);

    // Esc schließt erst die Karte, dann sperrt es wieder
    unlock();
    fireEvent.keyDown(node("sw-1"), { key: "Escape" });
    expect(screen.getByRole("button", { name: "Fertig" })).toBeVisible();
    fireEvent.keyDown(node("sw-1"), { key: "Escape" });
    expect(screen.queryByRole("button", { name: "Fertig" })).toBeNull();
    unlock();
    drag();
    await waitFor(() => expect(sent).toHaveLength(1));
  });

  it("hebt die Leitung unter der Maus hervor und nennt beide Enden", async () => {
    await open();
    const line = [...document.querySelectorAll(".topo-reach")].find(
      (path) => path.textContent === "core-1 – sw-1",
    )!;
    expect(document.querySelector(".topo-over")).toBeNull();
    fireEvent.pointerEnter(line);
    expect(document.querySelectorAll(".topo-over")).toHaveLength(1);
    fireEvent.pointerLeave(line);
    expect(document.querySelector(".topo-over")).toBeNull();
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

describe("Angaben zu einem Gerät", () => {
  const card = (name: string) => within(screen.getByRole("region", { name }));
  const tab = (name: string | RegExp) => fireEvent.click(screen.getByRole("tab", { name }));

  it("springt von Nachbar zu Nachbar und behält den Reiter", async () => {
    await open("?auswahl=5");
    tab("Leitungen (3)");
    fireEvent.click(card("sw-2").getByRole("button", { name: "sw-3" }));
    expect(window.location.search).toBe("?auswahl=6");
    expect(screen.getByRole("tab", { name: "Leitungen (1)" })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    expect(card("sw-3").getByRole("heading", { name: "sw-3" })).toHaveFocus();
    tab("Überblick");
    expect(card("sw-3").getByText("Kein zweiter Weg")).toBeVisible();
  });

  it("zeigt Adresse, Zuständige und Anschlüsse des Geräts", async () => {
    const port = (connected: boolean) => ({ connected });
    answers["/api/racks/geraete/4"] = {
      device: {
        name: "sw-1",
        model: "Beispiel 48",
        place: { rack: "Rack 1", unit: 12 },
        responsible: { department: { id: 1, name: "IT" } },
      },
      addresses: [
        { address: "10.0.0.9", management: false },
        { address: "10.0.0.4", management: true },
      ],
      can_see_addresses: true,
      firmware: "1.2",
      ports: [{ ports: [port(true), port(true), port(false)] }],
    };
    await open("?auswahl=4");
    expect(await card("sw-1").findByText("10.0.0.4")).toBeVisible();
    tab("Gerät");
    const panel = screen.getByRole("tabpanel", { name: "Gerät" });
    for (const text of ["Beispiel 48", "Rack 1, HE 12", "IT", "2 von 3 belegt", "1.2"]) {
      expect(within(panel).getByText(text)).toBeVisible();
    }
  });

  it("bleibt ohne die Angaben des Geräts benutzbar", async () => {
    await open("?auswahl=4");
    tab("Gerät");
    expect(await screen.findByText(/konnten nicht geladen werden/)).toBeVisible();
    expect(screen.getByRole("tabpanel")).toHaveTextContent("Switch 48");
  });

  it("sagt ohne bekannten Weg nichts über einen Ausfall", async () => {
    await open("?auswahl=7");
    expect(screen.getByRole("tabpanel")).toHaveTextContent("Lässt sich nicht sagen");
    expect(screen.getByRole("tabpanel")).toHaveTextContent("Es ist kein Kabel eingetragen");
    expect(screen.queryByText(/betroffen/)).toBeNull();
    tab("Leitungen");
    expect(screen.getByText("Noch ist keine Verbindung bekannt.")).toBeVisible();
  });

  it("gliedert viele Leitungen nach Räumen und durchsucht sie", async () => {
    const extra = Array.from({ length: 14 }, (_, index) =>
      unit(20 + index, `sw-x${index + 1}`, {
        up: [40 + index],
        room: index < 7 ? room(3, "Verteiler 3") : room(4, "Verteiler 4"),
      }),
    );
    const links = extra.map(({ id }, index) =>
      link(40 + index, 2, id, { ends: [`${index + 3}`, "49"] }),
    );
    await open("?auswahl=2", {
      ...NET,
      units: [...NET.units, ...extra],
      links: [...NET.links, ...links],
    });
    tab(/^Leitungen/);
    const folds = () =>
      [...document.querySelectorAll<HTMLDetailsElement>(".unit-fold")].map((fold) => [
        fold.querySelector("summary")?.textContent,
        fold.open,
      ]);
    expect(folds()).toEqual([
      ["Verteiler 1 2", false],
      ["Verteiler 3 7", false],
      ["Verteiler 4 7", false],
    ]);
    const search = screen.getByLabelText("Verbindung suchen");
    fireEvent.change(search, { target: { value: "sw-x12" } });
    expect(folds()).toEqual([["Verteiler 4 1", true]]);
    fireEvent.change(search, { target: { value: "nichts" } });
    expect(screen.getByText("Keine Treffer.")).toBeVisible();
  });

  it("öffnet die Tunnel auch ohne bekannte Gegenseite", async () => {
    const units = NET.units.map((one) => (one.id === 1 ? { ...one, tunnels: 1 } : one));
    answers["/api/racks/topologie/tunnel"] = [];
    await open("?auswahl=1", { ...NET, units });
    tab("VPN");
    fireEvent.click(screen.getByRole("button", { name: "Tunnel und Gegenseiten" }));
    expect(await screen.findByRole("dialog", { name: "VPN-Tunnel von fw-1" })).toBeVisible();
  });

  it("hält gleichnamige Räume auseinander und zählt „Ohne Raum“ nicht als Raum", async () => {
    const extra = [
      unit(20, "sw-x1", { room: room(8, "Kammer") }),
      unit(21, "sw-x2", { room: room(9, "Kammer", { site: "Gebäude B" }) }),
      unit(22, "sw-x3", { room: null }),
    ];
    const lost = (ids: number[]) => ({
      ...NET,
      units: [...NET.units.map((one) => (one.id === 4 ? { ...one, lost: ids } : one)), ...extra],
    });
    await open("?auswahl=4", lost([20, 21, 22]));
    expect(screen.getByRole("tabpanel")).toHaveTextContent(
      "3 Geräte ohne Netz in 2 Räumen, teils ohne Raum",
    );
    expect(screen.getByText(/^Kammer \(.*Gebäude B/)).toBeInTheDocument();
    cleanup();
    await open("?auswahl=4", lost([22]));
    expect(screen.getByRole("tabpanel")).toHaveTextContent("1 Gerät ohne Netz Betroffene");
  });

  it("nennt den Zustand am einzelnen Kabel, wenn er sich unterscheidet", async () => {
    const links = NET.links.map((one) => {
      const [plug] = one.plugs;
      return one.a === 2 && one.b === 5
        ? {
            ...one,
            plugs: [
              { ...plug!, b: "49", status: "beide" as const },
              { ...plug!, b: "50", status: "anders" as const },
            ],
          }
        : one;
    });
    await open("?auswahl=5", { ...NET, links });
    const row = card("sw-2").getByRole("button", { name: "core-1" }).closest("li")!;
    const ends = [...row.querySelectorAll(".cell-sub")].map((end) => end.textContent);
    expect(ends[0]).not.toContain("weicht ab");
    expect(ends[1]).toContain("weicht ab");
  });

  it("lässt die Adresse ohne das Recht „Netz“ weg", async () => {
    answers["/api/racks/geraete/4"] = {
      device: { name: "sw-1", model: "", place: null, responsible: {} },
      addresses: [],
      can_see_addresses: false,
      firmware: "",
      ports: [],
    };
    await open("?auswahl=4");
    await waitFor(() => expect(screen.queryByText("Adresse wird geladen …")).toBeNull());
    expect(document.querySelector(".unit-line")).toBeNull();
  });

  it("behält im Blatt der Liste Reiter und Fokus beim Sprung zum Nachbarn", async () => {
    await open("?darstellung=liste&auswahl=5");
    tab("Leitungen (3)");
    const jump = within(screen.getByRole("tabpanel")).getByRole("button", { name: "sw-3" });
    jump.focus();
    fireEvent.click(jump);
    const sheet = screen.getByRole("dialog", { name: "sw-3" });
    expect(within(sheet).getByRole("tab", { name: "Leitungen (1)" })).toHaveAttribute(
      "aria-selected",
      "true",
    );
    expect(sheet).toContainElement(document.activeElement as HTMLElement);
  });

  it("führt vom Hinweis zum Klären", async () => {
    answers[`/api/racks/topologie/klaeren/${NET.issues[0]!.key}`] = NOTHING;
    await open("?auswahl=5");
    fireEvent.click(screen.getByRole("button", { name: "Klären" }));
    expect(await screen.findByRole("dialog", { name: /^Zu klären: sw-2/ })).toBeVisible();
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
    expect(sheet).toHaveTextContent("sw-2Anschluss 49, dort 48, Verteiler 1");
    fireEvent.click(screen.getByRole("button", { name: "Im Netzplan zeigen" }));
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

describe("Zu klären entscheiden", () => {
  const KEY = NET.issues[0]!.key;
  const URL = `/api/racks/topologie/klaeren/${KEY}`;
  const detail: PointDetail = {
    can_take: true,
    problem: "",
    cable: "sw-2 (49) und core-2 (2)",
    removes: ["sw-2 (49) und core-1 (2)"],
    ends: [
      { device_id: 5, port_id: 51, title: "sw-2 (49)" },
      { device_id: 3, port_id: 32, title: "core-2 (2)" },
    ],
    gates: [],
    gate_problem: "",
    direct_problem: "",
    history: [],
  };
  const openPoint = async (more: Partial<PointDetail> = {}, data: Topology = NET) => {
    answers[URL] = { ...detail, ...more };
    await open(`?klaeren=${KEY}`, data);
    const dialog = await screen.findByRole("dialog", { name: /^Zu klären: sw-2/ });
    await within(dialog).findAllByText(/^(Noch keine Entscheidung.|bewusst so gelassen)$/);
    return within(dialog);
  };

  it("ändert das Kabel auf das Gelesene und nennt vorher, was wegfällt", async () => {
    const dialog = await openPoint();
    fireEvent.click(dialog.getByRole("radio", { name: /^Das Gelesene/ }));
    expect(dialog.getByText(/Dafür wird das Kabel zwischen/)).toHaveTextContent(
      "sw-2 (49) und core-1 (2) getrennt",
    );
    fireEvent.click(dialog.getByRole("button", { name: "Kabel ändern" }));
    expect(await screen.findByText(/Das Kabel ist eingetragen/)).toBeVisible();
    expect(sent).toEqual([
      {
        url: URL,
        body: {
          action: "uebernehmen",
          reason: "",
          read_at: null,
          cable: detail.cable,
          removes: detail.removes,
        },
      },
    ]);
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("führt zwischen zwei Räumen zu beiden Anschlüssen statt ein Kabel anzulegen", async () => {
    const dialog = await openPoint({
      can_take: false,
      problem: "Verschiedene Räume.",
      removes: [],
    });
    fireEvent.click(dialog.getByRole("radio", { name: /^Das Gelesene/ }));
    expect(dialog.getByText("Verschiedene Räume.")).toBeVisible();
    expect(dialog.getByRole("link", { name: "core-2 (2)" })).toHaveAttribute(
      "href",
      "/bestand/racks/geraete/3?anschluss=32",
    );
    expect(dialog.getByRole("button", { name: "Kabel eintragen" })).toBeDisabled();
  });

  it("lässt bewusst so und öffnet wieder", async () => {
    const kept = {
      direct: false,
      reason: "Gerät des Anbieters",
      by: "Ina Beispiel",
      by_oid: null,
      at: "2026-12-01T10:00:00Z",
    };
    const data = { ...NET, issues: [issue({ kept, found: "core-2" })] };
    const history = [
      {
        at: kept.at,
        action: "gelassen" as const,
        entered: "",
        found: "core-2",
        reason: kept.reason,
        by: kept.by,
        by_oid: null,
      },
    ];
    const dialog = await openPoint({ history }, data);
    expect(dialog.getAllByText("Gerät des Anbieters")[0]).toBeVisible();
    expect(dialog.queryByRole("radio")).toBeNull();
    fireEvent.click(dialog.getByRole("button", { name: "Wieder öffnen" }));
    const ask = within(await screen.findByRole("alertdialog"));
    fireEvent.click(ask.getAllByRole("button", { name: /öffnen/i }).at(-1)!);
    expect(await screen.findByText(/ist wieder offen/)).toBeVisible();
    expect(sent[0]?.body).toMatchObject({ action: "oeffnen" });
    fireEvent.click(screen.getByRole("button", { name: "Bewusst so gelassen" }));
    expect(screen.getByRole("region", { name: "Zu klären" })).toHaveTextContent("Nichts offen.");
    expect(node("sw-2").getAttribute("aria-label")).not.toContain("zu klären");
  });

  it("nennt das Gerät, das so heißt, aber als etwas anderes eingetragen ist", async () => {
    const namesake = { device_id: 77, name: "sw-neu", kind_text: "Server", can_edit: true };
    const data = { ...NET, issues: [issue({ kind: "unbekannt", found: "SW-neu", namesake })] };
    const dialog = await openPoint({ can_take: false }, data);
    expect(
      dialog.getByText(/Ein Gerät mit diesem Namen gibt es, aber als „Server“\./),
    ).toBeVisible();
    expect(dialog.queryByText(/ist nicht eingetragen/)).toBeNull();
    const href = "/bestand/racks/geraete/77";
    expect(dialog.getByRole("link", { name: "sw-neu" })).toHaveAttribute("href", href);
    // Anlegen ginge nicht: Den Namen gibt es schon
    expect(dialog.queryByRole("radio", { name: /^Gerät anlegen/ })).toBeNull();
    fireEvent.click(dialog.getByRole("radio", { name: /^Art am Gerät ändern/ }));
    expect(dialog.getByRole("link", { name: "Gerät öffnen" })).toHaveAttribute("href", href);
    expect(dialog.getByText(/Stell die Art am Gerät/)).toBeVisible();
  });

  it("lässt bei anderem vollen Namen auch anlegen und nennt den fremden Bereich", async () => {
    const namesake = { device_id: 77, name: "sw-neu", kind_text: "Server", can_edit: false };
    const found = "sw-neu.example.com";
    const data = { ...NET, issues: [issue({ kind: "unbekannt", found, namesake })] };
    const dialog = await openPoint({ can_take: false }, data);
    expect(dialog.getByRole("radio", { name: /^Gerät anlegen/ })).toBeVisible();
    fireEvent.click(dialog.getByRole("radio", { name: /^Art am Gerät ändern/ }));
    expect(dialog.getByText(/gehört zu einem Bereich, den du nicht pflegst/)).toBeVisible();
    expect(dialog.queryByText(/Stell die Art am Gerät/)).toBeNull();
  });

  it("legt ein unbekanntes Gerät mit dem gemeldeten Namen an", async () => {
    const data = { ...NET, issues: [issue({ kind: "unbekannt", found: "sw-neu" })] };
    const dialog = await openPoint({ can_take: false }, data);
    fireEvent.click(dialog.getByRole("radio", { name: /^Gerät anlegen/ }));
    Object.assign(answers, {
      "/api/racks/modelle": {
        models: [],
        roles: [],
        manufacturers: [],
        kinds: [
          { key: "server", name: "Server", rule: "aktiv" },
          { key: "switch", name: "Switch", rule: "aktiv" },
        ],
        fields: [],
        inventory_models: [],
        can_create_roles: false,
        role_areas: [],
        can_create: true,
        can_manage: false,
      },
      "/api/racks": {
        racks: [],
        rooms: [],
        areas: [],
        own_areas: [],
        departments: [],
        without_area: true,
        can_create: true,
        can_manage: false,
      },
    });
    fireEvent.click(dialog.getByRole("button", { name: "Gerät anlegen" }));
    expect(await screen.findByDisplayValue("sw-neu")).toBeVisible();
    // Aus dem Netzplan heraus ist die naheliegende Art schon gewählt
    expect(screen.getByLabelText(/^Art/)).toHaveValue("switch");
    // „Anlegen und nächstes eintragen“ öffnet die Maske leer und wieder bedienbar
    const again = () => screen.getByRole("button", { name: "Anlegen und nächstes eintragen" });
    for (const name of ["sw-neu", "sw-zwei"]) {
      fireEvent.change(screen.getByLabelText(/^Name des Modells/), { target: { value: name } });
      fireEvent.change(screen.getByLabelText(/^Name(?! des)/), { target: { value: name } });
      fireEvent.click(again());
      expect(await screen.findByText(`${name} ist angelegt.`)).toBeVisible();
      expect(again()).toBeEnabled();
      expect(screen.getByLabelText(/^Name(?! des)/)).toHaveValue("");
      expect(screen.getByLabelText(/^Art/)).toHaveValue("switch");
    }
    expect(sent.map(({ body }) => (body as { name: string }).name)).toEqual(["sw-neu", "sw-zwei"]);
  });

  const far = { ...NET, issues: [issue({ kind: "entfernt", found: "core-2, 2", found_id: 3 })] };

  it("trägt bei einem anderen Standort das Kabel zur Firewall ein", async () => {
    const dialog = await openPoint({ gates: [{ port_id: 11, title: "fw-1, Anschluss 3" }] }, far);
    expect(dialog.getByText(/von einem anderen Standort/)).toBeVisible();
    fireEvent.click(dialog.getByRole("radio", { name: /^Geht über die Firewall/ }));
    const save = dialog.getByRole("button", { name: "Kabel eintragen" });
    expect(save).toBeDisabled();
    fireEvent.change(dialog.getByRole("combobox"), { target: { value: "11" } });
    fireEvent.click(save);
    expect(await screen.findByText(/Das Kabel zur Firewall ist eingetragen/)).toBeVisible();
    expect(sent[0]?.body).toMatchObject({ action: "firewall", gate_port_id: 11 });
  });

  it("führt ohne freien Anschluss der Firewall zum eigenen Anschluss", async () => {
    const dialog = await openPoint({ gate_problem: "Hier steht keine Firewall." }, far);
    fireEvent.click(dialog.getByRole("radio", { name: /^Geht über die Firewall/ }));
    expect(dialog.getByText("Hier steht keine Firewall.")).toBeVisible();
    expect(dialog.getByRole("link", { name: "sw-2 (49)" })).toBeVisible();
    expect(dialog.queryByRole("button", { name: "Kabel eintragen" })).toBeNull();
  });

  it("bestätigt eine direkte Leitung und nennt sie danach so", async () => {
    const dialog = await openPoint({}, far);
    fireEvent.click(dialog.getByRole("radio", { name: /^Direkte Leitung/ }));
    fireEvent.click(dialog.getByRole("button", { name: "Leitung bestätigen" }));
    expect(await screen.findByText(/Die Leitung steht jetzt im Plan/)).toBeVisible();
    expect(sent[0]?.body).toMatchObject({ action: "direkt" });
  });

  it("zeigt eine bestätigte Leitung mit „Wieder öffnen“", async () => {
    const kept = { direct: true, reason: "", by: "Ina", by_oid: null, at: "2026-12-01T10:00:00Z" };
    answers[URL] = detail;
    await open(`?klaeren=${KEY}`, { ...far, issues: [{ ...far.issues[0]!, kept }] });
    const dialog = within(await screen.findByRole("dialog", { name: /^Zu klären: sw-2/ }));
    expect(await dialog.findByText(/Als direkte Leitung bestätigt/)).toBeVisible();
    expect(dialog.queryByText(/bewusst so gelassen/i)).toBeNull();
    expect(dialog.getByRole("button", { name: "Wieder öffnen" })).toBeVisible();
  });

  it("bestätigt keine Leitung, der ein Kabel widerspricht", async () => {
    const dialog = await openPoint({ direct_problem: "Dort steckt ein Kabel zu „srv-1“." }, far);
    fireEvent.click(dialog.getByRole("radio", { name: /^Direkte Leitung/ }));
    expect(dialog.getByText(/Kabel zu „srv-1“\. Ändere oder trenne es zuerst/)).toBeVisible();
    expect(dialog.queryByRole("button", { name: "Leitung bestätigen" })).toBeNull();
  });

  it("überspringt nach dem Bestätigen das andere Ende derselben Leitung", async () => {
    const [here] = far.issues;
    const back = { ...here!, key: "e".repeat(32), unit_id: 3, found_id: here!.unit_id };
    const other = { ...here!, key: "f".repeat(32), port: "7", found_id: 1 };
    answers[`/api/racks/topologie/klaeren/${other.key}`] = detail;
    const dialog = await openPoint({}, { ...far, issues: [here!, back, other] });
    fireEvent.click(dialog.getByRole("radio", { name: /^Direkte Leitung/ }));
    fireEvent.click(dialog.getByRole("button", { name: "Leitung bestätigen" }));
    await waitFor(() => expect(window.location.search).toBe(`?klaeren=${other.key}`));
    expect(await screen.findByRole("radio", { name: /^Direkte Leitung/ })).not.toBeChecked();
  });

  it("listet bestätigte Leitungen getrennt von Ausnahmen", async () => {
    const kept = { direct: true, reason: "", by: "Ina", by_oid: null, at: "2026-12-01T10:00:00Z" };
    await open("", { ...far, issues: [{ ...far.issues[0]!, kept }] });
    fireEvent.click(screen.getByRole("button", { name: "Direkte Leitungen" }));
    const card = screen.getByRole("region", { name: "Zu klären" });
    expect(card).toHaveTextContent("Direkte Leitungen (1)");
    expect(card).toHaveTextContent("Direkte Leitung zu core-2, 2, von Hand bestätigt.");
    expect(card).not.toHaveTextContent("Bewusst so gelassen");
  });

  it("zeigt ohne Pflegerecht nur an", async () => {
    const dialog = await openPoint({}, { ...NET, issues: [issue({ can_edit: false })] });
    expect(dialog.queryByRole("radio")).toBeNull();
    expect(dialog.queryByRole("button", { name: /Kabel/ })).toBeNull();
  });
});

describe("Als Kabel übernehmen", () => {
  const link = (port_id: number) => ({ device_id: port_id, port_id, title: `Gerät ${port_id}` });
  const offer = (a: number, b: number, state: string, more = {}) => ({
    a: `Gerät ${a}`,
    b: `Gerät ${b}`,
    a_link: link(a),
    b_link: link(b),
    state,
    problem: "",
    rooms: ["Raum 1"],
    ...more,
  });

  it("trägt nur Gewähltes aus demselben Raum ein", async () => {
    const KABEL = "/api/racks/topologie/kabel";
    answers[KABEL] = [
      offer(1, 2, "geht"),
      offer(3, 4, "geht"),
      offer(5, 6, "raum", { rooms: ["Raum 1", "Raum 2"] }),
      offer(7, 8, "nicht", { problem: "Dort steckt schon ein Kabel." }),
    ];
    await open("", { ...NET, without_cable: 4 });
    fireEvent.click(screen.getByRole("button", { name: "Als Kabel übernehmen" }));
    const dialog = within(await screen.findByRole("dialog", { name: "Als Kabel übernehmen" }));
    expect(await dialog.findAllByRole("checkbox")).toHaveLength(2);
    expect(dialog.getByRole("group", { name: "Zwischen zwei Räumen (1)" })).toHaveTextContent(
      "Raum 1 und Raum 2",
    );
    expect(dialog.getByRole("link", { name: "Gerät 7" })).toBeVisible();
    fireEvent.click(dialog.getByRole("checkbox", { name: /Gerät 3/ }));
    answers[KABEL] = { affected: 1, skipped: 0 };
    fireEvent.click(dialog.getByRole("button", { name: "1 Kabel eintragen" }));
    expect(await screen.findByText("1 Kabel eingetragen.")).toBeVisible();
    expect(sent).toEqual([{ url: KABEL, body: { pairs: [[1, 2]] } }]);
  });
});

const NO_WAY = {
  way: "",
  way_name: "",
  seen_way: "",
  way_by: "",
  way_by_oid: null,
  way_at: null,
} as const;

describe("Internet", () => {
  const withExits = (exits: Topology["units"][number]["exits"]): Topology => ({
    ...NET,
    units: NET.units.map((one) => (one.name === "fw-1" ? { ...one, exits } : one)),
  });
  const legend = () => screen.getAllByRole("listitem").map((entry) => entry.textContent.trim());

  it("zeigt je Leitung eine Linie und nennt sie in Karte und Liste", async () => {
    const data = withExits([
      { interface: "wan1", alias: "DSL" },
      { interface: "wan2", alias: "" },
    ]);
    await open("", data);
    expect(
      document.querySelectorAll('.topo-link[data-farbe="internet"]:not([data-stand])'),
    ).toHaveLength(2);
    expect(screen.getByText("fw-1 – Internet über DSL (wan1)")).toBeInTheDocument();
    expect(legend()).toContain("Internet");
    fireEvent.click(node("fw-1"));
    const card = screen.getByRole("region", { name: "fw-1" });
    expect(card).toHaveTextContent("DSL (wan1)wan2");
    cleanup();
    await open("?darstellung=liste", data);
    expect(screen.getByRole("row", { name: /^fw-1/ })).toHaveTextContent(
      "Internet über DSL (wan1), wan2",
    );
  });

  it("zeichnet ohne eigenen Ausgang nichts und sagt es in der Karte", async () => {
    await open("?auswahl=1", withExits([]));
    expect(screen.queryByText(/^fw-1 – Internet/)).toBeNull();
    expect(screen.getByRole("region", { name: "fw-1" })).toHaveTextContent("Kein eigener Ausgang");
  });

  it("bleibt bei „angenommen“, wenn es nicht zu erkennen ist", async () => {
    await open("?auswahl=1", withExits(null));
    expect(screen.getByText("fw-1 – Internet (angenommen)")).toBeInTheDocument();
    expect(legend()).toContain("Internet (angenommen)");
    expect(screen.getByRole("region", { name: "fw-1" })).toHaveTextContent(
      "Angenommen, die Werkbank erkennt es hier nicht.",
    );
  });
});

describe("VPN-Tunnel", () => {
  const URL = "/api/racks/topologie/tunnel";
  const VPN: Topology = {
    ...NET,
    units: [
      ...NET.units.map((entry) => (entry.id === 1 ? { ...entry, tunnels: 2 } : entry)),
      unit(8, "fw-2", {
        kind: "firewall",
        depth: 0,
        tunnels: 1,
        room: room(9, "Technik", { site_id: 2, site: "Gebäude B" }),
      }),
    ],
    tunnels: [{ a: 1, b: 8, names_a: ["vpn-b"], names_b: ["vpn-a"], way: "", way_name: "" }],
    tunnels_open: 1,
  };
  const row = (gate: number, name: string, more: Partial<TunnelRow> = {}): TunnelRow => ({
    gate_id: gate,
    unit_id: gate,
    name,
    interface: "wan1",
    remote: "",
    state: "offen",
    peer_id: null,
    peer: "",
    by: "",
    by_oid: null,
    at: null,
    can_edit: true,
    ...NO_WAY,
    ...more,
  });
  const ROWS = [
    row(1, "vpn-b", { state: "erkannt", peer: "fw-2", peer_id: 8 }),
    row(1, "einwahl"),
    row(8, "vpn-a", { state: "erkannt", peer: "fw-1", peer_id: 1 }),
    row(8, "vpn-c", { state: "fehlt", peer: "fg-c" }),
  ];

  it("zeichnet Tunnel gestrichelt und nennt sie auf der Karte, nicht als Leitung", async () => {
    await open("", VPN);
    expect(document.querySelectorAll('.topo-link[data-farbe="vpn"]')).toHaveLength(1);
    expect(screen.getByText("VPN-Tunnel")).toBeVisible();
    fireEvent.click(node("fw-1"));
    const card = screen.getByRole("region", { name: "fw-1" });
    fireEvent.click(within(card).getByRole("tab", { name: "VPN (1)" }));
    expect(card).toHaveTextContent("fw-2Gebäude B, Tunnel vpn-b, dort vpn-a");
    // Die andere Firewall bleibt lesbar, zählt aber nicht zum Ausfall
    expect(tone("fw-2")).toBeNull();
    fireEvent.click(node("sw-1"));
    expect(document.querySelector('[data-farbe="vpn"]')).toHaveAttribute("data-ton", "blass");
  });

  it("zeichnet zwei Wege zum selben Standort getrennt und nennt sie überall", async () => {
    const [one] = VPN.tunnels;
    const two: Topology = {
      ...VPN,
      tunnels: [
        { ...one!, names_a: ["metro-b"], way: "eigen", way_name: "Metro" },
        { ...one!, way: "internet" },
      ],
    };
    await open("", two);
    expect(document.querySelectorAll('.topo-link[data-farbe="vpn"]')).toHaveLength(1);
    expect(document.querySelectorAll('.topo-link[data-farbe="vpn-eigen"]')).toHaveLength(1);
    const legend = screen.getAllByRole("listitem").map((entry) => entry.textContent.trim());
    expect(legend).toEqual(expect.arrayContaining(["VPN über Metro", "VPN über Internet"]));
    fireEvent.click(node("fw-1"));
    const card = screen.getByRole("region", { name: "fw-1" });
    fireEvent.click(within(card).getByRole("tab", { name: "VPN (2)" }));
    expect(card).toHaveTextContent("fw-2Gebäude B, über Metro, Tunnel metro-b, dort vpn-a");
    expect(card).toHaveTextContent("fw-2Gebäude B, über Internet, Tunnel vpn-b, dort vpn-a");
    cleanup();
    await open("?darstellung=liste", two);
    const row = screen.getByRole("row", { name: /^fw-2/ });
    expect(row).toHaveTextContent("VPN zu fw-1, über Metro");
    expect(row).toHaveTextContent("VPN zu fw-1, über Internet");
  });

  it("legt fest, worüber ein Tunnel läuft, nur für Tunnel mit Gegenseite im Plan", async () => {
    answers[URL] = [
      row(1, "vpn-b", {
        ...{ state: "erkannt", peer: "fw-2", peer_id: 8, remote: "192.0.2.8" },
        ...{ way: "internet", seen_way: "internet" },
      }),
      row(1, "fest", {
        ...{ state: "erkannt", peer: "fw-2", peer_id: 8, can_edit: false },
        ...{ way: "eigen", way_name: "Metro", seen_way: "eigen" },
      }),
      row(1, "einwahl"),
    ];
    await open("?auswahl=1", VPN);
    fireEvent.click(screen.getByRole("tab", { name: "VPN (1)" }));
    fireEvent.click(screen.getByRole("button", { name: "Tunnel und Gegenseiten" }));
    const dialog = within(await screen.findByRole("dialog", { name: "VPN-Tunnel von fw-1" }));
    const choice = await dialog.findByLabelText("vpn-b: läuft über");
    expect(choice).toHaveDisplayValue("Automatisch: Internet");
    expect(choice).toHaveAccessibleDescription("Gegenstelle 192.0.2.8, an wan1");
    expect(dialog.queryByLabelText("einwahl: läuft über")).toBeNull();
    expect(dialog.queryByLabelText("fest: läuft über")).toBeNull();
    expect(dialog.getByText("läuft über Metro")).toBeVisible();
    fireEvent.change(choice, { target: { value: "eigen" } });
    fireEvent.click(dialog.getByRole("button", { name: "Speichern" }));
    expect(await screen.findByText("Die Angaben zu den Tunneln sind gespeichert.")).toBeVisible();
    expect(sent).toEqual([
      { url: `${URL}/weg`, body: { gate_id: 1, tunnel: "vpn-b", way: "eigen" } },
    ]);
  });

  it("nennt Tunnel in der Liste und findet sie über die Suche", async () => {
    await open("?darstellung=liste", VPN);
    expect(screen.getByRole("row", { name: /^fw-2/ })).toHaveTextContent("VPN zu fw-1");
    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "vpn-a" } });
    await waitFor(() => expect(screen.queryByRole("row", { name: /^fw-1/ })).toBeNull());
    expect(screen.getByRole("row", { name: /^fw-2/ })).toBeVisible();
  });

  it("ordnet die Gegenseite zu, offene Tunnel zuerst", async () => {
    answers[URL] = ROWS;
    await open("", VPN);
    fireEvent.click(screen.getByRole("button", { name: "VPN zuordnen" }));
    const dialog = within(await screen.findByRole("dialog", { name: "VPN-Tunnel" }));
    const choice = await dialog.findByLabelText("fw-1, einwahl");
    expect(choice).toHaveAccessibleDescription("Einwahl, ohne feste Adresse, an wan1");
    // Nur Firewalls und Router, nicht die eigene
    expect(
      within(choice)
        .getAllByRole("option")
        .map((entry) => entry.textContent),
    ).toEqual(["Gegenseite unbekannt", "fw-2, Gebäude B", "Gehört nicht zu uns"]);
    expect(dialog.getAllByText(/^verbunden mit/)).toHaveLength(2);
    expect(dialog.getByText(/^führt zu fg-c\./)).toHaveTextContent("„Gefundene Geräte“");
    expect(dialog.getByRole("button", { name: "Speichern" })).toBeDisabled();
    fireEvent.change(choice, { target: { value: "8" } });
    fireEvent.click(dialog.getByRole("button", { name: "Speichern" }));
    expect(await screen.findByText("Die Angaben zu den Tunneln sind gespeichert.")).toBeVisible();
    expect(sent).toEqual([
      { url: URL, body: { gate_id: 1, tunnel: "einwahl", state: "zugeordnet", peer_id: 8 } },
    ]);
  });

  it("zeigt von der Karte aus nur die Tunnel dieser Firewall und bleibt bei Fehlern offen", async () => {
    answers[URL] = ROWS;
    await open("?auswahl=1", VPN);
    fireEvent.click(screen.getByRole("tab", { name: /^VPN/ }));
    fireEvent.click(screen.getByRole("button", { name: "Tunnel und Gegenseiten" }));
    const dialog = within(await screen.findByRole("dialog", { name: "VPN-Tunnel von fw-1" }));
    const choice = await dialog.findByLabelText("einwahl");
    expect(dialog.queryByText("vpn-a")).toBeNull();
    refuse = 409;
    fireEvent.change(choice, { target: { value: "fremd" } });
    fireEvent.click(dialog.getByRole("button", { name: "Speichern" }));
    expect(await dialog.findByText("Nicht erlaubt.")).toBeVisible();
    expect(sent.at(-1)?.body).toMatchObject({ state: "fremd", peer_id: null });
    expect(choice).toHaveValue("fremd");
  });

  it("bietet das Zuordnen nur an, wenn man pflegt und etwas offen ist", async () => {
    await open("", { ...VPN, can_edit: false });
    expect(screen.queryByRole("button", { name: "VPN zuordnen" })).toBeNull();
    cleanup();
    await open("", { ...VPN, tunnels_open: 0 });
    expect(screen.queryByRole("button", { name: "VPN zuordnen" })).toBeNull();
  });
});

describe("HA-Verbund", () => {
  it("steht in einem Raum als ein Gerät und nennt, was nur an einem Mitglied hängt", async () => {
    await open("", haNet(false));
    const both = screen.getByRole("button", { name: /^fw-a \/ fw-b, .*aktiv ist fw-a/ });
    expect(both).toHaveTextContent("HA");
    fireEvent.click(both);
    const card = screen.getByRole("region", { name: "fw-a / fw-b" });
    expect(card).toHaveTextContent("HA-Verbund aus 2 Firewalls");
    expect(card).toHaveTextContent("Nur fw-a fw-b übernimmt");
    expect(card).toHaveTextContent("Nur fw-b1 Gerät ohne Netz in Verteiler 3");
    expect(card).toHaveTextContent("Ganzer Verbund2 Geräte ohne Netz in 2 Räumen");
    fireEvent.click(within(card).getByRole("tab", { name: "Gerät" }));
    expect(card).toHaveTextContent("fw-aHAaktiv beim letzten Abruf");
    fireEvent.click(within(card).getByRole("tab", { name: "VPN (1)" }));
    expect(card).toHaveTextContent("fw-fernTunnel fern, dort hq");
    expect(
      ["fw-a öffnen", "fw-b öffnen"].map((name) =>
        within(card).getByRole("link", { name }).getAttribute("href"),
      ),
    ).toEqual(["/bestand/racks/geraete/1", "/bestand/racks/geraete/2"]);
    expect(document.querySelector(".topo-ha")).toBeNull();
  });

  it("findet das zweite Mitglied auch über eine alte Adresse", async () => {
    await open("?auswahl=2", haNet(false));
    expect(screen.getByRole("region", { name: "fw-a / fw-b" })).toBeVisible();
  });

  it("bleibt in zwei Räumen zwei Geräte mit einer Linie, Tunnel gelten für beide", async () => {
    await open("", haNet(true));
    expect(document.querySelectorAll(".topo-ha")).toHaveLength(1);
    expect(screen.getByText("HA-Verbund", { selector: "li" })).toBeVisible();
    expect(node("fw-a")).toHaveTextContent("HA, aktiv");
    expect(node("fw-b")).toHaveTextContent("HA, wartet");
    fireEvent.click(node("fw-b"));
    const card = screen.getByRole("region", { name: "fw-b" });
    expect(card).toHaveTextContent("Firewall im HA-Verbund");
    fireEvent.click(within(card).getByRole("tab", { name: "VPN (1)" }));
    expect(card).toHaveTextContent("fw-fernTunnel fern, dort hq");
    expect(["fw-b", "fw-a", "fw-fern", "sw-b", "sw-a"].map(tone)).toEqual([
      "wahl",
      null,
      null,
      "aus",
      "blass",
    ]);
  });

  it("sagt ohne Leserecht für die FortiGates nicht, welches Mitglied aktiv ist", async () => {
    await open("", haNet(true, false));
    expect(document.body).not.toHaveTextContent(/HA, (aktiv|wartet)/);
    fireEvent.click(node("fw-a"));
    fireEvent.click(screen.getByRole("tab", { name: "Gerät" }));
    expect(screen.getByRole("tabpanel")).not.toHaveTextContent(/aktiv|wartet/);
    // Das andere Mitglied steht mit seinem Raum da und ist einen Klick entfernt
    expect(screen.getByRole("tabpanel")).toHaveTextContent("Verbund mitfw-bTechnik 2");
    fireEvent.click(within(screen.getByRole("tabpanel")).getByRole("button", { name: "fw-b" }));
    expect(window.location.search).toBe("?auswahl=2");
  });

  it("bietet ihn als Gegenseite nur einmal an", async () => {
    const row: TunnelRow = {
      gate_id: 9,
      unit_id: 5,
      name: "hq",
      interface: "wan1",
      remote: "",
      state: "offen",
      peer_id: null,
      peer: "",
      by: "",
      by_oid: null,
      at: null,
      can_edit: true,
      ...NO_WAY,
    };
    await open("?auswahl=5", { ...haNet(true), tunnels_open: 1 });
    answers["/api/racks/topologie/tunnel"] = [row];
    fireEvent.click(screen.getByRole("tab", { name: /^VPN/ }));
    fireEvent.click(screen.getByRole("button", { name: "Tunnel und Gegenseiten" }));
    const choice = await screen.findByLabelText("hq");
    expect([...choice.querySelectorAll("option")].map((option) => option.textContent)).toEqual([
      "Gegenseite unbekannt",
      "fw-a / fw-b, Gebäude A",
      "Gehört nicht zu uns",
    ]);
  });

  it("nennt in der Liste den Ausfall je Mitglied und für den Verbund", async () => {
    await open("?darstellung=liste", haNet(false));
    const line = screen.getByRole("row", { name: /^fw-a \/ fw-b/ });
    expect(line).toHaveTextContent("nur fw-a: der Verbund läuft weiter");
    expect(line).toHaveTextContent("nur fw-b: 1 weiteres Gerät ohne Netz");
    expect(line).toHaveTextContent("ganzer Verbund: 2 weitere Geräte ohne Netz");
  });
});

describe("Ausfall eines Raums", () => {
  it("zeigt nach einem Klick auf den Raum, wer ohne Netz ist und wer weiterläuft", async () => {
    await open("", haNet(true));
    fireEvent.click(node("fw-b"));
    fireEvent.click(screen.getByRole("button", { name: "Ausfall von Technik 2 zeigen" }));
    expect(window.location.search).toBe("?raum=2");
    const card = screen.getByRole("region", { name: "Technik 2" });
    expect(card).toHaveTextContent(
      "Fällt der ganze Raum aus, fehlt sein Gerät. Außerdem ist 1 weiteres Gerät ohne Netz (Verteiler 3).",
    );
    expect(card).toHaveTextContent(
      "fw-a aus dem HA-Verbund steht in „Technik 1“ und läuft weiter.",
    );
    expect(["fw-b", "sw-b", "sw-a"].map(tone)).toEqual(["wahl", "aus", "blass"]);
    fireEvent.click(within(card).getByRole("button", { name: "sw-b" }));
    expect(window.location.search).toBe("?auswahl=4");
    // Klick auf den Namen des Raums im Plan
    fireEvent.click(document.querySelector('[data-raum="3"]')!);
    expect(screen.getByRole("region", { name: "Verteiler 3" })).toHaveTextContent(
      "In anderen Räumen verliert kein Switch das Netz.",
    );
    fireEvent.keyDown(screen.getByRole("region", { name: "Verteiler 3" }), { key: "Escape" });
    expect(window.location.search).toBe("");
  });

  it("öffnet in der Liste als Blatt", async () => {
    await open("?darstellung=liste&raum=2", haNet(true));
    const sheet = screen.getByRole("dialog", { name: "Technik 2" });
    expect(sheet).toHaveTextContent("Außerdem ist 1 weiteres Gerät ohne Netz");
    fireEvent.click(screen.getByRole("button", { name: "Im Netzplan zeigen" }));
    expect(screen.getByRole("region", { name: "Technik 2" })).toBeVisible();
  });
});
