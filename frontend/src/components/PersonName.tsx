import { Avatar } from "./Avatar";
import { Icon } from "./Icon";
import { Link } from "./Link";

/** Pfad der Profilseite einer Person. */
export const PERSON_PATH = "/personen";

export function personPath(oid: string): string {
  return `${PERSON_PATH}/${encodeURIComponent(oid)}`;
}

/**
 * Name einer Person mit Avatar davor (design.md „Personen anzeigen“). Mit Objekt-ID führt der
 * Name zur Profilseite. Ohne Objekt-ID (ältere Einträge) stehen nur die Initialen ohne Link;
 * Personen außerhalb der Werkbank (`external`, z. B. Melder) bekommen ein neutrales Symbol.
 */
export function PersonName({
  oid,
  name,
  label,
  avatarUrl,
  link = true,
  external = false,
  size = "tiny",
  className,
}: {
  oid?: string | null;
  name: string;
  /** Angezeigter Text, falls er vom Namen abweicht (z. B. „Ina Beispiel (IT)“) */
  label?: string;
  avatarUrl?: string | null;
  /** false, wenn die ganze Zeile schon ein Link ist */
  link?: boolean;
  /** Person außerhalb der Werkbank (Melder, Mailadresse): neutrales Symbol */
  external?: boolean;
  size?: "tiny" | "small";
  className?: string;
}) {
  const classes = className ? `person-name ${className}` : "person-name";
  if (!oid && !external) {
    return (
      <span className={classes}>
        <Avatar name={name} size={size} />
        <span className="person-name-text">{label ?? name}</span>
      </span>
    );
  }
  if (!oid) {
    return (
      <span className={classes}>
        <span
          className={size === "tiny" ? "avatar avatar-tiny avatar-extern" : "avatar avatar-extern"}
          aria-hidden="true"
        >
          <Icon name="benutzer" />
        </span>
        <span className="person-name-text">{label ?? name}</span>
      </span>
    );
  }
  const content = (
    <>
      <Avatar name={name} oid={oid} url={avatarUrl} size={size} />
      <span className="person-name-text">{label ?? name}</span>
    </>
  );
  return link ? (
    <Link to={personPath(oid)} className={`${classes} person-link`}>
      {content}
    </Link>
  ) : (
    <span className={classes}>{content}</span>
  );
}
