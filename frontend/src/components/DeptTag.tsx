import { paletteClass } from "../palette";

/** Was die Marke einer Abteilung zeigt; Farbe und Kürzel stehen in den Stammdaten */
export interface DeptMark {
  name: string;
  /** Schlüssel aus palette.ts */
  color?: string;
  /** Kürzel, ein bis drei Zeichen */
  short?: string;
}

/**
 * Eine Abteilung: eckiger Avatar mit Kürzel in ihrer Farbe und der Name, überall gleich
 * (docs/design.md, „Abteilungen anzeigen“). Der Name steht immer dabei, die Farbe ist nur Zusatz.
 */
export function DeptTag({
  department,
  none = "niemand",
  small = false,
}: {
  department: DeptMark | null | undefined;
  /** Text, wo keine Abteilung eingetragen ist */
  none?: string;
  /** Neben anderem in einer Zeile */
  small?: boolean;
}) {
  const size = small ? " is-small" : "";
  if (!department) {
    return <span className={`dept-tag is-none${size}`}>{none}</span>;
  }
  const { name, color, short = name.slice(0, 2).toUpperCase() } = department;
  // „IT“ mit Kürzel IT stünde sonst zweimal da
  const same = short === name.toUpperCase();
  return (
    <span className={`dept-tag ${paletteClass(color)}${same ? " is-short" : ""}${size}`}>
      <span className="dept-avatar" aria-hidden={same ? undefined : true}>
        {same ? name : short}
      </span>
      {!same && <span>{name}</span>}
    </span>
  );
}
