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
  behind?.device?.name ?? (behind?.state === "verdeckt" ? "Gerät nicht sichtbar" : "ohne Gerät");

/** Worin die Suche nachsieht */
export const deviceWords = (behind: Behind | null) =>
  behind?.device ? [behind.device.name, behind.device.kind_text, behind.device.place] : [];
