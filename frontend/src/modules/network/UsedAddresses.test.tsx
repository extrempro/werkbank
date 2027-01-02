import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { rackServer } from "./behindFixtures";
import { UsedBox, UsedSource } from "./UsedAddresses";
import { presetOf, type UsedRow } from "./usedApi";

const row = (last: number, extra: Partial<UsedRow> = {}): UsedRow => ({
  subnet_id: 11,
  cidr: "10.0.0.0/24",
  net: "Server",
  address: `10.0.0.${last}`,
  host_id: null,
  level: "ohne",
  name: `vm-${last}`,
  reason: "Name aus Zabbix",
  device: null,
  choices: [],
  gateway: false,
  ...extra,
});
const printer = { ...rackServer, source: "bestand" as const, id: 7, name: "drucker-07" };
const rows = [
  row(10, { level: "sicher", name: "srv-web-01", device: rackServer, gateway: true }),
  row(11, { level: "sicher", host_id: 31, name: "drucker", device: printer }),
  row(12, { level: "vermutet", name: "srv-web-01", device: rackServer }),
  row(13, { level: "mehrere", choices: [rackServer, printer] }),
  row(14, { name: "" }),
];

function answer(status: number, body: unknown) {
  const sent: unknown[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn((_url: string, init?: RequestInit) => {
      sent.push(JSON.parse(String(init?.body)));
      return Promise.resolve(
        new Response(JSON.stringify(body), {
          status,
          headers: { "Content-Type": "application/json" },
        }),
      );
    }),
  );
  return sent;
}

function show(extra: Partial<Parameters<typeof UsedBox>[0]> = {}) {
  const done = vi.fn();
  const reload = vi.fn();
  render(
    <UsedBox
      rows={rows}
      net={{ cidr: "10.0.0.0/24", name: "Server" }}
      canEdit
      onReload={reload}
      onDone={done}
      {...extra}
    />,
  );
  return { done, reload };
}
const openDialog = () => {
  fireEvent.click(screen.getByRole("button", { name: "Ansehen und übernehmen" }));
  return within(screen.getByRole("dialog", { name: "Genutzte Adressen übernehmen" }));
};
const box = (dialog: ReturnType<typeof within>, name: string) =>
  dialog.getByRole("checkbox", { name }) as HTMLInputElement;

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("Kasten", () => {
  it("nennt, was fehlt, und öffnet einzelne Adressen", async () => {
    const open = vi.fn();
    show({ onOpen: open, others: ["10.0.0.255"] });
    expect(
      screen.getByRole("heading", {
        name: /^5 Adressen genutzt, aber nicht eingetragen, 1 ohne Gerät/,
      }),
    ).toBeTruthy();
    expect(screen.getByText("Bei 2 von 5 ist das Gerät sicher erkannt.")).toBeTruthy();
    fireEvent.click(screen.getByText("Adressen einzeln zeigen"));
    fireEvent.click(await screen.findByRole("button", { name: "10.0.0.14" }));
    expect(open).toHaveBeenCalledWith("10.0.0.14");
    expect(screen.getByText("Name nicht bekannt")).toBeTruthy();
    expect(screen.getByText("lässt sich nicht vergeben")).toBeTruthy();
    // Die eingetragene Adresse steht unten in der Liste des Netzes
    expect(screen.queryByRole("button", { name: "10.0.0.11" })).toBeNull();
  });

  it("zeigt ohne Recht keinen Knopf und ohne Funde nichts", () => {
    show({ canEdit: false });
    expect(screen.queryByRole("button", { name: "Ansehen und übernehmen" })).toBeNull();
    cleanup();
    show({ rows: [] });
    expect(screen.queryByRole("region")).toBeNull();
  });

  it("zählt über allen Netzen alle, auch wenn nicht alle geladen sind", () => {
    show({ net: null, total: 900 });
    expect(screen.getByRole("heading", { name: /^899 Adressen genutzt/ })).toBeTruthy();
    expect(screen.getByText(/Verteilt auf 1 Netz\./)).toBeTruthy();
    expect(openDialog().getAllByText("Server").length).toBeGreaterThan(0);
  });
});

describe("Fenster", () => {
  it("wählt nur Sicheres vor und übernimmt es", async () => {
    const sent = answer(200, { count: 2, devices: 2 });
    const { done } = show();
    const dialog = openDialog();
    expect(box(dialog, "10.0.0.10 übernehmen").checked).toBe(true);
    expect(box(dialog, "10.0.0.12 übernehmen").checked).toBe(false);
    expect(box(dialog, "10.0.0.13 übernehmen").checked).toBe(false);
    expect(dialog.getByText("2 Adressen ausgewählt, alle mit Gerät")).toBeTruthy();
    // Eingetragen: der Name bleibt, wie er ist
    expect(dialog.queryByRole("textbox", { name: "Name für 10.0.0.11" })).toBeNull();
    fireEvent.click(dialog.getByRole("button", { name: "2 Adressen übernehmen" }));
    await waitFor(() => expect(done).toHaveBeenCalledWith("2 Adressen übernommen, 2 mit Gerät."));
    expect(sent).toEqual([
      {
        rows: [
          {
            subnet_id: 11,
            address: "10.0.0.10",
            host_id: null,
            name: "srv-web-01",
            kind: "gateway",
            device: { source: "rack", id: 51 },
          },
          {
            subnet_id: 11,
            address: "10.0.0.11",
            host_id: 31,
            name: "drucker",
            kind: "vergeben",
            device: { source: "bestand", id: 7 },
          },
        ],
      },
    ]);
  });

  it("nennt Cluster und Stack, bei einer eigenen Adresse auch den Knoten", () => {
    const wall = (kind: "stack" | "cluster", shared: boolean | null) => ({
      ...rackServer,
      name: "fw-a",
      group: { kind, name: "fw-a / fw-b", shared },
    });
    show({
      rows: [
        row(10, { level: "sicher", device: wall("cluster", true) }),
        row(11, { level: "sicher", device: wall("cluster", false) }),
        row(12, { level: "sicher", device: wall("cluster", null) }),
        row(13, { level: "sicher", device: wall("stack", false) }),
      ],
    });
    const dialog = openDialog();
    const subs = dialog
      .getAllByText("fw-a / fw-b")
      .map((name) => name.parentElement?.querySelector(".cell-sub")?.textContent);
    // Eine gemeinsame Adresse hat keinen einzelnen Ort
    expect(subs).toEqual([
      "Cluster, gemeinsame Adresse",
      "Cluster, Knoten fw-a · Serverraum · Rack A1",
      "Cluster · Serverraum · Rack A1",
      "Stack, Mitglied fw-a · Serverraum · Rack A1",
    ]);
  });

  it("wählt das Gerät unter mehreren und die ganze Gruppe", () => {
    show();
    const dialog = openDialog();
    fireEvent.click(dialog.getByRole("button", { name: "drucker-07" }));
    expect(box(dialog, "10.0.0.13 übernehmen").checked).toBe(true);
    expect(dialog.getByText("3 Adressen ausgewählt, alle mit Gerät")).toBeTruthy();
    fireEvent.click(box(dialog, "10.0.0.10 übernehmen"));
    const group = box(dialog, "Alle auswählen: Gerät sicher erkannt");
    expect(group.indeterminate).toBe(true);
    fireEvent.click(group);
    fireEvent.click(group);
    expect(dialog.getByText("1 Adresse ausgewählt, alle mit Gerät")).toBeTruthy();
  });

  it("verlangt einen Namen und zeigt, was der Server ablehnt", async () => {
    const sent = answer(409, { detail: "10.0.0.14: Diese Adresse ist schon eingetragen." });
    const { done, reload } = show();
    const dialog = openDialog();
    fireEvent.click(box(dialog, "10.0.0.14 übernehmen"));
    const submit = dialog.getByRole("button", { name: "3 Adressen übernehmen" });
    fireEvent.click(submit);
    expect(dialog.getByText(/Trag einen Namen ein/)).toBeTruthy();
    expect(sent).toHaveLength(0);
    fireEvent.change(dialog.getByRole("textbox", { name: "Name für 10.0.0.14" }), {
      target: { value: "kamera-14" },
    });
    fireEvent.click(submit);
    expect(await dialog.findByText(/schon eingetragen\./)).toBeTruthy();
    expect(reload).toHaveBeenCalledOnce();
    expect(done).not.toHaveBeenCalled();
  });
});

describe("Maske", () => {
  it("füllt Name, Art und Gerät vor", () => {
    expect(presetOf(rows[0]!)).toMatchObject({
      name: "srv-web-01",
      kind: "gateway",
      rack: { id: 51, label: "srv-web-01" },
      hardware: null,
    });
    expect(presetOf(rows[1]!)).toMatchObject({ rack: null, hardware: { id: 7 } });
    expect(presetOf(null)).toEqual({ name: "", kind: "vergeben", rack: null, hardware: null });
  });

  it("sagt, woher die Angaben kommen", () => {
    for (const [index, text] of [
      [0, "Name und Gerät sind vorausgefüllt."],
      [2, "Name und Gerät sind vorgeschlagen, bitte prüfen."],
      [3, "Infrage kommen srv-web-01 und drucker-07."],
      [4, "Diese Adresse wird schon genutzt."],
    ] as const) {
      render(<UsedSource row={rows[index]!} />);
      expect(screen.getByText(text, { exact: false })).toBeTruthy();
      cleanup();
    }
  });
});
