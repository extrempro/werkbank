import {
  AREA_PARAM,
  areaPicks,
  atSite,
  inArea,
  NO_SITE,
  SITE_PARAM,
} from "../../components/PickFilter";
import type { OwnArea } from "../network/ownArea";
import type { Ref } from "../network/subnetsApi";
import type { PickDef } from "./GroupedList";

type Site = { site_id: number; site: string } | null;

/** Filter „Standort“ und „Bereich“ für Racks, Geräte und Kabel; zur Wahl steht, was vorkommt */
export function placePicks<T>(
  { areas, own_areas: own }: { areas: readonly Ref[]; own_areas: readonly OwnArea[] },
  rows: readonly T[],
  siteOf: (row: T) => Site,
  areaOf: (row: T) => Ref | null,
): PickDef<T>[] {
  const sites = new Map(
    rows.flatMap((row) => {
      const site = siteOf(row);
      return site ? [[String(site.site_id), site.site] as const] : [];
    }),
  );
  const mine = own.filter((area) => area.member);
  return [
    {
      param: SITE_PARAM,
      label: "Standort",
      options: [
        ...[...sites]
          .map(([value, label]) => ({ value, label }))
          .sort((left, right) => left.label.localeCompare(right.label, "de", { numeric: true })),
        ...(rows.some((row) => siteOf(row) === null)
          ? [{ value: NO_SITE, label: "Ohne Standort" }]
          : []),
      ],
      test: (row, value) => atSite(value, siteOf(row)?.site_id),
    },
    {
      param: AREA_PARAM,
      label: "Bereich",
      options: areaPicks(areas, mine.length > 0),
      test: (row, value) => inArea(value, areaOf(row), mine),
    },
  ];
}
