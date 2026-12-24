import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  deviceProblems,
  devicesPart,
  PersonDevices,
  toDeviceChoices,
  useLeavingDevices,
  type DeviceChoices,
  type DeviceSource,
  type PositionDevices,
} from "./PersonDevices";

const PIA = "aaaaaaaa-2222-3333-4444-555555555555";

function place(id: number, devices: number[], others: PositionDevices["others"] = []) {
  return {
    id,
    number: `ST-00${id}`,
    name: "Technik",
    person_oid: PIA,
    person_name: "Pia Beispiel",
    devices: devices.map((device) => ({
      id: device,
      name: `Gerät ${device}`,
      kind: "Notebook",
      inventory_no: null,
      return_number: "",
    })),
    others,
  } satisfies PositionDevices;
}

function Harness({
  places,
  successor,
  leaving,
}: {
  places: PositionDevices[];
  successor?: string;
  leaving?: number[];
}) {
  const [choices, setChoices] = useState<DeviceChoices>({});
  return (
    <>
      <PersonDevices
        places={places}
        choices={choices}
        onChange={setChoices}
        successor={successor}
        leaving={leaving}
      />
      <output data-testid="wahl">{JSON.stringify(toDeviceChoices(places, choices))}</output>
    </>
  );
}

const chosen = () => JSON.parse(screen.getByTestId("wahl").textContent) as unknown[];

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("Geräte beim Personenwechsel", () => {
  it("wählt nichts vor und nennt die Folgen beim Namen", () => {
    const other = { id: 7, number: "ST-007", name: "Empfang" };
    render(<Harness places={[place(4, [1], [other])]} successor="Tom Muster" />);
    const select = screen.getByRole<HTMLSelectElement>("combobox", { name: /Gerät 1/ });
    expect(select.value).toBe("");
    expect([...select.options].map((option) => option.text)).toEqual([
      "bitte wählen",
      "zurückgeben (Rückgabe anlegen)",
      "bleibt hier, Tom Muster übernimmt",
      "geht mit zu ST-007 Empfang",
    ]);
    fireEvent.change(select, { target: { value: "mit:7" } });
    expect(chosen()).toEqual([{ hardware_id: 1, person_oid: PIA, action: "mit", position_id: 7 }]);
  });

  it("bietet keine Stelle an, die im selben Vorgang frei wird", () => {
    const other = { id: 7, number: "ST-007", name: "Empfang" };
    render(<Harness places={[place(4, [1], [other])]} leaving={[4, 7]} />);
    expect(screen.queryByRole("option", { name: /geht mit/ })).toBeNull();
    expect(screen.getByRole("option", { name: "bleibt an der freien Stelle" })).toBeTruthy();
  });

  it("setzt viele Geräte auf einmal", () => {
    render(<Harness places={[place(4, [1, 2]), place(5, [3, 4])]} />);
    fireEvent.change(screen.getByRole("combobox", { name: /Für alle 4 Geräte/ }), {
      target: { value: "zurueck" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Setzen" }));
    expect(chosen()).toHaveLength(4);
  });

  it("fragt nicht nach Geräten, die schon in einer Rückgabe stehen", () => {
    const entry = place(4, [1, 2]);
    entry.devices[0]!.return_number = "R-001";
    render(<Harness places={[entry]} />);
    expect(screen.getByText(/steht schon in Rückgabe R-001/)).toBeTruthy();
    expect(deviceProblems([entry], {}).map((problem) => problem.label)).toEqual(["Gerät 2"]);
    expect(devicesPart([entry], { 1: "zurueck" })).toEqual({});
  });

  it("lädt die Geräte erst beim Wechsel und meldet Fehler", async () => {
    const fetched = vi.fn(() => Promise.resolve(new Response("{}", { status: 500 })));
    vi.stubGlobal("fetch", fetched);
    function Loader({ source }: { source: DeviceSource | null }) {
      const state = useLeavingDevices(source);
      return <p>{state.error ?? (state.ready ? "bereit" : "lädt")}</p>;
    }
    const view = render(<Loader source={null} />);
    expect(screen.getByText("bereit")).toBeTruthy();
    expect(fetched).not.toHaveBeenCalled();
    view.rerender(<Loader source={{ area: "lizenz", ids: [3] }} />);
    expect(screen.getByText("lädt")).toBeTruthy();
    await vi.waitFor(() => expect(screen.queryByText("lädt")).toBeNull());
    expect(screen.queryByText("bereit")).toBeNull();
  });
});
