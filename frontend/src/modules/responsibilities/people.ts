import type { ResponsiblePerson, TeamOwner } from "./api";

/** Gemeinsame Aufbereitung der Zuständigen für Liste und Ticket. */

export function personText(person: ResponsiblePerson): string {
  if (person.kind === "stelle") {
    return person.vacant
      ? `Stelle ${person.position_label ?? ""} (unbesetzt)`
      : `${person.name} · Stelle ${person.position_label ?? ""}`;
  }
  return person.kind === "extern" && person.partner_name
    ? `${person.name} · ${person.partner_name}`
    : person.name;
}

export interface CellEntry {
  key: string;
  oid: string | null;
  name: string;
  label: string;
  external: boolean;
  role: string;
  /** Besitzer aus Entra (andere Farbe), deaktiviertes Konto */
  owner: boolean;
  disabled: boolean;
  /** Stelle ohne Person */
  vacant: boolean;
}

export function cellEntries(people: ResponsiblePerson[], owners: TeamOwner[]): CellEntry[] {
  return [
    ...owners.map((owner) => ({
      key: `besitzer-${owner.oid}`,
      oid: owner.oid,
      name: owner.name,
      label: owner.name,
      external: false,
      role: "Besitzer · Entra",
      owner: true,
      disabled: !owner.enabled,
      vacant: false,
    })),
    ...people.map((person) => ({
      key: `person-${person.id}`,
      oid: person.oid,
      name: person.name || personText(person),
      label: personText(person),
      external: person.kind === "extern",
      role: person.role,
      owner: false,
      disabled: false,
      vacant: person.vacant ?? false,
    })),
  ];
}
