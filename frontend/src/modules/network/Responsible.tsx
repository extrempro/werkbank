import { DeptTag } from "../../components/DeptTag";
import type { Problem } from "../../components/Field";
import { Link } from "../../components/Link";
import { ListChoice } from "../../components/ListChoice";
import { PersonName } from "../../components/PersonName";
import type { Ref, SubnetResponsible } from "./subnetsApi";

/**
 * Zuständige Abteilung von Netz, Rack oder Gerät. Bei älteren Einträgen steht dort noch eine
 * Stelle mit ihrer Person, bis jemand eine Abteilung wählt; `links` nur außerhalb von Listen.
 */
export function Responsible({
  value,
  links = false,
  none,
  small,
}: {
  value: SubnetResponsible | null;
  links?: boolean;
  none?: string;
  small?: boolean;
}) {
  if (!value || value.department) {
    return <DeptTag department={value?.department} none={none} small={small} />;
  }
  return (
    <>
      {value.name ? (
        <PersonName name={value.name} oid={value.oid} link={links} />
      ) : (
        <span className="budget-muted">unbesetzt</span>
      )}
      <div className="cell-sub">
        Stelle{" "}
        {links && value.link ? <Link to={value.link}>{value.position}</Link> : value.position}
      </div>
    </>
  );
}

const NOBODY = "Niemand zuständig";

/** Zuständige als Text zum Gruppieren */
export const responsibleGroup = (value: SubnetResponsible | null) =>
  value ? (value.department?.name ?? `Stelle ${value.position}`) : NOBODY;

/** Kopf der Gruppe dazu: die Abteilung als Marke, eine ältere Stelle als Text */
export const responsibleHead = (value: SubnetResponsible | null) =>
  value && !value.department ? (
    responsibleGroup(value)
  ) : (
    <DeptTag department={value?.department} none={NOBODY} />
  );

/** Für den Filter „Ohne Abteilung“; eine ältere Stelle zählt nicht als Abteilung */
export const lacksDepartment = (value: SubnetResponsible | null) => !value?.department;

/** Zuständige als Texte für die Suche */
export const responsibleWords = (value: SubnetResponsible | null) =>
  value ? [value.department?.name ?? "", value.position, value.name] : [];

/** Gibt es nur eine Abteilung, ist sie bei neuen Einträgen ohne Bereich schon gewählt. */
export const firstDepartment = (
  current: Ref | null | undefined,
  departments: readonly Ref[],
): string => {
  const [only, ...others] = departments;
  return String(current?.id ?? (only && others.length === 0 ? only.id : ""));
};

/** Fehlt die Abteilung, obwohl es welche gibt? */
export const departmentProblems = (
  value: string,
  departments: readonly Ref[],
  id: string,
): Problem[] =>
  value === "" && departments.length > 0
    ? [{ id, label: "Zuständige Abteilung", text: "Wähl eine Abteilung." }]
    : [];

/** Zuständige Abteilung wählen (Pflicht); ohne Abteilungen in den Stammdaten gibt es nichts zu wählen. */
export function DepartmentField({
  value,
  departments,
  former = null,
  note = null,
  id,
  error = null,
  onChange,
}: {
  value: string;
  departments: readonly Ref[];
  /** Bisher Zuständige des Eintrags */
  former?: SubnetResponsible | null;
  /** Woher die Vorauswahl kommt */
  note?: string | null;
  id?: string;
  error?: string | null;
  onChange: (value: string) => void;
}) {
  if (departments.length === 0) {
    return null;
  }
  const position = former && !former.department ? former.position : "";
  return (
    <ListChoice
      id={id}
      label="Zuständige Abteilung"
      required
      error={error}
      hint={
        position
          ? `Bisher ist die Stelle ${position} eingetragen. Eine Abteilung löst sie ab.`
          : (note ?? "Nur eine Angabe: Rechte entstehen daraus nicht.")
      }
      unit="Abteilungen"
      placeholder="Name der Abteilung …"
      options={departments.map((entry) => ({ id: entry.id, label: entry.name }))}
      value={value}
      onChange={onChange}
    />
  );
}
