import { Link } from "../../components/Link";
import { PersonName } from "../../components/PersonName";
import type { PositionRef } from "./api";

/** Zuständige Stelle: wer sie gerade besetzt, darunter die Stelle selbst. */
export function PositionRefView({
  position,
  link = true,
}: {
  position: PositionRef;
  /** In klickbaren Zeilen ohne eigene Links */
  link?: boolean;
}) {
  return (
    <>
      {position.person ? (
        <PersonName oid={position.oid} name={position.person} link={link} />
      ) : (
        "unbesetzt"
      )}
      <span className="fg-sub">
        {link && position.link ? <Link to={position.link}>{position.label}</Link> : position.label}
      </span>
    </>
  );
}
