import { Icon } from "../../components/Icon";

/** Farbfeld einer Raumart, wie im Grundriss: Technik schraffiert mit Symbol, Büro schlicht. */
export function RoomKey({ tech }: { tech: boolean }) {
  return (
    <span className={tech ? "room-key room-key-tech" : "room-key"} aria-hidden="true">
      <Icon name={tech ? "rack" : "arbeitsplatz"} small />
    </span>
  );
}
