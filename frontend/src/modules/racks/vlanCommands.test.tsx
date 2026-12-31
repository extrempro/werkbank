import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { SwitchVlansDetail, VlanCommands as Data } from "./vlanCheckApi";
import { CommandsOffer } from "./VlanCommands";

const commands: NonNullable<Data["commands"]> = {
  family: "aos-s",
  model: "Aruba 2930F",
  vlan: "20 Clients",
  stack: false,
  read_at: "2026-01-05T11:00:00Z",
  check: ["show config status", "show vlans 1"],
  timer: "reload after",
  change: ["configure terminal", "vlan 20", "   untagged 1-11", "   untagged Trk1", "   end"],
  keep: ["no reload", "write memory"],
  back: ["configure terminal", "vlan 1"],
  uplink: "Trk1",
  uplink_to: "switch-02, SFP 2",
  switches: ["5 zu switch-03, Anschluss 1"],
  was_tagged: ["33"],
  default_tagged: ["34"],
  bundle: "Trk1",
  bundle_ports: ["49", "50"],
  tagged: ["50 WLAN", "99 Management"],
  count: 13,
  others: ["12 (VLAN 40)"],
};
const read = { id: 7, name: "switch-01", stack: null } as unknown as SwitchVlansDetail;
const answer = (data: Data) =>
  vi.stubGlobal(
    "fetch",
    vi.fn(() => Promise.resolve(new Response(JSON.stringify(data), { status: 200 }))),
  );
const open = async (more: Partial<typeof commands> = {}) => {
  answer({ problem: "", commands: { ...commands, ...more } });
  render(<CommandsOffer read={read} />);
  fireEvent.click(await screen.findByRole("button", { name: "Befehle anzeigen" }));
  const dialog = within(
    screen.getByRole("dialog", { name: "switch-01 auf VLAN 20 Clients umstellen" }),
  );
  // Erst nach der Prüfung geht es weiter
  expect(dialog.queryByLabelText("Befehle zum Umstellen")).toBeNull();
  fireEvent.click(dialog.getByRole("checkbox", { name: /^Der Uplink stimmt/ }));
  return dialog;
};

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("Befehle zum Umstellen", () => {
  it("zeigt die Schritte und setzt die Minuten ein", async () => {
    const dialog = await open();
    expect(dialog.getByLabelText("Befehl für die Rücknahme").textContent).toBe("reload after 10");
    fireEvent.change(dialog.getByLabelText("Rücknahme nach"), { target: { value: "20" } });
    expect(dialog.getByLabelText("Befehl für die Rücknahme").textContent).toBe("reload after 20");
    expect(dialog.getByLabelText("Befehle zum Umstellen").textContent).toBe(
      commands.change.join("\n"),
    );
    expect(dialog.getByText(/49 und 50 bilden/)).toBeTruthy();
    expect(dialog.getByText(/50 WLAN, 99 Management/)).toBeTruthy();
    expect(dialog.getByText("12 (VLAN 40)")).toBeTruthy();
    expect(dialog.getByText(/zu switch-02, SFP 2 muss der Weg/)).toBeTruthy();
    for (const name of ["5 zu switch-03, Anschluss 1", "33", "34"]) {
      expect(dialog.getByText(name)).toBeTruthy();
    }
    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("warnt im Stack, dass sich nichts von selbst zurücknimmt", async () => {
    const dialog = await open({ stack: true, timer: "", keep: ["write memory"] });
    expect(dialog.getByRole("heading", { name: "Keine automatische Rücknahme" })).toBeTruthy();
    expect(dialog.queryByLabelText("Rücknahme nach")).toBeNull();
    expect(dialog.getByText(/Dann speichern:/)).toBeTruthy();
  });

  it("nennt bei AOS-CX, was mit erlaubten VLANs ist", async () => {
    const dialog = await open({ family: "aos-cx", timer: "checkpoint auto", bundle: "" });
    expect(dialog.getByText("Alle VLANs erlaubt:")).toBeTruthy();
    expect(dialog.queryByText(/bilden/)).toBeNull();
  });

  it("nennt den Grund, wenn es keine Befehle gibt", async () => {
    answer({ problem: "Die Werkbank erkennt das Modell nicht.", commands: null });
    render(<CommandsOffer read={read} />);
    expect(await screen.findByText(/erkennt das Modell nicht/)).toBeTruthy();
    expect(screen.queryByRole("button")).toBeNull();
  });
});
