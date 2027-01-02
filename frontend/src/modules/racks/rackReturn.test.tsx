import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Device, DeviceDetail, Mounted, Rack, RoomData } from "./api";
import { DevicePage } from "./DevicePage";
import { deviceFromRoom, isOne, lostText } from "./rackReturn";
import { RoomPage } from "./RoomPage";
import { navigate, usePath } from "../../router";

const room = {
  id: 5,
  name: "Raum 1",
  description: "",
  floor_id: 3,
  floor: "Etage 0",
  site: "Gebäude A",
  city: "Ort A",
} as unknown as RoomData["room"];
const common = {
  area: { id: 1, name: "Bereich A" },
  responsible: null,
  can_edit: true,
};
const place = { rack_id: 11, rack: "A1", unit: 2, side: "vorn", edge: "", room } as const;
const device = {
  ...common,
  id: 21,
  name: "server-01",
  kind: "server",
  kind_text: "Server",
  active: true,
  model: "",
  role: null,
  units: 2,
  half_depth: false,
  place,
  standing: null,
  uplink: "",
  maintenance_until: null,
  linked: false,
  serial: "",
  hints: [],
  poe_gives: 0,
  free_ports: null,
  uncabled: false,
  poe_needs: 0,
  stack: null,
} as unknown as Device;
const port = (id: number, connected: string, access_point = "") => ({
  id,
  number: id,
  name: String(id),
  label: "",
  poe: "",
  poe_standard: "",
  connected,
  run: null,
  access_point,
  line: "",
  lined: false,
  vlan: null,
  tagged: [],
  vlan_all: false,
  open_vlan: null,
  open_tagged: [],
});
const detailOf = (ports: ReturnType<typeof port>[], own = device) =>
  ({
    photos: { vorn: null, hinten: null },
    device: own,
    active: true,
    serial: "",
    hardware: null,
    note: "",
    firmware: "",
    firmware_on: null,
    addresses: [],
    has_addresses: false,
    can_see_addresses: false,
    fields: [],
    ports: [
      {
        id: 31,
        kind: "kupfer",
        kind_text: "Kupfer",
        prefix: "",
        side: "hinten",
        rows: 1,
        flow: "",
        plug: "",
        ports,
      },
    ],
    syncs_room: false,
    stack: null,
    stackable: false,
    vlans: [],
    has_vlans: false,
  }) as unknown as DeviceDetail;
const rack = {
  ...common,
  id: 11,
  name: "A1",
  room,
  units: 10,
  position: null,
  used: 2,
  devices: 1,
  note: "",
} as unknown as Rack;
const mounted = {
  id: 21,
  name: "server-01",
  kind: "server",
  kind_text: "Server",
  active: true,
  model: "",
  stack: null,
  photos: { vorn: null, hinten: null },
  media: [],
  unit: 2,
  units: 2,
  side: "vorn",
  half_depth: false,
  can_edit: true,
} as unknown as Mounted;

interface Put {
  place: unknown;
  before: unknown;
}

/** Server mit einem Gerät in einem Rack; `blocked`: jemand war schneller */
function serve(detail: DeviceDetail, blocked: { back?: boolean; out?: boolean } = {}) {
  let sits = true;
  const puts: Put[] = [];
  const answer = (body: unknown, status = 200) =>
    Promise.resolve(
      new Response(JSON.stringify(body), {
        status,
        headers: { "Content-Type": "application/json" },
      }),
    );
  vi.stubGlobal(
    "fetch",
    vi.fn((path: string, init?: RequestInit) => {
      const method = init?.method ?? "GET";
      if (method === "PUT" && path === "/api/racks/geraete/21/platz") {
        const body = JSON.parse(init?.body as string) as Put;
        puts.push(body);
        if (body.place ? blocked.back : blocked.out) {
          return answer({ detail: "server-01 hat inzwischen jemand umgesetzt." }, 409);
        }
        sits = body.place !== null;
        return answer({ id: 21 });
      }
      if (method === "DELETE") {
        sits = false;
        return answer({});
      }
      if (path === "/api/racks/geraete/21") {
        return answer(detail);
      }
      if (path === "/api/racks/raum/5") {
        return answer({
          room,
          loose: [],
          racks: [{ rack, devices: sits ? [mounted] : [], upright: [] }],
          has_plan: false,
          can_create: true,
          can_order: false,
          runs: [],
        });
      }
      if (path === "/api/racks") {
        return answer({
          racks: [rack],
          rooms: [room],
          areas: [],
          own_areas: [],
          departments: [],
          without_area: true,
          can_create: true,
          can_manage: true,
        });
      }
      if (path === "/api/racks/modelle") {
        return answer({ models: [], fields: [], kinds: [], inventory_models: [], roles: [] });
      }
      return answer([]);
    }),
  );
  return puts;
}

function App() {
  const path = usePath();
  if (path === "/bestand/racks/geraete/21") {
    return <DevicePage id={21} />;
  }
  return path === "/bestand/racks/raum/5" ? <RoomPage id={5} /> : <p>Liste</p>;
}
const show = (address: string) => {
  window.history.replaceState(null, "", address);
  render(<App />);
};
const removeButton = async () => {
  fireEvent.click(await screen.findByRole("button", { name: "Platz ändern" }));
  fireEvent.click(await screen.findByRole("button", { name: "Noch offen" }));
  return await screen.findByRole("button", { name: "Ausbauen" });
};

beforeEach(() => {
  vi.stubGlobal(
    "matchMedia",
    vi.fn(() => ({
      matches: false,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
    })),
  );
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  window.localStorage.clear();
  window.history.replaceState(null, "", "/");
});

describe("Ausbauen", () => {
  const here = { rack_id: 11, unit: 2, side: "vorn", edge: "" };

  it("führt ohne Rückfrage zum Rack und baut am alten Platz wieder ein", async () => {
    const puts = serve(detailOf([port(1, "")]));
    show("/bestand/racks/geraete/21");
    fireEvent.click(await removeButton());
    const text = await screen.findByText(
      "server-01 ist ausgebaut. Frei ist jetzt Rack A1, HE 2 bis 3.",
    );
    expect(puts).toEqual([{ place: null, before: here }]);
    expect(window.location.pathname + window.location.search).toBe("/bestand/racks/raum/5?rack=11");
    await waitFor(() => expect(document.querySelector(".rack-freed")).not.toBeNull());
    expect(screen.getByRole("heading", { name: /A1/ })).toHaveFocus();
    const toast = text.closest<HTMLElement>(".feedback")!;
    expect(within(toast).getByRole("link", { name: "Gerät öffnen" })).toHaveAttribute(
      "href",
      "/bestand/racks/geraete/21",
    );
    fireEvent.click(within(toast).getByRole("button", { name: "Wieder einbauen" }));
    await screen.findByText("server-01 sitzt wieder in Rack A1, HE 2 bis 3.");
    // Ausdrücklich null: Der Server lehnt ab, wenn es inzwischen woanders sitzt
    expect(puts[1]).toEqual({ place: here, before: null });
    expect(document.querySelector(".rack-freed")).toBeNull();
    await waitFor(() => expect(screen.getByRole("link", { name: /server-01/ })).toHaveFocus());
  });

  it("fragt nach, wenn noch etwas daran hängt, und nennt es danach", async () => {
    const puts = serve(detailOf([port(1, "sw-1, 4"), port(2, "sw-1, 5"), port(3, "", "ap-1")]));
    show("/bestand/racks/geraete/21");
    const button = await removeButton();
    fireEvent.click(button);
    const dialog = screen.getByRole("alertdialog", { name: "server-01 ausbauen?" });
    expect(dialog).toHaveTextContent("Am Gerät hängen noch 2 Kabel und 1 Access Point.");
    fireEvent.click(within(dialog).getByRole("button", { name: "Abbrechen" }));
    expect(puts).toEqual([]);
    fireEvent.click(button);
    fireEvent.click(
      within(screen.getByRole("alertdialog")).getByRole("button", { name: "Ausbauen" }),
    );
    expect(
      await screen.findByText(/2 Kabel und 1 Access Point sind getrennt und kommen beim/),
    ).toBeVisible();
    expect(puts).toHaveLength(1);
  });

  it("bleibt am Gerät, wenn es inzwischen jemand umgesetzt hat", async () => {
    serve(detailOf([]), { out: true });
    show("/bestand/racks/geraete/21");
    fireEvent.click(await removeButton());
    expect(await screen.findByText(/hat inzwischen jemand umgesetzt/)).toBeVisible();
    expect(window.location.pathname).toBe("/bestand/racks/geraete/21");
    const loads = () =>
      vi.mocked(fetch).mock.calls.filter(([path]) => path === "/api/racks/geraete/21");
    await waitFor(() => expect(loads().length).toBeGreaterThan(1));
  });

  it("zählt ein Kabel zwischen zwei eigenen Anschlüssen einmal", async () => {
    serve(detailOf([port(1, "server-01, 2"), port(2, "server-01, 1")]));
    show("/bestand/racks/geraete/21");
    fireEvent.click(await removeButton());
    expect(screen.getByRole("alertdialog")).toHaveTextContent("Am Gerät hängt noch 1 Kabel.");
  });

  it("zeigt den Platz nur von der Seite, auf der das Gerät zu sehen war", async () => {
    serve(detailOf([], { ...device, half_depth: true, place: { ...place, side: "hinten" } }));
    show("/bestand/racks/geraete/21");
    fireEvent.click(await removeButton());
    await waitFor(() => expect(document.querySelector(".rack-freed")).not.toBeNull());
    fireEvent.click(screen.getByRole("button", { name: "Vorn" }));
    expect(document.querySelector(".rack-freed")).toBeNull();
  });

  it("lässt die Adresse einer inzwischen geöffneten Seite in Ruhe", async () => {
    serve(detailOf([]));
    show("/bestand/racks/geraete/21");
    fireEvent.click(await removeButton());
    fireEvent.click(await screen.findByRole("button", { name: "Wieder einbauen" }));
    act(() => navigate("/bestand/racks/geraete"));
    await act(() => new Promise((done) => setTimeout(done, 50)));
    expect(window.location.search).toBe("");
  });

  it("sagt, wenn sich das Gerät nicht wieder einbauen lässt", async () => {
    serve(detailOf([]), { back: true });
    show("/bestand/racks/geraete/21");
    fireEvent.click(await removeButton());
    fireEvent.click(await screen.findByRole("button", { name: "Wieder einbauen" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("hat inzwischen jemand umgesetzt");
    expect(screen.queryByRole("link", { name: /server-01/ })).toBeNull();
  });

  it("hebt den Platz nur hervor, solange die Meldung steht", async () => {
    serve(detailOf([]));
    show("/bestand/racks/geraete/21");
    fireEvent.click(await removeButton());
    await waitFor(() => expect(document.querySelector(".rack-freed")).not.toBeNull());
    act(() => fireEvent.click(screen.getByRole("button", { name: "Meldung schließen" })));
    expect(document.querySelector(".rack-freed")).toBeNull();
  });
});

describe("Zurück", () => {
  it("führt zum Rack, wenn man von dort kommt, auch in dieselbe Ansicht", async () => {
    serve(detailOf([]));
    show("/bestand/racks/raum/5?von=standorte");
    fireEvent.click(await screen.findByRole("link", { name: /server-01/ }));
    expect(window.location.search).toBe("?von=rack-standorte");
    expect(await screen.findByRole("link", { name: "Zurück: Rack A1" })).toHaveAttribute(
      "href",
      "/bestand/racks/raum/5?geraet=21&von=standorte",
    );
    cleanup();
    show(deviceFromRoom(21, { cables: "3d" }));
    expect(await screen.findByRole("link", { name: "Zurück: Rack A1" })).toHaveAttribute(
      "href",
      "/bestand/racks/raum/5?ansicht=3d&geraet=21",
    );
  });

  it("führt sonst zur Liste, auch ohne Platz im Rack", async () => {
    serve(detailOf([]));
    show("/bestand/racks/geraete/21");
    expect(await screen.findByRole("link", { name: "Zurück: Infrastruktur" })).toBeVisible();
    cleanup();
    serve(detailOf([], { ...device, place: null }));
    show("/bestand/racks/geraete/21?von=rack");
    await screen.findByText("nicht eingebaut");
    expect(screen.getByRole("link", { name: "Zurück: Infrastruktur" })).toBeVisible();
  });

  it.each([
    ["?von=rack", "/bestand/racks/raum/5?rack=11"],
    ["", "/bestand/racks/geraete"],
  ])("geht nach dem Löschen dorthin zurück, woher man kam (%s)", async (from, target) => {
    serve(detailOf([]));
    show(`/bestand/racks/geraete/21${from}`);
    fireEvent.click(await screen.findByRole("button", { name: "Bearbeiten" }));
    fireEvent.click(await screen.findByRole("button", { name: "Gerät löschen" }));
    fireEvent.click(
      within(screen.getByRole("alertdialog")).getByRole("button", { name: "Löschen" }),
    );
    await waitFor(() => expect(window.location.pathname + window.location.search).toBe(target));
  });
});

it("nennt in Einzahl und Mehrzahl, was getrennt wird", () => {
  expect(lostText(0, 0)).toBe("");
  expect(lostText(1, 0)).toBe("1 Kabel");
  expect(lostText(3, 2)).toBe("3 Kabel und 2 Access Points");
  expect([lostText(1, 0), lostText(0, 1)].every(isOne)).toBe(true);
  expect([lostText(1, 1), lostText(11, 0)].some(isOne)).toBe(false);
});
