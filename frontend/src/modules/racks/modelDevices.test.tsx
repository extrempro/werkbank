import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { ModelChange } from "./api";
import { ModelDevicesDialog } from "./ModelDevices";

const change: ModelChange = {
  same: false,
  ports_before: "48× Kupfer (RJ45)",
  ports_after: "48× Kupfer (RJ45), 4× SFP+",
  renamed: [],
  cuts: [],
  access_points: [],
  gone: [],
  problem: "",
  kind_problem: "",
  token: "a",
};
const row = (id: number, name: string, more: Partial<ModelChange> = {}) => ({
  id,
  name,
  place: "Rack A1, HE 5",
  change: { ...change, token: `t${id}`, ...more },
});
let answer: unknown;
let sent: unknown[] = [];

beforeEach(() => {
  sent = [];
  vi.stubGlobal(
    "fetch",
    vi.fn((_: string, init?: RequestInit) => {
      if (init?.method === "POST") {
        sent.push(JSON.parse(init.body as string));
      }
      return Promise.resolve(
        new Response(JSON.stringify(init?.method === "POST" ? { count: 1 } : answer), {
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

it("wählt nur vor, was dabei nichts verliert, und lässt den Rest zur Wahl", async () => {
  answer = {
    model: "Switch 48",
    devices: [
      row(1, "sw-1"),
      row(2, "sw-2", { gone: [9, 10], cuts: ["SFP 1 zu sw-9, SFP 1"] }),
      row(3, "sw-3", { problem: "Passt so nicht." }),
    ],
    total: 3,
    foreign: 1,
  };
  const done = vi.fn();
  render(<ModelDevicesDialog model={5} notice="Gespeichert." onDone={done} onClose={vi.fn()} />);
  const dialog = await screen.findByRole("dialog", {
    name: "3 Geräte haben noch die alten Anschlüsse",
  });
  expect(within(dialog).getByText("Gespeichert.")).toHaveRole("status");
  expect(within(dialog).getByText(/Ein weiteres Gerät pflegt jemand anderes/)).toBeVisible();
  const box = (name: RegExp) => within(dialog).getByRole("checkbox", { name });
  expect(box(/sw-1/)).toBeChecked();
  expect(box(/sw-2/)).not.toBeChecked();
  expect(box(/sw-3/)).toBeDisabled();
  expect(within(dialog).getByText("Kabel SFP 1 zu sw-9, SFP 1")).toBeVisible();
  expect(within(dialog).getByRole("button", { name: "Später" })).toBeVisible();
  fireEvent.click(box(/sw-2/));
  fireEvent.click(within(dialog).getByRole("button", { name: "2 Geräte anpassen" }));
  await waitFor(() => expect(done).toHaveBeenCalledWith("2 Geräte sind angepasst."));
  expect(sent).toEqual([
    {
      devices: [
        { id: 1, preview: "t1" },
        { id: 2, preview: "t2" },
      ],
    },
  ]);
});

it("passt vom Gerät aus nur dieses an", async () => {
  answer = { model: "Switch 48", devices: [row(2, "sw-2", { gone: [9] })], total: 1, foreign: 0 };
  const done = vi.fn();
  render(<ModelDevicesDialog model={5} device={2} onDone={done} onClose={vi.fn()} />);
  const dialog = await screen.findByRole("dialog", { name: "Anschlüsse anpassen" });
  expect(await within(dialog).findByText(/Ein Anschluss fällt weg/)).toBeVisible();
  expect(within(dialog).queryByRole("checkbox")).toBeNull();
  fireEvent.click(within(dialog).getByRole("button", { name: "1 Gerät anpassen" }));
  await waitFor(() => expect(done).toHaveBeenCalledWith("Die Anschlüsse sind angepasst."));
});
