import type { ReactNode } from "react";
import { Icon, type IconName } from "./Icon";

/** Station auf einem Weg (`ol.addr-way`), z. B. vom Namen bis zum Gerät oder durch eine Policy. Was
 * fehlt oder gesperrt ist, steht gestrichelt da. */
export function WayStop({
  icon,
  label,
  info,
  open = false,
  here = false,
  children,
}: {
  icon: IconName;
  label: string;
  info?: ReactNode;
  /** Nichts eingetragen oder gefunden */
  open?: boolean;
  /** Worum es im Blatt geht */
  here?: boolean;
  children: ReactNode;
}) {
  return (
    <li data-leer={open ? "" : undefined} data-hier={here ? "" : undefined}>
      <span className="kind-tile">
        <Icon name={icon} />
      </span>
      <div>
        <div className="addr-way-label">
          {label}
          {info}
        </div>
        {children}
      </div>
    </li>
  );
}
