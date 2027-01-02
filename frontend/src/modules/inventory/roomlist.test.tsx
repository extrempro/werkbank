import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Room } from "./api";
import { GROUP_FROM, RoomList, roomGroup, roomNumber, shownPeople } from "./RoomList";

function room(id: number, name: string, extra: Partial<Room> = {}): Room {
  return {
    id,
    name,
    description: "",
    kind: "",
    x: 0,
    y: 0,
    w: 5,
    h: 5,
    hardware: 0,
    workplaces: 0,
    workplaces_free: 0,
    people: [],
    ...extra,
  };
}

describe("Raumliste: Raumnummer und Gruppen", () => {
  it("liest die Nummer und bildet Gruppen nach ihrem Anfang", () => {
    expect(roomNumber("R. 205 - Büro")).toBe("205");
    expect(roomNumber("2.14")).toBe("2.14");
    expect(roomNumber("Lager")).toBeNull();
    expect(roomGroup("R. 205 - Büro").label).toBe("200–299");
    expect(roomGroup("R. 52 - Poststelle").label).toBe("50–59");
    expect(roomGroup("Raum 7").label).toBe("0–9");
    expect(roomGroup("2.14").label).toBe("2.xx");
    expect(roomGroup("Raum 123456789").label).toBe("Ohne Nummer");
    expect(roomGroup("Lager").label).toBe("Ohne Nummer");
    expect(roomGroup("R. 99").key < roomGroup("R. 105").key).toBe(true);
  });
});

describe("Raumliste", () => {
  afterEach(cleanup);
  it("zeigt wenige Räume ohne Gruppen, mit Beschreibung, Plätzen und Geräten", () => {
    const open = vi.fn();
    render(
      <RoomList
        rooms={[
          room(1, "R. 52 - Poststelle", { hardware: 2 }),
          room(2, "R. 51", {
            description: "IT",
            workplaces: 3,
            workplaces_free: 1,
            people: [{ name: "Ina Beispiel", oid: "o-ina" }],
            hardware: 1,
          }),
        ]}
        emptyText="leer"
        onOpen={open}
      />,
    );
    const list = screen.getByRole("group", { name: "Räume dieser Etage" });
    const buttons = within(list).getAllByRole("button");
    // natürlich sortiert, keine Gruppen-Knöpfe
    expect(buttons.map((button) => button.textContent)).toEqual([
      "R. 51ITIBIna Beispiel1 frei2 von 3 Arbeitsplätzen belegt",
      "R. 52 - Poststelle",
    ]);
    fireEvent.click(buttons[1]!);
    expect(open).toHaveBeenCalledWith(expect.objectContaining({ id: 1 }));

    // Suche auch nach Personen; Auswahl mit Anzahl
    fireEvent.change(screen.getByLabelText("Raum suchen"), { target: { value: "ina" } });
    expect(screen.getByRole("status").textContent).toBe("1 von 2 Räumen");
    const select = screen.getByLabelText("Zeigen");
    expect(within(select).getByRole("option", { name: "Freie Plätze (1)" })).toBeTruthy();
    fireEvent.change(screen.getByLabelText("Raum suchen"), { target: { value: "" } });
    fireEvent.change(select, { target: { value: "ohne" } });
    expect(screen.getByText("Kein Raum passt zur Suche und zur Auswahl.")).toBeTruthy();
  });

  it("gruppiert viele Räume nach Raumnummer, Gruppen lassen sich zuklappen", () => {
    const rooms = Array.from({ length: GROUP_FROM }, (_, index) =>
      room(index + 1, `R. ${index < 7 ? 201 + index : 251 + index}`),
    );
    rooms.push(room(99, "Lager"));
    render(<RoomList rooms={rooms} emptyText="leer" onOpen={() => undefined} />);
    const heads = screen.getAllByRole("button", { expanded: true });
    expect(heads.map((head) => head.textContent)).toEqual([
      "Räume 200–29913 Räume",
      "Ohne Nummer1 Raum",
    ]);
    fireEvent.click(heads[1]!);
    expect(screen.queryByRole("button", { name: "Lager" })).toBeNull();
    expect(screen.getByRole("button", { name: /Ohne Nummer/ })).toHaveAttribute(
      "aria-expanded",
      "false",
    );
  });

  it("lässt den Kopf weg, wenn alle Räume in derselben Gruppe sind", () => {
    const rooms = Array.from({ length: GROUP_FROM }, (_, index) =>
      room(index + 1, `R. ${201 + index}`),
    );
    render(<RoomList rooms={rooms} emptyText="leer" onOpen={() => undefined} />);
    expect(screen.queryByRole("button", { expanded: true })).toBeNull();
    expect(screen.getByRole("button", { name: "R. 201" })).toBeTruthy();
  });

  it("zeigt Geräte nur bei der Auswahl „Mit Geräten“", () => {
    render(
      <RoomList rooms={[room(1, "R. 51", { hardware: 2 })]} emptyText="leer" onOpen={vi.fn()} />,
    );
    expect(screen.queryByText("2 Geräte")).toBeNull();
    fireEvent.change(screen.getByLabelText("Zeigen"), { target: { value: "geraete" } });
    expect(screen.getByText("2 Geräte")).toBeTruthy();
  });

  it("kürzt lange Namenslisten, Treffer der Suche zuerst, höchstens zwei immer", () => {
    const people = ["Alex", "Ina", "Kim", "Uli"].map((name) => ({
      name: `${name} Beispiel-Musterperson`,
      oid: null,
    }));
    const names = (query: string, count = 4) =>
      shownPeople(people.slice(0, count), query).map((person) => person.name.split(" ")[0]);
    expect(names("", 2)).toEqual(["Alex", "Ina"]);
    expect(names("")).toEqual(["Alex"]);
    expect(names("uli")).toEqual(["Uli"]);
    const short = ["Ina A", "Kim B", "Uli C"].map((name) => ({ name, oid: null }));
    expect(shownPeople(short, "")).toHaveLength(3);
    render(
      <RoomList
        rooms={[room(1, "R. 51", { people, workplaces: 4 })]}
        emptyText="leer"
        onOpen={vi.fn()}
      />,
    );
    expect(screen.getByText("+ 3 weitere")).toBeTruthy();
    expect(screen.getByRole("button", { name: /R\. 51/ })).toHaveAttribute(
      "title",
      people.map((person) => person.name).join(", "),
    );
  });

  it("zeigt den gewählten Raum und meldet, auf welche Zeile man zeigt", () => {
    const point = vi.fn();
    render(
      <RoomList
        rooms={[room(1, "R. 51"), room(2, "R. 52", { workplaces: 6, workplaces_free: 1 })]}
        selectedId={2}
        onPoint={point}
        emptyText="leer"
        onOpen={vi.fn()}
      />,
    );
    const second = screen.getByRole("button", { name: /R\. 52/ });
    expect(second).toHaveAttribute("aria-current", "true");
    expect(screen.getByText("5/6")).toHaveAttribute("aria-hidden", "true");
    fireEvent.focus(second);
    expect(point).toHaveBeenLastCalledWith(2);
    fireEvent.blur(second);
    expect(point).toHaveBeenLastCalledWith(null);
  });

  it("nennt den leeren Zustand", () => {
    render(<RoomList rooms={[]} emptyText="Noch keine Räume." onOpen={() => undefined} />);
    expect(screen.getByText("Noch keine Räume.")).toBeTruthy();
  });
});

describe("Raumliste: Technik und Büro", () => {
  afterEach(cleanup);
  const rooms = [
    room(1, "0.02", { description: "Büro", hardware: 2 }),
    room(2, "0.04", { kind: "serverraum", hardware: 3 }),
  ];

  it("stellt Technikräume in einem eigenen Abschnitt voran", () => {
    render(
      <RoomList
        rooms={rooms}
        rackCounts={new Map([[2, 2]])}
        emptyText="leer"
        onOpen={() => undefined}
      />,
    );
    const heads = screen.getAllByRole("heading").map((head) => head.textContent);
    expect(heads).toEqual(["Technik1 Raum", "Büro & übrige1 Raum"]);
    const tech = screen.getByRole("region", { name: /Technik/ });
    expect(within(tech).getByRole("button").textContent).toBe("0.04Serverraum2 Racks");
  });

  it("stellt Flure in einen eigenen Abschnitt am Ende, ohne Racks", () => {
    render(
      <RoomList
        rooms={[...rooms, room(3, "Flur 2", { kind: "flur" })]}
        rackCounts={new Map([[2, 2]])}
        emptyText="leer"
        onOpen={() => undefined}
      />,
    );
    const heads = screen.getAllByRole("heading").map((head) => head.textContent);
    expect(heads).toEqual(["Technik1 Raum", "Büro & übrige1 Raum", "Flure1 Raum"]);
    const hallways = screen.getByRole("region", { name: /Flure/ });
    expect(within(hallways).getByRole("button").textContent).toBe("Flur 2");
  });

  it("nennt am Technikraum neben den Racks auch freie Plätze", () => {
    render(
      <RoomList
        rooms={[room(1, "0.04", { kind: "serverraum", workplaces: 2, workplaces_free: 1 })]}
        rackCounts={new Map([[1, 2]])}
        emptyText="leer"
        onOpen={() => undefined}
      />,
    );
    expect(screen.getByRole("button").textContent).toBe(
      "0.04Serverraum1 frei1 von 2 Arbeitsplätzen belegt2 Racks",
    );
  });

  it("nennt die Art nur einmal, wenn die Beschreibung dasselbe sagt", () => {
    render(
      <RoomList
        rooms={[room(1, "0.04", { kind: "serverraum", description: "Serverraum" })]}
        emptyText="leer"
        onOpen={() => undefined}
      />,
    );
    expect(screen.getByRole("button").textContent).toBe("0.04Serverraum");
  });

  it("zeigt ohne „IT-Bestand“ weder Gerätezahlen noch die Auswahl dazu", () => {
    render(<RoomList rooms={rooms} stock={false} emptyText="leer" onOpen={() => undefined} />);
    expect(screen.queryByLabelText("Zeigen")).toBeNull();
    expect(screen.queryByText(/Gerät/)).toBeNull();
  });
});
