import { getJson } from "../../api";
import type { IconName } from "../../components/Icon";
import { DEPT_PARAM } from "../../components/PickFilter";
import {
  INVENTORY_DEPARTMENTS_PATH,
  NETZ_DNS_PATH,
  NETZ_IPS_PATH,
  NETZ_SUBNETS_PATH,
  NETZ_VLANS_PATH,
  RACK_DEVICES_PATH,
  RACKS_PATH,
  RESPONSIBILITIES_PATH,
} from "../../navigation";
import {
  detailPath,
  parseDetailPath,
  type DepartmentRef,
  type HardwareSummary,
  type KindCount,
  type PositionSummary,
  type WorkplaceSummary,
} from "./api";

const BASE = "/api/inventory/departments";

export type DutyKey =
  | "netze"
  | "uebergeordnet"
  | "vlans"
  | "zonen"
  | "bloecke"
  | "racks"
  | "geraete"
  | "software"
  | "laufwerke"
  | "teams"
  | "konten"
  | "einstellungen";

/** Art der Einträge, für die eine Abteilung zuständig sein kann */
export const DUTIES: Record<
  DutyKey,
  {
    one: string;
    many: string;
    icon: IconName;
    /** Liste mit Filter nach Abteilung; `query` dahinter. Fehlt, wo die Liste keinen hat */
    path?: string;
    list?: string;
    query?: string;
  }
> = {
  netze: {
    one: "Netz",
    many: "Netze",
    icon: "netzwerk",
    path: NETZ_SUBNETS_PATH,
    list: "IP-Adressen",
  },
  uebergeordnet: {
    one: "übergeordnetes Netz",
    many: "übergeordnete Netze",
    icon: "netzwerk",
    path: NETZ_SUBNETS_PATH,
    list: "IP-Adressen",
    // Übergeordnete stehen nur in dieser Gruppierung in der Liste
    query: "&gruppe=uebergeordnet",
  },
  vlans: { one: "VLAN", many: "VLANs", icon: "netzwerk", path: NETZ_VLANS_PATH, list: "VLANs" },
  zonen: {
    one: "DNS-Zone",
    many: "DNS-Zonen",
    icon: "netzwerk",
    path: NETZ_DNS_PATH,
    list: "DNS-Zonen",
  },
  bloecke: {
    one: "öffentlicher IP-Block",
    many: "öffentliche IP-Blöcke",
    icon: "netzwerk",
    path: NETZ_IPS_PATH,
    list: "Öffentliche IPs",
  },
  racks: {
    one: "Rack",
    many: "Racks",
    icon: "rack",
    path: RACKS_PATH,
    list: "Racks",
    query: "&ansicht=racks",
  },
  geraete: {
    one: "Infrastruktur-Gerät",
    many: "Infrastruktur-Geräte",
    icon: "rack-switch",
    path: RACK_DEVICES_PATH,
    list: "Infrastruktur",
  },
  software: {
    one: "Software",
    many: "Software",
    icon: "software",
    path: RESPONSIBILITIES_PATH,
    list: "Zuständigkeiten",
    query: "&art=software",
  },
  laufwerke: {
    one: "Laufwerk",
    many: "Laufwerke",
    icon: "ordner",
    path: RESPONSIBILITIES_PATH,
    list: "Zuständigkeiten",
    query: "&art=laufwerk",
  },
  teams: {
    one: "Team",
    many: "Teams",
    icon: "benutzer",
    path: RESPONSIBILITIES_PATH,
    list: "Zuständigkeiten",
    query: "&art=team",
  },
  konten: { one: "Konto ohne Stelle", many: "Konten ohne Stelle", icon: "benutzer" },
  einstellungen: { one: "M365-Einstellung", many: "M365-Einstellungen", icon: "einstellungen" },
};

export interface DutyCount {
  key: DutyKey;
  count: number;
}

export interface DepartmentRow extends DepartmentRef {
  positions: number;
  /** davon ohne Person */
  vacant: number;
  workplaces: number;
  pool: number;
  kinds: KindCount[];
  duties: DutyCount[];
}

export interface DepartmentList {
  items: DepartmentRow[];
  /** Was keiner Abteilung zugeordnet ist */
  positions_without: number;
  duties_without: DutyCount[];
}

export interface DepartmentPosition extends PositionSummary {
  /** Geplante M365-Pakete, `quota`: über ein Kontingent */
  packages: { names: string[]; quota: boolean };
}

export interface Duty {
  key: DutyKey;
  items: { name: string; sub: string; link: string }[];
}

export interface DepartmentSoftware {
  id: number;
  name: string;
  persons: number;
  /** Je Lizenz im Jahr; null: unbekannt oder verschieden */
  price_cents: number | null;
  cents: number | null;
  /** Ein Teil der Lizenzen hat keinen Preis */
  incomplete: boolean;
}

export interface DepartmentQuota {
  id: number;
  name: string;
  package: string | null;
  amount: number;
  used: number;
}

export interface DepartmentPageData extends DepartmentRef {
  positions: DepartmentPosition[];
  /** Ausgeblendete Stellen, wie in der Liste der Stellen */
  hidden: number;
  workplaces: WorkplaceSummary[];
  pool: WorkplaceSummary[];
  devices: HardwareSummary[];
  /** Geräte, die auch bei einer anderen Abteilung zählen */
  shared_devices: number;
  kinds: KindCount[];
  packages: { name: string; count: number }[];
  /** null ohne das Recht dazu */
  quotas: DepartmentQuota[] | null;
  software: DepartmentSoftware[] | null;
  duties: Duty[];
  /** Arten, die man mit seinen Rechten sieht */
  duty_keys: DutyKey[];
}

export const fetchDepartments = (): Promise<DepartmentList> => getJson(BASE);

export const fetchDepartment = (id: number): Promise<DepartmentPageData> =>
  getJson(`${BASE}/${id}`);

export type DepartmentTab =
  "uebersicht" | "stellen" | "geraete" | "lizenzen" | "zustaendig" | "tickets";

export const DEPARTMENT_TABS: { id: DepartmentTab; label: string }[] = [
  { id: "uebersicht", label: "Überblick" },
  { id: "stellen", label: "Stellen & Plätze" },
  { id: "geraete", label: "Geräte" },
  { id: "lizenzen", label: "Lizenzen & Software" },
  { id: "zustaendig", label: "Zuständig für" },
  { id: "tickets", label: "Tickets" },
];

export const departmentPath = (id: number, tab: DepartmentTab = "uebersicht") =>
  detailPath(INVENTORY_DEPARTMENTS_PATH, id, tab);

export const parseDepartmentPath = (path: string): { id: number; tab: DepartmentTab } | null =>
  parseDetailPath(INVENTORY_DEPARTMENTS_PATH, path, DEPARTMENT_TABS);

/** Liste, gefiltert auf diese Abteilung (`ohne`: auf Einträge ohne Abteilung) */
export const filteredList = (path: string, department: number | "ohne", query = "") =>
  `${path}?${DEPT_PARAM}=${department}${query}`;

export const dutyList = (key: DutyKey, department: number | "ohne") => {
  const { path, query } = DUTIES[key];
  return path && filteredList(path, department, query);
};

/** „3 Netze“, „1 VLAN“ */
export const dutyText = ({ key, count }: DutyCount) =>
  `${count} ${count === 1 ? DUTIES[key].one : DUTIES[key].many}`;

/** Überschrift, auch wo die Mehrzahl klein geschrieben wird */
export const dutyTitle = (key: DutyKey) =>
  DUTIES[key].many.charAt(0).toUpperCase() + DUTIES[key].many.slice(1);
