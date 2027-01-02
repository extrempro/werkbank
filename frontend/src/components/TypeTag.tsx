import type { ReactNode } from "react";
import { paletteClass, type PaletteColor } from "../palette";
import { Icon, type IconName } from "./Icon";

/** Aussehen einer festen Art; die Zuordnung steht einmal im Modul */
export interface TypeLook {
  icon: IconName;
  color: PaletteColor;
}

/** Feste Art als Marke mit Symbol, Farbe und Text (docs/design.md, „Aufbau einer Listenseite“) */
export function TypeTag({ look, children }: { look: TypeLook; children: ReactNode }) {
  return (
    <span className={`record-tag type-tag ${paletteClass(look.color)}`}>
      <Icon name={look.icon} small />
      {children}
    </span>
  );
}
