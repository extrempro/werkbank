import { PHONE_QUERY, useMediaQuery } from "../../components/FilterBar";
import type { Photo, Port, PortGroup, Side } from "./api";
import { SIDE_NAMES } from "./ModelPhotos";
import { carries } from "./portVlans";

type Hole = [number, number, number, number];
interface Spot {
  port: Port;
  kind: string;
  hole: Hole;
}

/** Gruppen, die auf dem Foto fehlen. Leer auch, wenn dort gar nichts eingezeichnet ist: Dann ist
 * das Foto nur ein Bild. */
export const missingOf = ({ layout, unused }: Photo, groups: readonly PortGroup[]) =>
  layout.length > 0 || unused
    ? groups.filter(
        (group) =>
          !layout.some(({ prefix }) => prefix.toLowerCase() === group.prefix.toLowerCase()),
      )
    : [];

/** Welcher Anschluss des Geräts wo auf dem Foto sitzt; der Server liefert nur passende Gruppen */
function spotsOf(photo: Photo, groups: readonly PortGroup[]): Spot[] {
  return photo.layout.flatMap(({ prefix, holes }) => {
    const group = groups.find((entry) => entry.prefix.toLowerCase() === prefix.toLowerCase());
    return (group?.ports ?? []).flatMap((port) => {
      const hole = holes[port.number - 1];
      return hole ? [{ port, kind: group!.kind_text, hole }] : [];
    });
  });
}

/**
 * Foto einer Seite. Anschlüsse darauf lassen sich mit der Maus oder am Tablet anklicken. Für
 * Tastatur und Vorleseprogramm gibt es dieselben Anschlüsse darunter als Kacheln; am Handy sind
 * sie auf dem Foto zu klein und fehlen dort.
 */
export function PhotoPanel({
  photo,
  side,
  device,
  groups,
  selected,
  highlight,
  picks,
  pointed,
  onPoint,
  onPort,
}: {
  photo: Photo;
  side: Side;
  /** Name des Geräts, für den Bildtext */
  device: string;
  groups: readonly PortGroup[];
  /** Anschluss, dessen Blase gerade offen ist */
  selected: number | null;
  /** VLAN, dessen Anschlüsse hervorgehoben sind */
  highlight: number | null;
  /** Gewählte Anschlüsse, solange mehrere gewählt werden; Strom hat keine VLANs */
  picks: ReadonlySet<number> | null;
  /** Anschluss, auf den die Maus oder der Fokus zeigt, hier oder an den Kacheln */
  pointed: number | null;
  onPoint: (port: number | null) => void;
  onPort: (port: Port) => void;
}) {
  const phone = useMediaQuery(PHONE_QUERY);
  const spots = phone ? [] : spotsOf(photo, groups);
  const powered = new Set(
    groups
      .filter((group) => group.kind === "strom")
      .flatMap((group) => group.ports.map(({ id }) => id)),
  );
  return (
    <div className="device-photo-stage">
      <img
        className="device-photo"
        src={photo.url}
        width={photo.width}
        height={photo.height}
        alt={`Foto des Modells von ${device}, ${SIDE_NAMES[side]}`}
      />
      {spots.map(({ port, kind, hole: [x, y, w, h] }) => {
        const off = picks !== null && powered.has(port.id);
        return (
          <span
            key={port.id}
            className="photo-spot"
            aria-hidden="true"
            data-port-bild={port.id}
            data-aus={off || undefined}
            data-gewaehlt={(picks ? picks.has(port.id) : port.id === selected) || undefined}
            data-gezeigt={port.id === pointed || undefined}
            data-vlan={
              (highlight !== null && !powered.has(port.id) && carries(port, highlight)) || undefined
            }
            title={`${kind} ${port.name}, ${port.connected ? `verbunden mit ${port.connected}` : "frei"}`}
            style={{
              left: `${x * 100}%`,
              top: `${y * 100}%`,
              width: `${w * 100}%`,
              height: `${h * 100}%`,
            }}
            onMouseEnter={() => onPoint(port.id)}
            onMouseLeave={() => onPoint(null)}
            // Sonst springt der Fokus zur Seite dahinter, und das schließt die offene Blase
            onMouseDown={(event) => event.preventDefault()}
            onClick={off ? undefined : () => onPort(port)}
          />
        );
      })}
    </div>
  );
}
