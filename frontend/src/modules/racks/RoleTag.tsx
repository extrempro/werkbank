import { paletteClass } from "../../palette";

/** Rolle eines Rack-Geräts als farbige Marke; der Name trägt die Aussage, die Farbe ist Zusatz. */
export function RoleTag({ role }: { role: { name: string; color: string } }) {
  return (
    <span className={`role-tag ${paletteClass(role.color)}`}>
      <span className="bereich-punkt" aria-hidden="true" />
      {role.name}
    </span>
  );
}
