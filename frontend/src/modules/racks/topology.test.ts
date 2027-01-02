import { describe, expect, it } from "vitest";
import {
  exitsOf,
  exitText,
  carries,
  assumedText,
  blindText,
  directText,
  issueText,
  Net,
  oldText,
  outagesOf,
  roomTexts,
  type NetUnit,
  type Topology,
} from "./topology";
import {
  type Frame,
  drawingOf,
  fittedName,
  gateWay,
  haWay,
  houseName,
  hubsOf,
  isRow,
  laneOf,
  neighborOf,
  rounded,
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
  it("sagt je Fall, wer bei einem Ausfall ohne Netz ist", () => {
    const [only, ...more] = outagesOf(net, named("sw-2"));
    expect(more).toEqual([]);
    expect(only).toMatchObject({ title: "", direct: "12 Endgeräte und 1 Access Point" });
    expect(only!.lost.map(({ name }) => name)).toEqual(["sw-3"]);
    // Endgeräte daran sind betroffen: keine Entwarnung für alles
    expect(outagesOf(net, unit(1, "a", { end_devices: 1 }))[0]).toMatchObject({
      lost: [],
      calm: "Kein anderer Switch betroffen",
      direct: "1 Endgerät",
    });
    expect(outagesOf(net, named("sw-1"))[0]!.calm).toBe("Kein anderes Gerät betroffen");
  });

  it("fasst den HA-Verbund zusammen, wenn jedes Mitglied verzichtbar ist", () => {
    const data = haNet(false);
    const { ha } = data.units[0]!;
    const cases = (more: Partial<typeof ha>) =>
      outagesOf(new Net(data), { ...data.units[0]!, ha: { ...ha!, ...more } }).map(
        ({ title, lost, calm }) => [title, lost.map(({ name }) => name).join(", ") || calm],
      );
    expect(cases({})).toEqual([
      ["Nur fw-a", "fw-b übernimmt"],
      ["Nur fw-b", "sw-b"],
      ["Ganzer Verbund", "sw-a, sw-b"],
    ]);
    const members = ha!.members.map((member) => ({ ...member, lost: [] }));
    expect(cases({ members })[0]).toEqual(["Nur eine Firewall", "Die andere übernimmt"]);
    // Ohne bekannte Leitung wird nichts zusammengefasst
    const blind = members.map((member) => ({ ...member, linked: member.name === "fw-a" }));
    expect(cases({ members: blind }).map(([title]) => title)).toEqual([
      "Nur fw-a",
      "Nur fw-b",
      "Ganzer Verbund",
    ]);
  });

  it("entwarnt beim HA-Verbund nicht, wenn die Angaben alt sind oder etwas direkt daran hängt", () => {
    const data = haNet(true);
    const { ha } = data.units[0]!;
    const members = ha!.members.map((member) => ({ ...member, lost: [] }));
    const cases = (more: Partial<typeof ha>, unitMore: Partial<NetUnit> = {}) =>
      outagesOf(new Net(data), {
        ...data.units[0]!,
        ...unitMore,
        ha: { ...ha!, members, uneven: false, ...more },
      });
    expect(cases({})[0]).toMatchObject({ title: "Nur eine Firewall", unsure: false });
    expect(cases({ old: true })[0]).toMatchObject({ unsure: true });
    expect(cases({ uneven: true })[0]).toMatchObject({ unsure: true });
    // Was nur an diesem Mitglied hängt, fällt schon mit ihm allein aus
    expect(cases({}, { end_devices: 5 }).map(({ title, direct }) => [title, direct])).toEqual([
      ["Nur fw-a", "5 Endgeräte"],
      ["Nur fw-b", ""],
      ["Ganzer Verbund", "5 Endgeräte"],
    ]);
  });

  it("nennt mehrere Firewalls im selben Netz als Annahme", () => {
    const inner = unit(8, "fw-innen", { kind: "firewall", depth: 0 });
    const alone = new Net({ ...NET, units: [...NET.units, inner] });
    expect(assumedText(alone, named("sw-2"))).not.toContain("Gerechnet");
    const both = new Net({ ...alone.data, links: [...NET.links, link(8, 8, 4)] });
    expect(assumedText(both, named("sw-2"))).toContain(
      "Gerechnet ist mit fw-1 und fw-innen als Weg ins Internet; führt nicht jede dorthin, trifft es mehr Geräte.",
    );
    expect(assumedText(both, named("sw-1"))).toContain("Gerechnet ist mit");
  });

  it("nennt, was direkt daran hängt, und schweigt ohne Angaben", () => {
    expect(directText(unit(1, "a", { end_devices: 3, access_points: 2, devices: 1 }))).toBe(
      "3 Endgeräte, 2 Access Points und 1 weiteres Infrastruktur-Gerät",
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
    for (const data of [NET, bigNet(6, 2, 40), bigNet(2, 1, 3), ...homeNets()]) {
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

  /** Netz mit VPN von der ersten und der zweiten Firewall zu allen übrigen und einem Kabel hinüber */
  const farNet = (sites: number, sections: number, each: number): Topology => {
    const data = bigNet(sites, sections, each);
    const [first, second, ...others] = data.units.filter(({ kind }) => kind === "firewall");
    const tunnel = (a: NetUnit, b: NetUnit) => ({
      a: a.id,
      b: b.id,
      names_a: [],
      names_b: [],
      way: "" as const,
      way_name: "",
    });
    return {
      ...data,
      tunnels: [
        ...[second!, ...others].map((other) => tunnel(first!, other)),
        ...others.map((other) => tunnel(second!, other)),
      ],
      links: [...data.links, link(99999, first!.id + 1, (others.at(-1) ?? second!).id + 1)],
    };
  };
  /** Dieselben Geräte, in den kleinen Gebäuden ohne Core-Switch und mit zwei Räumen */
  const flatNet = (data: Topology): Topology => ({
    ...data,
    units: data.units.map((one) => (one.room!.site_id > 1 ? { ...one, core: false } : one)),
  });
  /** Ein Standort: HA-Paar und Core-Switches in den genannten Räumen, je Raum zwei Switches */
  const pairNet = (walls: string[], cores: string[]): Topology => {
    const at = (name: string) => room(Number(name), `Technik ${name}`);
    const [ha] = haNet(true).units.map((one) => one.ha);
    const wall = { kind: "firewall" as const, depth: 0, ha };
    const units = [
      ...walls.map((name, index) =>
        unit(index + 1, `fw-${index + 1}`, { ...wall, room: at(name) }),
      ),
      ...cores.map((name, index) =>
        unit(index + 3, `core-${index + 1}`, { core: true, room: at(name) }),
      ),
      ...["1", "2", "3"].flatMap((name, index) =>
        [0, 1].map((part) => unit(10 + index * 2 + part, `sw-${name}-${part}`, { room: at(name) })),
      ),
    ];
    return { ...NET, units, links: [], tunnels: [], issues: [] };
  };
  /** Eine Firewall, daran einzeln alle Switches aus vielen Abschnitten */
  const coreless = (sections: number, each: number): Topology => {
    const at = (index: number) =>
      room(index + 1, `Raum ${index + 1}`, { section: `Abschnitt ${index + 1}` });
    const switches = Array.from({ length: sections * each }, (_, index) =>
      unit(index + 2, `sw-${index + 1}`, {
        depth: 1,
        up: [index + 1],
        room: at(Math.floor(index / each)),
      }),
    );
    return {
      ...NET,
      units: [unit(1, "fw", { kind: "firewall", depth: 0, room: at(0) }), ...switches],
      links: switches.map(({ id }) => link(id - 1, 1, id)),
      tunnels: [],
      issues: [],
      rooms: [],
    };
  };
  /**
   * Ein Standort, je Raum in der Mitte ein Core-Switch und eine Firewall; `aside` sagt, wie viele
   * weitere Switches dort stehen, `rows`, wie viele Räume mit je vier Switches jeder Abschnitt hat.
   * Dazu ein zweiter Standort, an dem alles in einem Raum steht.
   */
  const homeNet = (sections: string[], aside: number[], rows: Record<string, number>): Topology => {
    const units: NetUnit[] = [];
    const links: Topology["links"] = [];
    const add = (name: string, above: number[], more: Partial<NetUnit>) => {
      const id = units.length + 1;
      above.forEach((other) => links.push(link(links.length + 1, other, id)));
      units.push(
        unit(id, name, { up: links.slice(-above.length || Infinity).map((l) => l.id), ...more }),
      );
      return id;
    };
    const homes = sections.map((section, index) =>
      room(index + 1, `Technik ${index + 1}`, { section }),
    );
    const far = room(900, "Technik", { site_id: 2, site: "Gebäude B" });
    const wall = { kind: "firewall" as const, depth: 0 };
    const walls = homes.map((at, index) => add(`fw-${index + 1}`, [], { ...wall, room: at }));
    const cores = homes.map((at, index) =>
      add(`core-${index + 1}`, walls, { core: true, depth: 1, room: at }),
    );
    homes.forEach((at, index) =>
      Array.from({ length: aside[index]! }, (_, no) =>
        add(`sw-technik-${index + 1}-${no}`, cores, { room: at }),
      ),
    );
    let next = 10;
    for (const [section, count] of Object.entries(rows)) {
      for (let no = 0; no < count; no += 1) {
        const at = room((next += 1), `Verteiler ${section}${no}`, { section });
        Array.from({ length: 4 }, (_, index) =>
          add(`sw-${section}${no}-${index}`, cores, { room: at }),
        );
      }
    }
    const other = add("fw-b", [], { ...wall, room: far });
    const core = add("core-b", [other], { core: true, depth: 1, room: far });
    Array.from({ length: 3 }, (_, no) => add(`sw-b-${no}`, [core], { room: far }));
    const tunnels = walls.map((a) => ({
      a,
      b: other,
      names_a: [],
      names_b: [],
      way: "" as const,
      way_name: "",
    }));
    return { ...NET, units, links, tunnels, issues: [], rooms: [] };
  };
  /** Der zweite Switch hängt am ersten statt an den Core-Switches */
  const inRow = (data: Topology, above: string, below: string): Topology => {
    const [a, b] = [above, below].map((name) => data.units.find((one) => one.name === name)!.id);
    return {
      ...data,
      units: data.units.map((one) => (one.id === b ? { ...one, depth: 3 } : one)),
      links: [...data.links.filter((one) => one.b !== b), link(9000, a!, b!)],
    };
  };
  /** Jede Firewall mit zwei gelesenen Leitungen ins Internet */
  const doubled = (data: Topology): Topology => ({
    ...data,
    units: data.units.map((one) => ({
      ...one,
      exits:
        one.kind === "firewall"
          ? ["wan1", "wan2"].map((name) => ({ interface: name, alias: "" }))
          : null,
    })),
  });
  const homeNets = () => [
    homeNet(["A", "D"], [4, 2], { A: 4, B: 3, C: 2, D: 4 }),
    // Beide Räume im selben Abschnitt, auch wenn er sonst nur einen hat
    homeNet(["A", "A"], [4, 2], { A: 4, B: 3, C: 2, D: 4 }),
    homeNet(["A", "A"], [1, 0], { A: 1, B: 3 }),
    homeNet(["B", "C"], [9, 0], { A: 4, B: 1, C: 1, D: 4 }),
    // Ein Abschnitt besteht nur aus dem Raum selbst
    homeNet(["A", "D"], [2, 3], { A: 3, B: 2 }),
    homeNet(["", ""], [3, 6], { "": 3 }),
    // Nur ein Raum und drei Räume, zwischen denen weitere Switches stehen
    homeNet(["A"], [6], { A: 2, B: 3 }),
    homeNet(["A", "A", "B"], [5, 2, 3], { A: 2, B: 3, C: 2 }),
    // Nur ein Abschnitt hat weitere Räume
    homeNet(["A", "D"], [2, 2], { B: 1 }),
    homeNet(["A", "D"], [2, 2], { A: 1 }),
    // Switches in Reihe über Räume, Abschnitte und Hälften hinweg
    inRow(homeNet(["A", "D"], [4, 2], { A: 2, B: 2, D: 3 }), "sw-technik-1-0", "sw-D1-2"),
    inRow(homeNet(["A", "A"], [2, 2], { A: 2, D: 2 }), "sw-technik-1-0", "sw-A1-2"),
    inRow(homeNet(["A", "D"], [0, 2], { A: 3, B: 2, D: 3 }), "sw-A0-0", "sw-D2-3"),
    // Ein Raum nutzt beide Reihen, seine Switches hängen aneinander
    { ...pairNet(["1", "1"], ["1", "1"]), links: [link(1, 3, 10), link(2, 10, 11)] },
  ];
  const waysIn = (data: Topology, drawing = drawingOf(data)) => {
    const lanes = hubsOf(data.tunnels);
    return [
      ...data.links.map((one) => ({
        name: `Leitung ${one.id}`,
        way: wayOf(drawing, one),
        own: [one.a, one.b],
      })),
      ...data.tunnels.map((one) => ({
        name: `VPN ${one.a} ${one.b}`,
        way: tunnelWay(drawing, one, lanes.get(one)!),
        own: [one.a, one.b],
      })),
      ...data.units
        .filter(({ ha }) => ha && ha.members.length > 1)
        .flatMap(({ id, ha }) =>
          ha!.members
            .filter((member) => member.unit_id > id)
            .map(({ unit_id: other }) => ({
              name: `HA ${id} ${other}`,
              way: haWay(drawing, { a: id, b: other })!.d,
              own: [id, other],
            })),
        ),
      ...data.units
        .flatMap((one) => exitsOf(one).map((_, index) => ({ id: one.id, index })))
        .map(({ id, index }) => ({
          name: `Internet ${id} ${index}`,
          way: gateWay(drawing, drawing.boxes.get(id)!, index),
          own: [id],
        })),
    ];
  };

  it("führt jede Leitung rechtwinklig um fremde Standorte und Geräte herum", () => {
    const nets = [
      ...[farNet(3, 4, 20), farNet(12, 1, 8), flatNet(farNet(5, 6, 30))],
      // Ohne Core-Switch und mit vielen Abschnitten: Die Leitungen laufen zwischen den Hälften
      ...[2, 4].map((each) => coreless(6, each)),
      ...[haNet(true), pairNet(["1", "2"], []), pairNet(["1", "3"], ["1", "2", "3"])],
      ...[pairNet(["2", "3"], ["1"]), pairNet(["1", "1"], ["1", "2"])],
      ...homeNets(),
    ];
    for (const data of nets.flatMap((one) => [one, doubled(one)])) {
      const drawing = drawingOf(data);
      const boxes = [...drawing.boxes.values()];
      const areas = [
        ...drawing.sites.map((site, index) => ({ ...site, name: `Standort ${index}`, index })),
        ...boxes.map(({ unit: one, x, y, w, h }) => ({
          ...{ left: x - w / 2, right: x + w / 2, top: y - h / 2, bottom: y + h / 2 },
          ...{ name: one.name, id: one.id },
        })),
      ];
      const bad: string[] = [];
      for (const { name, way, own } of waysIn(data, drawing)) {
        const blocks = own.map((id) => drawing.boxes.get(id)!.block);
        const others = areas.filter((area) =>
          "id" in area ? !own.includes(area.id) : !blocks.includes(area.index),
        );
        const points = corners(way);
        points.slice(1).forEach(([x, y], index) => {
          const [px, py] = points[index]!;
          if (Math.min(Math.abs(x - px), Math.abs(y - py)) > 0.01) {
            bad.push(`${name} schräg`);
          }
          const hit = others.find(
            ({ left, right, top, bottom }) =>
              Math.max(x, px) > left + 1 &&
              Math.min(x, px) < right - 1 &&
              Math.max(y, py) > top + 1 &&
              Math.min(y, py) < bottom - 1,
          );
          if (hit) {
            bad.push(`${name} durch ${hit.name}`);
          }
          if (Math.min(x, y) < 0 || x > drawing.width || y > drawing.height) {
            bad.push(`${name} verlässt die Zeichnung`);
          }
        });
      }
      expect(bad).toEqual([]);
    }
  });

  it("lässt zwischen fremden Leitungen Platz und deckt keine mit einer anderen", () => {
    const nets = [bigNet(1, 1, 3), farNet(3, 4, 20), farNet(12, 1, 8), farNet(5, 6, 50)];
    for (const data of [...nets, ...homeNets()].flatMap((one) => [one, doubled(one)])) {
      const drawing = drawingOf(data);
      const lanes = hubsOf(data.tunnels);
      const depth = (id: number) => drawing.boxes.get(id)!.unit.depth ?? 99;
      // Was am selben Gerät hängt, darf gebündelt laufen
      const trunk = ({ a, b, id }: (typeof data.links)[number]) => {
        const [one, two] = [drawing.boxes.get(a)!, drawing.boxes.get(b)!];
        if (one.block !== two.block || (one.head && two.head)) {
          return `kabel-${id}`;
        }
        return `an-${one.head ? a : two.head ? b : depth(a) <= depth(b) ? a : b}`;
      };
      const ways = [
        ...data.links.map((one) => ({ of: trunk(one), way: wayOf(drawing, one) })),
        ...data.tunnels.map((one) => ({
          of: `vpn-${lanes.get(one)}`,
          way: tunnelWay(drawing, one, lanes.get(one)!),
        })),
        ...data.units
          .flatMap((one) => exitsOf(one).map((_, index) => ({ id: one.id, index })))
          .map(({ id, index }) => ({
            of: `internet-${index}`,
            way: gateWay(drawing, drawing.boxes.get(id)!, index),
          })),
      ];
      const boxes = [...drawing.boxes.values()];
      // Strecken ohne das, was unter einem Gerät liegt, als [Lage, von, bis]
      const lines = new Map<string, [number, number, number, string]>();
      for (const { of, way } of ways) {
        const points = corners(way);
        points.slice(1).forEach(([x, y], index) => {
          const [px, py] = points[index]!;
          const down = x === px;
          let parts = [
            down ? [Math.min(y, py), Math.max(y, py)] : [Math.min(x, px), Math.max(x, px)],
          ];
          for (const box of boxes) {
            const [side, half, middle, long] = down
              ? [box.x, box.w / 2, box.y, box.h / 2]
              : [box.y, box.h / 2, box.x, box.w / 2];
            if (Math.abs((down ? x : y) - side) < half) {
              parts = parts
                .flatMap(([from, to]) => [
                  [from!, Math.min(to!, middle - long)],
                  [Math.max(from!, middle + long), to!],
                ])
                .filter(([from, to]) => to! > from!);
            }
          }
          for (const [from, to] of parts) {
            const at = down ? x : y;
            lines.set([of, down, at, from, to].join(), [
              at,
              from!,
              to!,
              `${down ? "|" : "-"}${of}`,
            ]);
          }
        });
      }
      const sorted = [...lines.values()].sort((a, b) => a[0] - b[0]);
      const tight: string[] = [];
      sorted.forEach(([at, from, to, name], index) => {
        for (let next = index + 1; next < sorted.length && sorted[next]![0] - at < 9.9; next += 1) {
          const [, start, end, other] = sorted[next]!;
          const along = Math.min(to, end) - Math.max(from, start);
          if (name[0] === other[0] && name !== other && along > 6) {
            tight.push(`${name} neben ${other}`);
          }
        }
      });
      expect(tight).toEqual([]);
    }
  });

  it("rundet Ecken ab, ohne ein Stück der Leitung zu verlieren", () => {
    expect(rounded("M0 0L40 0L40 40")).toBe("M0 0L32 0Q40 0 40 8L40 40");
    // Doppelte Punkte und Punkte auf gerader Strecke fallen weg, das Ende bleibt
    expect(rounded("M0 0L0 20L60 20L90 20L90 20")).toBe("M0 0L0 12Q0 20 8 20L90 20");
    expect(rounded("M0 0L50 0")).toBe("M0 0L50 0");
  });

  it("zieht einen VPN-Tunnel von Firewall zu Firewall", () => {
    const data = farNet(3, 2, 10);
    const drawing = drawingOf(data);
    for (const tunnel of data.tunnels) {
      const points = corners(tunnelWay(drawing, tunnel, 0));
      [tunnel.a, tunnel.b].forEach((id, index) => {
        const { x, y, w, h } = drawing.boxes.get(id)!;
        const [ex, ey] = points.at(index === 0 ? 0 : -1)!;
        expect(Math.abs(ex - x)).toBeLessThanOrEqual(w / 2);
        expect(Math.abs(ey - y)).toBeLessThanOrEqual(h / 2);
      });
    }
    const [tunnel] = data.tunnels;
    expect(tunnelWay(drawing, { ...tunnel!, b: 9999 }, 0)).toBe("");
    // Tunnel derselben Firewall teilen sich eine Spur
    expect(new Set(hubsOf(data.tunnels).values()).size).toBe(2);
  });

  it("stellt Firewalls und Core-Switches in den Kasten ihres Raums", () => {
    const two = haNet(true);
    const cores: Topology = {
      ...two,
      units: two.units.map((one) => (one.kind === "switch" ? { ...one, core: true } : one)),
    };
    for (const data of [NET, cores, two, farNet(3, 4, 20), flatNet(farNet(3, 2, 20))]) {
      const drawing = drawingOf(data);
      const heads = [...drawing.boxes.values()].filter(
        ({ unit: one }) => one.core || one.kind !== "switch",
      );
      expect(heads.length).toBeGreaterThan(0);
      for (const { unit: one, x, y, w, h } of heads) {
        const frame = drawing.frames.find(
          (entry) =>
            x - w / 2 >= entry.x &&
            x + w / 2 <= entry.x + entry.w &&
            y - h / 2 >= entry.y &&
            y + h / 2 <= entry.y + entry.h,
        );
        expect(frame, one.name).toBeDefined();
        const names = drawing.labels.filter(
          (label) =>
            label.room === one.room?.id &&
            label.x >= frame!.x &&
            label.x <= frame!.x + frame!.w &&
            label.y >= frame!.y &&
            label.y <= frame!.y + frame!.h,
        );
        expect(names.map(({ text }) => text)).toContain(one.room?.name ?? "Ohne Raum");
      }
    }
  });

  const holds = (outer: Frame, { x, y, w, h }: Frame) =>
    x >= outer.x && x + w <= outer.x + outer.w && y >= outer.y && y + h <= outer.y + outer.h;

  it("zeigt jeden Raum nur einmal, mit allen Geräten in einem Kasten im Feld seines Abschnitts", () => {
    for (const data of homeNets()) {
      const { frames, labels, boxes } = drawingOf(data);
      const rooms = labels.flatMap(({ room: id }) => (id === undefined ? [] : [id]));
      expect(rooms).toHaveLength(new Set(rooms).size);
      for (const { room: at } of data.units.filter(({ core }) => core)) {
        const own = [...boxes.values()].filter(({ unit: one }) => one.room?.id === at!.id);
        const [house, ...mine] = frames.filter((frame) =>
          own.every(({ x, y, w, h }) =>
            holds(frame, { ...frame, x: x - w / 2, y: y - h / 2, w, h }),
          ),
        );
        // Ganz außen steht immer das Gebäude
        expect([house!.building, house!.title]).toEqual([true, at!.site]);
        const home = mine.at(-1);
        expect(home, at!.name).toBeDefined();
        // Im Kasten steht nichts aus einem anderen Raum
        const inside = [...boxes.values()].filter(
          ({ x, y }) =>
            x > home!.x && x < home!.x + home!.w && y > home!.y && y < home!.y + home!.h,
        );
        expect(inside).toHaveLength(own.length);
        const heads = data.units.filter(({ core, kind }) => core || kind !== "switch");
        const more = data.units.some(
          ({ room: other }) =>
            other?.site_id === at!.site_id &&
            other.section === at!.section &&
            !heads.some(({ room: head }) => head?.id === other.id),
        );
        if (at!.section === "") {
          // Ohne Abschnitte ist das Gebäude selbst das Feld
          expect(mine).toHaveLength(1);
        } else if (more) {
          expect(home!.inner, at!.name).toBe(true);
          expect(mine[0]!.title).toBe(at!.section);
        } else {
          // Ohne weitere Räume gibt es kein Feld: Der Kasten nennt den Abschnitt selbst
          const names = labels.filter(
            ({ x, y }) =>
              x > home!.x && x < home!.x + home!.w && y > home!.y && y < home!.y + home!.h,
          );
          expect(names.map(({ text }) => text)).toContain(at!.section);
        }
      }
    }
  });

  it("macht Abschnitte nur so groß wie nötig", () => {
    const field = (data: Topology, title: string) =>
      drawingOf(data).frames.find((frame) => frame.title === title)!;
    // A hat neben seinem Raum in der Mitte nur einen kleinen, B und D viele Räume
    const small = (net: Topology): Topology => {
      const units = net.units.filter(({ name }) => !/^sw-A0-[1-3]$/.test(name));
      const ids = new Set(units.map(({ id }) => id));
      return { ...net, units, links: net.links.filter(({ b }) => ids.has(b)) };
    };
    const data = small(homeNet(["A", "D"], [0, 4], { A: 1, B: 6, D: 4 }));
    const [a, b, d] = ["A", "B", "D"].map((title) => field(data, title));
    // Schmaler als der Abschnitt mit dem breiteren Raum
    expect(a!.w).toBeLessThan(d!.w - 200);
    // Die Höhe richtet sich nach den eigenen Geräten: Der Nachbar ändert sie nicht
    const alone = field(small(homeNet(["A", "D"], [0, 4], { A: 1, D: 4 })), "A");
    expect(a!.h).toBeCloseTo(alone.h);
    expect(a!.y).toBeGreaterThan(b!.y);
    // Neben- statt untereinander, wo der Raum in der Mitte ohnehin breit ist
    const columns = new Set(
      [...drawingOf(data).boxes.values()]
        .filter(({ unit: one, head }) => !head && /^sw-D/.test(one.name))
        .map(({ x }) => x),
    );
    expect(columns.size).toBeGreaterThan(1);
  });

  it("zeichnet ein Gebäude um alles, was zu einem Standort gehört", () => {
    for (const data of [farNet(3, 4, 20), ...homeNets()]) {
      const { frames, boxes } = drawingOf(data);
      const houses = frames.filter(({ building }) => building);
      const sites = new Set(data.units.flatMap(({ room: at }) => at?.site ?? []));
      expect(new Set(houses.map(({ title }) => title))).toEqual(sites);
      expect(houses).toHaveLength(sites.size);
      for (const { unit: one, x, y, w, h } of boxes.values()) {
        const own = houses.find(({ title }) => title === one.room?.site);
        expect(own && holds(own, { ...own, x: x - w / 2, y: y - h / 2, w, h })).toBe(true);
      }
    }
    // Ohne Raum gibt es kein Gebäude
    const loose = NET.units.map((one) => ({ ...one, room: null }));
    expect(drawingOf({ ...NET, units: loose }).frames.some(({ building }) => building)).toBe(false);
  });

  it("gibt zwei VPN-Wegen zwischen denselben Firewalls eigene Spuren", () => {
    const data = farNet(3, 4, 5);
    const tunnels = data.tunnels.flatMap((one) => [
      { ...one, way: "eigen" as const, way_name: "Metro" },
      { ...one, way: "internet" as const },
    ]);
    const net = { ...data, tunnels };
    const [lanes, drawing] = [hubsOf(tunnels), drawingOf(net)];
    for (let at = 0; at < tunnels.length; at += 2) {
      const [own, web] = [tunnels[at]!, tunnels[at + 1]!];
      expect(lanes.get(own)).not.toBe(lanes.get(web));
      expect(tunnelWay(drawing, own, lanes.get(own)!)).not.toBe(
        tunnelWay(drawing, web, lanes.get(web)!),
      );
    }
  });

  it("legt zwei Wege auch zwischen Firewalls desselben Raums nebeneinander", () => {
    const firewall = NET.units.find(({ kind }) => kind === "firewall")!;
    const units = [1, 2].map((id) => ({
      ...firewall,
      id,
      device_id: id,
      name: `fw-${id}`,
      ha: null,
    }));
    const ways = ["eigen", "internet"] as const;
    const tunnels = ways.map((way) => ({
      ...{ a: 1, b: 2, names_a: [], names_b: [], way, way_name: "" },
    }));
    const net = { ...NET, units, links: [], issues: [], rooms: [], tunnels };
    const [lanes, drawing] = [hubsOf(tunnels), drawingOf(net)];
    const [own, web] = tunnels.map((one) => corners(tunnelWay(drawing, one, lanes.get(one)!)));
    expect(Math.abs(own![0]![0] - web![0]![0])).toBeGreaterThanOrEqual(5);
  });

  it("hält den Namen eines kleinen Gebäudes im Rahmen", () => {
    const named = (site: string) => {
      const units = NET.units.slice(0, 1).map((one) => ({
        ...one,
        room: { ...NET.units.find(({ room: at }) => at)!.room!, site, section: "" },
      }));
      const { frames } = drawingOf({
        ...NET,
        units,
        links: [],
        issues: [],
        rooms: [],
        tunnels: [],
      });
      return frames.find(({ building }) => building)!;
    };
    const name = "Verwaltung Nord, Beispielstadt";
    expect(named(name).w).toBeGreaterThan(named("Lager").w);
    expect(houseName(named(name))).toBe(name);
    const long = houseName(named(`${name} und ein sehr langer Zusatz`));
    expect(long).toMatch(/…$/);
    expect(long.length).toBeLessThanOrEqual(34);
  });

  it("nennt jeden Abschnitt, auch wenn er nur aus dem Raum in der Mitte besteht", () => {
    for (const data of homeNets()) {
      const { frames, labels } = drawingOf(data);
      const texts = [...frames.map(({ title }) => title), ...labels.map(({ text }) => text)];
      const sections = new Set(
        data.units.filter(({ room: at }) => at!.site_id === 1).map(({ room: at }) => at!.section),
      );
      if (sections.size > 1) {
        expect(texts).toEqual(expect.arrayContaining([...sections]));
      }
    }
  });

  it("stellt Core-Switch und übrige Geräte ohne Raum zusammen", () => {
    const core = unit(1, "core", { core: true, depth: 1, room: null });
    const units = [core, unit(2, "sw-1", { room: null }), unit(3, "sw-2", { room: null })];
    const { frames, boxes } = drawingOf({ ...NET, units, links: [], issues: [], rooms: [] });
    expect(boxes.size).toBe(3);
    expect(frames).toHaveLength(1);
  });

  it("führt keine Leitung am Rand eines Raums, Abschnitts oder Geräts entlang", () => {
    for (const data of [farNet(3, 4, 20), ...homeNets()]) {
      const drawing = drawingOf(data);
      const edges = [
        ...drawing.frames.map(({ x, y, w, h, title }) => ({ x, y, w, h, name: title || "Raum" })),
        ...[...drawing.boxes.values()].map(({ x, y, w, h, unit: one }) => ({
          ...{ x: x - w / 2, y: y - h / 2, w, h },
          ...{ name: one.name, id: one.id },
        })),
      ];
      const close = new Set<string>();
      for (const { name, way, own } of waysIn(data, drawing)) {
        const points = corners(way);
        points.slice(1).forEach(([x, y], index) => {
          const [px, py] = points[index]!;
          // Am eigenen Gerät kommt sie an
          for (const edge of edges.filter(
            (one) => !("id" in one) || !own.includes(Number(one.id)),
          )) {
            const along = (from: number, to: number, start: number, size: number) =>
              Math.min(Math.max(from, to), start + size) - Math.max(Math.min(from, to), start) > 30;
            const near =
              x === px
                ? along(y, py, edge.y, edge.h) &&
                  [edge.x, edge.x + edge.w].some((side) => Math.abs(side - x) < 12)
                : along(x, px, edge.x, edge.w) &&
                  [edge.y, edge.y + edge.h].some((side) => Math.abs(side - y) < 12);
            if (near) {
              close.add(`${name} an ${edge.name}`);
            }
          }
        });
      }
      expect([...close]).toEqual([]);
    }
  });

  it("lässt Raumkästen nebeneinander frei und nennt in der Legende den nächsten Core-Switch", () => {
    for (const net of [pairNet(["1", "3"], ["1", "2", "3"]), ...homeNets()]) {
      const { frames } = drawingOf(net);
      frames.forEach((a, index) =>
        frames.slice(index + 1).forEach((b) => {
          const free = a.x + a.w < b.x || b.x + b.w < a.x || a.y + a.h < b.y || b.y + b.h < a.y;
          // Abschnitte liegen ganz im Gebäude, Räume der Mitte ganz im Feld ihres Abschnitts
          const within = (a.building === true || b.inner === true) && holds(a, b);
          expect(free || within, JSON.stringify([a, b])).toBe(true);
        }),
      );
    }
    const data = bigNet(2, 3, 20);
    const units = data.units.map((one) =>
      one.room!.site_id === 1 ? { ...one, core: false } : one,
    );
    expect(drawingOf({ ...data, units }).leaders.map(({ name }) => name)).toEqual([
      "core-1-1",
      "core-1-2",
    ]);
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

  it("zeichnet je Leitung ins Internet eine Linie und keine ohne eigenen Ausgang", () => {
    const with_ = (exits: NetUnit["exits"], more: Partial<NetUnit> = {}): Topology => ({
      ...NET,
      units: NET.units.map((one) => (one.name === "fw-1" ? { ...one, exits, ...more } : one)),
    });
    const two = with_([
      { interface: "wan1", alias: "DSL" },
      { interface: "wan2", alias: "" },
    ]);
    const drawing = drawingOf(two);
    const box = drawing.boxes.get(named("fw-1").id)!;
    const [one, other] = [0, 1].map((index) => corners(gateWay(drawing, box, index)));
    expect(one![0]![0]).not.toBe(other![0]![0]);
    // Beide enden im Schild, nebeneinander
    expect(Math.abs(one!.at(-1)![0] - other!.at(-1)![0])).toBeGreaterThanOrEqual(10);
    expect(one!.at(-1)![1]).toBe(drawing.internet![1]);
    expect(drawingOf(with_([])).internet).toBeNull();
    // Auch viele Leitungen enden an der Wolke
    const many = drawingOf(
      with_(Array.from({ length: 12 }, (_, no) => ({ interface: `wan${no}`, alias: "" }))),
    );
    for (let index = 0; index < 12; index++) {
      const end = corners(gateWay(many, many.boxes.get(named("fw-1").id)!, index)).at(-1)!;
      expect(Math.abs(end[0] - many.internet![0])).toBeLessThan(55);
    }
    // Was gelesen ist, gilt auch ohne bekannte Leitung im Haus
    expect(
      drawingOf(with_([{ interface: "wan1", alias: "" }], { depth: null })).internet,
    ).not.toBeNull();
    expect(exitText(two.units.find(({ name }) => name === "fw-1")!)).toBe(
      "Internet über DSL (wan1), wan2",
    );
    expect(exitText(named("sw-1"))).toBe("");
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

  it("kürzt nach der Breite: Großbuchstaben brauchen mehr Platz", () => {
    expect(fittedName("sw-verwaltung-eg-01", 240, 17)).toBe("sw-verwaltung-eg-01");
    const upper = fittedName("SW-VERWALTUNG-EG-MITTE-01", 240, 17);
    expect(upper).toContain("…");
    expect(upper.length).toBeLessThan(fittedName("sw-verwaltung-eg-mitte-01", 240, 17).length);
    expect(fittedName("MMMMMMMMMM", 10, 17)).toHaveLength(5);
  });

  it("stellt die Mitglieder eines HA-Verbunds nebeneinander und verbindet sie", () => {
    const data = haNet(true);
    const other = unit(9, "fw-x", { kind: "firewall", depth: 0, room: room(1, "Technik 1") });
    const [first, ...rest] = data.units;
    const drawing = drawingOf({ ...data, units: [first!, other, ...rest] });
    const [a, b] = [drawing.boxes.get(1)!, drawing.boxes.get(2)!];
    expect(a.x).toBe(b.x);
    const label = haWay(drawing, { a: 1, b: 2 })!.label;
    // Dazwischen steht ein Switch: Linie und Schild laufen neben ihm
    const between = drawing.boxes.get(3)!;
    expect(label[0]).toBeGreaterThan(between.x + between.w / 2);
    const near = drawingOf(pairNet(["1", "1"], []));
    const [c, e] = [near.boxes.get(1)!, near.boxes.get(2)!];
    expect(haWay(near, { a: 1, b: 2 })?.label).toEqual([c.x + 50, (c.y + e.y) / 2]);
    expect(haWay(drawing, { a: 1, b: 99 })).toBeNull();
  });

  it("nennt mit einem unbekannten Mitglied die Lücke statt nur die Folge", () => {
    const data = haNet(true);
    data.units[0]!.ha!.members[0]!.linked = false;
    const net = new Net(data);
    expect(blindText(data.units[0]!.ha!)).toContain("Für fw-a ist keine Leitung bekannt.");
    // Beide Mitglieder sind ein Weg ins Internet, nicht zwei
    expect(net.gates(data.units[2]!)).toEqual(["fw-a / fw-b"]);
  });

  it("nennt beim Ausfall, worauf die Rechnung beruht, statt zu entwarnen", () => {
    const data = haNet(true);
    const net = new Net(data);
    const text = (from: Net, id: number) => roomTexts(from, from.rooms.get(id)!).join(" ");
    // Umschalten ist angenommen, beim Switch und beim Raum
    expect(assumedText(net, data.units[2]!)).toContain("Gerechnet ist, dass er umschaltet");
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
    expect(oldText(wall!.ha!)).toMatch(/^Die Angaben zum HA-Verbund sind vom 29\.12\.2026\./);
    wall!.ha!.read_at = null;
    expect(oldText(wall!.ha!)).toMatch(/^Diese FortiGates werden nicht mehr abgerufen\./);
  });
});
