import { DropButton } from "../../components/DropButton";
import { CheckChips } from "../../components/Field";
import type { RacksData, TechRoom } from "./api";
import { MOST_ROOMS, useRoomList } from "./cableRooms";
import { racks, roomLabel } from "./parts";

/** Technikräume mit Racks, je Standort */
function sitesOf({ rooms, racks: all }: RacksData, own: number) {
  const sites = new Map<string, { value: number; label: string }[]>();
  for (const room of rooms) {
    const count = all.filter((rack) => rack.room.id === room.id).length;
    if (room.id !== own && count > 0) {
      const label = `${roomLabel(room)}, ${room.floor} (${racks(count)})`;
      sites.set(room.site, [...(sites.get(room.site) ?? []), { value: room.id, label }]);
    }
  }
  return [...sites];
}

/** „Räume auswählen“: weitere ganze Räume neben dem eigenen zeigen */
export function RoomChoice(props: {
  own: TechRoom;
  value: readonly number[];
  onChange: (rooms: number[]) => void;
}) {
  const count = props.value.length > 0 ? ` (${props.value.length + 1})` : "";
  return (
    <DropButton label={`Räume${count}`} name={`Räume auswählen${count}`} className="cable-rooms">
      {(close) => <RoomList {...props} onClose={close} />}
    </DropButton>
  );
}

/** Inhalt der Fläche; die Räume werden erst beim Öffnen geladen */
function RoomList({
  own,
  value,
  onChange,
  onClose,
}: {
  own: TechRoom;
  value: readonly number[];
  onChange: (rooms: number[]) => void;
  onClose: () => void;
}) {
  const { lists, failed } = useRoomList(true);
  const sites = lists ? sitesOf(lists, own.id) : [];
  // Der eigene Raum zählt mit
  const change = (rooms: number[]) => onChange(rooms.slice(0, MOST_ROOMS - 1));
  return (
    <>
      <p>
        Gewählte Räume stehen ganz neben {roomLabel(own)}, höchstens {MOST_ROOMS} auf einmal.
      </p>
      {!lists && (
        <p role={failed ? "alert" : "status"}>
          {failed ? "Die Räume konnten nicht geladen werden." : "Wird geladen …"}
        </p>
      )}
      {lists && sites.length === 0 && <p>Es gibt keinen weiteren Raum mit Racks.</p>}
      {sites.map(([site, options]) => {
        const ids = options.map((option) => option.value);
        const others = value.filter((entry) => !ids.includes(entry));
        const all = ids.every((entry) => value.includes(entry));
        return (
          <div key={site}>
            <CheckChips
              legend={site}
              value={value.filter((entry) => ids.includes(entry))}
              options={options}
              onChange={(chosen) => change([...others, ...chosen])}
            />
            {options.length > 1 && (
              <button
                type="button"
                className="button button-ghost button-dense"
                onClick={() => change(all ? others : [...others, ...ids])}
              >
                {all ? "Alle abwählen" : `Alle Räume in ${site}`}
              </button>
            )}
          </div>
        );
      })}
      <div className="actions">
        <button type="button" className="button button-secondary" onClick={onClose}>
          Fertig
        </button>
      </div>
    </>
  );
}
