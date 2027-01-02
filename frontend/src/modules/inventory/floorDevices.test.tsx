import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { FeedbackMessage } from "../../components/Feedback";
import type { Floor } from "./api";
import { insideOf, type FloorDevice } from "./floorDevices";
import { PlanView } from "./PlanView";
import { useFloorDevices } from "./useFloorDevices";

const open = (query: string) =>
  window.history.replaceState(null, "", `/bestand/standorte/etage/4${query}`);

const room = {
  description: "",
  kind: "" as const,
  corners: null,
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
  section: "Gebäude A",
  site_id: 2,
  site: "Standort A",
  city_id: 1,
  city: "Musterstadt",
  plan: { url: "/plan", width: 200, height: 100, rotation: 0 },
  rooms: [
    { ...room, id: 5, name: "0.01", x: 0, y: 0, w: 40, h: 100 },
    { ...room, id: 6, name: "Flur", kind: "flur", x: 40, y: 0, w: 20, h: 100 },
  ],
  workplaces: [],
};
const device = (id: number, more: Partial<FloorDevice> = {}): FloorDevice => ({
  source: "bestand",
  id,
  name: `Drucker ${id}`,
  kind: "Drucker",
  kind_key: "",
  model: "",
  room_id: 5,
  spot: "",
  x: null,
  y: null,
  can_edit: true,
  ...more,
});
const drawn = device(1, { name: "Display Flur", kind: "Display", room_id: 6, x: 50, y: 50 });
const desk = device(1, {
  source: "infrastruktur",
  name: "SW-Büro",
  kind: "Switch",
  kind_key: "switch",
  spot: "Regal",
  x: 20,
  y: 20,
});

const messages: FeedbackMessage[] = [];
const moved = vi.fn();
let calls: { key: string; body: unknown }[] = [];
let refuse = false;

function serve(devices: FloorDevice[], cables = 0) {
  calls = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      const key = `${init?.method ?? "GET"} ${url.replace("/api/racks/grundriss", "")}`;
      calls.push({ key, body: typeof init?.body === "string" ? JSON.parse(init.body) : null });
      if (refuse && init?.method === "PUT") {
        return new Response(JSON.stringify({ detail: "Hat inzwischen jemand umgestellt." }), {
          status: 409,
        });
      }
      const body = key.startsWith("GET /etagen")
        ? devices
        : key.includes("/umzug/")
          ? { cables }
          : { id: 1 };
      return new Response(JSON.stringify(body), { status: 200 });
    }),
  );
}
const puts = () => calls.filter((call) => call.key.startsWith("PUT"));

function Harness({ shown = true, blocked = false }: { shown?: boolean; blocked?: boolean }) {
  const gear = useFloorDevices({
    floor,
    allowed: true,
    shown,
    blocked,
    onMessage: (message) => message && messages.push(message),
    onMoved: moved,
  });
  return (
    <>
      {gear.tools}
      <PlanView floor={floor} selectedId={null} label="Grundriss" placing={gear.active}>
        {gear.pins}
      </PlanView>
      {gear.side}
      <div data-testid="raum">{gear.inRoom(5)}</div>
      {gear.legend}
      {gear.failure}
      {gear.dialog}
    </>
  );
}

beforeEach(() => {
  open("");
  messages.length = 0;
  moved.mockClear();
  refuse = false;
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 200, 100));
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const click = (name: string | RegExp) => fireEvent.click(screen.getByRole("button", { name }));
const tap = (container: HTMLElement, x: number, y: number) =>
  fireEvent.click(container.querySelector(".ap-catch")!, { clientX: x, clientY: y });

describe("Geräte auf dem Grundriss", () => {
  it("setzt ein Gerät mit Wählen und Tippen und nimmt es wieder zurück", async () => {
    serve([device(2), drawn]);
    const { container } = render(<Harness />);
    fireEvent.click(await screen.findByRole("button", { name: "Geräte setzen (1)" }));
    tap(container, 40, 50);
    expect(messages.at(-1)?.text).toMatch(/Wähl zuerst ein Gerät/);
    click("Drucker 2Drucker · Raum 0.01");
    expect(screen.getByText(/Eingetragen ist Raum 0\.01/)).toBeTruthy();
    // Außerhalb der Räume geht es nicht
    tap(container, 180, 50);
    expect(messages.at(-1)).toMatchObject({ kind: "alert" });
    tap(container, 40, 50);
    // Der zweite Tipp fällt ins Speichern
    tap(container, 60, 50);
    await waitFor(() => expect(messages.at(-1)?.text).toMatch(/eingezeichnet: Raum 0\.01/));
    const sent = { room_id: 5, before_room_id: 5 };
    expect(puts()).toEqual([{ key: "PUT /bestand/2", body: { ...sent, x: 20, y: 50 } }]);
    expect(moved).not.toHaveBeenCalled();
    messages.at(-1)!.action!.onClick();
    await waitFor(() => expect(puts()).toHaveLength(2));
    expect(puts()[1]!.body).toEqual({ ...sent, x: null, y: null });
  });

  it("geht ohne Zeiger: „In den Raum setzen“", async () => {
    serve([device(2)]);
    open("?setzen=bestand-2");
    render(<Harness />);
    fireEvent.click(await screen.findByRole("button", { name: "In den Raum setzen" }));
    await waitFor(() => expect(puts()).toHaveLength(1));
    expect(puts()[0]!.body).toMatchObject({ room_id: 5, x: 20, y: 50 });
  });

  it("ändert den Raum am Gerät, wenn es woanders hinkommt", async () => {
    serve([drawn]);
    const { container } = render(<Harness />);
    fireEvent.click(
      await screen.findByRole("button", { name: "Gerät Display Flur, Display, Flur" }),
    );
    click("Verschieben");
    tap(container, 20, 50);
    expect(screen.getByText(/Neuer Raum: Raum 0\.01, bisher Flur/)).toBeTruthy();
    // In kleinen Schritten, auch mit den Pfeiltasten am Symbol
    click("Nach rechts");
    fireEvent.keyDown(screen.getByRole("button", { name: /^Gerät Display/ }), { key: "ArrowDown" });
    click("Hier lassen");
    await waitFor(() => expect(moved).toHaveBeenCalled());
    expect(puts()[0]!.body).toEqual({ room_id: 5, before_room_id: 6, x: 10.5, y: 50.5 });
    expect(messages.at(-1)?.text).toMatch(/steht jetzt hier: Raum 0\.01\. Vorher war Flur/);
    messages.at(-1)!.action!.onClick();
    await waitFor(() => expect(puts()).toHaveLength(2));
    expect(puts()[1]!.body).toEqual({ room_id: 6, before_room_id: 5, x: 50, y: 50 });
  });

  it("fragt nach, bevor beim Umstellen Kabel gelöst werden", async () => {
    serve([desk], 2);
    open("?geraet=infrastruktur-1");
    const { container } = render(<Harness />);
    fireEvent.click(await screen.findByRole("button", { name: "Verschieben" }));
    tap(container, 100, 50);
    click("Hier lassen");
    const dialog = within(await screen.findByRole("alertdialog"));
    expect(dialog.getByText(/2 Kabel werden dabei gelöst/)).toBeTruthy();
    expect(puts()).toHaveLength(0);
    fireEvent.click(dialog.getByRole("button", { name: "Umstellen und lösen" }));
    await waitFor(() => expect(puts()).toHaveLength(1));
    expect(puts()[0]!.body).toMatchObject({ room_id: 6, cables: 2 });
    // Gelöste Kabel kämen nicht zurück: kein „Rückgängig“
    await waitFor(() => expect(messages.at(-1)?.text).toMatch(/gelöst/));
    expect(messages.at(-1)?.action).toBeUndefined();
  });

  it("zeigt die Ablehnung des Servers und lädt neu", async () => {
    serve([drawn]);
    refuse = true;
    open("?geraet=bestand-1");
    render(<Harness />);
    fireEvent.click(await screen.findByRole("button", { name: "Vom Grundriss nehmen" }));
    await waitFor(() => expect(messages.at(-1)?.text).toBe("Hat inzwischen jemand umgestellt."));
    await waitFor(() =>
      expect(calls.filter((call) => call.key.startsWith("GET /etagen"))).toHaveLength(2),
    );
  });

  it("zeigt ohne das Recht nur an und trennt gleiche Nummern beider Quellen", async () => {
    serve([
      { ...drawn, can_edit: false },
      { ...desk, can_edit: false },
    ]);
    render(<Harness />);
    fireEvent.click(await screen.findByRole("button", { name: /^Gerät SW-Büro/ }));
    const side = within(screen.getByRole("region", { name: "SW-Büro" }));
    expect(side.getByText("Infrastruktur, ohne Rack")).toBeTruthy();
    expect(side.getByText("Regal")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Geräte setzen|Verschieben/ })).toBeNull();
    expect(screen.getByRole("button", { name: /^Gerät Display/ })).toHaveAttribute(
      "aria-pressed",
      "false",
    );
  });

  it("blendet aus, was nicht gewählt ist, und listet alle Geräte im Raum", async () => {
    serve([desk, ...Array.from({ length: 12 }, (_, index) => device(index + 2))]);
    open("?geraet=bestand-2");
    render(<Harness shown={false} />);
    expect(await screen.findByRole("region", { name: "Drucker 2" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: /^Gerät SW-Büro/ })).toBeNull();
    const list = within(screen.getByTestId("raum"));
    expect(list.getByText("Switch · Regal")).toBeTruthy();
    expect(list.getAllByText("Drucker · nicht eingezeichnet")).toHaveLength(9);
    fireEvent.click(list.getByRole("button", { name: "Weitere 3 anzeigen" }));
    expect(list.getAllByText("Drucker · nicht eingezeichnet")).toHaveLength(12);
  });

  it("hält still, solange ein Access Point gesetzt wird", async () => {
    serve([drawn]);
    open("?geraet=bestand-1");
    render(<Harness blocked />);
    await screen.findByRole("button", { name: /^Gerät Display/ });
    expect(screen.queryByRole("region", { name: "Display Flur" })).toBeNull();
  });

  it("findet auch in einem L eine Stelle, die im Raum liegt", () => {
    const corners: [number, number][] = [
      [0, 0],
      [100, 0],
      [100, 2],
      [2, 2],
      [2, 100],
      [0, 100],
    ];
    const bent = { ...floor, rooms: [{ ...floor.rooms[0]!, w: 100, h: 100, corners }] };
    const at = insideOf(bent, 5)!;
    expect(at.x < 2 || at.y < 2).toBe(true);
    expect(insideOf(floor, 99)).toBeNull();
  });
});
