/* Statistik: Reiter „Überblick“ und „Planung“ (backend: overview.py, overview_planning.py). Jede Zahl bringt den Link zu
   der Liste mit, die sie aufzählt. */

import { getJson } from "../../api";
import type { PickOption } from "../../components/PickFilter";

const BASE = "/api/inventory";

export type Tone = "1" | "2" | "3" | "4" | "5" | "rest" | "warn";

export interface Part {
  label: string;
  count: number;
  tone: Tone;
  link: string;
}

export interface Fact {
  label: string;
  count: number;
  /** „3 von 8“ */
  of: number | null;
  unit: string;
  link: string;
  warn: boolean;
}

export interface Card {
  key: string;
  title: string;
  total: number;
  unit: string;
  parts: Part[];
  facts: Fact[];
}

export interface SiteTable {
  columns: string[];
  rows: { name: string; cells: { count: number; link: string }[] }[];
}

interface Choice {
  id: number;
  name: string;
}

export interface Overview {
  sites: Choice[];
  areas: Choice[];
  own_areas: boolean;
  cards: Card[];
  by_site: SiteTable;
}

export interface FillRow {
  id: number;
  name: string;
  cidr: string;
  free: number;
  plus: number;
  /** Volle Monate, bis keine Adresse mehr frei ist */
  months: number;
}

export interface RoomSpace {
  id: number;
  name: string;
  place: string;
  rack: string;
  gap: number;
  free: number;
  poe: number;
}

export interface OutageRow {
  id: number;
  name: string;
  place: string;
  names: string[];
  count: number;
}

export interface Planning {
  /** null: ohne das Recht dazu */
  nets: { rows: FillRow[]; later: number; early: number } | null;
  rooms: RoomSpace[] | null;
  outages: { has_ups: boolean; ups: OutageRow[]; switches: OutageRow[] } | null;
}

function scopeQuery(site: string, area: string): string {
  const params = new URLSearchParams();
  if (site) {
    params.set("site", site);
  }
  if (area) {
    params.set("bereich", area);
  }
  const query = params.toString();
  return query ? `?${query}` : "";
}

export const fetchOverview = (site: string, area: string) =>
  getJson<Overview>(`${BASE}/overview${scopeQuery(site, area)}`);
export const fetchPlanning = (site: string, area: string) =>
  getJson<Planning>(`${BASE}/planning${scopeQuery(site, area)}`);

export const options = (choices: readonly Choice[]): PickOption[] =>
  choices.map(({ id, name }) => ({ value: String(id), label: name }));

export const numberText = (value: number) => value.toLocaleString("de-DE");

/** „A, B, C + 4 weitere“ */
export function namesText({ names, count }: Pick<OutageRow, "names" | "count">): string {
  return names.join(", ") + (count > names.length ? ` + ${count - names.length} weitere` : "");
}

export const monthsText = (months: number) =>
  months === 0 ? "unter 1 Monat" : months === 1 ? "1 Monat" : `${months} Monaten`;
