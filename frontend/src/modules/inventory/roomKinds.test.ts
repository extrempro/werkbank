import { describe, expect, it } from "vitest";
import { anyRoomPath, type TechRoom } from "../racks/api";
import { roomLabel, roomName } from "../racks/parts";
import { roomFits } from "./api";
import { hallwaysFirst, isTech, roomTitle } from "./roomKinds";

const room = (kind: TechRoom["kind"], name: string): TechRoom => ({
  id: 7,
  name,
  description: "",
  kind,
  floor_id: 4,
  floor: "EG",
  section: "Bauteil A",
  site_id: 2,
  site: "Haus Nord",
});

describe("Raumarten", () => {
  it("zählt einen Flur nicht zu den Technikräumen", () => {
    expect(["serverraum", "verteiler", "flur", ""].filter(isTech)).toEqual([
      "serverraum",
      "verteiler",
    ]);
    expect(roomFits({ kind: "flur" }, "technik")).toBe(false);
    expect(roomFits({ kind: "flur" }, "buero")).toBe(true);
    expect(anyRoomPath(room("flur", "Flur 2"))).toBe("/bestand/standorte/etage/4/raum/7");
  });

  it("nennt einen Flur nicht doppelt", () => {
    expect(roomTitle("Flur 2")).toBe("Flur 2");
    expect(roomTitle("2.14")).toBe("Raum 2.14");
    expect(roomTitle("Flurschrank")).toBe("Raum Flurschrank");
    expect(roomName(room("flur", "Flur 2"))).toBe("Flur 2");
    expect(roomLabel(room("flur", "Flur 2"))).toBe("Flur 2");
    expect(roomLabel(room("serverraum", "0.01"))).toBe("Serverraum 0.01");
  });

  it("zeichnet Flure zuerst und lässt die übrige Reihenfolge", () => {
    const rooms = ["", "flur", "verteiler", "flur"].map((kind, id) => ({ id, kind }));
    expect(hallwaysFirst(rooms).map(({ id }) => id)).toEqual([1, 3, 0, 2]);
  });
});
