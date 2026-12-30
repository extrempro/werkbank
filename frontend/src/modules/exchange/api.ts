import { downloadFile, getJson, postJson } from "../../api";
import type { OwnArea } from "../network/ownArea";
import type { ComboItem, ComboResult } from "../../components/ComboField";

/* Import und Export (Server: modules/exchange). Die Dateien liegen nur im Browser: Beim
   Übernehmen gehen sie noch einmal mit, der Server speichert sie nicht. */

export interface ExchangeColumn {
  name: string;
  help: string;
  required: boolean;
  /** nur zum Nachlesen, wird beim Import übergangen */
  info: boolean;
}

export interface ExchangeTable {
  key: string;
  title: string;
  /** Dateiname im Export */
  file: string;
  columns: ExchangeColumn[];
  /** Wirkt die Auswahl nach Bereich und Standort? */
  scoped: boolean;
  can_import: boolean;
}

export interface Ref {
  id: number;
  name: string;
}

export interface Exchange {
  tables: ExchangeTable[];
  areas: Ref[];
  sites: Ref[];
  /** Bereiche, in die neue Einträge kommen dürfen */
  own_areas: OwnArea[];
  /** Abteilungen, die für neue Einträge zuständig sein können; leer: Es gibt keine */
  departments: Ref[];
  /** Verbindung zu NetBox eingerichtet, und du darfst etwas davon pflegen */
  netbox: boolean;
  /** Racks und Geräte, Netze und IP-Adressen, DNS-Zonen */
  netbox_racks: boolean;
  netbox_nets: boolean;
  netbox_dns: boolean;
  /** Warum „Aus NetBox holen“ fehlt; leer: geht */
  netbox_missing: "" | "recht" | "verbindung";
}

export interface ExportRequest {
  tables: string[];
  area_id: number | null;
  site_id: number | null;
  template: boolean;
}

export type RowStatus = "neu" | "geaendert" | "fehler";

export interface ImportRow {
  key: string;
  table: string;
  /** Stelle in `files` */
  file: number;
  line: number;
  status: RowStatus;
  /** Kennung vorhandener Einträge, z. B. „R-12“ */
  ident: string;
  title: string;
  changes: { field: string; before: string; after: string }[];
  reason: string;
  /** Was aussieht, als hätte Excel es umgewandelt */
  hints: string[];
  /** Zeilen, ohne die diese nicht geht */
  needs: string[];
  /** ändert Vorhandenes nach dem Stand in NetBox: nicht vorausgewählt */
  held: boolean;
  /** Fingerabdruck: Kommt beim Übernehmen etwas anderes heraus, bleibt die Zeile weg */
  digest: string;
  /** nur bei Fehlern: die Zeile, wie sie in der Datei steht */
  cells: string[];
}

export interface ImportFile {
  name: string;
  /** Liste, zu der die Datei gehört; null: nicht erkannt */
  table: string | null;
  header: string[];
  ignored: string[];
  rows: number;
  unchanged: number;
  error: string;
  /** Aus NetBox: Name der Liste dort, sonst leer */
  origin: string;
  /** Was beim Übersetzen aus NetBox wegblieb oder geschätzt ist */
  notes: string[];
}

/** Ort in NetBox und der Technikraum der Werkbank dazu */
export interface ImportPlace {
  key: string;
  racks: number;
  room_id: number | null;
}

export interface ImportResult {
  files: ImportFile[];
  rows: ImportRow[];
  /** nur bei Racks aus NetBox */
  places: ImportPlace[];
  rooms: Ref[];
  /** Vorhandene Racks und Geräte, die beim Übernehmen ihre Nummer aus NetBox bekommen */
  links: number;
  /** Zeilen, denen nur der Bereich fehlt */
  area_missing: number;
  /** Zeilen, denen die zuständige Abteilung fehlt */
  department_missing: number;
}

export interface UploadFile {
  name: string;
  /** Inhalt als Base64 */
  data: string;
}

export const fetchExchange = () => getJson<Exchange>("/api/austausch");

export const exportTables = (body: ExportRequest, filename: string) =>
  downloadFile("/api/austausch/export", body, filename);

/** Gewählter Technikraum je Ort aus NetBox; 0: bewusst keiner */
export type RoomChoice = Record<string, number>;

/** Einmal gewählt für alles Neue, Kennung als Text wie im Auswahlfeld; leer: nicht gewählt */
export interface ImportDefaults {
  area: string;
  department: string;
  /** Von Hand gewählt: Der Bereich ändert die Abteilung nicht mehr */
  ownDepartment?: boolean;
}

const defaultsBody = ({ area, department }: ImportDefaults) => ({
  area_id: area ? Number(area) : null,
  department_id: department ? Number(department) : null,
});

export const previewImport = (files: UploadFile[], defaults: ImportDefaults, rooms: RoomChoice) =>
  postJson<ImportResult>(
    "/api/austausch/import/preview",
    { files, ...defaultsBody(defaults), rooms },
    { quiet: true },
  );

export const applyImport = (
  files: UploadFile[],
  defaults: ImportDefaults,
  rooms: RoomChoice,
  rows: Record<string, string>,
) =>
  postJson<ImportResult>("/api/austausch/import/apply", {
    files,
    ...defaultsBody(defaults),
    rooms,
    rows,
  });

/** Was aus NetBox kommen soll */
export type NetboxChoice =
  "geraete" | "racks" | "standorte" | "alles" | "netze" | "dns_zonen" | "alle_netze";

/** Listen, die sich bei den Netzen einzeln holen lassen */
export type NetboxPart = "netze" | "vlans" | "ip_adressen" | "dns_zonen";

/** Nur, was zu diesen Tenants gehört; `none`: auch, was keinen hat. Beides leer: alles */
export interface NetboxTenants {
  ids: number[];
  none: boolean;
}

export interface NetboxItem extends ComboItem {
  /** Stack („Virtual Chassis“), zu dem ein Gerät gehört, und wie viele Geräte er hat */
  stack: { id: number; name: string; count: number } | null;
}

export interface NetboxFetched {
  files: (UploadFile & { size: number; rows: number })[];
  /** Was wegblieb und warum */
  notes: string[];
}

export const searchNetbox = async (
  choice: NetboxChoice | "tenants",
  query: string,
  tenants: NetboxTenants = { ids: [], none: false },
  /** Nur bei Geräten: ohne die, die es hier schon mit ihrem Platz gibt */
  onlyNew = false,
): Promise<ComboResult<NetboxItem>> => {
  const params = new URLSearchParams({ art: choice, q: query });
  for (const id of tenants.ids) {
    params.append("tenant", String(id));
  }
  if (tenants.none) {
    params.set("ohne_tenant", "true");
  }
  if (onlyNew) {
    params.set("nur_neue", "true");
  }
  const found = await getJson<NetboxHits>(`/api/austausch/netbox/suche?${params.toString()}`);
  return {
    total: found.total,
    items: found.items.map(({ id, label, detail, taken, by_name, unplaced, stack }) => ({
      id,
      label,
      detail: [
        by_name ? "gibt es hier schon, noch nicht verknüpft" : taken ? "schon übernommen" : "",
        unplaced ? "hier noch in keinem Rack" : "",
        detail,
      ]
        .filter(Boolean)
        .join(" · "),
      stack,
    })),
    status: onlyNew ? hiddenStatus(found) : undefined,
  };
};

interface NetboxHits {
  items: (NetboxItem & { taken: boolean; by_name: boolean; unplaced: boolean })[];
  total: number;
  /** Schon übernommene Geräte, die in der Liste fehlen */
  hidden: number;
  /** Falsch: Weiter hinten in NetBox kann noch mehr stehen */
  complete: boolean;
}

/** Zählzeile, wenn schon übernommene Geräte ausgeblendet sind; leer: die übliche */
export function hiddenStatus({ items, total, hidden, complete }: NetboxHits): string | undefined {
  if (hidden === 0) {
    return undefined;
  }
  const gone = `${hidden} schon ${hidden === 1 ? "übernommenes" : "übernommene"} ausgeblendet`;
  if (!complete) {
    const shown =
      items.length === 0
        ? "Noch nichts Neues gefunden"
        : total > items.length || items.length >= 20
          ? `Die ersten ${items.length} Treffer`
          : `Bisher ${items.length} Treffer`;
    return `${shown}, bisher ${gone} · tippe zum Eingrenzen`;
  }
  if (items.length === 0) {
    return `Nichts Neues, ${gone}.`;
  }
  return total > items.length
    ? `${items.length} von ${total} Treffern, ${gone} · tippe zum Eingrenzen`
    : `${total} Treffer, ${gone}`;
}

export const fetchFromNetbox = (
  choice: NetboxChoice,
  ids: number[],
  {
    onlyNew = false,
    wholeStacks = false,
    tenants = { ids: [], none: false } as NetboxTenants,
    parts = undefined as NetboxPart[] | undefined,
  } = {},
) =>
  postJson<NetboxFetched>(
    "/api/austausch/netbox/holen",
    {
      art: choice,
      ids,
      only_new: onlyNew,
      whole_stacks: wholeStacks,
      tenants: tenants.ids,
      no_tenant: tenants.none,
      parts,
    },
    { quiet: true },
  );
