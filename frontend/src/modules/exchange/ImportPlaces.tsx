import { ListChoice } from "../../components/ListChoice";
import type { ImportPlace, ImportResult } from "./api";

/** Orte aus NetBox: Je Standort und Lokation wählt die Person den Technikraum dazu. */
export function ImportPlaces({
  places,
  rooms,
  onChange,
}: {
  places: readonly ImportPlace[];
  rooms: ImportResult["rooms"];
  /** 0: bewusst keiner */
  onChange: (key: string, room: number) => void;
}) {
  const open = places.filter((place) => place.room_id === null).length;
  const options = rooms.map((room) => ({ id: room.id, label: room.name }));
  return (
    <section aria-labelledby="exchange-places" className="exchange-places">
      <h3 id="exchange-places">Orte aus NetBox</h3>
      <p className="small">
        Sag der Werkbank je Ort, welcher Technikraum es ist. Racks ohne Raum und die Geräte darin
        kommen nicht mit.
        {open > 0 && ` ${open} ${open === 1 ? "Ort hat" : "Orte haben"} noch keinen Raum.`}
      </p>
      {rooms.length === 0 ? (
        <p className="hint-box hint-warn small">
          Es gibt noch keinen Technikraum. Kennzeichne die Räume zuerst unter „Standorte“ als
          Serverraum oder Etagenverteiler.
        </p>
      ) : (
        <div className="form-grid">
          {places.map((place) => (
            <ListChoice
              key={place.key}
              label={place.key || "Ohne Ort"}
              hint={`${place.racks} ${place.racks === 1 ? "Rack" : "Racks"}`}
              options={options}
              value={place.room_id === null ? "" : String(place.room_id)}
              onChange={(value) => onChange(place.key, Number(value))}
              none="Keiner"
              unit="Räume"
            />
          ))}
        </div>
      )}
    </section>
  );
}
