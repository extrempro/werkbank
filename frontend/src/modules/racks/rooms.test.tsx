import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ListedRack, RacksData, Run, TechRoom } from "./api";
import { MOST_ROOMS } from "./cableRooms";
import { RacksPage } from "./RacksPage";
import { gapsOf, slotHits } from "./rackSpace";
import { linkedRooms, matchesRoom, roomsBySite } from "./roomList";
import { RoomChoice, RoomSwitch } from "./RoomPicker";

const own: TechRoom = {
  id: 1,
  name: "0.01",
  description: "Technik",
  kind: "serverraum",
  floor_id: 1,
  floor: "EG",
  section: "Haus A",
  site_id: 1,
  site: "Standort A, Beispielstadt",
};
const closet = (id: number, name: string, more: Partial<TechRoom> = {}): TechRoom => ({
  ...own,
  id,
  name,
  description: "",
  kind: "verteiler",
  ...more,
});
const near = closet(2, "1.09", { section: "Haus B", floor: "1. OG" });
const far = closet(3, "2.01", { site_id: 2, site: "Standort B, Beispielstadt" });
const lonely = closet(4, "3.01");
const bare = closet(5, "4.01");
const slot = (id: number, name: string, unit: number | null, units = 1) => ({
  id,
  name,
  unit,
  units,
  active: true,
});
const rackIn = (room: TechRoom, more: Partial<ListedRack> = {}) =>
  ({
    id: room.id,
    name: `R${room.id}`,
    room,
    units: 10,
    used: 0,
    gap: 10,
    devices: 0,
    slots: [],
    position: null,
    area: null,
    responsible: null,
    note: "",
    can_edit: false,
    created_at: "2026-01-01T00:00:00Z",
    ...more,
  }) as unknown as ListedRack;
const run = (id: number, a: TechRoom | null, b: TechRoom | null, kind_text = "LWL") =>
  ({ id, kind_text, a: { room: a }, b: { room: b } }) as Run;
const runs = [
  run(1, own, near),
  run(2, near, own, "Kupfer (RJ45)"),
  run(3, own, far),
  run(4, own, own),
  run(5, own, null),
];

let data: RacksData;
let runsStatus = 200;
beforeEach(() => {
  runsStatus = 200;
  data = {
    sites: [
      { id: 1, name: "Standort A, Beispielstadt", short: "Standort A", color: "blau" },
      { id: 2, name: "Standort B, Beispielstadt", short: "Standort B", color: "petrol" },
    ],
    areas: [],
    own_areas: [],
    departments: [],
    without_area: false,
    can_create: false,
    can_manage: false,
    racks: [own, near, far, lonely].map((room) => rackIn(room)),
    rooms: [near, own, lonely, bare, far],
  };
  vi.stubGlobal("matchMedia", () => ({
    matches: false,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  }));
  vi.stubGlobal(
    "fetch",
    vi.fn((path: string) => {
      const isRuns = path === "/api/racks/strecken";
      return Promise.resolve(
        new Response(JSON.stringify(isRuns ? { runs, can_create: false } : data), {
          status: isRuns ? runsStatus : 200,
          headers: { "Content-Type": "application/json" },
        }),
      );
    }),
  );
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  window.localStorage.clear();
  window.history.replaceState(null, "", "/");
});

describe("Räume ordnen und finden", () => {
  it("zählt nur Strecken zwischen zwei Räumen als Verbindung", () => {
    const links = linkedRooms(runs, own.id);
    expect([...links.keys()]).toEqual([2, 3]);
    expect(links.get(2)).toEqual({ runs: 2, kinds: ["LWL", "Kupfer (RJ45)"] });
    expect(linkedRooms(runs, lonely.id).size).toBe(0);
  });

  it("ordnet je Standort, Serverräume zuerst, sonst wie der Server", () => {
    const sites = roomsBySite([near, own, lonely, far]);
    expect(sites.map((site) => site.rooms.map((room) => room.id))).toEqual([[1, 2, 4], [3]]);
  });

  it("sucht jedes Wort; ein einzelner Buchstabe gehört zum Wort davor", () => {
    expect(matchesRoom(near, "haus b 1.09")).toBe(true);
    expect(matchesRoom(near, "verteiler STANDORT a")).toBe(true);
    // „Beispielstadt“ enthält ein „b“, gemeint ist aber Haus B
    expect(matchesRoom(own, "haus b")).toBe(false);
    expect(matchesRoom(own, "")).toBe(true);
  });
});

describe("Raum wechseln", () => {
  const open = async (display: "racks" | "kabel" | "3d" = "kabel") => {
    render(<RoomSwitch own={own} display={display} />);
    fireEvent.click(screen.getByRole("button", { name: "Serverraum 0.01, Raum wechseln" }));
    return screen.findByRole("region", { name: "Verbundene Räume" });
  };

  it("zeigt verbundene Räume zuerst und behält die Darstellung", async () => {
    const linked = await open();
    expect(within(linked).getByRole("link", { name: /1\.09.*2 feste Leitungen/ })).toHaveAttribute(
      "href",
      "/bestand/racks/raum/2?ansicht=kabel",
    );
    // Am anderen Standort steht dieser dabei
    expect(within(linked).getByRole("link", { name: /2\.01/ })).toHaveTextContent("Standort B");
    const all = screen.getByRole("region", { name: "Alle Räume" });
    expect(linked.compareDocumentPosition(all)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    expect(within(all).getByRole("link", { name: /0\.01/ })).toHaveAttribute(
      "aria-current",
      "page",
    );
    // Der eigene Standort ist offen, andere klappt man auf
    expect(within(all).queryByRole("link", { name: /2\.01/ })).toBeNull();
    fireEvent.click(within(all).getByRole("button", { name: /Standort B/ }));
    expect(within(all).getByRole("link", { name: /2\.01/ })).toBeInTheDocument();
  });

  it("sucht über alle Standorte und geht mit den Pfeiltasten durch die Treffer", async () => {
    await open("racks");
    const search = screen.getByRole("searchbox", { name: "Raum suchen" });
    expect(search).toHaveFocus();
    fireEvent.change(search, { target: { value: "2.01" } });
    const hit = screen.getByRole("link", { name: /2\.01/ });
    expect(hit).toHaveAttribute("href", "/bestand/racks/raum/3");
    fireEvent.keyDown(search, { key: "ArrowDown" });
    expect(hit).toHaveFocus();
    fireEvent.keyDown(hit, { key: "ArrowUp" });
    expect(search).toHaveFocus();
    fireEvent.change(search, { target: { value: "gibt es nicht" } });
    expect(screen.getByText("Kein Raum passt dazu.")).toBeInTheDocument();
  });

  it("sagt, wenn die Räume nicht laden", async () => {
    runsStatus = 500;
    render(<RoomSwitch own={own} display="racks" />);
    fireEvent.click(screen.getByRole("button", { name: /Raum wechseln/ }));
    expect(await screen.findByRole("alert")).toHaveTextContent(/konnten nicht geladen werden/);
  });
});

describe("Räume auswählen", () => {
  const open = async (value: number[] = []) => {
    const onChange = vi.fn();
    render(<RoomChoice own={own} value={value} onChange={onChange} />);
    fireEvent.click(screen.getByRole("button", { name: /Räume auswählen/ }));
    const linked = await screen.findByRole("region", { name: "Verbundene Räume" });
    return { onChange, linked };
  };

  it("nimmt alle verbundenen auf einmal dazu und bietet nur Räume mit Racks an", async () => {
    const { onChange, linked } = await open([lonely.id]);
    fireEvent.click(within(linked).getByRole("button", { name: "Alle dazu" }));
    expect(onChange).toHaveBeenCalledWith([4, 2, 3]);
    expect(screen.queryByRole("checkbox", { name: /4\.01/ })).toBeNull();
    expect(screen.queryByRole("checkbox", { name: /0\.01/ })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Aufheben" }));
    expect(onChange).toHaveBeenLastCalledWith([]);
  });

  it("hält die Höchstzahl ein", async () => {
    const chosen = Array.from({ length: MOST_ROOMS - 2 }, (_, index) => 100 + index);
    const { onChange, linked } = await open(chosen);
    fireEvent.click(within(linked).getByRole("button", { name: "Die ersten 1 dazu" }));
    expect(onChange).toHaveBeenCalledWith([...chosen, 2]);
    cleanup();
    const full = await open([...chosen, 2]);
    expect(within(full.linked).queryByRole("button", { name: /dazu/ })).toBeNull();
    expect(within(full.linked).getByRole("checkbox", { name: /2\.01/ })).toBeDisabled();
    expect(within(full.linked).getByRole("checkbox", { name: /1\.09/ })).toBeEnabled();
  });
});

describe("Seite „Racks“", () => {
  const full = rackIn(own, {
    used: 10,
    gap: 0,
    devices: 2,
    slots: [slot(1, "server-01", 1, 5), slot(2, "server-02", 6, 5)],
  });
  const half = rackIn(own, {
    id: 11,
    name: "R11",
    used: 4,
    gap: 4,
    devices: 3,
    slots: [slot(3, "switch-01", 1, 2), slot(4, "server-03", 7, 2), slot(5, "pdu-01", null)],
  });
  const site = () => screen.findByRole("region", { name: "Standort A, Beispielstadt" });
  const pick = (label: string, value: string) =>
    fireEvent.change(screen.getByLabelText(label), { target: { value } });
  beforeEach(() => {
    data.racks = [full, half, rackIn(near), rackIn(far), rackIn(lonely)];
  });

  it("zeigt je Raum seine Racks mit freiem Platz, Räume ohne Rack in einer Zeile", async () => {
    render(<RacksPage />);
    const region = await site();
    const inside = within(region).getByRole("list", { name: "Racks in Serverraum 0.01" });
    expect(within(inside).getAllByRole("link")).toHaveLength(2);
    expect(within(inside).getByRole("link", { name: "R1 voll" })).toHaveAttribute(
      "href",
      "/bestand/racks/raum/1?rack=1",
    );
    expect(within(inside).getByRole("link", { name: "R11 6 HE frei" })).toBeInTheDocument();
    expect(within(region).getByText("4 Räume · 4 Racks · 26 HE frei")).toBeInTheDocument();
    const empty = within(region).getByText("Noch ohne Rack:").parentElement!;
    expect(within(empty).getByRole("link", { name: "Etagenverteiler 4.01" })).toHaveAttribute(
      "href",
      "/bestand/racks/raum/5",
    );
    expect(screen.getByText("5 Räume, 5 Racks")).toBeInTheDocument();
  });

  it("klappt Standorte zu, aber nie über einem Treffer", async () => {
    render(<RacksPage />);
    const region = await site();
    fireEvent.click(within(region).getByRole("button", { name: /Standort A/ }));
    expect(within(region).queryByRole("link")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /Ohne Rack/ }));
    expect(within(region).getByRole("link", { name: "Etagenverteiler 4.01" })).toBeInTheDocument();
    expect(screen.getByText("1 von 5 Räumen, 0 Racks")).toBeInTheDocument();
  });

  it("beginnt am Handy mit zugeklappten Standorten", async () => {
    vi.stubGlobal("matchMedia", () => ({
      matches: true,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
    }));
    render(<RacksPage />);
    const region = await site();
    expect(within(region).queryByRole("link")).toBeNull();
    fireEvent.click(within(region).getByRole("button", { name: /Standort A/ }));
    expect(within(region).getByRole("link", { name: "Serverraum 0.01" })).toBeInTheDocument();
  });

  it("wählt über die Leiste einen Standort, in beiden Ansichten", async () => {
    render(<RacksPage />);
    await site();
    const bar = () => screen.getByRole("group", { name: "Standort" });
    expect(within(bar()).getByRole("button", { name: "Standort A 4" })).toBeInTheDocument();
    fireEvent.click(within(bar()).getByRole("button", { name: "Standort B 1" }));
    expect(window.location.search).toBe("?standort=2");
    expect(screen.getByText("1 von 5 Räumen, 1 Rack")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Tabelle" }));
    expect(within(bar()).getByRole("button", { name: "Standort A 4" })).toBeInTheDocument();
    expect(screen.getByText("1 von 5 Racks")).toBeInTheDocument();
    // Die Marke steht im Kopf der Gruppe; ohne Gruppen hat sie ihre Spalte
    expect(screen.queryByRole("columnheader", { name: "Standort" })).toBeNull();
    pick("Gruppieren", "keine");
    expect(screen.getByRole("columnheader", { name: "Standort" })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Filter aufheben" }));
    expect(window.location.search).not.toContain("standort");
  });

  it("zeigt ohne Rack die Räume, auch wenn die Tabelle gemerkt ist", async () => {
    data.racks = [];
    window.history.replaceState(null, "", "/?liste=racks");
    render(<RacksPage />);
    await site();
    expect(screen.getByText("5 Räume, 0 Racks")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Alle · 5" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Tabelle" })).toBeNull();
  });

  it("nimmt „Platz für“ aus der Adresse, Unsinn passt nirgends", async () => {
    window.history.replaceState(null, "", "/?liste=raeume&platz=5");
    const { unmount } = render(<RacksPage />);
    await site();
    expect(screen.getByLabelText("Platz für")).toHaveDisplayValue("5 HE am Stück");
    expect(screen.getByText("3 von 5 Räumen, 3 Racks")).toBeInTheDocument();
    unmount();
    window.history.replaceState(null, "", "/?liste=raeume&platz=viel");
    render(<RacksPage />);
    expect(await screen.findByText("Nichts passt zu Suche und Filter.")).toBeInTheDocument();
    expect(screen.getByLabelText("Platz für")).toHaveDisplayValue("hier nichts");
  });

  it("findet mit „server“ Geräte, nicht jeden Serverraum", async () => {
    data.racks = [full, rackIn({ ...near, kind: "serverraum" })];
    render(<RacksPage />);
    await site();
    pick("Suchen", "server");
    expect(screen.getByText("1 von 5 Räumen, 1 Rack")).toBeInTheDocument();
    pick("Suchen", "serverraum");
    expect(
      screen.getByText(/^1 von 5 Räumen, 2 Racks$|^2 von 5 Räumen, 2 Racks$/),
    ).toBeInTheDocument();
  });

  it("findet Geräte im Rack und öffnet sie dort", async () => {
    render(<RacksPage />);
    await site();
    pick("Suchen", "switch");
    expect(screen.getByRole("link", { name: "R11 6 HE frei switch-01, HE 1" })).toHaveAttribute(
      "href",
      "/bestand/racks/raum/1?geraet=3",
    );
    expect(screen.queryByRole("link", { name: /^R1 / })).toBeNull();
    expect(screen.getByText("1 von 5 Räumen, 1 Rack")).toBeInTheDocument();
    // Auch, was seitlich hängt; es hat keine Höheneinheit
    pick("Suchen", "pdu-01");
    expect(screen.getByRole("link", { name: "R11 6 HE frei pdu-01" })).toBeInTheDocument();
  });

  it("zeigt mit „Platz für“, wo es passt, und lässt volle Racks daneben stehen", async () => {
    render(<RacksPage />);
    await site();
    pick("Platz für", "4");
    expect(window.location.search).toBe("?platz=4");
    expect(screen.getByRole("link", { name: "R1 passt nicht" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "R11 bis 4 HE" })).toBeInTheDocument();
    expect(screen.getByText("4 von 5 Räumen, 4 Racks")).toBeInTheDocument();
    pick("Platz für", "6");
    // Im Serverraum passt es nirgends mehr: Der Raum fällt weg
    expect(screen.queryByRole("link", { name: "Serverraum 0.01" })).toBeNull();
  });

  it("behält Suche und Filter beim Wechsel zur Tabelle", async () => {
    render(<RacksPage />);
    await site();
    pick("Suchen", "server");
    pick("Platz für", "4");
    fireEvent.click(screen.getByRole("button", { name: "Tabelle" }));
    expect(screen.getByLabelText("Suchen")).toHaveValue("server");
    expect(screen.getByText("1 von 5 Racks")).toBeInTheDocument();
    const row = screen.getByRole("link", { name: "R11" }).closest("tr")!;
    expect(row).toHaveTextContent("4 von 10 HE");
    expect(row).toHaveTextContent("4 HE6 HE frei");
    expect(row).toHaveTextContent("server-03");
    // Nach Raum steht er im Kopf der Gruppe, sonst in der Zeile
    expect(screen.getByRole("columnheader", { name: "Raum" })).toBeInTheDocument();
    pick("Gruppieren", "raum");
    expect(screen.queryByRole("columnheader", { name: "Raum" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Filter aufheben" }));
    expect(screen.getByText("5 Racks")).toBeInTheDocument();
    expect(screen.getByLabelText("Gruppieren")).toHaveValue("standort");
  });

  it("gruppiert nach Standort, darin die Räume wie in der Übersicht; Sortieren gilt je Standort", async () => {
    // „lonely“ liegt in der Etage unter „near“, der Name allein ergäbe eine andere Reihenfolge
    data.rooms = [lonely, own, near, bare, far];
    data.racks = [
      rackIn(near, { name: "N", gap: 9 }),
      rackIn(lonely, { name: "L", gap: 2 }),
      rackIn(own, { name: "O", gap: 5 }),
      rackIn(far, { name: "F", gap: 10 }),
    ];
    window.history.replaceState(null, "", "/?liste=racks");
    render(<RacksPage />);
    const names = () =>
      screen.getAllByRole("link", { name: /^[NLOF]$/ }).map((link) => link.textContent);
    await waitFor(() => expect(names()).toEqual(["O", "L", "N", "F"]));
    expect(screen.getAllByRole("button", { name: /^Standort [AB] ?\d Racks?$/ })).toHaveLength(2);
    pick("Sortieren", "luecke-ab");
    expect(names()).toEqual(["N", "O", "L", "F"]);
    // Räume beider Standorte stehen auch nach Raum gruppiert nicht gemischt
    pick("Gruppieren", "raum");
    expect(names()).toEqual(["O", "L", "N", "F"]);
  });

  it("merkt sich die Tabelle; die Adresse geht vor", async () => {
    const { unmount } = render(<RacksPage />);
    fireEvent.click(await screen.findByRole("button", { name: "Tabelle" }));
    expect(window.location.search).toBe("?liste=racks");
    unmount();
    window.history.replaceState(null, "", "/");
    const again = render(<RacksPage />);
    expect(await screen.findByRole("button", { name: "Tabelle" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    again.unmount();
    window.history.replaceState(null, "", "/?liste=raeume");
    render(<RacksPage />);
    expect(await screen.findByRole("link", { name: "Serverraum 0.01" })).toBeInTheDocument();
  });

  it("öffnet Links mit Filter als Tabelle", async () => {
    data.areas = [{ id: 1, name: "Netz" }];
    data.racks = [rackIn(own, { area: { id: 1, name: "Netz" } }), rackIn(near)];
    window.history.replaceState(null, "", "/?ansicht=ohne-bereich");
    render(<RacksPage />);
    expect(await screen.findByText("1 von 2 Racks")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "R2" })).toBeInTheDocument();
  });

  it("zeigt ab 200 Räumen erst einen Teil", async () => {
    data.rooms = Array.from({ length: 230 }, (_, index) => closet(index + 1, `R${index + 1}`));
    data.racks = data.rooms.map((room) => rackIn(room));
    render(<RacksPage />);
    const heads = () => screen.getAllByRole("link", { name: /^Etagenverteiler/ });
    await waitFor(() => expect(heads()).toHaveLength(200));
    fireEvent.click(screen.getByRole("button", { name: "Weitere anzeigen" }));
    expect(heads()).toHaveLength(230);
  });
});

describe("Platz im Rack", () => {
  it("findet Lücken am Stück, auch in halben Höheneinheiten", () => {
    const rack = rackIn(own, {
      units: 6,
      slots: [slot(1, "a", 2, 1.5), slot(2, "b", 5), slot(3, "c", null)],
    });
    expect(gapsOf(rack)).toEqual([
      { unit: 1, units: 1 },
      { unit: 3.5, units: 1.5 },
      { unit: 6, units: 1 },
    ]);
    expect(gapsOf(rackIn(own, { units: 1, slots: [slot(1, "a", 1)] }))).toEqual([]);
  });

  it("sucht Geräte erst ab zwei Zeichen", () => {
    const rack = rackIn(own, { slots: [slot(1, "SW-1", 1)] });
    expect(slotHits(rack, "s")).toEqual([]);
    expect(slotHits(rack, " sw ").map(({ id }) => id)).toEqual([1]);
  });
});
