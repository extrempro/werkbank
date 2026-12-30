import type { Ref } from "./subnetsApi";

/* Vorauswahl von Bereich und zuständiger Abteilung für neue Einträge. Eine Hilfe beim Ausfüllen:
   Der Server ergänzt nichts, und vorhandene Einträge ändern sich nie mit. */

/** Bereich, in den ich neue Einträge legen darf */
export interface OwnArea extends Ref {
  /** Für mich freigegeben (selbst oder über ein Profil), nicht nur über „Verwalten“ wählbar */
  member: boolean;
  /** Am Bereich hinterlegte Abteilung */
  department_id: number | null;
}

interface Choices {
  areas: readonly OwnArea[];
  departments: readonly Ref[];
}

/** Was in der Maske steht, soweit es um die Vorauswahl geht (Kennungen als Text) */
export interface Chosen {
  area: string;
  department: string;
  /** Von Hand gewählt oder schon am Eintrag: Der Bereich ändert die Abteilung nicht mehr */
  ownDepartment?: boolean;
}

/** Der einzige Bereich, in dem ich Mitglied bin, sonst der einzige überhaupt; bei mehreren keiner */
export function proposedArea(areas: readonly OwnArea[]): string {
  const mine = areas.filter((area) => area.member);
  const [only, ...others] = mine.length > 0 ? mine : areas;
  return only && others.length === 0 ? String(only.id) : "";
}

/** Abteilung des Bereichs, soweit sie zur Wahl steht */
function departmentOf(area: string, { areas, departments }: Choices): string {
  const id = areas.find((entry) => String(entry.id) === area)?.department_id;
  return departments.some((entry) => entry.id === id) ? String(id) : "";
}

/** Die Abteilung folgt dem Bereich, bis jemand sie selbst wählt. */
export function withDepartment<T extends Chosen>(chosen: T, choices: Choices): T {
  return chosen.ownDepartment
    ? chosen
    : { ...chosen, department: departmentOf(chosen.area, choices) };
}

/** Woher die gewählte Abteilung kommt; null, wenn sie nicht vom Bereich ist */
export function departmentNote(chosen: Chosen, choices: Choices): string | null {
  const area = choices.areas.find((entry) => String(entry.id) === chosen.area);
  return area &&
    !chosen.ownDepartment &&
    chosen.department !== "" &&
    chosen.department === departmentOf(chosen.area, choices)
    ? `Vorausgewählt, weil sie am Bereich „${area.name}“ hinterlegt ist. Du kannst sie ändern.`
    : null;
}

/** Eigene Bereiche zuerst und gekennzeichnet, wenn auch andere zur Wahl stehen */
export function areaOptions(areas: readonly OwnArea[]) {
  const mine = areas.filter((area) => area.member);
  const others = areas.filter((area) => !area.member);
  return [...mine, ...others].map((area) => ({
    id: area.id,
    label: area.name,
    detail: area.member && others.length > 0 ? "Du bist Mitglied" : undefined,
  }));
}

/** Bereich und Abteilung für den nächsten Eintrag behalten: Wer mehrere anlegt, wählt nur einmal */
export const keptOf = ({ area, department, ownDepartment }: Chosen): Chosen => ({
  area,
  department,
  ownDepartment,
});
