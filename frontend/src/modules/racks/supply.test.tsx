import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { DeviceDetail, Power, SupplyRoute, TechRoom, Way, WayStop } from "./api";
import { DevicePower } from "./DevicePower";
import { PortRows, portInput, portRows } from "./PortRows";
import { foldRoute } from "./SupplyWays";
import { WayPanel } from "./WayPanel";

const room: TechRoom = {
  id: 5,
  name: "0.01",
  description: "",
  kind: "serverraum",
  floor_id: 3,
  floor: "UG",
  section: "Gebäude A",
  site_id: 7,
  site: "Standort A, Beispielstadt",
};
const stop = (id: number, device: string, port: string, plugged = false): WayStop => ({
  port_id: id,
  port,
  label: "",
  device_id: Math.floor(id / 10),
  device,
  kind_text: "Gerät",
  patch: false,
  poe: "",
  poe_standard: "",
  place: "Rack A1, HE 5",
  room,
  via: plugged ? { type: "kabel", id, name: `K-${id}`, no: null, kind: "strom" } : null,
  access_point: null,
});
const toStrip = [stop(11, "srv-1", "Netzteil 1"), stop(21, "pdu-a", "Dose 5", true)];
const whole: SupplyRoute = {
  stops: [...toStrip, stop(22, "pdu-a", "Eingang 1"), stop(31, "usv-1", "Ausgang 1", true)],
  end: "usv",
};
const way: Way = {
  port_id: 11,
  port: "Netzteil 1",
  label: "",
  kind: "strom",
  kind_text: "Strom",
  device_id: 1,
  device: "srv-1",
  can_label: true,
  cable: null,
  stops: toStrip,
  open_ends: [],
  can_connect: false,
  cut: false,
  poe_hint: "",
  supply: { routes: [whole], cut: false },
};
const load = (id: number, name: string, more: Partial<Power["loads"][number]> = {}) => ({
  id,
  name,
  kind_text: "Server",
  place: "Rack A1, HE 5",
  via: [],
  ups: ["usv-1"],
  other: false,
  free_inputs: 0,
  ...more,
});
const power: Power = {
  ups: [],
  other: false,
  fed: false,
  free_inputs: 0,
  unclear: false,
  loads: [],
};
const detail = (kind: string, name: string, canEdit = true) =>
  ({
    device: { id: 3, name, kind, can_edit: canEdit, place: { rack_id: 1 } },
    ports: [{ kind: "strom" }],
  }) as unknown as DeviceDetail;

const answer = (value: unknown) =>
  vi.stubGlobal(
    "fetch",
    vi.fn(() =>
      Promise.resolve(
        new Response(JSON.stringify(value), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        }),
      ),
    ),
  );
const showWay = async (more: Partial<Way>) => {
  answer({ ...way, ...more });
  render(<WayPanel portId={11} round={0} onClose={() => undefined} onChanged={() => undefined} />);
  await screen.findByRole("heading", { name: /Weg ab srv-1/ });
};
const showPower = async (kind: string, name: string, more: Partial<Power>, canEdit = true) => {
  answer({ ...power, ...more });
  const onPorts = vi.fn();
  render(<DevicePower detail={detail(kind, name, canEdit)} round={0} onPorts={onPorts} />);
  await screen.findByText(/Gezeigt ist nur, was als Kabel eingetragen ist/);
  return onPorts;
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
  vi.unstubAllGlobals();
});

describe("Stromweg", () => {
  it("fasst Dose und Eingang derselben Leiste zusammen", () => {
    const { shown, through } = foldRoute(whole.stops);
    expect(shown.map((entry) => entry.port_id)).toEqual([11, 21, 31]);
    expect(through.get(21)?.port).toBe("Eingang 1");
  });

  it("führt vom Netzteil über die Leiste bis zur USV", async () => {
    await showWay({});
    expect(screen.getByText("Von srv-1, Netzteil 1 bis usv-1, Ausgang 1.")).toBeVisible();
    const links = screen.getAllByRole("link").map((link) => link.textContent ?? "");
    expect(links).toHaveLength(3);
    expect(links[1]).toContain("Strom über Eingang 1");
    expect(screen.getByRole("link", { name: /srv-1/ })).toHaveAttribute("aria-current", "true");
  });

  it("sagt, warum der Weg vorher endet", async () => {
    const routes = (["offen", "unklar", "kreis", "mehr"] as const).map((end, index) => ({
      stops: toStrip.map((entry) => ({ ...entry, port_id: entry.port_id + index })),
      end,
    }));
    await showWay({ supply: { routes, cut: true } });
    expect(screen.getByText("Weg 4:")).toBeVisible();
    expect(screen.getByText(/Am Eingang von pdu-a steckt noch kein Kabel/)).toBeVisible();
    expect(screen.getByText(/Welcher Anschluss von pdu-a der Eingang ist/)).toBeVisible();
    expect(screen.getByText(/laufen im Kreis/)).toBeVisible();
    expect(screen.getByText(/Der Weg ist noch länger/)).toBeVisible();
    expect(screen.getByText(/Es gibt noch mehr Wege/)).toBeVisible();
  });

  it("zeigt ohne bekannte Richtung nur das Kabel und was einzutragen ist", async () => {
    await showWay({ supply: { routes: [], cut: false } });
    expect(screen.getByText("Von srv-1, Netzteil 1 bis pdu-a, Dose 5.")).toBeVisible();
    expect(screen.getByText(/In welche Richtung der Strom fließt/)).toBeVisible();
  });
});

describe("Stromversorgung am Gerät", () => {
  it("nennt an der USV zuerst, was nur an ihr hängt", async () => {
    await showPower("usv", "usv-1", {
      loads: [
        load(1, "a-doppelt", { ups: ["usv-1", "usv-2"] }),
        load(2, "b-leiste", { other: true }),
        load(4, "c-allein", { via: ["pdu-a", "pdu-b"], free_inputs: 1 }),
      ],
    });
    expect(
      screen.getByText(/hängen 3 Geräte, 1 davon nur an ihr\. .* ist dieses Gerät ohne Strom/),
    ).toBeVisible();
    const rows = within(screen.getByRole("list", { name: "Geräte an usv-1" }))
      .getAllByRole("listitem")
      .map((row) => row.textContent ?? "");
    expect(rows[0]).toContain("c-allein");
    expect(rows[0]).toContain("über pdu-a und pdu-b, ein Stromeingang ohne Kabel");
    expect(rows[0]).toContain("nur an dieser USV");
    expect(rows[1]).toContain("auch an usv-2");
    expect(rows[2]).toContain("ein Weg endet ohne USV");
    expect(screen.queryByText(/Woher usv-1 Strom/)).toBeNull();
  });

  it("warnt am Server, wenn alles an einer USV hängt", async () => {
    await showPower("server", "srv-1", { fed: true, ups: ["usv-1"] });
    expect(screen.getByText(/srv-1 hängt nur an einer USV/)).toBeVisible();
    cleanup();
    await showPower("server", "srv-1", { fed: true, ups: ["usv-1", "usv-2"], free_inputs: 2 });
    expect(screen.getByText(/Strom von usv-1 und usv-2\. Dazu 2 Stromeingänge/)).toBeVisible();
    expect(screen.queryByText(/nur an einer USV/)).toBeNull();
    cleanup();
    await showPower("server", "srv-1", { fed: true, other: true });
    expect(screen.getByText(/von keiner USV/)).toBeVisible();
  });

  it("führt zum Eintragen, wenn der Eingang fehlt, nur mit Recht", async () => {
    const onPorts = await showPower("leiste", "pdu-a", { unclear: true });
    fireEvent.click(screen.getByRole("button", { name: "Eingang eintragen" }));
    expect(onPorts).toHaveBeenCalled();
    cleanup();
    await showPower("leiste", "pdu-a", { unclear: true }, false);
    expect(screen.queryByRole("button", { name: "Eingang eintragen" })).toBeNull();
  });
});

describe("Eingang oder Ausgang in der Maske", () => {
  const rows = portRows([
    {
      id: 1,
      kind: "strom",
      prefix: "Dose",
      count: 8,
      side: "hinten",
      rows: 1,
      poe: null,
      flow: "ausgang",
    },
  ]);
  it("fragt nur bei Strom und bietet am Server „ohne Angabe“ nicht an", () => {
    const show = (deviceKind: string) =>
      render(
        <PortRows rows={rows} deviceKind={deviceKind} problems={[]} onChange={() => undefined} />,
      );
    show("leiste");
    const options = () =>
      within(screen.getByRole("combobox", { name: /Stromrichtung/ }))
        .getAllByRole("option")
        .map((option) => option.textContent);
    expect(options()).toEqual(["ohne Angabe", "Eingang", "Ausgang"]);
    cleanup();
    show("server");
    expect(options()).toEqual(["Eingang", "Ausgang"]);
    expect(portInput(rows, "leiste")[0]?.flow).toBe("ausgang");
    expect(portInput([{ ...rows[0]!, kind: "kupfer" }], "leiste")[0]?.flow).toBe("");
  });
});
