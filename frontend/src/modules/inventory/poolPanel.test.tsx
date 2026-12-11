import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import type { DeviceLocation } from "./api";
import { mergeFloors } from "./PlaceInfo";
import { PositionPoolPanel, WorkplacePoolPositions } from "./PoolPanel";

const room = (id: number, name: string): DeviceLocation =>
  ({
    room_id: id,
    room: name,
    floor_id: 1,
    floor: "2. OG",
    section: "Teil A",
    site: "Gebäude A",
    city: "Musterstadt",
  }) as DeviceLocation;

describe("Pool der Abteilung", () => {
  it("zeigt die Pool-Arbeitsplätze der Abteilung an der Stelle", () => {
    render(
      <PositionPoolPanel
        department="Verwaltung"
        positions={12}
        pool={[
          {
            id: 1,
            number: "AP-0101",
            name: "",
            shared: false,
            place: "Gebäude A › Raum 2.20",
            pool: true,
            purpose: "Desk-Sharing",
            complete: false,
            missing: 1,
          },
        ]}
      />,
    );
    const panel = screen.getByRole("region", { name: /Pool der Abteilung \(1\)/ });
    expect(panel.textContent).toContain("12 Stellen der Abteilung Verwaltung teilen sich 1");
    expect(screen.getByRole("link", { name: "AP-0101" })).toBeTruthy();
    expect(screen.getByText("1 Teil fehlt")).toBeTruthy();
  });

  it("zeigt ohne Pool nichts", () => {
    const { container } = render(<PositionPoolPanel department="EDV" positions={0} pool={[]} />);
    expect(container.textContent).toBe("");
  });

  it("nennt am Pool-Arbeitsplatz die Stellen der Abteilung", () => {
    render(
      <WorkplacePoolPositions
        department="Verwaltung"
        positions={[{ id: 7, number: "ST-014", name: "Sachbearbeitung", person_name: "" }]}
      />,
    );
    expect(screen.getByRole("link", { name: "Sachbearbeitung" })).toBeTruthy();
    expect(screen.getByText("ST-014 · frei")).toBeTruthy();
    render(<WorkplacePoolPositions department={null} positions={[]} />);
    expect(screen.getByText(/Ohne Abteilung steht der Pool-Arbeitsplatz/)).toBeTruthy();
  });

  it("legt eigene und mögliche Räume je Etage zusammen", () => {
    const merged = mergeFloors(
      [{ floor_id: 1, rooms: [room(10, "2.14")], workplace_ids: [5] }],
      [
        { floor_id: 1, rooms: [room(10, "2.14"), room(11, "2.20")], workplace_ids: [6] },
        { floor_id: 2, rooms: [room(20, "3.01")], workplace_ids: [7] },
      ],
    );
    expect(merged).toHaveLength(2);
    expect(merged[0]?.pool_rooms.map((entry) => entry.room)).toEqual(["2.20"]);
    expect(merged[0]?.pool_ids).toEqual([6]);
    expect(merged[0]?.pool_in_own).toEqual([10]);
    expect(merged[1]?.rooms).toEqual([]);
    expect(merged[1]?.pool_ids).toEqual([7]);
  });
});
