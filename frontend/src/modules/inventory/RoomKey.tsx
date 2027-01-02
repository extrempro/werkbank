import { Icon, type IconName } from "../../components/Icon";

export type RoomPart = "technik" | "buero" | "flur";

const ICONS: Record<RoomPart, IconName> = {
  technik: "rack",
  buero: "arbeitsplatz",
  flur: "breite",
};

/** Farbfeld einer Raumart, wie im Grundriss: Technik schraffiert, Flur gestrichelt, Büro schlicht. */
export function RoomKey({ part }: { part: RoomPart }) {
  return (
    <span className={`room-key room-key-${part}`} aria-hidden="true">
      <Icon name={ICONS[part]} small />
    </span>
  );
}
