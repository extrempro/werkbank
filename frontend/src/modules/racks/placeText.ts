import type { Device } from "./api";
import { edgeText, heText } from "./layout";
import { standingText } from "./parts";

/** „Rack A1, HE 5 hinten“ oder seitlich, dann mit Blickrichtung */
export function placeText(place: NonNullable<Device["place"]>): string {
  if (place.unit === null) {
    return `Rack ${place.rack}, ${edgeText(place)}`;
  }
  return `Rack ${place.rack}, HE ${heText(place.unit)}${place.side === "hinten" ? " hinten" : ""}`;
}

/** Platz in Worten: „Rack A1, HE 5“, „Raum 2.14, ohne Rack“ oder „nicht eingebaut“ */
export const whereText = ({ place, standing }: Pick<Device, "place" | "standing">): string =>
  place ? placeText(place) : standing ? standingText(standing) : "nicht eingebaut";

/** „Switch · Modell X · passiv“; heißt das Modell schon „Switch, 24 Ports“, steht die Art nur einmal da */
export const kindLine = ({
  kind_text: kind,
  model,
  active,
}: Pick<Device, "kind_text" | "model" | "active">): string =>
  [!model?.startsWith(kind) && kind, model, !active && "passiv"].filter(Boolean).join(" · ");
