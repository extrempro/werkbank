import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { NetHistory } from "../network/subnetsApi";
import { DeviceHistory } from "./DeviceHistory";
import { entriesOf } from "./deviceHistory";

const row = (
  at: string,
  changes: [string, string, string][],
  more: Partial<NetHistory> = {},
): NetHistory => ({
  at,
  action: "geaendert",
  changes: changes.map(([feld, vorher, nachher]) => ({ feld, vorher, nachher })),
  by: "Ina Beispiel",
  by_oid: null,
  ...more,
});
const VLAN: [string, string, string] = [
  "VLANs an Kupfer (RJ45)",
  "untagged 20 an 1-24; untagged 30, tagged 40 an 25",
  "untagged 20 an 1-3, 6-24; untagged 30 an 4-5; untagged 30, tagged 40 an 25",
];

function serve(rows: NetHistory[], status = 200) {
  vi.stubGlobal(
    "fetch",
    vi.fn(() => Promise.resolve(new Response(JSON.stringify(rows), { status }))),
  );
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("Einträge im Verlauf", () => {
  it("nennt bei VLANs nur die geänderten Anschlüsse", () => {
    expect(entriesOf([row("2026-12-28T10:00:00Z", [VLAN])], null)[0]?.lines).toEqual([
      {
        kind: "vlan",
        title: "VLANs an Anschlüssen 4–5",
        before: "untagged 20",
        after: "untagged 30",
        group: "Kupfer (RJ45)",
        ports: [4, 5],
      },
    ]);
    const sfp = row("2026-12-28T10:00:00Z", [["VLANs an SFP+", "", "alle VLANs an 1"]]);
    expect(entriesOf([sfp], null)[0]?.lines).toEqual([
      {
        kind: "vlan",
        title: "VLANs an SFP+ 1",
        before: "",
        after: "alle VLANs",
        group: "SFP+",
        ports: [1],
      },
    ]);
  });

  it("nennt ältere Strecken feste Leitungen", () => {
    const rows = [
      row("2026-12-28T10:00:00Z", [["Strecke", "", "S1, PF-2"]]),
      row("2026-12-29T10:00:00Z", [["Feste Leitung", "S1, PF-2", ""]]),
    ];
    expect(
      entriesOf(rows, "kabel").flatMap((entry) => entry.lines.map((line) => line.title)),
    ).toEqual(["Feste Leitung", "Feste Leitung"]);
  });

  it("zeigt gekürzte und mehrdeutige Texte, wie sie sind", () => {
    for (const after of [
      "untagged 20 an 1-24; untagged 3 … (1200 Zeichen)",
      "untagged 20 an 1-24; untagged 30 an 1",
    ]) {
      const cut = row("2026-12-28T10:00:00Z", [["VLANs an Kupfer (RJ45)", "", after]]);
      expect(entriesOf([cut], null)[0]?.lines).toEqual([
        {
          kind: "vlan",
          title: "VLANs an Kupfer (RJ45)",
          before: "",
          after,
          group: "Kupfer (RJ45)",
        },
      ]);
    }
  });

  it("fasst zusammen, was eine Person kurz nacheinander geändert hat", () => {
    const cable = (at: string, more: Partial<NetHistory> = {}) =>
      row(at, [["Kabel an 5", "", "PF-1, Anschluss 3"]], more);
    const entries = entriesOf(
      [
        cable("2026-12-28T10:10:00Z"),
        cable("2026-12-28T10:00:00Z"),
        cable("2026-12-28T09:59:00Z", { by: "Udo Beispiel" }),
        cable("2026-12-28T08:00:00Z", { by: "Udo Beispiel" }),
        row("2026-12-28T07:59:00Z", [], { action: "angelegt", by: "Udo Beispiel" }),
      ],
      null,
    );
    expect(entries.map((entry) => [entry.lines.length, entry.created])).toEqual([
      [2, false],
      [1, false],
      [1, false],
      [0, true],
    ]);
    expect(entries[0]?.lines[0]?.title).toBe("Kabel an Anschluss 5");
    expect(entries[0]).toMatchObject({ since: "2026-12-28T10:00:00Z", at: "2026-12-28T10:10:00Z" });
  });

  it("ordnet zusammengefasste Änderungen, wie sie passiert sind", () => {
    const rows = [
      row("2026-12-28T10:14:00Z", [["Kabel an 5", "PF-1, Anschluss 3", ""]]),
      row("2026-12-28T10:07:00Z", [["Firmware", "1.0", "1.1"]]),
      row("2026-12-28T10:00:00Z", [["Kabel an 5", "", "PF-1, Anschluss 3"]]),
    ];
    const [entry] = entriesOf(rows, "kabel");
    expect(entry?.lines.map((line) => line.after)).toEqual(["PF-1, Anschluss 3", ""]);
    // Der Filter ändert die Zeit nicht
    expect(entriesOf(rows, "geraet")[0]?.at).toBe("2026-12-28T10:14:00Z");
  });
});

describe("Verlauf am Gerät", () => {
  it("ordnet nach Tagen und filtert nach dem, was vorkommt", async () => {
    serve([
      row("2026-12-28T10:00:00Z", [VLAN]),
      row("2026-12-26T10:00:00Z", [["Firmware", "1.0", ""]]),
      row("2026-12-26T09:00:00Z", [], { action: "angelegt" }),
    ]);
    render(<DeviceHistory id={7} />);
    expect(await screen.findByRole("heading", { name: /28\. Dezember 2026/ })).toBeTruthy();
    expect(screen.getByText("Gerät angelegt")).toBeTruthy();
    expect(screen.getByText("entfernt")).toBeTruthy();
    // Kabel kommen nicht vor, also gibt es dafür keinen Knopf
    expect(screen.queryByRole("button", { name: "Kabel und Anschlüsse" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "VLANs" }));
    expect(screen.queryByText("Gerät angelegt")).toBeNull();
    expect(screen.getAllByRole("heading")).toHaveLength(1);
    fireEvent.click(screen.getByRole("button", { name: "Gerät und Platz" }));
    expect(screen.queryByText(/VLANs an/)).toBeNull();
    expect(screen.getByText("Firmware")).toBeTruthy();
  });

  it("zeigt lange Verläufe in Schritten", async () => {
    serve(
      Array.from({ length: 60 }, (_, index) =>
        row(new Date(Date.UTC(2026, 10, 28) - index * 86_400_000).toISOString(), [
          ["Name", `a${index}`, `b${index}`],
        ]),
      ),
    );
    render(<DeviceHistory id={7} />);
    fireEvent.click(await screen.findByRole("button", { name: "Weitere 10 anzeigen" }));
    expect(screen.getAllByRole("heading")).toHaveLength(60);
    expect(screen.queryByRole("button", { name: /^Weitere/ })).toBeNull();
  });

  it("sagt, wenn der Verlauf nicht lädt", async () => {
    serve([], 500);
    render(<DeviceHistory id={7} />);
    expect((await screen.findByRole("alert")).textContent).toContain("nicht geladen");
  });
});
