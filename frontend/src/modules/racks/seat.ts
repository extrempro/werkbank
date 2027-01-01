import { useEffect, useMemo, useState } from "react";
import type { Problem } from "../../components/Field";
import type { ChoiceOption } from "../../components/ListChoice";
import type { Locations } from "../inventory/api";
import {
  fetchOpenLocations,
  fetchTargets,
  type AnyPlaceInput,
  type DeviceDetail,
  type LinkInput,
  type PortGroupInput,
  type Rack,
  type RoomTargets,
} from "./api";
import type { Size } from "./layout";
import { freeIn, mountInput, mountProblems, useRackView, type Mount } from "./MountFields";
import { portTitle, roomName, seatText } from "./parts";

/* Platz eines Geräts: im Rack, ohne Rack in einem Raum oder noch offen (Maske: SeatFields.tsx) */

export type SeatWay = "rack" | "raum" | "offen";
/** Womit es am Netz hängt; leer: später, oder es bleibt, wie es ist */
export type LinkWay = "patchfeld" | "direkt" | "";

export interface Seat {
  way: SeatWay;
  mount: Mount;
  room: string;
  spot: string;
  link: LinkWay;
  /** Eigener Anschluss; null: der Vorschlag gilt */
  own: string | null;
  target: string;
  /** Fasertyp eines direkten LWL-Kabels; leer: nicht angegeben */
  fiber: string;
}

/** Diese Arten gibt es nur im Rack; wie der Server (`RACK_ONLY`) */
const RACK_ONLY: readonly string[] = ["blende", "kabelfuehrung", "fachboden", "kassettenrahmen"];
export const onlyInRack = (kind: string) => RACK_ONLY.includes(kind);
/** Diese Arten stehen im Netzplan */
const IN_PLAN: readonly string[] = ["switch", "router", "firewall"];
const NETWORK: readonly string[] = ["kupfer", "lwl"];
/** Passive Verteiler haben keinen Uplink */
const NO_UPLINK: readonly string[] = ["patchfeld", "leiste"];

/** Netzwerkanschluss des Geräts, zur Wahl für den Uplink */
export interface OwnPort {
  key: string;
  title: string;
  kind: string;
  /** Womit er schon verbunden ist; leer: frei */
  connected: string;
  /** Kennung; null: Das Gerät entsteht erst */
  id: number | null;
  input: { port_id: number } | { prefix: string; number: number };
}

export const portsOf = (detail: Pick<DeviceDetail, "ports">): OwnPort[] =>
  detail.ports
    .filter((group) => NETWORK.includes(group.kind))
    .flatMap((group) =>
      group.ports.map((port) => ({
        key: String(port.id),
        title: portTitle("", port.name),
        kind: group.kind,
        connected: port.connected,
        id: port.id,
        input: { port_id: port.id },
      })),
    );

/** Anschlüsse, die ein neues Gerät von seinem Modell bekommt */
export const modelPorts = (groups: readonly PortGroupInput[]): OwnPort[] =>
  groups
    .filter((group) => NETWORK.includes(group.kind))
    .flatMap(({ kind, prefix, count }) =>
      Array.from({ length: count }, (_, index) => {
        const number = index + 1;
        return {
          key: `${kind}|${prefix}|${number}`,
          title: portTitle("", prefix ? `${prefix} ${number}` : String(number)),
          kind,
          connected: "",
          id: null,
          input: { prefix, number },
        };
      }),
    );

/** Der verbundene, wenn es nur einen gibt; sonst am Switch der letzte freie, an anderen der erste */
export function proposedPort(ports: readonly OwnPort[], kind: string): OwnPort | undefined {
  const used = ports.filter((port) => port.connected);
  if (used.length === 1) {
    return used[0];
  }
  const free = ports.filter((port) => !port.connected);
  const copper = free.filter((port) => port.kind === "kupfer");
  const list = copper.length > 0 ? copper : free;
  return (kind === "switch" ? list.at(-1) : list[0]) ?? ports[0];
}

export interface RoomChoice extends ChoiceOption {
  /** Name des Standorts */
  site: string;
}

export const roomChoices = (tree: Locations): RoomChoice[] =>
  tree.cities.flatMap((city) =>
    city.sites.flatMap((site) =>
      site.sections.flatMap((section) =>
        section.floors.flatMap((floor) =>
          floor.rooms.map((room) => ({
            id: room.id,
            label: roomName(room),
            detail: [
              room.kind === "serverraum" && "Serverraum",
              room.kind === "verteiler" && "Etagenverteiler",
              room.kind === "flur" && !/^flur/i.test(room.name) && "Flur",
              floor.name,
              section.name,
              site.name,
            ]
              .filter(Boolean)
              .join(", "),
            site: site.name,
          })),
        ),
      ),
    ),
  );

interface TargetChoice extends ChoiceOption {
  /** Nur am Patchfeld: wohin es vorn weitergeht */
  onward?: string;
  /** Nur am Patchfeld: Das bisherige Kabel lässt sich dorthin umstecken */
  takes?: boolean;
}

export const targetChoices = (targets: RoomTargets, way: LinkWay): TargetChoice[] =>
  way === "patchfeld"
    ? targets.panels.flatMap((panel) =>
        panel.ports.map((port) => ({
          id: port.id,
          label: portTitle(panel.name, port.name),
          detail: [
            port.onward ? `geht zu ${port.onward}` : "vorn noch frei",
            port.label,
            panel.room,
          ]
            .filter(Boolean)
            .join(", "),
          onward: port.onward,
          takes: panel.takes_cable,
        })),
      )
    : targets.devices.flatMap((device) =>
        device.ports.map((port) => ({
          id: port.id,
          label: portTitle(device.name, port.name),
          detail: [
            device.kind_text,
            seatText(device),
            port.label,
            port.leads_to && `führt nach ${port.leads_to}`,
          ]
            .filter(Boolean)
            .join(", "),
        })),
      );

interface Loaded<T> {
  key: string;
  /** null: ließ sich nicht laden */
  value: T | null;
}

/** Lädt, sobald es einen Schlüssel gibt; der Stand gilt nur für ihn */
function useLoaded<T>(key: string | null, load: () => Promise<T>) {
  const [state, setState] = useState<Loaded<T> | null>(null);
  useEffect(() => {
    if (key === null) {
      return;
    }
    let active = true;
    load().then(
      (value) => active && setState({ key, value }),
      () => active && setState({ key, value: null }),
    );
    return () => {
      active = false;
    };
    // `load` entsteht bei jedem Rendern neu, was es lädt, sagt der Schlüssel
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  const now = state?.key === key ? state : null;
  return { value: now?.value ?? null, failed: now !== null && now.value === null };
}

/** Alle Räume der Standorte, sobald sie gebraucht werden */
export function useRoomChoices(wanted: boolean) {
  const tree = useLoaded(wanted ? "raeume" : null, fetchOpenLocations);
  const rooms = useMemo(() => (tree.value ? roomChoices(tree.value) : null), [tree.value]);
  return { rooms, failed: tree.failed };
}

/** Alles, was die Maske für den Platz braucht, und was davon an den Server geht */
export function useSeat(
  seat: Seat,
  device: { kind: string; size: Size | null; ports: readonly OwnPort[]; id?: number },
  racks: readonly Rack[],
) {
  const { kind, size, ports } = device;
  const way = onlyInRack(kind) && seat.way === "raum" ? "rack" : seat.way;
  // Eine leere Angabe lädt nichts
  const mount = way === "rack" ? seat.mount : { ...seat.mount, rack: "" };
  const sight = useRackView(mount, racks);
  const free = freeIn(sight, mount, size, device.id);

  const { rooms, failed: roomsFailed } = useRoomChoices(way === "raum");
  const room = rooms?.find((entry) => String(entry.id) === seat.room) ?? null;

  const uplink = way === "raum" && ports.length > 0 && !NO_UPLINK.includes(kind);
  const link = uplink ? seat.link : "";
  const own = ports.find((port) => port.key === seat.own) ?? proposedPort(ports, kind);
  const wanted = link && room && own ? `${room.id}|${own.kind}|${own.id ?? ""}` : null;
  const found = useLoaded(wanted, () => fetchTargets(room!.id, own!.kind, own!.id));
  const targets = useMemo(
    () => (found.value ? targetChoices(found.value, link) : null),
    [found.value, link],
  );
  const target = targets?.find((entry) => String(entry.id) === seat.target) ?? null;

  const problems: Problem[] =
    way === "rack"
      ? mountProblems(mount, free, true)
      : way === "raum"
        ? [
            ...(room ? [] : [{ id: "platz-raum", label: "Raum", text: "Wähl einen Raum." }]),
            ...(link && room && !target
              ? [
                  {
                    id: "platz-ziel",
                    label: link === "patchfeld" ? "Anschluss am Patchfeld" : "Anderes Gerät",
                    text: "Wähl den Anschluss oder verbinde das Gerät später.",
                  },
                ]
              : []),
          ]
        : [];
  const place: AnyPlaceInput | null =
    way === "rack"
      ? mountInput(mount, free)
      : way === "raum" && room
        ? { room_id: room.id, spot: seat.spot.trim() }
        : null;
  const linkInput: LinkInput | null =
    link && own && target
      ? {
          way: link,
          target_id: target.id,
          fiber: link === "direkt" && own.kind === "lwl" ? seat.fiber : "",
          ...own.input,
        }
      : null;
  return {
    way,
    mount,
    sight,
    free,
    rooms,
    roomsFailed,
    room,
    uplink,
    link,
    own,
    targets,
    targetsFailed: found.failed,
    target,
    problems,
    place,
    linkInput,
  };
}
export type SeatView = ReturnType<typeof useSeat>;

/** Was nach dem Speichern gilt, in ganzen Sätzen; leer, solange kein Raum gewählt ist */
export function effects(
  view: SeatView,
  kind: string,
  anyLink: boolean,
  /** Bisheriger Standort; leer: noch keiner */
  site = "",
): string[] {
  const { room, link, own, target } = view;
  if (view.way !== "raum" || !room) {
    return [];
  }
  const out = [
    `Standort ist ${room.site}${kind === "switch" ? ", damit gelten dessen VLANs" : ""}.`,
    ...(IN_PLAN.includes(kind) ? [`Der Netzplan zeigt das Gerät in ${room.label}.`] : []),
  ];
  const before = own?.connected ?? "";
  if (target && link === "direkt") {
    out.push(`Neues Kabel zu ${target.label}.`);
  }
  const moves = link === "patchfeld" && target?.takes && !target.onward && before;
  if (target && link === "patchfeld") {
    out.push(
      target.onward
        ? `Der Weg führt über ${target.label} zu ${target.onward}.`
        : moves
          ? `Das Kabel an ${before} steckt danach in ${target.label}.`
          : "Am Patchfeld steckt vorn noch kein Kabel. Das Gerät bekommt dafür einen Hinweis.",
    );
  }
  if (target && before && !moves) {
    out.push(`Die bisherige Verbindung zu ${before} wird getrennt.`);
  }
  // Kabel und Leitungen reichen nicht an einen anderen Standort
  const cut = anyLink && !link && site !== "" && site !== room.site;
  if (cut) {
    out.push(`Was nach ${site} führt, wird getrennt.`);
  }
  if (view.uplink && !link && (cut || !anyLink) && kind === "switch") {
    out.push("Am Switch steht dann „Uplink fehlt“.");
  }
  return out;
}
