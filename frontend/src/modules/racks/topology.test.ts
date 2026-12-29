import { describe, expect, it } from "vitest";
import {
  carries,
  directText,
  issueText,
  lostText,
  lostTexts,
  Net,
  roomTexts,
  upText,
  type Topology,
} from "./topology";
import {
  drawingOf,
  gateWay,
  haWay,
  isRow,
  laneOf,
  neighborOf,
  shortName,
  tunnelWay,
  wayOf,
} from "./topologyLayout";
import { issue, bigNet, haNet, link, NET, room, unit } from "./topologyFixture";

const net = new Net(NET);
const named = (name: string) => NET.units.find((entry) => entry.name === name)!;

/** Ecken eines Pfads aus geraden Strecken */
const corners = (path: string) =>
  path
    .slice(1)
    .split("L")
    .map((part) => part.split(" ").map(Number) as [number, number]);

describe("Netzplan: Texte", () => {
  it("sagt, woran ein Gerät hängt", () => {
    expect(upText(net, named("sw-1"))).toBe(
      "sw-1 hängt an core-1 (Anschluss 49, dort 1). Weiterer Weg: core-2 (Anschluss 50, dort 1).",
    );
    expect(upText(net, named("sw-3"))).toBe(
      "sw-3 hängt an sw-2 (Anschluss 49, dort 48). Einen zweiten Weg gibt es nicht.",
    );
    expect(upText(net, named("core-1"))).toBe(
      "core-1 hängt an fw-1 (Anschluss 24, dort 1). Direkt verbunden mit core-2 (Anschluss 23, dort 23).",
    );
    expect(upText(net, named("fw-1"))).toContain("nimmt die Werkbank an");
    expect(upText(net, named("lose"))).toBe("Woran lose hängt, ist nicht bekannt.");
  });

  it("sagt, was bei einem Ausfall ohne Netz ist", () => {
    expect(lostText(net, named("sw-2"))).toBe(
      "Fällt sw-2 aus, ist 1 weiteres Gerät ohne Netz (Verteiler 2). Direkt daran: 12 Endgeräte und 1 Access Point.",
    );
    expect(lostText(net, named("sw-1"))).toBe(
      "Fällt sw-1 aus, verliert kein anderer Switch das Netz.",
    );
    expect(lostText(net, named("lose"))).toContain("ohne Verbindungen nicht sagen");
    const stack = unit(1, "stapel", { members: 2, end_devices: 1 });
    expect(lostText(net, stack)).toBe(
      "Fällt der ganze Stack aus, trifft es nur, was direkt daran hängt: 1 Endgerät.",
    );
    const lost = NET.units.map((entry) => entry.id);
    const many = new Net({
      ...NET,
      units: NET.units.map((entry, index) => ({ ...entry, room: room(index, `R${index}`) })),
    });
    expect(lostText(many, { ...named("sw-2"), lost })).toContain("und 4 weitere Räume");
  });

  it("nennt mehrere Firewalls im selben Netz als Annahme", () => {
    const inner = unit(8, "fw-innen", { kind: "firewall", depth: 0 });
    const alone = new Net({ ...NET, units: [...NET.units, inner] });
    expect(lostText(alone, named("sw-2"))).not.toContain("Gerechnet");
    const both = new Net({ ...alone.data, links: [...NET.links, link(8, 8, 4)] });
    expect(lostText(both, named("sw-2"))).toContain(
      "Gerechnet ist mit fw-1 und fw-innen als Weg ins Internet; führt nicht jede dorthin, trifft es mehr Geräte.",
    );
    expect(lostText(both, named("sw-1"))).toContain("Gerechnet ist mit");
  });

  it("nennt, was direkt daran hängt, und schweigt ohne Angaben", () => {
    expect(directText(unit(1, "a", { end_devices: 3, access_points: 2, devices: 1 }))).toBe(
      "3 Endgeräte, 2 Access Points und 1 weiteres Rack-Gerät",
    );
    expect(directText(unit(1, "a"))).toBe("");
  });

  it("erklärt Abweichungen, ohne fremde Namen zu verraten", () => {
    const base = issue({ unit_id: 4, device_id: 4, port: "7" });
    expect(issueText({ ...base, kind: "anders", entered: "sw-1", found: "sw-2" })).toBe(
      "Anschluss 7: Eingetragen ist sw-1, der Switch meldet dort sw-2.",
    );
    expect(issueText({ ...base, kind: "unbekannt", entered: "", found: "sw-9" })).toContain(
      "Hier meldet sich sw-9.",
    );
    expect(issueText({ ...base, kind: "einseitig", entered: "", found: "sw-9" })).toBe(
      "Anschluss 7: Hier meldet sich sw-9, dort ist die Verbindung aber nicht bekannt.",
    );
    expect(issueText({ ...base, kind: "unbekannt", entered: "", found: "" })).toBe(
      "Anschluss 7: Hier meldet sich ein Gerät, das nicht eingetragen ist.",
    );
  });
});

describe("Netzplan: Wege", () => {
  it("findet alle Wege bis zur Firewall", () => {
    const { units } = net.way(named("sw-3"));
    expect([...units].map((id) => net.units.get(id)?.name).sort()).toEqual([
      "core-1",
      "core-2",
      "fw-1",
      "sw-2",
      "sw-3",
    ]);
  });

  it("erkennt Switches in Reihe, aber nicht die am Core", () => {
    expect(NET.units.filter((entry) => net.inRow(entry)).map(({ name }) => name)).toEqual(["sw-3"]);
  });

  it("kennt VLANs einer Verbindung", () => {
    expect(carries(link(1, 1, 2, { vlans: [10] }), 10)).toBe(true);
    expect(carries(link(1, 1, 2, { vlans: [10] }), 20)).toBe(false);
    expect(carries(link(1, 1, 2, { all_vlans: true }), 20)).toBe(true);
  });
});

describe("Netzplan: Anordnung", () => {
  it("zeigt jedes Gerät einmal und keins über einem anderen", () => {
    for (const data of [NET, bigNet(6, 2, 40), bigNet(2, 1, 3)]) {
      const boxes = [...drawingOf(data).boxes.values()];
      expect(boxes).toHaveLength(data.units.length);
      boxes.forEach((a, index) =>
        boxes.slice(index + 1).forEach((b) => {
          const apart =
            Math.abs(a.x - b.x) >= (a.w + b.w) / 2 || Math.abs(a.y - b.y) >= (a.h + b.h) / 2;
          expect(apart, `${a.unit.name} und ${b.unit.name}`).toBe(true);
        }),
      );
    }
  });

  it("bleibt in der Zeichenfläche", () => {
    const drawing = drawingOf(bigNet(6, 2, 40));
    for (const { x, y, w, h } of drawing.boxes.values()) {
      expect(x - w / 2).toBeGreaterThanOrEqual(0);
      expect(y - h / 2).toBeGreaterThanOrEqual(0);
      expect(x + w / 2).toBeLessThanOrEqual(drawing.width);
      expect(y + h / 2).toBeLessThanOrEqual(drawing.height);
    }
    for (const frame of drawing.frames) {
      // Der Name des Abschnitts steht im Rahmen
      expect(frame.w).toBeGreaterThan(frame.title.length * 9);
    }
  });

  it("zieht Leitungen rechtwinklig von Gerät zu Gerät", () => {
    const data = bigNet(6, 2, 40);
    const drawing = drawingOf(data);
    for (const entry of data.links) {
      const points = corners(wayOf(drawing, entry));
      expect(points.length).toBeGreaterThan(1);
      points.slice(1).forEach(([x, y], index) => {
        const [px, py] = points[index]!;
        expect(Math.min(Math.abs(x - px), Math.abs(y - py)), `Leitung ${entry.id}`).toBeCloseTo(0);
      });
      for (const end of [points[0]!, points.at(-1)!]) {
        const hit = [entry.a, entry.b].some((id) => {
          const box = drawing.boxes.get(id)!;
          return Math.abs(end[0] - box.x) <= box.w / 2 && Math.abs(end[1] - box.y) <= box.h / 2;
        });
        expect(hit, `Ende von Leitung ${entry.id}`).toBe(true);
      }
    }
  });

  it("zeichnet VPN-Tunnel als Bogen von Firewall zu Firewall, ohne die Zeichnung zu verlassen", () => {
    const data = bigNet(5, 2, 10);
    const drawing = drawingOf(data);
    const walls = data.units.filter(({ kind }) => kind === "firewall").map(({ id }) => id);
    expect(walls).toHaveLength(5);
    for (const a of walls) {
      for (const b of walls.filter((id) => id !== a)) {
        const way = tunnelWay(drawing, { a, b, names_a: [], names_b: [] });
        const [x1, y1, , y, x2, y2] = way.match(/-?[\d.]+/g)!.map(Number) as number[];
        const [from, to] = [drawing.boxes.get(a)!, drawing.boxes.get(b)!];
        expect([x1, y1, x2, y2]).toEqual([from.x, from.y, to.x, to.y]);
        expect((y1! + 2 * y! + y2!) / 4).toBeLessThanOrEqual(drawing.height);
      }
    }
    expect(tunnelWay(drawing, { a: walls[0]!, b: 9999, names_a: [], names_b: [] })).toBe("");
  });

  it("färbt nach Core-Switch und kennt Leitungen in Reihe", () => {
    const drawing = drawingOf(NET);
    const between = (a: string, b: string) =>
      NET.links.find((entry) => entry.a === named(a).id && entry.b === named(b).id)!;
    expect(laneOf(drawing, between("core-1", "sw-1"))).not.toBe(
      laneOf(drawing, between("core-2", "sw-1")),
    );
    expect(laneOf(drawing, between("core-1", "core-2"))).toBeNull();
    expect(isRow(drawing, between("sw-2", "sw-3"))).toBe(true);
    expect(isRow(drawing, between("core-1", "sw-1"))).toBe(false);
  });

  it("führt nur Firewalls oben im Plan ins Internet", () => {
    const drawing = drawingOf(NET);
    expect(drawing.internet).not.toBeNull();
    const path = corners(gateWay(drawing, drawing.boxes.get(named("fw-1").id)!));
    expect(path.at(-1)).toEqual(drawing.internet);
    const plain: Topology = { ...NET, units: NET.units.filter(({ kind }) => kind === "switch") };
    expect(drawingOf(plain).internet).toBeNull();
  });

  it("verschiebt nur das gezogene Gerät und kommt mit einem leeren Plan zurecht", () => {
    const id = named("sw-1").id;
    const [before, after] = [drawingOf(NET), drawingOf(NET, { [String(id)]: [60, 30] })];
    const at = (drawing: typeof before, of: number) => {
      const box = drawing.boxes.get(of)!;
      return [box.x - drawing.origin[0], box.y - drawing.origin[1]];
    };
    const [x, y] = at(before, id);
    expect(at(after, id)).toEqual([x! + 60, y! + 30]);
    expect(at(after, named("sw-2").id)).toEqual(at(before, named("sw-2").id));
    expect(drawingOf({ ...NET, units: [], links: [] }).boxes.size).toBe(0);
  });

  it("findet mit den Pfeiltasten das nächste Gerät", () => {
    const drawing = drawingOf(NET);
    const core = drawing.boxes.get(named("core-1").id)!;
    expect(neighborOf(drawing, core.unit.id, [0, 1])?.unit.name).toBe("core-2");
    const reached = new Set([core.unit.id]);
    const open = [core.unit.id];
    for (let id = open.pop(); id !== undefined; id = open.pop()) {
      for (const way of [
        [0, 1],
        [0, -1],
        [1, 0],
        [-1, 0],
      ] as const) {
        const next = neighborOf(drawing, id, way)?.unit.id;
        if (next !== undefined && !reached.has(next)) {
          reached.add(next);
          open.push(next);
        }
      }
    }
    expect(reached.size).toBe(NET.units.length);
  });

  it("kürzt Namen in der Mitte", () => {
    expect(shortName("sw-1", 10)).toBe("sw-1");
    expect(shortName("sw-gebaeude-a-17", 10)).toBe("sw-g…-a-17");
  });

  it("stellt die Mitglieder eines HA-Verbunds nebeneinander und verbindet sie", () => {
    const data = haNet(true);
    const other = unit(9, "fw-x", { kind: "firewall", depth: 0, room: room(1, "Technik 1") });
    const [first, ...rest] = data.units;
    const drawing = drawingOf({ ...data, units: [first!, other, ...rest] });
    const [a, b] = [drawing.boxes.get(1)!, drawing.boxes.get(2)!];
    expect(a.x).toBe(b.x);
    expect(haWay(drawing, { a: 1, b: 2 })?.label).toEqual([a.x + 50, (a.y + b.y) / 2]);
    expect(haWay(drawing, { a: 1, b: 99 })).toBeNull();
  });

  it("nennt mit einem unbekannten Mitglied die Lücke statt nur die Folge", () => {
    const data = haNet(true);
    data.units[0]!.ha!.members[0]!.linked = false;
    const net = new Net(data);
    expect(lostTexts(net, data.units[0]!).join(" ")).toContain(
      "Für fw-a ist keine Leitung bekannt.",
    );
    // Beide Mitglieder sind ein Weg ins Internet, nicht zwei
    expect(net.gates(data.units[2]!)).toEqual(["fw-a / fw-b"]);
  });

  it("nennt beim Ausfall, worauf die Rechnung beruht, statt zu entwarnen", () => {
    const data = haNet(true);
    const net = new Net(data);
    const text = (from: Net, id: number) => roomTexts(from, from.rooms.get(id)!).join(" ");
    // Umschalten ist angenommen, beim Switch und beim Raum
    expect(lostText(net, data.units[2]!)).toContain("Gerechnet ist, dass er umschaltet");
    expect(text(net, 1)).toContain("Gerechnet ist, dass er umschaltet");
    const ha = data.units[0]!.ha!;
    const even = new Net({
      ...data,
      units: data.units.map((one) => (one.ha ? { ...one, ha: { ...ha, uneven: false } } : one)),
    });
    expect(text(even, 1)).not.toContain("umschaltet");
    expect(text(even, 1)).toContain("verliert kein Switch das Netz");
    // Ohne bekannte Leitung bleibt offen, was ausfällt
    const lone = unit(9, "sw-x", { depth: null, room: room(9, "Technik 9") });
    const more = new Net({ ...data, units: [...data.units, lone] });
    expect(text(more, 9)).toBe(
      "Fällt der ganze Raum aus, fehlt sein Gerät. Für sw-x ist keine Leitung bekannt. Was ohne dieses Gerät fehlt, lässt sich nicht sagen.",
    );
    const beside = { ...lone, room: room(1, "Technik 1") };
    const mixed = new Net({ ...data, units: [...data.units, beside] });
    expect(text(mixed, 1)).toContain("Von den bekannten Leitungen");
    expect(text(mixed, 1)).not.toContain("verliert kein Switch das Netz");
  });

  it("sagt, wenn ein Stack nur zum Teil im Raum steht und wenn der Verbund alt ist", () => {
    const data = haNet(false);
    data.rooms = [{ id: 1, lost: [], parts: [4] }];
    const net = new Net(data);
    expect(roomTexts(net, net.rooms.get(1)!).join(" ")).toContain("Vom Stack sw-b steht nur");
    const [wall] = data.units;
    wall!.ha!.old = true;
    expect(lostTexts(net, wall!)[0]).toMatch(/^Die Angaben zum HA-Verbund sind vom 29\.12\.2026\./);
    wall!.ha!.read_at = null;
    expect(lostTexts(net, wall!)[0]).toMatch(/^Diese FortiGates werden nicht mehr abgerufen\./);
  });
});
