import {
  AREA_PARAM,
  areaPicks,
  DEPT_PARAM,
  deptOptions,
  inDept,
  NO_SITE,
  OWN_AREAS,
  SITE_PARAM,
} from "../../components/PickFilter";
import type { OwnArea } from "../network/ownArea";
import type { SubnetResponsible } from "../network/subnetsApi";
import type { Ref } from "../network/subnetsApi";
import type { PickDef } from "./GroupedList";

type Site = { site_id: number; site: string } | null | undefined;

/** Filter „Abteilung“ für Racks und Rack-Geräte */
export const deptPick = <T extends { responsible: SubnetResponsible | null }>(
  departments: readonly Ref[],
): PickDef<T> => ({
  param: DEPT_PARAM,
  label: "Abteilung",
  options: deptOptions(departments),
  test: (row, value) => inDept(value, row.responsible?.department?.id),
});

/** Filter „Standort“ und „Bereich“ für Racks, Geräte und Kabel; zur Wahl steht, was vorkommt. Ein Kabel hat
 *  zwei Enden und zählt an beiden Standorten und in beiden Bereichen */
export function placePicks<T>(
  { areas, own_areas: own }: { areas: readonly Ref[]; own_areas: readonly OwnArea[] },
  rows: readonly T[],
  sitesOf: (row: T) => readonly Site[],
  areasOf: (row: T) => readonly (number | undefined)[],
): PickDef<T>[] {
  const placed = (row: T) => sitesOf(row).filter((site) => site != null);
  const sites = new Map(
    rows.flatMap((row) => placed(row).map((site) => [String(site.site_id), site.site] as const)),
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
        ...(rows.some((row) => placed(row).length === 0)
          ? [{ value: NO_SITE, label: "Ohne Standort" }]
          : []),
      ],
      test: (row, value) =>
        value === NO_SITE
          ? placed(row).length === 0
          : placed(row).some((site) => String(site.site_id) === value),
    },
    {
      param: AREA_PARAM,
      label: "Bereich",
      options: areaPicks(areas, mine.length > 0),
      test: (row, value) =>
        areasOf(row).some((id) =>
          value === OWN_AREAS ? mine.some((area) => area.id === id) : String(id) === value,
        ),
    },
  ];
}
