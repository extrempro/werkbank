import { postJson } from "../../api";

/** Gerät, das hinter einer Adresse oder einem DNS-Eintrag steht */
export interface BehindDevice {
  source: "rack" | "bestand";
  id: number;
  name: string;
  /** Rack: Schlüssel der Art; IT-Bestand: ihr Name */
  kind: string;
  kind_text: string;
  model: string;
  /** „Serverraum · Rack A1“, leer: unbekannt */
  place: string;
  link: string;
  port: string;
  management: boolean;
  /** Stack oder HA-Cluster, zu dem das Gerät gehört */
  group?: DeviceGroup | null;
}

export interface DeviceGroup {
  kind: "stack" | "cluster";
  name: string;
  /** Die Adresse gehört allen gemeinsam; null: für dich nicht zu erkennen */
  shared: boolean | null;
}

/** Was vorn steht: der Stack oder Cluster, sonst das Gerät */
export const deviceTitle = ({ group, name }: BehindDevice) => group?.name ?? name;

/** „Cluster, gemeinsame Adresse“ oder „Cluster, Knoten fw-a“; ohne Verbund leer */
export function groupText({ group, name }: BehindDevice): string {
  if (!group) {
    return "";
  }
  const [word, member] = group.kind === "stack" ? ["Stack", "Mitglied"] : ["Cluster", "Knoten"];
  return group.shared
    ? `${word}, gemeinsame Adresse`
    : group.shared === false
      ? `${word}, ${member} ${name}`
      : word;
}

/** Was hinter einer Adresse steht, fertig vom Server. Geraten wird nie. */
export interface Behind {
  /** Adresse, an der das Gerät hängt */
  address: string;
  /** Stationen vom Eintrag bis zur Adresse */
  way: { label: string; text: string; link: string | null }[];
  /** `verdeckt`: verknüpft, aber ohne Leserecht nicht zu sehen; `frei`: nicht eingetragen */
  state: "geraet" | "verdeckt" | "ohne" | "frei" | "fremd";
  device: BehindDevice | null;
  /** Name, unter dem die Adresse eingetragen ist */
  entry: string;
  host_id: number | null;
  /** Genau ein Gerät heißt so, ist aber nicht verknüpft */
  hint: BehindDevice | null;
  can_link: boolean;
  /** Weitere Geräte, wenn der Name auf mehrere Adressen zeigt */
  more: number;
}

/** Vorgeschlagenes Gerät an der Adresse eintragen */
export function linkHint(hostId: number, { source, id }: BehindDevice): Promise<unknown> {
  return postJson(`/api/netz/netze/adressen/${hostId}/geraet`, { source, id });
}

/** Verknüpft, ob sichtbar oder nicht */
export const isLinked = (behind: Behind) =>
  behind.state === "geraet" || behind.state === "verdeckt";

/** Überschrift beim Gruppieren nach Gerät */
export const deviceGroup = (behind: Behind | null) =>
  (behind?.device && deviceTitle(behind.device)) ??
  (behind?.state === "verdeckt" ? "Gerät nicht sichtbar" : "ohne Gerät");

/** Worin die Suche nachsieht */
export const deviceWords = (behind: Behind | null) =>
  behind?.device
    ? [
        behind.device.name,
        behind.device.group?.name ?? "",
        behind.device.kind_text,
        behind.device.place,
      ]
    : [];
