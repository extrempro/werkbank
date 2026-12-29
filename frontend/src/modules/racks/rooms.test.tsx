import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Rack, RacksData, Run, TechRoom } from "./api";
import { MOST_ROOMS } from "./cableRooms";
import { RacksPage } from "./RacksPage";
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
const rackIn = (room: TechRoom, id = room.id) => ({ id, name: `R${id}`, room }) as Rack;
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
    // ohne eigenen Raum zählen beide Enden
    expect(linkedRooms(runs, null).get(own.id)?.runs).toBe(3);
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
  const cards = () => screen.getAllByRole("listitem").map((item) => item.textContent);

  it("zeigt die Räume je Standort, auch ohne Rack", async () => {
    render(<RacksPage />);
    const site = await screen.findByRole("region", { name: "Standort A, Beispielstadt" });
    const links = within(site).getAllByRole("link");
    expect(links.map((link) => link.textContent)).toEqual([
      "Serverraum 0.01",
      "Etagenverteiler 1.09",
      "Etagenverteiler 3.01",
      "Etagenverteiler 4.01",
    ]);
    expect(await within(site).findByText("1 Rack · 2 feste Leitungen")).toBeInTheDocument();
    expect(within(site).getByText("noch kein Rack")).toBeInTheDocument();
    fireEvent.click(within(site).getByRole("button", { name: /Standort A/ }));
    expect(within(site).queryByRole("link")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /Ohne Rack/ }));
    // Treffer bleiben nicht in einem zugeklappten Standort verborgen
    expect(cards()).toEqual([expect.stringContaining("4.01")]);
    expect(screen.getByText("1 von 5 Räumen")).toBeInTheDocument();
  });

  it("bleibt ohne die Strecken vollständig", async () => {
    runsStatus = 500;
    render(<RacksPage />);
    expect(await screen.findByRole("link", { name: "Serverraum 0.01" })).toBeInTheDocument();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("merkt sich „Alle Racks“; die Adresse geht vor", async () => {
    const { unmount } = render(<RacksPage />);
    fireEvent.click(await screen.findByRole("button", { name: "Alle Racks" }));
    expect(window.location.search).toBe("?liste=racks");
    unmount();
    window.history.replaceState(null, "", "/");
    const again = render(<RacksPage />);
    expect(await screen.findByRole("button", { name: "Alle Racks" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    again.unmount();
    window.history.replaceState(null, "", "/?liste=raeume");
    render(<RacksPage />);
    expect(await screen.findByRole("link", { name: "Serverraum 0.01" })).toBeInTheDocument();
  });

  it("zeigt ab 200 Räumen erst einen Teil", async () => {
    data.rooms = Array.from({ length: 230 }, (_, index) => closet(index + 1, `R${index + 1}`));
    render(<RacksPage />);
    await waitFor(() => expect(cards()).toHaveLength(200));
    fireEvent.click(screen.getByRole("button", { name: "Weitere anzeigen" }));
    expect(cards()).toHaveLength(230);
  });
});
