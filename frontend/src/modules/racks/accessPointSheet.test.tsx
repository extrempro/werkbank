import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cutoutAt } from "../inventory/PlanCutout";
import {
  accessPointListPath,
  type AccessPointDetail,
  type ListedPoint,
  type PlanDevice,
  type Wlan,
} from "./accessPoints";
import { AccessPointsPage } from "./AccessPointsPage";

const LIST = "/bestand/racks/access-points";
const device = (id: number, firewall: string): PlanDevice => ({
  id,
  name: `fortiap-${id}`,
  model: "Modell A",
  serial: `BSP-${id}`,
  firmware: "7.4",
  by_hand: false,
  state: "online",
  seen_at: null,
  firewall,
});
const point = (id: number, firewall: string, more: Partial<ListedPoint> = {}): ListedPoint => ({
  id,
  name: `AP-${id}`,
  floor_id: 4,
  floor: "Erdgeschoss",
  site: "Standort A",
  sites: [{ id: 2, name: "Standort A", color: "blau" }],
  section: "",
  room: { id: 8, name: "0.01" },
  area: { id: 3, name: "Technik" },
  own_area: false,
  needs_poe: true,
  device: device(id, firewall),
  port: null,
  uplink: null,
  vlans: null,
  can_place: false,
  ...more,
});
const LISTED = [
  point(1, "fw-b"),
  point(2, "fw-a"),
  point(3, "fw-a", { port: { id: 53, title: "PP-1, Anschluss 3" } }),
  point(-7, "fw-a", { name: "neu-7", floor_id: null, floor: "", site: "", room: null, area: null }),
];
const FLOOR = {
  id: 4,
  name: "Erdgeschoss",
  position: 0,
  section_id: 1,
  section: "Haus",
  site_id: 1,
  site: "Standort A",
  city_id: 1,
  city: "Stadt",
  plan: { url: "/plan.png", width: 200, height: 100, rotation: 0 },
  rooms: [],
  workplaces: [],
};
const RADIUS = {
  ssid: "projekt",
  firewall: "fw-a",
  picked: [41],
  choices: [
    { number: 41, text: "41 Projekt A", hint: "hat in der FortiGate einen Namen für RADIUS" },
    { number: 42, text: "42 Projekt B", hint: "" },
  ],
};
const REPORTED: Wlan = {
  online: true,
  ssids: [
    {
      id: 4,
      ssid: "geraete",
      name: "wlan-geraete",
      bands: ["2,4 GHz", "5 GHz"],
      bridge: true,
      vlans: [{ number: 30, text: "30 Geräte" }],
      pool: false,
      schedule: "Betriebszeit",
      radius: null,
    },
    {
      id: 5,
      ssid: "projekt",
      name: "",
      bands: ["5 GHz"],
      bridge: true,
      vlans: [{ number: 40, text: "40 Projekte" }],
      pool: false,
      schedule: "",
      radius: { vlans: null, at: null, by: "", by_oid: null },
    },
    {
      id: 6,
      ssid: "gaeste",
      name: "",
      bands: ["5 GHz"],
      bridge: false,
      vlans: [],
      pool: false,
      schedule: "",
      radius: null,
    },
  ],
  check: {
    state: "fehlt",
    reason: "",
    needs: [
      {
        vlan: 0,
        text: "10 Verwaltung",
        why: ["Verwaltung des Access Points"],
        present: "liegt_an",
      },
      { vlan: 30, text: "30 Geräte", why: ["SSID geraete"], present: "fehlt" },
      { vlan: 40, text: "40 Projekte", why: ["SSID projekt"], present: "nur_untagged" },
    ],
    more: ["42 Projekt B"],
    more_count: 3,
    unclear: ["projekt"],
    read_at: "2026-01-02T06:40:00Z",
    port: "SW-1, Anschluss 3",
    device_id: 12,
  },
  run: {
    joined: "2026-01-01T05:00:00Z",
    restarted: "2026-01-01T04:59:00Z",
    failure: "",
    speed: 100,
    neighbour: "sw-1, port3",
    neighbour_state: "passt",
    radios: [{ band: "5 GHz", channel: 48, load: 9 }],
  },
  can_edit: true,
};
let detail: Partial<AccessPointDetail>;
let calls: string[];
let wlan: Wlan | null;

function serve(broken: number | null = null) {
  const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      const sent = typeof init?.body === "string" ? ` ${init.body}` : "";
      calls.push(`${init?.method ?? "GET"} ${url}${url.endsWith("/radius") ? sent : ""}`);
      if (url.endsWith("/liste")) return json(LISTED);
      if (url.includes("/wlan/")) return json(wlan);
      if (url.endsWith("/radius")) return json(init?.method === "PUT" ? { id: 5 } : RADIUS);
      if (url.endsWith("/geraet")) return json({ id: 2 });
      if (url.includes("/floors/") || url.includes("/etage/")) return json(FLOOR);
      if (/anschluesse\/\d+$/.test(url)) return json({ stops: [], poe_hint: "" });
      if (url.includes("/anschluesse")) return json([]);
      const id = Number(/access-points\/(\d+)$/.exec(url)?.[1]);
      if (!id) {
        return json({
          places: [],
          new_devices: [],
          sees_new: true,
          gate_sites: [],
          areas: [],
          own_areas: [],
          can_create: true,
          next_name: "AP-9",
        });
      }
      if (id === broken) return json({}, 404);
      const listed = LISTED.find((entry) => entry.id === id);
      return json({
        ...listed,
        x: 80,
        y: 50,
        section_id: 1,
        site_id: 1,
        city_id: 1,
        can_edit: true,
        note: "Hinter der Säule",
        hardware: { id: 70, label: "HW-70" },
        history: [],
        updated_at: "2026-01-01T00:00:00Z",
        updated_by: "Ina Beispiel",
        updated_by_oid: null,
        ...detail,
      });
    }),
  );
}
const sheet = (name: string) => screen.findByRole("dialog", { name: `Access Point ${name}` });
const address = () => window.location.pathname + window.location.search;

beforeEach(() => {
  detail = {};
  calls = [];
  wlan = null;
  window.localStorage.clear();
  window.history.replaceState(null, "", LIST);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("Blatt eines Access Points", () => {
  it("zeigt nach einem Klick auf die Zeile alle Angaben und gibt den Fokus zurück", async () => {
    serve();
    render(<AccessPointsPage />);
    const title = await screen.findByRole("button", { name: "AP-2" });
    title.focus();
    fireEvent.click(title);
    const box = within(await sheet("AP-2"));
    expect(address()).toBe(`${LIST}?auswahl=2`);
    expect(box.getByRole("heading", { level: 2, name: "AP-2" })).toHaveFocus();
    expect(title).toHaveAttribute("aria-current", "true");
    expect(await box.findByText("Hinter der Säule")).toBeInTheDocument();
    expect(box.getByText("Standort A, Erdgeschoss, Raum 0.01")).toBeInTheDocument();
    expect(box.getByText("BSP-2")).toBeInTheDocument();
    expect(box.getByText("fortiap-2")).toBeInTheDocument();
    expect(box.getByRole("link", { name: "HW-70" })).toBeInTheDocument();
    expect(box.getByRole("link", { name: "Im Grundriss zeigen" })).toHaveAttribute(
      "href",
      "/bestand/standorte/etage/4?ap=2&von=access-points",
    );
    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(address()).toBe(LIST);
    expect(title).toHaveFocus();
  });

  it("blättert in der Reihenfolge der Liste und lässt zugeklappte Gruppen aus", async () => {
    window.history.replaceState(null, "", `${LIST}?auswahl=2`);
    serve();
    render(<AccessPointsPage />);
    let box = within(await sheet("AP-2"));
    // fw-a: AP-2, AP-3, neu-7; danach fw-b: AP-1
    expect(box.getByText("1 von 4")).toBeInTheDocument();
    expect(box.getByRole("button", { name: "Vorige" })).toBeDisabled();
    fireEvent.click(box.getByRole("button", { name: "Nächste" }));
    fireEvent.keyDown(await sheet("AP-3"), { key: "ArrowDown" });
    box = within(await sheet("neu-7"));
    expect(box.getByText(/Noch nicht eingezeichnet/)).toBeInTheDocument();
    expect(box.queryByRole("link", { name: "Im Grundriss zeigen" })).toBeNull();
    // Ohne Platz gibt es nur nachzuladen, was die FortiGate meldet
    expect(calls.filter((call) => call.includes("-7"))).toEqual([
      "GET /api/racks/access-points/wlan/-7",
    ]);
    fireEvent.click(box.getByRole("button", { name: "Nächste" }));
    box = within(await sheet("AP-1"));
    expect(box.getByRole("button", { name: "Nächste" })).toBeDisabled();
    fireEvent.click(box.getByRole("button", { name: "Detail schließen" }));
    fireEvent.click(screen.getByRole("button", { name: /^fw-b/ }));
    fireEvent.click(screen.getByRole("button", { name: "neu-7" }));
    expect(within(await sheet("neu-7")).getByText("3 von 3")).toBeInTheDocument();
  });

  it("bearbeitet und tauscht im Blatt und lädt danach neu", async () => {
    window.history.replaceState(null, "", `${LIST}?auswahl=2`);
    serve();
    render(<AccessPointsPage />);
    const box = within(await sheet("AP-2"));
    fireEvent.click(await box.findByRole("button", { name: "Bearbeiten" }));
    const edit = await screen.findByRole("dialog", { name: "AP-2 bearbeiten" });
    expect(within(edit).getByDisplayValue("Hinter der Säule")).toBeInTheDocument();
    fireEvent.click(within(edit).getByRole("button", { name: "Abbrechen" }));
    fireEvent.click(box.getByRole("button", { name: "Gerät tauschen" }));
    const swap = within(await screen.findByRole("dialog", { name: /Gerät tauschen/ }));
    fireEvent.change(swap.getByLabelText(/Seriennummer/), { target: { value: "BSP-NEU" } });
    fireEvent.click(swap.getByRole("button", { name: "Tauschen" }));
    await waitFor(() => expect(calls).toContain("PUT /api/racks/access-points/2/geraet"));
    expect(await screen.findByText("Das Gerät hängt jetzt bei AP-2.")).toBeInTheDocument();
    await waitFor(() => expect(calls.filter((call) => call.endsWith("/liste"))).toHaveLength(2));
    expect(await sheet("AP-2")).toBeInTheDocument();
  });

  it("bietet ohne Pflegerecht nichts zum Ändern an", async () => {
    detail = { can_edit: false, note: null, hardware: null };
    window.history.replaceState(null, "", `${LIST}?auswahl=2`);
    serve();
    render(<AccessPointsPage />);
    const box = within(await sheet("AP-2"));
    expect(
      await box.findByText("Nur zum Lesen: Ändern darf ihn, wer den Bereich Technik pflegt."),
    ).toBeInTheDocument();
    for (const name of ["Bearbeiten", "Gerät tauschen", "Anschluss wählen"]) {
      expect(box.queryByRole("button", { name })).toBeNull();
    }
    // Ohne „IT-Bestand“ kommt die Etage ohne die Namen der Büros
    expect(calls.some((call) => call.includes("/api/inventory/"))).toBe(false);
  });

  it("sagt, wenn es ihn nicht mehr gibt", async () => {
    window.history.replaceState(null, "", `${LIST}?auswahl=99`);
    serve(2);
    render(<AccessPointsPage />);
    expect(await screen.findByRole("alert")).toHaveTextContent("gibt es nicht mehr");
    fireEvent.click(screen.getByRole("button", { name: "AP-2" }));
    expect(
      await within(await sheet("AP-2")).findByText("Diesen Access Point gibt es nicht mehr."),
    ).toBeInTheDocument();
  });
});

describe("SSIDs und VLANs im Blatt", () => {
  const open = async (more: Partial<ListedPoint> = {}) => {
    LISTED[1] = point(2, "fw-a", { uplink: { id: 77, title: "SW-1, Anschluss 3" }, ...more });
    window.history.replaceState(null, "", `${LIST}?auswahl=2`);
    serve();
    render(<AccessPointsPage />);
    return within(await sheet("AP-2"));
  };
  afterEach(() => {
    LISTED[1] = point(2, "fw-a");
  });

  it("zeigt je SSID den Weg ins Netz und was am Anschluss fehlt", async () => {
    wlan = REPORTED;
    const box = await open({ vlans: { state: "fehlt", missing: ["30 Geräte", "40"], reason: "" } });
    expect(box.getByText("VLAN 30, 40 fehlen am Switch-Anschluss")).toBeInTheDocument();
    const ssids = within(await box.findByRole("region", { name: /^WLANs/ }));
    expect(ssids.getByText("2,4 GHz und 5 GHz · Bridge, VLAN 30 Geräte")).toBeInTheDocument();
    expect(ssids.getByText("In der FortiGate: wlan-geraete")).toBeInTheDocument();
    expect(ssids.getByText(/Zeitplan „Betriebszeit“.*muss trotzdem anliegen/)).toBeInTheDocument();
    expect(
      ssids.getByText("5 GHz · Tunnel zur FortiGate, braucht hier kein VLAN"),
    ).toBeInTheDocument();
    const port = within(box.getByRole("region", { name: /^VLANs am Anschluss/ }));
    expect(port.getByText("VLAN 30 Geräte fehlt.")).toBeInTheDocument();
    expect(port.getByText(/VLAN 40 Projekte liegt nur untagged/)).toBeInTheDocument();
    expect(port.getByText("teilweise nicht prüfbar")).toBeInTheDocument();
    expect(port.getAllByRole("listitem").map((item) => item.textContent)).toEqual([
      "10 VerwaltungVerwaltung des Access Points · untaggedliegt an",
      "30 GeräteSSID geraete · taggedfehlt",
      "40 ProjekteSSID projekt · taggednur untagged",
    ]);
    expect(port.getByText(/42 Projekt B und 2 weitere\. Vielleicht/)).toBeInTheDocument();
    expect(port.getByRole("link", { name: "VLANs am Switch ansehen" })).toHaveAttribute(
      "href",
      "/bestand/racks/geraete/12?anschluss=77",
    );
    const run = within(box.getByRole("region", { name: "Betrieb" }));
    expect(run.getByText("üblich sind 1000 Mbit/s")).toBeInTheDocument();
    expect(run.getByText("passt zum eingetragenen Weg")).toBeInTheDocument();
    expect(run.getByText("5 GHz: Kanal 48, zu 9 % belegt")).toBeInTheDocument();
  });

  it("nennt den Grund, wenn es nicht zu prüfen ist, und zeigt offline keine alten Werte", async () => {
    const check = REPORTED.check!;
    wlan = {
      ...REPORTED,
      online: false,
      ssids: [],
      check: {
        ...check,
        state: "nicht_pruefbar",
        reason: "Es ist noch kein Anschluss am Patchfeld eingetragen.",
        needs: check.needs.map((need) => ({ ...need, present: null, text: need.text.slice(0, 2) })),
      },
      run: { ...REPORTED.run, failure: "Verbindung verloren" },
    };
    const box = await open();
    expect(await box.findByText("nicht prüfbar")).toBeInTheDocument();
    expect(box.getByText("Nötig wären: 10, 30, 40.")).toBeInTheDocument();
    expect(box.getByText("Diesem Access Point ist keine SSID zugewiesen.")).toBeInTheDocument();
    expect(box.getByText("Verbindung verloren")).toBeInTheDocument();
    for (const label of ["Leitung", "Funk", "Meldet sich an", "Angemeldet seit"]) {
      expect(box.queryByText(label)).toBeNull();
    }
  });

  it("zeigt ohne die Rechte weder Abgleich noch Knopf", async () => {
    wlan = { ...REPORTED, check: null, can_edit: false };
    const box = await open();
    expect(await box.findByRole("region", { name: /^WLANs/ })).toBeInTheDocument();
    expect(box.queryByRole("region", { name: /^VLANs am/ })).toBeNull();
    expect(box.queryByRole("button", { name: /^RADIUS-VLANs/ })).toBeNull();
  });

  it("hinterlegt die VLANs aus RADIUS und lädt neu", async () => {
    wlan = REPORTED;
    const box = await open();
    const name = "RADIUS-VLANs hinterlegen für projekt";
    fireEvent.click(await box.findByRole("button", { name }));
    const form = within(await screen.findByRole("dialog", { name: "RADIUS-VLANs für projekt" }));
    expect(form.getByText(/Gilt für alle Access Points an fw-a/)).toBeInTheDocument();
    const first = form.getByRole("checkbox", { name: /^41 Projekt A/ });
    expect(first).toBeChecked();
    fireEvent.click(first);
    fireEvent.click(form.getByRole("button", { name: "Speichern" }));
    expect(form.getAllByText(/Wähl mindestens ein VLAN/).length).toBeGreaterThan(0);
    fireEvent.click(form.getByRole("checkbox", { name: "42 Projekt B" }));
    fireEvent.click(form.getByRole("button", { name: "Speichern" }));
    const url = "PUT /api/racks/access-points/ssids/5/radius";
    await waitFor(() => expect(calls).toContain(`${url} {"vlans":[42]}`));
    expect(
      await screen.findByText("Die RADIUS-VLANs für projekt sind gespeichert."),
    ).toBeInTheDocument();
    await waitFor(() => expect(calls.filter((call) => call.includes("/wlan/2"))).toHaveLength(2));
    // „keine“ ist eine Angabe, „noch offen“ nimmt sie zurück
    for (const [label, body] of [
      ["keine", "[]"],
      ["noch offen", "null"],
    ]) {
      fireEvent.click(await box.findByRole("button", { name }));
      const again = within(await screen.findByRole("dialog", { name: "RADIUS-VLANs für projekt" }));
      fireEvent.click(again.getByRole("radio", { name: new RegExp(`^${label}`) }));
      fireEvent.click(again.getByRole("button", { name: "Speichern" }));
      await waitFor(() => expect(calls).toContain(`${url} {"vlans":${body}}`));
      await waitFor(() =>
        expect(screen.queryByRole("dialog", { name: "RADIUS-VLANs für projekt" })).toBeNull(),
      );
    }
  });
});

describe("Ausschnitt des Grundrisses", () => {
  it("rückt die Stelle in die Mitte, ohne über den Rand zu gehen", () => {
    expect(cutoutAt(0.5, { x: 50, y: 50 }).left).toBeCloseTo(-40);
    expect(cutoutAt(0.5, { x: 0, y: 0 })).toMatchObject({ left: 0, top: 0 });
    expect(cutoutAt(0.5, { x: 100, y: 0 }).left).toBeCloseTo(-80);
    // Sehr flacher Grundriss: füllt den Ausschnitt trotzdem
    expect(cutoutAt(0.1, { x: 50, y: 50 }).width).toBeCloseTo(437.5);
  });

  it("führt mit und ohne Auswahl zurück in die Liste", () => {
    expect(accessPointListPath()).toBe(LIST);
    expect(accessPointListPath("5")).toBe(`${LIST}?auswahl=5`);
  });
});
