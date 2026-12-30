import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Catalog, DeviceDetail, ModelChange, RackModel, RacksData } from "./api";
import { DeviceForm } from "./DeviceForms";

const rackModel = (id: number, name: string, more: Partial<RackModel> = {}): RackModel => ({
  id,
  name,
  kind: "switch",
  kind_text: "Switch",
  passive: false,
  units: 1,
  half_depth: true,
  ports: [
    { id: null, kind: "kupfer", prefix: "", count: 24, side: "vorn", rows: 2, poe: null } as never,
  ],
  ports_text: "24 × Kupfer",
  inventory_model: null,
  photos: { vorn: null, hinten: null },
  build: "",
  devices: 0,
  former: [],
  old_names: [],
  ...more,
});
const catalog = {
  models: [rackModel(1, "Switch 24"), rackModel(2, "Switch 48", { units: 2, half_depth: false })],
  fields: [],
  kinds: [{ key: "switch", name: "Switch", rule: "aktiv" }],
  inventory_models: [],
  roles: [],
  can_create_roles: false,
  role_areas: [],
  can_create: true,
  can_manage: true,
} as Catalog;
const racks = {
  areas: [],
  own_areas: [],
  departments: [],
  without_area: true,
  can_create: true,
  can_manage: true,
  racks: [],
  rooms: [],
} as unknown as RacksData;
const same: ModelChange = {
  same: true,
  ports_before: "24 × Kupfer",
  ports_after: "24 × Kupfer",
  renamed: [],
  cuts: [],
  access_points: [],
  gone: [],
  problem: "",
  kind_problem: "",
  token: "abc",
};
const other: ModelChange = {
  ...same,
  same: false,
  ports_after: "48 × Kupfer",
  renamed: [{ before: "A", after: "Port" }],
  cuts: ["SFP 1 zu SW-2, SFP 1"],
  access_points: ["AP-1"],
  gone: [7],
};

function open(model: string, changes: Record<number, ModelChange>, netz = true) {
  const sent: unknown[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn((path: string, init?: RequestInit) => {
      if (typeof init?.body === "string") {
        sent.push(JSON.parse(init.body));
      }
      const id = Number(/modell\/(\d+)$/.exec(path)?.[1]);
      return Promise.resolve(
        new Response(JSON.stringify(changes[id] ?? { id: 9 }), {
          headers: { "Content-Type": "application/json" },
        }),
      );
    }),
  );
  const detail = {
    device: {
      id: 9,
      name: "SW-1",
      kind: "switch",
      active: true,
      model,
      role: null,
      units: 1,
      half_depth: true,
      place: null,
      area: null,
      responsible: null,
      maintenance_until: null,
    },
    serial: "",
    hardware: null,
    addresses: [{ id: 5, port_id: 7 }],
    can_see_addresses: netz,
    ports: [{ id: 3, kind: "lwl", prefix: "SFP", ports: [{ id: 7, label: "Uplink", tagged: [] }] }],
  } as unknown as DeviceDetail;
  const none = () => undefined;
  render(
    <DeviceForm
      detail={detail}
      catalog={catalog}
      racks={racks}
      onSaved={none}
      onCancel={none}
      onDelete={none}
    />,
  );
  return sent;
}
const save = () => fireEvent.click(screen.getByRole("button", { name: "Änderungen speichern" }));
const height = () => screen.getByLabelText<HTMLInputElement>(/^Höhe in/).value;

beforeEach(() => {
  vi.stubGlobal("matchMedia", () => ({
    matches: false,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  }));
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("Modell am Gerät wechseln", () => {
  it("übernimmt Größe und Anschlüsse nach Vorschau", async () => {
    const sent = open("switch 24", { 1: same, 2: other });
    expect(screen.getByRole("radio", { name: /Switch 24/ })).toBeChecked();
    fireEvent.click(screen.getByRole("radio", { name: /Switch 48/ }));
    expect(await screen.findByText("Kabel SFP 1 zu SW-2, SFP 1")).toBeInTheDocument();
    expect(screen.getByText("Access Point AP-1")).toBeInTheDocument();
    expect(screen.getByText(/eine Beschriftung/)).toBeInTheDocument();
    expect(screen.getByText(/„A“ heißen danach „Port“/)).toBeInTheDocument();
    expect(screen.getByText(/Eine IP-Adresse bleibt am/)).toBeInTheDocument();
    expect(screen.queryByText(/nur mit dem Recht „Netz“/)).toBeNull();
    expect(height()).toBe("2");
    save();
    await waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0]).toMatchObject({
      model_id: 2,
      model_ports: true,
      preview: "abc",
      units: 2,
      half_depth: false,
    });
  });

  it("wechselt auf Wunsch nur den Namen", async () => {
    const sent = open("Switch 24", { 1: same, 2: other });
    fireEvent.click(screen.getByRole("radio", { name: /Switch 48/ }));
    await screen.findByText("Access Point AP-1");
    fireEvent.click(screen.getByRole("button", { name: "nur den Namen" }));
    expect(screen.queryByText("Access Point AP-1")).toBeNull();
    expect(height()).toBe("1");
    save();
    await waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0]).toMatchObject({ model_id: 2, model_ports: false, preview: "", units: 1 });
  });

  it("holt fehlende Anschlüsse nach, wenn der Name schon stimmt", async () => {
    const sent = open("Switch 24", { 1: { ...other, cuts: [], access_points: [], gone: [] } });
    fireEvent.click(await screen.findByRole("button", { name: "Größe und Anschlüsse" }));
    save();
    await waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0]).toMatchObject({ model_id: 1, model_ports: true, preview: "abc" });
  });

  it("fragt nichts, wenn alles passt, und behält einen unbekannten Namen", async () => {
    const sent = open("Eigenbau", {});
    expect(screen.getByText(/Bisher steht hier „Eigenbau“/)).toBeInTheDocument();
    expect(screen.queryByText("Vom Modell übernehmen")).toBeNull();
    save();
    await waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0]).toMatchObject({ model: "Eigenbau", model_id: null, model_ports: false });
  });

  it("speichert nicht, wenn eine feste Leitung im Weg ist", async () => {
    const sent = open("Switch 24", { 1: same, 2: { ...other, problem: "Lösch sie zuerst." } });
    fireEvent.click(screen.getByRole("radio", { name: /Switch 48/ }));
    await screen.findByText("Access Point AP-1");
    save();
    expect(await screen.findAllByText(/Lösch sie zuerst/)).not.toHaveLength(0);
    expect(sent).toHaveLength(0);
  });

  it("erkennt das Modell an einem früheren Namen", () => {
    catalog.models[0]!.old_names = ["alter switch"];
    open("Alter Switch", { 1: same });
    catalog.models[0]!.old_names = [];
    expect(screen.getByRole("radio", { name: /Switch 24/ })).toBeChecked();
  });

  it("nimmt mit „Kein Modell“ den Namen weg", async () => {
    const sent = open("Switch 24", { 1: same });
    fireEvent.click(screen.getByRole("radio", { name: "Kein Modell" }));
    save();
    await waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0]).toMatchObject({ model: "", model_id: null, model_ports: false });
  });

  it("sagt ohne Recht „Netz“, was nicht zu sehen ist, und nennt Gründe gegen die Art", async () => {
    open("Switch 24", { 1: same, 2: { ...other, kind_problem: "Erst Kassetten heraus." } }, false);
    fireEvent.click(screen.getByRole("radio", { name: /Switch 48/ }));
    expect(await screen.findByText(/nur mit dem Recht „Netz“/)).toBeInTheDocument();
    expect(screen.getByText("Erst Kassetten heraus.")).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText(/^Höhe in/), { target: { value: "3" } });
    expect(screen.getByText(/danach 3 HE/)).toBeInTheDocument();
  });
});
