import { PersonName } from "../../components/PersonName";
import type { CellEntry } from "./people";

/** Name eines Zuständigen in Liste und Ticket; eine unbesetzte Stelle ohne Avatar. */
export function EntryName({ entry, link = true }: { entry: CellEntry; link?: boolean }) {
  if (entry.vacant) {
    return <span className="budget-muted zk-vacant">{entry.label}</span>;
  }
  return (
    <PersonName
      oid={entry.oid}
      name={entry.name}
      label={entry.label}
      external={entry.external}
      link={link}
    />
  );
}
