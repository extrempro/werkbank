import { ListChoice } from "../../components/ListChoice";
import { problemFor, type Problem } from "../../components/Field";
import { areaOptions, departmentNote, proposedArea, withDepartment, type OwnArea } from "./ownArea";
import { DepartmentField } from "./Responsible";
import type { DepartmentRef, Placement, Ref, SubnetResponsible } from "./subnetsApi";

/** Netz, übergeordnetes Netz oder VLAN, soweit es um die Zuordnung geht */
interface Placed {
  area: Ref | null;
  site: Ref | null;
  responsible: SubnetResponsible | null;
}

/** Was in der Maske steht, je nachdem, worum es geht */
const TEXTS = {
  netz: {
    area: "Bestimmt, wer das Netz pflegen darf. Lesen dürfen es alle mit dem Recht „Netz“.",
    site: "Aus dem IT-Bestand.",
    none: "ohne Standort",
  },
  vlan: {
    area: "Bestimmt, wer das VLAN pflegen darf. Lesen dürfen es alle mit dem Recht „Netz“.",
    site: "Ohne Standort gilt das VLAN überall. Seine Nummer darf es dann nirgends sonst geben.",
    none: "überall",
  },
  uebergeordnet: {
    area: "Bestimmt, wer dieses übergeordnete Netz pflegen darf. Für die Netze darin zählt weiter ihr eigener Bereich.",
    site: "Aus dem IT-Bestand.",
    none: "ohne Standort",
  },
} as const;
/** Beide Masken können zugleich offen sein, darum hat jede eigene Kennungen */
type PlaceKind = keyof typeof TEXTS;

export interface PlaceOptions {
  ownAreas: OwnArea[];
  /** Netz ohne Bereich erlaubt: nur, solange es keinen Bereich gibt */
  withoutArea: boolean;
  sites: Ref[];
  departments: Ref[];
}

export interface PlaceState {
  area: string;
  site: string;
  department: string;
  /** Bisher Zuständige (ältere Einträge: eine Stelle) */
  former: SubnetResponsible | null;
  /** Von Hand gewählt oder schon am Eintrag: Der Bereich ändert die Abteilung nicht mehr */
  ownDepartment?: boolean;
}

/** Zur Wahl für die Vorauswahl der Abteilung */
const choicesOf = ({ ownAreas, departments }: PlaceOptions) => ({ areas: ownAreas, departments });

/** Anderer Bereich: Die Abteilung geht mit, solange sie niemand wählt */
export const placeIn = (place: PlaceState, area: string, options: PlaceOptions): PlaceState =>
  withDepartment({ ...place, area }, choicesOf(options));

/** VLANs und übergeordnete Netze tragen nur eine Abteilung, keine Stelle wie manche älteren Netze. */
export const onlyDepartment = (department: DepartmentRef | null): SubnetResponsible | null =>
  department && { department, position: "", name: "", oid: null, link: null };

/** Fehlt einem älteren Eintrag die Abteilung, ist die des Bereichs gewählt. */
export function placeOf(entry: Placed | null, options: PlaceOptions): PlaceState {
  return withDepartment(
    {
      area: entry ? String(entry.area?.id ?? "") : proposedArea(options.ownAreas),
      site: entry?.site ? String(entry.site.id) : "",
      department: String(entry?.responsible?.department?.id ?? ""),
      former: entry?.responsible ?? null,
      ownDepartment: !!entry?.responsible?.department,
    },
    choicesOf(options),
  );
}

export function placementOf(place: PlaceState): Placement {
  return {
    area_id: place.area ? Number(place.area) : null,
    site_id: place.site ? Number(place.site) : null,
    department_id: place.department ? Number(place.department) : null,
  };
}

/** Fehlen der Bereich oder die Abteilung, obwohl sie nötig sind? */
export function placeProblems(
  place: PlaceState,
  options: PlaceOptions,
  kind: PlaceKind = "netz",
): Problem[] {
  const found: Problem[] = [];
  if (!place.area && !options.withoutArea) {
    found.push({ id: `${kind}-bereich`, label: "Bereich", text: "Wähl einen deiner Bereiche." });
  }
  if (!place.department && options.departments.length > 0) {
    found.push({
      id: `${kind}-abteilung`,
      label: "Zuständige Abteilung",
      text: "Wähl eine Abteilung.",
    });
  }
  return found;
}

/** Bereich, Standort und Zuständige; bei einer Liste gelten sie für alle Zeilen. */
export function PlaceFields({
  place,
  options,
  problems,
  onChange,
  kind = "netz",
}: {
  place: PlaceState;
  options: PlaceOptions;
  problems: Problem[];
  onChange: (place: PlaceState) => void;
  kind?: PlaceKind;
}) {
  const texts = TEXTS[kind];
  return (
    <>
      {options.ownAreas.length > 0 && (
        <ListChoice
          id={`${kind}-bereich`}
          label="Bereich"
          required
          error={problemFor(problems, `${kind}-bereich`)}
          hint={texts.area}
          unit="Bereiche"
          placeholder="Name des Bereichs …"
          options={areaOptions(options.ownAreas)}
          value={place.area}
          onChange={(area) => onChange(placeIn(place, area, options))}
        />
      )}
      {options.sites.length > 0 && (
        <ListChoice
          label="Standort (freiwillig)"
          hint={texts.site}
          none={texts.none}
          unit="Standorte"
          placeholder="Name des Standorts …"
          options={options.sites.map((site) => ({ id: site.id, label: site.name }))}
          value={place.site}
          onChange={(site) => onChange({ ...place, site })}
        />
      )}
      <DepartmentField
        value={place.department}
        departments={options.departments}
        former={place.former}
        note={departmentNote(place, choicesOf(options))}
        id={`${kind}-abteilung`}
        error={problemFor(problems, `${kind}-abteilung`)}
        onChange={(department) => onChange({ ...place, department, ownDepartment: true })}
      />
    </>
  );
}
