import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { FeedbackMessage } from "../../components/Feedback";
import {
  roomAt,
  type AccessPoint,
  type AccessPoints,
  type NewDevice,
  type PlanDevice,
} from "../racks/accessPoints";
import { nudge } from "./AccessPointPins";
import type { Floor, Locations } from "./api";
import { DrawBox, drawGroups, floorsBelow } from "./DrawAccessPoints";
import { PlanView } from "./PlanView";
import { accessPointHits, useFloorPoints } from "./useFloorPoints";

const address = vi.hoisted(() => ({ ap: "", einzeichnen: "" }));
vi.mock("../../router", async (original) => ({
  ...(await original<typeof import("../../router")>()),
  navigate: (path: string) => {
    const query = new URLSearchParams(path.split("?")[1] ?? "");
    address.ap = query.get("ap") ?? "";
    address.einzeichnen = query.get("einzeichnen") ?? "";
  },
  useSearchParam: (name: "ap" | "einzeichnen") => address[name],
}));

const device = (id: number, more: Partial<PlanDevice> = {}): PlanDevice => ({
  id,
  name: `AP-${id}`,
  model: "Modell A",
  serial: `BSP-${id}`,
  firmware: "7.4",
  by_hand: false,
  state: "online",
  seen_at: "2026-12-27T08:00:00Z",
  firewall: "",
  ...more,
});
const place = (id: number, more: Partial<AccessPoint> = {}): AccessPoint => ({
  id,
  name: `AP-${id}`,
  x: 20,
  y: 20,
  floor_id: 4,
  floor: "Erdgeschoss",
  section_id: 3,
  site_id: 2,
  site: "Standort A",
  city_id: 1,
  room: null,
  area: { id: 7, name: "Netzwerk" },
  needs_poe: true,
  device: device(id),
  port: null,
  can_edit: true,
  ...more,
});
const fresh = (id: number, more: Partial<NewDevice> = {}): NewDevice => ({
  ...device(id),
  swap_place_id: null,
  site_ids: [2],
  ...more,
});
const data = (more: Partial<AccessPoints> = {}): AccessPoints => ({
  places: [place(1), place(2, { x: 60, device: device(2, { state: "offline" }) })],
  new_devices: [fresh(9)],
  sees_new: true,
  gate_sites: [2],
  areas: [{ id: 7, name: "Netzwerk" }],
  own_areas: [{ id: 7, name: "Netzwerk", member: true, department_id: null }],
  can_create: true,
  next_name: "AP-3",
  ...more,
});
const room = {
  id: 5,
  name: "0.01",
  description: "",
  kind: "" as const,
  x: 10,
  y: 10,
  w: 30,
  h: 30,
  hardware: 0,
  workplaces: 0,
  workplaces_free: 0,
  people: [],
};
const floor: Floor = {
  id: 4,
  name: "Erdgeschoss",
  position: 0,
  section_id: 3,
  section: "Haupthaus",
  site_id: 2,
  site: "Standort A",
  city_id: 1,
  city: "Beispielstadt",
  plan: { url: "/plan", width: 200, height: 100, rotation: 0 },
  rooms: [room],
  workplaces: [],
};
const panels = [
  {
    id: 30,
    name: "PF-1",
    place: "Rack A, HE 3",
    room: "0.01",
    same_floor: true,
    ports: [
      {
        id: 301,
        name: "1",
        label: "",
        leads_to: "SW-1, Port 3",
        poe: "liefert PoE+",
        taken_by: "",
        taken_by_id: null,
      },
      { id: 302, name: "2", label: "", leads_to: "", poe: "", taken_by: "", taken_by_id: null },
      {
        id: 303,
        name: "3",
        label: "",
        leads_to: "SW-1, Port 4",
        poe: "",
        taken_by: "",
        taken_by_id: null,
      },
      { id: 304, name: "4", label: "", leads_to: "", poe: "", taken_by: "AP-1", taken_by_id: 1 },
    ],
  },
];

const messages: FeedbackMessage[] = [];
let calls: { key: string; body: unknown }[] = [];

function serve(found: AccessPoints, sockets = panels) {
  calls = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      const key = `${init?.method ?? "GET"} ${url.replace("/api/racks/access-points", "")}`;
      calls.push({ key, body: typeof init?.body === "string" ? JSON.parse(init.body) : null });
      const one = found.places.find((entry) => key === `GET /${entry.id}`);
      const body =
        key === "GET "
          ? found
          : key.startsWith("GET /anschluesse")
            ? sockets
            : one
              ? {
                  ...one,
                  note: "",
                  hardware: null,
                  history: [],
                  updated_at: "",
                  updated_by: "",
                  updated_by_oid: null,
                }
              : { id: 3 };
      return new Response(JSON.stringify(body), { status: 200 });
    }),
  );
}
const sent = (key: string) => calls.find((call) => call.key === key)?.body;

function Harness({ on = floor }: { on?: Floor }) {
  const access = useFloorPoints({
    floor: on,
    allowed: true,
    shown: true,
    stock: true,
    wires: true,
    onMessage: (message) => message && messages.push(message),
  });
  return (
    <>
      {access.tools}
      <PlanView floor={on} selectedId={null} label="Grundriss" placing={access.active}>
        {access.pins}
      </PlanView>
      {access.side}
      {access.list}
      {access.news()}
      {access.dialogs}
    </>
  );
}

beforeEach(() => {
  address.ap = "";
  address.einzeichnen = "";
  messages.length = 0;
  window.localStorage.clear();
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 200, 100));
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const click = (name: string | RegExp) => fireEvent.click(screen.getByRole("button", { name }));
const tapPlan = (container: HTMLElement, x: number, y: number) =>
  fireEvent.click(container.querySelector(".ap-catch")!, { clientX: x, clientY: y });

describe("Access Points auf dem Grundriss", () => {
  it("findet den kleinsten Raum an einer Stelle und achtet auf Ecken", () => {
    const inner = { ...room, id: 6, x: 12, y: 12, w: 5, h: 5 };
    const slanted: Floor = {
      ...floor,
      rooms: [
        {
          ...room,
          corners: [
            [10, 10],
            [40, 10],
            [10, 40],
          ],
        },
      ],
    };
    expect(roomAt({ ...floor, rooms: [room, inner] }, { x: 13, y: 13 })?.id).toBe(6);
    expect(roomAt(floor, { x: 90, y: 90 })).toBeNull();
    expect(roomAt(slanted, { x: 38, y: 38 })).toBeNull();
    expect(roomAt(slanted, { x: 12, y: 12 })?.id).toBe(5);
  });

  it("verschiebt mit den Pfeilen so, wie man den gedrehten Plan sieht", () => {
    expect(nudge({ x: 50, y: 50 }, "ArrowRight", 0)).toEqual({ x: 50.5, y: 50 });
    expect(nudge({ x: 50, y: 50 }, "ArrowRight", 90)).toEqual({ x: 50, y: 49.5 });
    expect(nudge({ x: 50, y: 50 }, "Enter", 0)).toEqual({ x: 50, y: 50 });
  });

  it("zeichnet mit Wählen und Tippen ein, ohne Fenster, und nimmt es wieder zurück", async () => {
    serve(data());
    const { container } = render(<Harness />);
    expect(await screen.findByText("1 Access Point ohne Platz")).toBeTruthy();
    expect(screen.queryByText("BSP-9", { exact: false })).toBeNull();
    click("Access Points einzeichnen");
    // Ohne gewähltes Gerät sagt ein Tipp, was fehlt
    tapPlan(container, 40, 20);
    expect(messages.at(-1)?.text).toMatch(/Wähl zuerst einen Access Point/);
    click(/^AP-9/);
    expect(screen.getByText(/Tipp auf die Stelle im Grundriss/)).toBeTruthy();
    tapPlan(container, 40, 20);
    // Der zweite Tipp fällt ins Speichern
    tapPlan(container, 60, 20);
    await waitFor(() => expect(messages.at(-1)?.action?.label).toBe("Rückgängig"));
    expect(calls.filter((call) => call.key === "POST ")).toHaveLength(1);
    expect(sent("POST ")).toEqual({
      name: "AP-9",
      area_id: 7,
      port_id: null,
      needs_poe: true,
      note: null,
      floor_id: 4,
      position: { x: 20, y: 20 },
      device: { source: "fortigate", device_id: 9 },
    });
    expect(messages.at(-1)?.text).toBe(
      "AP-9 ist eingezeichnet: Raum 0.01, Standort A, Erdgeschoss.",
    );
    expect(screen.queryByRole("dialog")).toBeNull();
    messages.at(-1)?.action?.onClick();
    await waitFor(() => expect(calls.some((call) => call.key === "DELETE /3")).toBe(true));
    await waitFor(() => expect(messages.at(-1)?.text).toBe("AP-9 ist wieder ohne Platz."));
    click("Fertig");
    expect(screen.getByRole("button", { name: "Access Points einzeichnen" })).toBeTruthy();
  });

  it("verlangt bei mehreren Bereichen einmal die Wahl und merkt sie sich", async () => {
    address.einzeichnen = "9";
    const areas = [
      { id: 7, name: "Netzwerk" },
      { id: 8, name: "Werkstatt" },
    ];
    serve(
      data({
        areas,
        own_areas: areas.map((area) => ({ ...area, member: true, department_id: null })),
      }),
    );
    render(<Harness />);
    await screen.findByRole("button", { name: "In die Mitte setzen" });
    // Beim Öffnen geht der Fokus erst kurz nach dem Anzeigen auf die Überschrift; vorher nicht klicken
    await waitFor(() =>
      expect(screen.getByRole("heading", { name: "Access Points einzeichnen" })).toHaveFocus(),
    );
    click("In die Mitte setzen");
    expect(screen.getByText("Wähl einen deiner Bereiche.")).toBeTruthy();
    expect(screen.getByLabelText(/^Bereich/)).toHaveFocus();
    expect(sent("POST ")).toBeUndefined();
    fireEvent.change(screen.getByLabelText(/^Bereich/), { target: { value: "8" } });
    click("In die Mitte setzen");
    await waitFor(() => expect(sent("POST ")).toMatchObject({ area_id: 8, position: { x: 50 } }));
    cleanup();
    render(<Harness />);
    expect(((await screen.findByLabelText(/^Bereich/)) as HTMLSelectElement).value).toBe("8");
  });

  it("ordnet nach Firewall, die von diesem Standort zuerst, sucht und zeigt lange Gruppen stückweise", () => {
    const far = Array.from({ length: 9 }, (_, index) =>
      fresh(20 + index, { firewall: "fw-a", site_ids: [] }),
    );
    const found = data({
      places: [place(1, { device: device(1, { firewall: "fw-b" }) }), place(2, { device: null })],
      new_devices: [
        ...far,
        fresh(40, { firewall: "fw-b" }),
        fresh(41, { name: "AP-2", firewall: "fw-a", swap_place_id: 2, site_ids: [] }),
      ],
    });
    const groups = drawGroups(found, 2, "");
    expect(groups.map((group) => [group.name, group.open, group.devices.length])).toEqual([
      ["Vermutlich Ersatz", true, 1],
      ["fw-b", true, 1],
      ["fw-a", false, 9],
    ]);
    expect(groups[1]?.hint).toBe("gehört zu diesem Standort");
    expect(drawGroups(found, 2, "bsp-2").map((group) => [group.name, group.open])).toEqual([
      ["fw-a", true],
    ]);
    // Ohne das Recht „FortiGate“ steht keine Firewall da
    expect(drawGroups(data(), 2, "").map((group) => group.name)).toEqual(["Noch ohne Platz"]);
  });

  it("zeigt am Standort nur die Access Points seiner Firewall, alle auf Wunsch", async () => {
    address.einzeichnen = "ja";
    serve(
      data({
        new_devices: [
          fresh(20, { firewall: "fw-a" }),
          fresh(21, { firewall: "fw-b", site_ids: [9] }),
          fresh(22, { firewall: "fw-c", site_ids: [] }),
        ],
      }),
    );
    render(<Harness />);
    expect(await screen.findByRole("button", { name: /^AP-20/ })).toBeTruthy();
    expect(screen.queryByRole("button", { name: /^fw-b/ })).toBeNull();
    expect(screen.getAllByText(/1 Access Point hängt an einer Firewall/).length).toBe(2);
    click("Alle 3 anzeigen");
    fireEvent.click(screen.getByRole("button", { name: /^fw-b/ }));
    fireEvent.click(screen.getByRole("button", { name: /^AP-21/ }));
    click("Nur die von diesem Standort");
    // Das gewählte Gerät bleibt zu sehen, auch wenn es woanders hingehört
    expect(screen.getByRole("button", { name: /^AP-21/ })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Alle 3 anzeigen" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /^AP-21/ }));
    expect(screen.queryByRole("button", { name: /^AP-21/ })).toBeNull();
  });

  it("nennt neben dem Grundriss nur, was an diesem Standort offen ist", () => {
    const box = (more: Partial<AccessPoints>) => {
      cleanup();
      return render(
        <DrawBox siteIds={[2]} data={data(more)} onStart={() => {}} onAssigned={() => {}} />,
      ).container;
    };
    const mine = fresh(20, { firewall: "fw-a" });
    const other = fresh(21, { firewall: "fw-b", site_ids: [9] });
    const loose = fresh(22, { firewall: "fw-c", site_ids: [] });
    expect(box({ new_devices: [mine, other, loose] }).textContent).toMatch(
      /1 Access Point ohne Platz.*einer Firewall dieses Standorts.*noch keinen Standort hat/,
    );
    expect(screen.getByRole("button", { name: "Standorte der Firewalls" })).toBeTruthy();
    // Alles zugeordnet: nichts zuzuordnen
    box({ new_devices: [mine, other] });
    expect(screen.queryByRole("button", { name: "Standorte der Firewalls" })).toBeNull();
    // Hier nichts offen: kein Hinweis auf die von anderen Standorten
    expect(box({ new_devices: [other] }).textContent).toBe("");
    expect(box({ new_devices: [other], gate_sites: [9] }).textContent).toBe("");
    expect(box({ new_devices: [loose] }).textContent).toContain("Hier ist keiner mehr offen");
    // Noch keine Firewall für diesen Standort: die ohne Standort
    expect(box({ new_devices: [other, loose], gate_sites: [9] }).textContent).toMatch(
      /1 Access Point ohne Platz.*noch nicht bekannt/,
    );
    // Ohne Recht „FortiGate“ oder ohne eigenen Bereich ordnet man nichts zu
    box({ new_devices: [fresh(22, { site_ids: [] })] });
    expect(screen.queryByRole("button", { name: "Standorte der Firewalls" })).toBeNull();
    box({ new_devices: [loose], can_create: false });
    expect(screen.queryByRole("button", { name: "Standorte der Firewalls" })).toBeNull();
  });

  it("zeigt sechs Geräte je Gruppe und auf Wunsch die weiteren", async () => {
    address.einzeichnen = "ja";
    serve(data({ new_devices: Array.from({ length: 9 }, (_, index) => fresh(20 + index)) }));
    render(<Harness />);
    expect((await screen.findAllByRole("button", { name: /^AP-2\d/ })).length).toBe(6);
    click("Weitere 3 zeigen");
    expect(screen.getAllByRole("button", { name: /^AP-2\d/ }).length).toBe(9);
    fireEvent.change(screen.getByLabelText("Suchen"), { target: { value: "nichts" } });
    expect(screen.getByText(/passt zur Suche/)).toBeTruthy();
  });

  it("bietet beim gleichen Namen den Tausch an", async () => {
    address.einzeichnen = "9";
    serve(data({ new_devices: [fresh(9, { name: "AP-2", swap_place_id: 2 })] }));
    render(<Harness />);
    fireEvent.click(await screen.findByRole("button", { name: "Bei AP-2 tauschen" }));
    await waitFor(() =>
      expect(sent("PUT /2/geraet")).toEqual({ source: "fortigate", device_id: 9 }),
    );
  });

  it("zeigt am Gebäude die Etagen zur Wahl, viele in einem Fenster mit Suche", async () => {
    const tree = (floors: number): Locations => ({
      cities: [
        {
          id: 1,
          name: "Beispielstadt",
          sites: [
            {
              id: 2,
              name: "Standort A",
              sections: [
                {
                  id: 3,
                  name: "Haupthaus",
                  floors: Array.from({ length: floors }, (_, id) => ({
                    id,
                    name: `Etage ${id}`,
                    position: id,
                    has_plan: true,
                    rooms: [],
                  })),
                },
              ],
            },
          ],
        },
      ],
    });
    expect(floorsBelow(tree(2), { level: "standort", id: 9 }).cities[0]?.sites).toEqual([]);
    const { rerender } = render(
      <DrawBox siteIds={[2]} data={data()} tree={tree(2)} onAssigned={() => {}} />,
    );
    expect(screen.getByRole("link", { name: "Etage 1" })).toHaveAttribute(
      "href",
      "/bestand/standorte/etage/1?einzeichnen=ja",
    );
    rerender(<DrawBox siteIds={[2]} data={data()} tree={tree(20)} onAssigned={() => {}} />);
    click("Etage wählen");
    fireEvent.change(screen.getByLabelText("Etage suchen"), { target: { value: "etage 19" } });
    expect(screen.getAllByRole("link")).toHaveLength(1);
    // Ohne Pflegerecht nur der Hinweis
    cleanup();
    render(
      <DrawBox
        siteIds={[2]}
        data={data({ can_create: false })}
        tree={tree(2)}
        onAssigned={() => {}}
      />,
    );
    expect(screen.queryByRole("link", { name: "Etage 1" })).toBeNull();
  });

  it("trägt von Hand mit Patchfeld und PoE-Hinweis ein", async () => {
    address.einzeichnen = "ja";
    serve(data());
    const { container } = render(<Harness />);
    fireEvent.click(await screen.findByRole("button", { name: "Ohne FortiGate eintragen" }));
    tapPlan(container, 40, 20);
    const form = within(await screen.findByRole("dialog"));
    expect(form.getByText(/Raum 0\.01/)).toBeTruthy();
    fireEvent.change(form.getByLabelText("Seriennummer"), { target: { value: "BSP-77" } });
    fireEvent.click(await form.findByRole("radio", { name: /PF-1/ }));
    expect(form.getByText(/Schon belegt: 4 \(AP-1\)/)).toBeTruthy();
    fireEvent.click(form.getByRole("radio", { name: /Anschluss 3/ }));
    expect(form.getByText(/kein PoE eingetragen/)).toBeTruthy();
    fireEvent.click(form.getByRole("radio", { name: /Anschluss 1/ }));
    expect(form.getByText(/Führt zu SW-1, Port 3, liefert PoE\+/)).toBeTruthy();
    fireEvent.click(form.getByRole("button", { name: "Eintragen" }));
    await waitFor(() => expect(address.ap).toBe("3"));
    expect(sent("POST ")).toMatchObject({
      name: "AP-3",
      area_id: 7,
      port_id: 301,
      floor_id: 4,
      position: { x: 20, y: 20 },
      device: { source: "hand", serial: "BSP-77" },
    });
  });

  it("nennt fehlende Angaben und sendet nichts", async () => {
    serve(data({ new_devices: [] }));
    render(<Harness />);
    fireEvent.click(await screen.findByRole("button", { name: "Access Point setzen" }));
    click("In die Mitte setzen");
    const form = within(await screen.findByRole("dialog"));
    fireEvent.click(form.getByRole("button", { name: "Von Hand" }));
    fireEvent.click(form.getByRole("button", { name: "Eintragen" }));
    expect(form.getAllByText("Trag Modell oder Seriennummer ein.").length).toBeGreaterThan(0);
    expect(sent("POST ")).toBeUndefined();
  });

  it("verschiebt erst nach „Verschieben“ und speichert mit „Hier lassen“", async () => {
    address.ap = "1";
    serve(data());
    const { container } = render(<Harness />);
    fireEvent.click(await screen.findByRole("button", { name: "Verschieben" }));
    expect(container.querySelectorAll(".ap-pin[data-bewegen]")).toHaveLength(1);
    tapPlan(container, 160, 80);
    expect(screen.getByText("Jetzt: außerhalb der Räume")).toBeTruthy();
    click("Nach links");
    click("Hier lassen");
    await waitFor(() => expect(sent("PUT /1/lage")).toEqual({ x: 79.5, y: 80 }));
  });

  it("schlägt den Tausch gegen das neue Gerät mit gleichem Namen vor", async () => {
    address.ap = "2";
    serve(data({ new_devices: [fresh(9, { name: "AP-2", swap_place_id: 2 })] }));
    render(<Harness />);
    fireEvent.click(await screen.findByRole("button", { name: "Dagegen tauschen" }));
    await waitFor(() =>
      expect(sent("PUT /2/geraet")).toEqual({ source: "fortigate", device_id: 9 }),
    );
  });

  it("wechselt die Geräte zweier Plätze und sagt vorher, was geschieht", async () => {
    address.ap = "1";
    serve(data({ new_devices: [] }));
    render(<Harness />);
    fireEvent.click(await screen.findByRole("button", { name: "Gerät tauschen" }));
    const form = within(await screen.findByRole("dialog"));
    fireEvent.click(form.getByRole("radio", { name: /AP-2/ }));
    expect(form.getByText(/Beide wechseln: .*BSP-2 kommt zu AP-1, .*BSP-1 zu AP-2/)).toBeTruthy();
    fireEvent.click(form.getByRole("button", { name: "Tauschen" }));
    await waitFor(() =>
      expect(sent("PUT /1/geraet")).toEqual({
        source: "fortigate",
        device_id: 2,
        from_place_id: 2,
      }),
    );
  });

  it("nennt die Firewall am Gerät und bei neuen Geräten, ohne Recht nichts", async () => {
    address.ap = "1";
    const from = { firewall: "fw-core" };
    serve(data({ places: [place(1, { device: device(1, from) })], new_devices: [fresh(9, from)] }));
    render(<Harness />);
    expect((await screen.findByText("Firewall")).nextElementSibling?.textContent).toBe("fw-core");
    cleanup();
    address.ap = "";
    render(<Harness />);
    fireEvent.click(await screen.findByRole("button", { name: "Access Points einzeichnen" }));
    expect(screen.getByRole("button", { name: /^fw-core/ })).toBeTruthy();
    cleanup();
    address.ap = "1";
    serve(data());
    render(<Harness />);
    expect(await screen.findByText("Firmware")).toBeTruthy();
    expect(screen.queryByText("Firewall")).toBeNull();
  });

  it("führt mit „Anschluss wählen“ gleich zum Patchfeld", async () => {
    address.ap = "1";
    serve(data());
    render(<Harness />);
    const button = await screen.findByRole("button", { name: "Anschluss wählen" });
    await waitFor(() => expect(button).toBeEnabled());
    fireEvent.click(button);
    const form = within(await screen.findByRole("dialog"));
    await waitFor(() =>
      expect(form.getByRole("radio", { name: "noch nicht angeschlossen" })).toHaveFocus(),
    );
    expect(form.queryByText(/Kein passendes Patchfeld/)).toBeNull();
  });

  it("sagt, was fehlt, wenn es kein passendes Patchfeld gibt", async () => {
    address.ap = "1";
    serve(data(), []);
    render(<Harness />);
    const button = await screen.findByRole("button", { name: "Anschluss wählen" });
    await waitFor(() => expect(button).toBeEnabled());
    fireEvent.click(button);
    const form = within(await screen.findByRole("dialog"));
    expect(await form.findByText("Kein passendes Patchfeld.")).toBeTruthy();
    expect(form.getByRole("link", { name: "Infrastruktur" })).toHaveAttribute(
      "href",
      "/bestand/racks/geraete",
    );
  });

  it("zeigt fremde Bereiche nur zum Lesen", async () => {
    address.ap = "1";
    serve(
      data({
        places: [place(1, { can_edit: false })],
        can_create: false,
        sees_new: false,
        new_devices: [],
      }),
    );
    render(<Harness />);
    expect(await screen.findByText(/wer den Bereich Netzwerk pflegt/)).toBeTruthy();
    for (const name of [
      "Verschieben",
      "Platz löschen",
      "Gerät tauschen",
      "Access Point setzen",
      "Anschluss wählen",
    ]) {
      expect(screen.queryByRole("button", { name })).toBeNull();
    }
  });

  it("trägt auf einer Etage ohne Grundriss ohne Lage ein", async () => {
    serve(data({ places: [] }));
    render(<Harness on={{ ...floor, plan: null }} />);
    fireEvent.click(await screen.findByRole("button", { name: "Access Points einzeichnen" }));
    click(/^AP-9/);
    click("Hier eintragen");
    await waitFor(() => expect(sent("POST ")).toMatchObject({ position: null }));
  });

  it("findet Access Points über Name, Modell und Seriennummer", () => {
    const { places } = data();
    expect(accessPointHits(places, "bsp-2").map((hit) => hit.name)).toEqual(["AP-2"]);
    expect(accessPointHits(places, "modell").length).toBe(2);
    expect(accessPointHits(places, " ")).toEqual([]);
  });
});
