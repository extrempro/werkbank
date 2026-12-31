import type { NetHistory } from "../network/subnetsApi";

/** Wonach sich der Verlauf eines Rack-Geräts filtern lässt */
export type HistoryKind = "vlan" | "kabel" | "geraet";

export interface HistoryLine {
  kind: HistoryKind;
  title: string;
  before: string;
  after: string;
  /** Nur bei VLANs: Bezeichnung der Gruppe und Nummern; ohne Nummern nicht genau bekannt */
  group?: string;
  ports?: number[];
}

/** Anschluss, auf den der Verlauf eingeschränkt ist */
export interface HistoryPort {
  /** Bezeichnung der Gruppe, sonst ihre Art */
  group: string;
  number: number;
}

export interface HistoryEntry {
  at: string;
  /** Erste der zusammengefassten Änderungen; ohne weitere gleich `at`. Beim Gelesenen: seit wann
   *  die Änderung geschehen sein kann */
  since: string;
  /** Von selbst übernommen, eine Person dazu gibt es nicht */
  read: boolean;
  by: string;
  oid: string | null;
  created: boolean;
  lines: HistoryLine[];
}

const VLANS = "VLANs an ";
/** Umgestellt, festgehalten oder RADIUS */
const ORIGIN = "Herkunft der VLANs";
/** Vom Auftrag im Hintergrund */
const READ = "gelesen";
/** Wie der Server die Art nennt */
const COPPER = "Kupfer (RJ45)";

function kindOf(field: string): HistoryKind {
  if (field.startsWith(VLANS) || field === ORIGIN) {
    return "vlan";
  }
  return /^(Kabel an |PoE an |Anschluss |(Strecke|Feste Leitung|Anordnung|Anschlüsse)$)/.test(field)
    ? "kabel"
    : "geraet";
}

/** „1-3, 7“ → 1, 2, 3, 7 */
const spread = (text: string): number[] =>
  text.split(", ").flatMap((part) => {
    const [from = 0, to = from] = part.split("-").map(Number);
    return Array.from({ length: to - from + 1 }, (_, index) => from + index);
  });

/** 1, 2, 3, 7 → „1–3, 7“ */
function span(numbers: readonly number[]): string {
  const ranges: [number, number][] = [];
  for (const number of numbers) {
    const last = ranges.at(-1);
    if (last && last[1] === number - 1) {
      last[1] = number;
    } else {
      ranges.push([number, number]);
    }
  }
  return ranges.map(([from, to]) => (from === to ? from : `${from}–${to}`)).join(", ");
}

/** „untagged 20 an 1-24; …“ → je Anschluss, was dort gilt; null: Der Text ist gekürzt oder nicht
 *  eindeutig (zwei Gruppen mit derselben Bezeichnung). */
function byPort(text: string): Map<number, string> | null {
  const out = new Map<number, string>();
  for (const part of text.split("; ").filter(Boolean)) {
    const found = /^(.+) an (\d+(?:-\d+)?(?:, \d+(?:-\d+)?)*)$/.exec(part);
    if (!found) {
      return null;
    }
    for (const port of spread(found[2] ?? "")) {
      if (out.has(port)) {
        return null;
      }
      out.set(port, found[1] ?? "");
    }
  }
  return out;
}

/** Nur die Anschlüsse, an denen sich etwas geändert hat; gleiche Änderungen zusammen */
function vlanLines(field: string, before: string, after: string): HistoryLine[] {
  if (field === ORIGIN) {
    return [{ kind: "vlan", title: field, before, after }];
  }
  const name = field.slice(VLANS.length);
  const old = byPort(before);
  const now = byPort(after);
  if (!old || !now) {
    return [{ kind: "vlan", title: field, before, after, group: name }];
  }
  const groups = new Map<string, { before: string; after: string; ports: number[] }>();
  for (const port of [...new Set([...old.keys(), ...now.keys()])].sort((a, b) => a - b)) {
    const change = { before: old.get(port) ?? "", after: now.get(port) ?? "" };
    if (change.before !== change.after) {
      const key = JSON.stringify(change);
      const group = groups.get(key) ?? { ...change, ports: [] };
      group.ports.push(port);
      groups.set(key, group);
    }
  }
  return [...groups.values()].map(({ ports, ...change }) => {
    // Ohne eigene Bezeichnung heißt Kupfer am Gerät nur „Anschluss 5“
    const where = name === COPPER ? (ports.length === 1 ? "Anschluss" : "Anschlüssen") : name;
    const title = `${VLANS}${where} ${span(ports)}`;
    return { kind: "vlan", title, ...change, group: name, ports };
  });
}

const linesOf = (row: NetHistory): HistoryLine[] =>
  row.changes.flatMap(({ feld, vorher, nachher }) => {
    const kind = kindOf(feld);
    return kind === "vlan"
      ? vlanLines(feld, vorher, nachher)
      : [
          {
            kind,
            // Ältere Einträge heißen noch „Strecke“
            title: feld
              .replace(/^(Kabel|PoE) an (?=\d+$)/, "$1 an Anschluss ")
              .replace(/^Strecke$/, "Feste Leitung"),
            before: vorher,
            after: nachher,
          },
        ];
  });

/** Kalendertag in der Zeitzone der Person */
export const dayOf = (at: string) =>
  new Date(at).toLocaleDateString("de-DE", {
    weekday: "long",
    day: "numeric",
    month: "long",
    year: "numeric",
  });

/** Lässt sich der Text nicht zerlegen, kann der Anschluss dabei sein */
const isAt = (line: HistoryLine, port: HistoryPort) =>
  line.group === port.group && (!line.ports || line.ports.includes(port.number));

const TOGETHER_MS = 15 * 60_000;

/**
 * Was eine Person am selben Tag kurz nacheinander geändert hat, steht zusammen: Einträge die
 * neuesten zuerst, darin die Änderungen in ihrer Reihenfolge.
 */
export function entriesOf(
  rows: readonly NetHistory[],
  kind: HistoryKind | null,
  port: HistoryPort | null = null,
): HistoryEntry[] {
  const out: HistoryEntry[] = [];
  for (const row of rows) {
    const created = row.action === "angelegt";
    const read = row.action === READ;
    const lines = created ? [] : linesOf(row);
    const last = out.at(-1);
    if (
      last &&
      !last.created &&
      !created &&
      // Jedes Lesen hat seine eigene Zeitspanne
      !last.read &&
      !read &&
      last.by === row.by &&
      last.oid === row.by_oid &&
      dayOf(last.at) === dayOf(row.at) &&
      Date.parse(last.at) - Date.parse(row.at) < TOGETHER_MS
    ) {
      last.lines.unshift(...lines);
      last.since = row.at;
    } else {
      const since = (read && row.read_from) || row.at;
      out.push({ at: row.at, since, read, by: row.by, oid: row.by_oid, created, lines });
    }
  }
  // Erst zusammenfassen, dann filtern: So steht dieselbe Änderung immer unter derselben Zeit
  return out
    .map((entry) => ({
      ...entry,
      lines: entry.lines.filter(
        (line) => (kind === null || line.kind === kind) && (port === null || isAt(line, port)),
      ),
    }))
    .filter((entry) =>
      entry.created && port === null ? kind === null || kind === "geraet" : entry.lines.length > 0,
    );
}

/** Was im Verlauf vorkommt; danach richten sich die Filter */
export const kindsIn = (rows: readonly NetHistory[]): Set<HistoryKind> =>
  new Set(
    rows.flatMap((row) =>
      row.action === "angelegt" ? ["geraet" as const] : linesOf(row).map((line) => line.kind),
    ),
  );
