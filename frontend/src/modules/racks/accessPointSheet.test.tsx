import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cutoutAt } from "../inventory/PlanCutout";
import {
  accessPointListPath,
  type AccessPointDetail,
  type ListedPoint,
  type PlanDevice,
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
  section: "",
  room: { id: 8, name: "0.01" },
  area: { id: 3, name: "Technik" },
  needs_poe: true,
  device: device(id, firewall),
  port: null,
  uplink: null,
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
let detail: Partial<AccessPointDetail>;
let calls: string[];

function serve(broken: number | null = null) {
  const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      calls.push(`${init?.method ?? "GET"} ${url}`);
      if (url.endsWith("/liste")) return json(LISTED);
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
    // Ohne Platz gibt es nichts nachzuladen
    expect(calls.some((call) => call.includes("-7"))).toBe(false);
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
