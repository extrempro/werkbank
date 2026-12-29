import type { Ref } from "../network/subnetsApi";
import { proposedArea, withDepartment, type OwnArea } from "../network/ownArea";
import type { ImportDefaults } from "./api";

/* Bereich und Abteilung für alles Neue eines Imports, im Reiter und im Fenster „Aus NetBox holen“ */

interface Choices {
  areas: readonly OwnArea[];
  departments: readonly Ref[];
}

/** Bereich gewählt: seine Abteilung, ohne eine die einzige überhaupt (hier ist sie Pflicht) */
export function inArea(defaults: ImportDefaults, area: string, choices: Choices): ImportDefaults {
  const next = withDepartment({ ...defaults, area }, choices);
  const [only, ...others] = choices.departments;
  return next.department === "" && only && others.length === 0
    ? { ...next, department: String(only.id) }
    : next;
}

export const startDefaults = (choices: Choices): ImportDefaults =>
  inArea({ area: "", department: "" }, proposedArea(choices.areas), choices);
