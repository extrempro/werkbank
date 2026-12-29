/** Erfundene Netze für die Tests des Netzplans */
import type { TechRoom } from "./api";
import type { NetIssue, NetLink, NetUnit, Topology } from "./topology";

export const room = (id: number, name: string, more: Partial<TechRoom> = {}): TechRoom => ({
  id,
  name,
  description: "",
  kind: "verteiler",
  floor_id: 1,
  floor: "Erdgeschoss",
  section: "",
  site_id: 1,
  site: "Gebäude A",
  ...more,
});
export const unit = (id: number, name: string, more: Partial<NetUnit> = {}): NetUnit => ({
  id,
  name,
  kind: "switch",
  model: "Switch 48",
  device_id: id,
  members: 0,
  room: room(1, "Verteiler 1"),
  level: 0,
  core: false,
  depth: 2,
  up: [],
  lost: [],
  access_points: 0,
  devices: 0,
  end_devices: null,
  read_at: null,
  x: 0,
  y: 0,
  can_move: true,
  tunnels: 0,
  ...more,
});
export const link = (
  id: number,
  a: number,
  b: number,
  { ends = ["1", "49"], ...more }: Partial<NetLink> & { ends?: [string, string] } = {},
): NetLink => ({
  id,
  a,
  b,
  across: false,
  plugs: [{ a: ends[0], b: ends[1], status: more.status ?? "eingetragen" }],
  status: "eingetragen",
  vlans: [],
  all_vlans: false,
  ...more,
});

export const issue = (more: Partial<NetIssue> = {}): NetIssue => ({
  key: "a".repeat(32),
  kind: "anders",
  unit_id: 5,
  device_id: 5,
  port: "49",
  entered: "",
  found: "",
  found_id: null,
  source: "zabbix",
  read_at: null,
  kept: null,
  can_edit: true,
  ...more,
});

/** Firewall, zwei Core-Switches, zwei Switches daran, einer in Reihe, einer ohne Verbindung */
export const NET: Topology = {
  units: [
    unit(1, "fw-1", { kind: "firewall", depth: 0, lost: [2, 3, 4, 5, 6] }),
    unit(2, "core-1", { core: true, depth: 1, up: [1], lost: [3, 4, 5, 6] }),
    unit(3, "core-2", { core: true, depth: 1, up: [2] }),
    unit(4, "sw-1", { up: [3, 4] }),
    unit(5, "sw-2", { up: [5, 6], lost: [6], end_devices: 12, access_points: 1 }),
    unit(6, "sw-3", { depth: 3, up: [7], room: room(2, "Verteiler 2") }),
    unit(7, "lose", { depth: null, room: null }),
  ],
  links: [
    link(1, 1, 2, { ends: ["1", "24"], status: "beide" }),
    link(2, 2, 3, { ends: ["23", "23"], across: true }),
    link(3, 2, 4, { ends: ["1", "49"], vlans: [10, 20], status: "beide" }),
    link(4, 3, 4, { ends: ["1", "50"], vlans: [10], status: "unbestaetigt" }),
    link(5, 2, 5, { ends: ["2", "49"], vlans: [10], status: "anders" }),
    link(6, 3, 5, { ends: ["2", "50"], vlans: [10], status: "gelesen" }),
    link(7, 5, 6, { ends: ["48", "49"], vlans: [20] }),
  ],
  issues: [issue({ entered: "core-1", found: "core-2", found_id: 3 })],
  vlans: [
    { number: 10, name: "Büro" },
    { number: 20, name: "Telefone" },
  ],
  has_readings: true,
  missing: 0,
  unplaced: 0,
  without_cable: 0,
  tunnels: [],
  tunnels_open: 0,
  can_edit: true,
};

/** Beliebig großes Netz: das erste Gebäude mit Abschnitten, die übrigen ohne */
export function bigNet(sites: number, sections: number, each: number): Topology {
  const units: NetUnit[] = [];
  const links: NetLink[] = [];
  const add = (name: string, above: number[], more: Partial<NetUnit>) => {
    const id = units.length + 1;
    const up = above.map((other) => {
      links.push(link(links.length + 1, other, id));
      return links.length;
    });
    units.push(unit(id, name, { up, ...more }));
    return id;
  };
  for (let site = 0; site < sites; site += 1) {
    const at = (id: number, name: string, section = "") =>
      room(site * 1000 + id, name, { site_id: site + 1, site: `Gebäude ${site + 1}`, section });
    const wall = add(`fw-${site}`, [], { kind: "firewall", depth: 0, room: at(0, "Technik") });
    const core = { core: true, depth: 1, room: at(0, "Technik") };
    const cores = [add(`core-${site}-1`, [wall], core), add(`core-${site}-2`, [wall], core)];
    links.push(link(links.length + 1, cores[0]!, cores[1]!, { across: true }));
    for (let section = 0; section < (site === 0 ? sections : 1); section += 1) {
      for (let index = 0; index < (site === 0 ? each : 7); index += 1) {
        const last = units.at(-1)!;
        const row = index % 5 === 4;
        const floor = Math.floor(index / 5);
        add(`sw-${site}-${section}-${index}`, row ? [last.id] : cores, {
          depth: row ? 3 : 2,
          room: {
            ...at(
              1 + section * 100 + floor,
              `Verteiler ${section}.${floor}`,
              site === 0 ? `Abschnitt ${section}` : "",
            ),
            floor: `Etage ${floor}`,
          },
          level: floor,
        });
      }
    }
  }
  return { ...NET, units, links, issues: [] };
}
