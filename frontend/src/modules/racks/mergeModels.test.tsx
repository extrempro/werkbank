import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Catalog, MergeDevice, RackModel } from "./api";
import { alikeModels } from "./MergeModels";
import { ModelsPage } from "./ModelsPage";

const PANEL = "kupfer/vorn///24";
const photo = (id: number) => ({
  url: `/api/racks/modelle/${id}/foto/vorn?v=1`,
  width: 800,
  height: 80,
  layout: [],
});
const model = (id: number, name: string, more: Partial<RackModel> = {}): RackModel => ({
  id,
  name,
  kind: "patchfeld",
  kind_text: "Patchfeld",
  passive: true,
  units: 1,
  half_depth: false,
  ports: [],
  ports_text: "24-mal Kupfer",
  inventory_model: null,
  photos: { vorn: null, hinten: null },
  build: PANEL,
  devices: 0,
  former: [],
  old_names: [],
  ...more,
});
const A = model(1, "Patchfeld 24", { devices: 1 });
const B = model(2, "Patchpanel 24-fach", { devices: 3 });
const C = model(3, "Panel mit LWL", { build: "lwl/vorn///24", ports_text: "24-mal LWL" });
const SWITCH = model(4, "Switch 24", { kind: "switch", kind_text: "Switch", passive: false });
const catalogOf = (models: RackModel[], can_manage = true): Catalog => ({
  models,
  fields: [],
  kinds: [
    { key: "patchfeld", name: "Patchfeld", rule: "passiv" },
    { key: "switch", name: "Switch", rule: "aktiv" },
  ],
  inventory_models: [],
  roles: [],
  can_create_roles: false,
  role_areas: [],
  can_create: true,
  can_manage,
});
const device = (id: number, name: string, build = PANEL): MergeDevice => ({
  id,
  name,
  place: "Rack A1, HE 4 vorn",
  area: id > 11 ? "Bereich B" : "Bereich A",
  ports_text: build === PANEL ? "24-mal Kupfer" : "12-mal Kupfer",
  build,
  cables: 2,
});

function show(catalog: Catalog, mergeStatus = 200) {
  const sent: { path: string; body: unknown }[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn((path: string, init?: RequestInit) => {
      let body: unknown = catalog;
      let status = 200;
      if (path === "/api/racks/kabelnummern") {
        body = { ranges: [], can_edit: false };
      } else if (path.endsWith("/vorschau")) {
        body = { devices: { 1: [device(10, "pf-1")], 2: [device(12, "pf-2", "anders")] } };
      } else if (init?.method === "POST") {
        sent.push({ path, body: JSON.parse(init.body as string) as unknown });
        status = mergeStatus;
        body = status === 200 ? { id: 2, devices: 1 } : { detail: "Eins gibt es nicht mehr." };
      }
      return Promise.resolve(
        new Response(JSON.stringify(body), {
          status,
          headers: { "Content-Type": "application/json" },
        }),
      );
    }),
  );
  render(<ModelsPage />);
  return sent;
}
const button = (name: string | RegExp) => screen.getByRole("button", { name });
const press = (name: string | RegExp) => fireEvent.click(button(name));
const compare = async () => {
  fireEvent.click(await screen.findByRole("button", { name: /^Vergleichen/ }));
  await screen.findByText(/ansehen$/);
};

beforeEach(() => {
  window.localStorage.clear();
  window.history.replaceState(null, "", "/bestand/racks/modelle");
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("Rack-Modelle zusammenlegen", () => {
  it("nennt nur passive Modelle mit gleicher Höhe und gleichen Anschlüssen", () => {
    const tall = model(5, "Hohes Feld", { units: 2 });
    const twin = model(6, "Switch 24 B", { ...SWITCH, id: 6, name: "Switch 24 B" });
    const blank = [7, 8].map((id) => model(id, `Blende ${id}`, { build: "" }));
    const { models, kinds } = catalogOf([A, B, C, SWITCH, tall, twin, ...blank]);
    expect(alikeModels({ models, kinds })).toEqual([[A, B]]);
  });

  it("vergleicht, sagt die Folgen und behält das Modell mit den meisten Geräten", async () => {
    const sent = show(catalogOf([A, B, C, SWITCH]));
    await compare();
    const info = screen.getByRole("region", { name: "Was sich ändert" });
    expect(info).toHaveTextContent("4 Geräte haben danach das Modell „Patchpanel 24-fach“");
    expect(info).toHaveTextContent("auch in anderen Bereichen (Bereich A, Bereich B)");
    expect(info).toHaveTextContent("1 Gerät hat andere Anschlüsse als das Modell (12-mal Kupfer)");
    fireEvent.change(screen.getByRole("textbox", { name: /^Name danach/ }), {
      target: { value: "switch 24" },
    });
    press("2 Modelle zusammenlegen");
    expect(screen.getAllByText("Ein anderes Modell heißt schon so.").length).toBeGreaterThan(0);
    expect(sent).toEqual([]);
    fireEvent.change(screen.getByRole("textbox", { name: /^Name danach/ }), {
      target: { value: "Patchfeld 24-Port" },
    });
    press("2 Modelle zusammenlegen");
    expect(await screen.findByText(/2 Modelle sind jetzt „Patchfeld 24-Port“/)).toBeVisible();
    expect(sent).toEqual([
      {
        path: "/api/racks/modelle/zusammenlegen",
        body: { keep: 2, ids: [1, 2], name: "Patchfeld 24-Port", photos_from: null },
      },
    ]);
  });

  it("sperrt andere Arten und lässt Abweichendes erst weg", async () => {
    show(catalogOf([A, C, SWITCH]));
    for (const name of [A.name, C.name, SWITCH.name]) {
      fireEvent.click(await screen.findByRole("checkbox", { name: new RegExp(`${name}\\b`) }));
    }
    press("Zusammenlegen");
    const dialog = within(await screen.findByRole("dialog"));
    expect(dialog.getByText("Geht nicht: andere Art (Switch)")).toBeVisible();
    expect(dialog.getByRole("checkbox", { name: "Switch 24 mit zusammenlegen" })).toBeDisabled();
    const other = dialog.getByRole("checkbox", { name: "Panel mit LWL mit zusammenlegen" });
    expect(other).not.toBeChecked();
    fireEvent.click(dialog.getByRole("button", { name: "Zusammenlegen" }));
    expect(dialog.getAllByText(/Wähl mindestens zwei Modelle/).length).toBeGreaterThan(0);
    fireEvent.click(other);
    expect(dialog.getByRole("button", { name: "2 Modelle zusammenlegen" })).toBeEnabled();
    // Bleibt der Switch, passt keins der Patchfelder mehr dazu
    fireEvent.click(dialog.getByRole("radio", { name: "Switch 24 bleibt" }));
    expect(dialog.getByRole("button", { name: "Zusammenlegen" })).toBeEnabled();
    expect(dialog.getAllByText(/^Geht nicht/)).toHaveLength(2);
  });

  it("fragt nach, bevor Fotos des bleibenden Modells verloren gehen", async () => {
    const pictured = [A, B].map((entry) => ({
      ...entry,
      photos: { vorn: photo(entry.id), hinten: null },
    }));
    const sent = show(catalogOf(pictured), 409);
    await compare();
    fireEvent.change(screen.getByRole("combobox", { name: "Fotos von" }), {
      target: { value: "1" },
    });
    press("2 Modelle zusammenlegen");
    expect(sent).toEqual([]);
    const ask = within(screen.getByRole("alertdialog", { name: "Fotos ersetzen?" }));
    fireEvent.click(ask.getByRole("button", { name: "Zusammenlegen" }));
    expect(await screen.findByText("Eins gibt es nicht mehr.")).toBeVisible();
    expect(sent[0]?.body).toMatchObject({ keep: 2, photos_from: 1 });
  });

  it("merkt sich „Getrennt lassen“, bis ein weiteres Modell dazukommt", async () => {
    show(catalogOf([A, B]));
    fireEvent.click(await screen.findByRole("button", { name: /^Getrennt lassen/ }));
    expect(screen.queryByText(/gleiche Höhe und Anschlüsse/)).toBeNull();
    cleanup();
    show(catalogOf([A, B]));
    await screen.findByRole("heading", { name: "Rack-Modelle" });
    await screen.findByText(A.name);
    expect(screen.queryByText(/gleiche Höhe und Anschlüsse/)).toBeNull();
    cleanup();
    show(catalogOf([A, B, model(9, "Feld neu")]));
    expect(await screen.findByText(/gleiche Höhe und Anschlüsse/)).toBeVisible();
  });

  it("trennt ein altes Modell nach Rückfrage wieder", async () => {
    const former = [{ id: 5, name: "Panel alt", ports_text: "24-mal Kupfer", devices: 2 }];
    window.history.replaceState(null, "", "/bestand/racks/modelle?auswahl=modell-2");
    const sent = show(catalogOf([{ ...B, former }]));
    fireEvent.click(await screen.findByRole("button", { name: "Bearbeiten" }));
    fireEvent.click(await screen.findByRole("button", { name: "Panel alt wieder trennen" }));
    press("Trennen");
    await waitFor(() =>
      expect(sent).toEqual([{ path: "/api/racks/modelle/2/trennen/5", body: {} }]),
    );
    expect(await screen.findByText(/„Panel alt“ ist wieder ein eigenes Modell/)).toBeVisible();
    expect(screen.getByText("zusammengelegt aus 2 Modellen")).toBeInTheDocument();
  });

  it("bietet ohne „Verwalten“ nichts davon an", async () => {
    show(catalogOf([A, B], false));
    await screen.findByText(A.name);
    expect(screen.queryByRole("checkbox")).toBeNull();
    expect(screen.queryByText(/gleiche Höhe und Anschlüsse/)).toBeNull();
  });
});
