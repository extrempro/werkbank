import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { FreeDevice, FreePorts, FrameView, PluggedCassette, WayStop } from "./api";
import { ConnectForm } from "./CableForms";
import { CassettePanel } from "./CassettePanel";

const cassette = (slot: number, more: Partial<PluggedCassette> = {}): PluggedCassette => ({
  id: 100 + slot,
  slot,
  label: `CU-000${slot}`,
  kind: "kupfer",
  cable: "cat6a-utp",
  cable_text: "Cat.6a UTP",
  length: 80,
  length_text: "0,8 m",
  reach: 8,
  color: "blau",
  color_text: "Blau",
  defect: false,
  cable_id: null,
  ends: [],
  can_unplug: false,
  ...more,
});
const plugged = cassette(1, {
  cable_id: 9,
  can_unplug: true,
  ends: [
    { port_id: 11, device_id: 1, title: "sw-1, Anschluss 1" },
    { port_id: 21, device_id: 2, title: "pf-1, Anschluss 1" },
  ],
});
const view = (more: Partial<FrameView> = {}): FrameView => ({
  slots: 24,
  cassettes: [plugged, cassette(2), cassette(3, { defect: true })],
  cables: [
    { key: "cat6a-utp", kind: "kupfer", name: "Cat.6a UTP" },
    { key: "om4-lc-lc", kind: "lwl", name: "OM4, LC auf LC" },
  ],
  lengths: [
    { key: 80, name: "0,8 m", reach: 8 },
    { key: 180, name: "1,8 m", reach: 30 },
  ],
  colors: [{ key: "blau", name: "Blau" }],
  numbers: { kupfer: "CU-0004", lwl: "LWL-0001" },
  loose: 1,
  mounted: true,
  can_edit: true,
  can_connect: true,
  ...more,
});
const free = (id: number, name: string, unit: number): FreeDevice => ({
  id,
  name,
  kind_text: "Switch",
  place: `Rack A1, HE ${unit}`,
  room: "",
  rack_id: 1,
  unit,
  ports: [2, 3].map((number) => ({
    id: id * 10 + number,
    name: String(number),
    label: "",
    leads_to: "",
    poe: "",
  })),
});

let sent: { key: string; body: unknown }[] = [];
let answers: Record<string, unknown> = {};
beforeEach(() => {
  sent = [];
  answers = {};
  Element.prototype.scrollIntoView = vi.fn();
  vi.stubGlobal(
    "matchMedia",
    vi.fn(() => ({
      matches: false,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
    })),
  );
  vi.stubGlobal(
    "fetch",
    vi.fn((input: string, init?: RequestInit) => {
      const key = `${init?.method ?? "GET"} ${input}`;
      sent.push({ key, body: init?.body ? JSON.parse(init.body as string) : null });
      return Promise.resolve(
        new Response(JSON.stringify(answers[key] ?? { count: 1, hint: "", fibers: [] }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        }),
      );
    }),
  );
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});
const bodyOf = (key: string) => sent.find((entry) => entry.key === key)?.body;

const changed = vi.fn();
function Panel({ frame, start = null }: { frame: FrameView; start?: number | null }) {
  const [slot, setSlot] = useState(start);
  return (
    <CassettePanel
      device={3}
      name="kr-1"
      frame={frame}
      failed={null}
      seat={{ rack_id: 1, unit: 21 }}
      slot={slot}
      round={0}
      onSlot={setSlot}
      onChanged={changed}
      onError={vi.fn()}
    />
  );
}
const show = (frame = view(), start: number | null = null) =>
  render(<Panel frame={frame} start={start} />);
const front = () => screen.getByRole("group", { name: "Vorderseite von kr-1" });
const seat = (name: RegExp) => within(front()).getByRole("button", { name });
const click = (name: string | RegExp, inside: HTMLElement = document.body) =>
  fireEvent.click(within(inside).getByRole("button", { name }));

describe("Seite eines Kassettenrahmens", () => {
  it("nennt an jedem Platz, was dort sitzt", () => {
    show();
    expect(within(front()).getAllByRole("button")).toHaveLength(24);
    expect(
      seat(
        /^Kassette 1, CU-0001, Cat.6a UTP, 0,8 m, Blau, gesteckt, sw-1, Anschluss 1 nach pf-1, Anschluss 1$/,
      ),
    ).toBeEnabled();
    expect(seat(/^Kassette 3, .*defekt$/)).toBeInTheDocument();
    expect(seat(/^Platz 24, leer, Kassette einsetzen$/)).toBeEnabled();
    expect(screen.getAllByRole("row")).toHaveLength(4);
  });

  it("zeigt beide Enden und trennt erst nach Rückfrage", async () => {
    show();
    fireEvent.click(seat(/^Kassette 1,/));
    const bubble = screen.getByRole("dialog", { name: "Kassette 1" });
    expect(bubble).toHaveTextContent("sw-1, Anschluss 1 nach pf-1, Anschluss 1");
    expect(within(bubble).queryByRole("button", { name: "Herausnehmen" })).toBeNull();
    click("Kabel trennen", bubble);
    expect(sent).toEqual([]);
    const dialog = await screen.findByRole("alertdialog");
    expect(dialog).toHaveTextContent("Kassette");
    click(/trennen/i, dialog);
    await waitFor(() => expect(changed).toHaveBeenCalled());
    expect(sent[0]?.key).toBe("DELETE /api/racks/kabel/9");
  });

  it("tauscht, meldet defekt und nimmt heraus", async () => {
    show(view(), 2);
    const bubble = screen.getByRole("dialog", { name: "Kassette 2" });
    click("Als defekt melden", bubble);
    await waitFor(() =>
      expect(bodyOf("PUT /api/racks/kassetten/102/defekt")).toEqual({ defect: true }),
    );
    click("Kassette tauschen", bubble);
    const swap = await screen.findByRole("alertdialog");
    expect(swap).toHaveTextContent("bekommt die Nummer CU-0004, CU-0002 gilt nicht mehr");
    click("Tauschen", swap);
    await waitFor(() =>
      expect(bodyOf("POST /api/racks/kassetten/102/tausch")).toEqual({ label: "CU-0002" }),
    );
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    click("Herausnehmen", bubble);
    click("Herausnehmen", await screen.findByRole("alertdialog"));
    await waitFor(() =>
      expect(sent.some(({ key }) => key === "DELETE /api/racks/kassetten/102")).toBe(true),
    );
  });

  it("zeigt ohne Pflegerecht nur an", () => {
    show(view({ can_edit: false, can_connect: false }), 2);
    expect(screen.queryByRole("button", { name: "Kassetten einsetzen" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Vorhandene Kabel zuordnen" })).toBeNull();
    expect(seat(/^Platz 24, leer$/)).toBeDisabled();
    const bubble = screen.getByRole("dialog", { name: "Kassette 2" });
    // Es bleibt nur „Schließen“
    expect(within(bubble).getAllByRole("button")).toHaveLength(1);
  });

  it("setzt mehrere ein und lehnt belegte Plätze ab", async () => {
    show();
    click("Kassetten einsetzen");
    const dialog = screen.getByRole("dialog", { name: "Kassetten einsetzen" });
    const slots = within(dialog).getByLabelText(/^Plätze/);
    expect(slots).toHaveValue("4-24");
    fireEvent.change(slots, { target: { value: "2" } });
    click("Einsetzen", dialog);
    expect(await within(dialog).findAllByText(/Trag leere Plätze ein/)).not.toHaveLength(0);
    expect(sent).toEqual([]);
    fireEvent.change(slots, { target: { value: "4-5" } });
    expect(dialog).toHaveTextContent("2 Nummern der Reihe nach, die erste ist CU-0004.");
    click("Einsetzen", dialog);
    await waitFor(() =>
      expect(bodyOf("POST /api/racks/geraete/3/kassetten")).toEqual({
        slots: [4, 5],
        cable: "cat6a-utp",
        length: 80,
        color: "blau",
        label: null,
      }),
    );
  });

  it("nimmt für einen einzelnen Platz die Nummer, die schon klebt", async () => {
    show();
    fireEvent.click(seat(/^Platz 7, leer/));
    const dialog = screen.getByRole("dialog", { name: "Kassetten einsetzen" });
    expect(within(dialog).getByLabelText(/^Plätze/)).toHaveValue("7");
    click("Eigene Nummer eintragen", dialog);
    fireEvent.change(within(dialog).getByLabelText(/^Nummer/), { target: { value: " K 7 " } });
    click("Einsetzen", dialog);
    await waitFor(() =>
      expect(bodyOf("POST /api/racks/geraete/3/kassetten")).toMatchObject({
        slots: [7],
        label: "K 7",
      }),
    );
  });

  it("ordnet vorhandene Kabel zu, jede Kassette nur einmal", async () => {
    answers["GET /api/racks/geraete/3/kassetten/kabel"] = [
      { id: 50, label: "Alt 1", kind: "kupfer", ends: plugged.ends, cassette_id: 102 },
      { id: 51, label: "Alt 2", kind: "kupfer", ends: plugged.ends, cassette_id: null },
    ];
    show();
    click("Vorhandene Kabel zuordnen");
    const one = await screen.findByRole("combobox", { name: "Kassette für Alt 1" });
    const two = screen.getByRole("combobox", { name: "Kassette für Alt 2" });
    expect(one).toHaveValue("102");
    expect(screen.getByText("heißt danach CU-0002")).toBeInTheDocument();
    expect(within(two).getAllByRole("option")).toHaveLength(1);
    fireEvent.change(one, { target: { value: "" } });
    click("Zuordnen");
    expect(await screen.findAllByText(/Wähl mindestens eine Kassette/)).not.toHaveLength(0);
    fireEvent.change(two, { target: { value: "102" } });
    click("Zuordnen");
    await waitFor(() =>
      expect(bodyOf("POST /api/racks/geraete/3/kassetten/zuordnen")).toEqual({
        pairs: [{ cassette_id: 102, cable_id: 51 }],
      }),
    );
  });

  it("verbindet eine freie Kassette mit beiden Enden", async () => {
    answers["GET /api/racks/kassetten/102/anschluesse"] = [
      free(1, "sw-1", 20),
      free(2, "pf-1", 22),
    ];
    answers["GET /api/racks/anschluesse/12/freie"] = { devices: [free(2, "pf-1", 22)] };
    show(view(), 2);
    click("Verbinden", screen.getByRole("dialog", { name: "Kassette 2" }));
    const dialog = await screen.findByRole("dialog", { name: "Kassette 2 verbinden" });
    expect(await within(dialog).findByText("pf-1, Anschluss 2")).toBeInTheDocument();
    click("Verbinden", dialog);
    await waitFor(() =>
      expect(bodyOf("POST /api/racks/kabel")).toEqual({
        port_id: 12,
        other_id: 22,
        fiber: "",
        label: null,
        cassette_id: 102,
      }),
    );
  });
});

describe("Verbinden mit Kassette", () => {
  const ports: FreePorts = {
    kind: "kupfer",
    kind_text: "Kupfer",
    room: "0.01",
    number: "CU-0004",
    devices: [free(2, "pf-1", 22)],
    rack_id: 1,
    unit: 20,
    frames: [
      {
        id: 3,
        name: "kr-1",
        rack_id: 1,
        unit: 21,
        place: "Rack A1, HE 21",
        cassettes: [plugged, cassette(2), cassette(4)],
      },
    ],
  };
  const port = { port_id: 12, port: "2", device: "sw-1", device_id: 1 } as WayStop;
  const open = async (more: Partial<FreePorts> = {}) => {
    answers["GET /api/racks/anschluesse/12/freie"] = { ...ports, ...more };
    answers["GET /api/racks/geraete/1"] = { ports: [] };
    answers["GET /api/racks/geraete/2"] = {
      device: { id: 2, name: "pf-1", place: null },
      ports: [],
    };
    render(<ConnectForm port={port} onSaved={changed} onCancel={vi.fn()} />);
    const target = await screen.findByRole("radio", { name: /pf-1/ });
    fireEvent.click(target);
  };

  it("schlägt die nächste passende vor und schickt sie mit", async () => {
    await open();
    expect(await screen.findByText("Kassette 2")).toBeInTheDocument();
    expect(screen.getByText(/Die Nummer gehört zur Kassette/)).toHaveTextContent("CU-0002");
    expect(screen.getByRole("button", { name: /^Kassette 1,/ })).toBeDisabled();
    click(/^Kassette 4,/);
    click("Verbinden");
    await waitFor(() =>
      expect(bodyOf("POST /api/racks/kabel")).toEqual({
        port_id: 12,
        other_id: 22,
        fiber: "",
        label: null,
        cassette_id: 104,
      }),
    );
  });

  it("nimmt auf Wunsch ein loses Patchkabel", async () => {
    await open();
    click("Loses Patchkabel nehmen");
    expect(screen.getByText(/ohne Kassette/)).toHaveTextContent("Passend und frei: 2");
    click("Verbinden");
    await waitFor(() =>
      expect(bodyOf("POST /api/racks/kabel")).toEqual({
        port_id: 12,
        other_id: 22,
        label: null,
        fiber: "",
      }),
    );
  });

  it("warnt bei zu kurzer Kassette, ohne zu sperren", async () => {
    await open({ devices: [free(2, "pf-1", 5)] });
    expect(await screen.findByText("loses Patchkabel")).toBeInTheDocument();
    click(/^Kassette 2,/);
    expect(screen.getByText(/Das könnte knapp werden/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Verbinden" })).toBeEnabled();
  });
});
