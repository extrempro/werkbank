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
}: {
  value: SubnetResponsible | null;
  links?: boolean;
}) {
  if (!value) {
    return <span className="budget-muted">–</span>;
  }
  if (value.department) {
    return <>{value.department.name}</>;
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

/** Zuständige als Text zum Gruppieren */
export const responsibleGroup = (value: SubnetResponsible | null) =>
  value ? (value.department?.name ?? `Stelle ${value.position}`) : "Niemand zuständig";

/** Zuständige als Texte für die Suche */
export const responsibleWords = (value: SubnetResponsible | null) =>
  value ? [value.department?.name ?? "", value.position, value.name] : [];

/** Zuständige Abteilung wählen; ohne Abteilungen in den Stammdaten gibt es nichts zu wählen. */
export function DepartmentField({
  value,
  departments,
  former = null,
  note = null,
  required = false,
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
  /** Bei Rack-Geräten Pflicht, sonst freiwillig */
  required?: boolean;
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
      label={required ? "Zuständige Abteilung" : "Zuständige Abteilung (freiwillig)"}
      required={required}
      error={error}
      none={required ? undefined : "keine Abteilung"}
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
