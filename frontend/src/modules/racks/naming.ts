import type { Device } from "./api";

const NAME_MAX = 80;
/** „SW-07“ in „SW-“ und „07“; ohne Nummer am Ende null */
const split = (name: string) => /^(.*?)(\d{1,6})$/.exec(name);
const escaped = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * Vorschlag für den Namen eines neuen Geräts: zählt weiter, wie die Geräte desselben Modells
 * heißen, zuerst in diesem Rack; sonst wie die derselben Art darin. Steht der Name eines anderen
 * Racks darin („PF-B1-02“), beginnt die Reihe mit dem Namen dieses Racks. Ohne Vorbild leer.
 */
export function nextName(
  model: { name: string; kind: string },
  devices: readonly Device[],
  rack: { id: number; name: string },
): string {
  const numbered = devices.filter((device) => split(device.name));
  const same = numbered.filter((device) => device.model === model.name);
  const here = (device: Device) => device.place?.rack_id === rack.id;
  const groups = [
    same.filter(here),
    same,
    numbered.filter((device) => here(device) && device.kind === model.kind),
  ];
  // Das zuletzt angelegte zeigt am ehesten, wie gerade benannt wird
  const sample = groups
    .find((group) => group.length > 0)
    ?.reduce((last, device) => (device.id > last.id ? device : last));
  if (!sample) {
    return "";
  }
  const [, found = "", digits = ""] = split(sample.name) ?? [];
  const other = sample.place && !here(sample) ? sample.place.rack : "";
  const stem = other
    ? found.replace(
        new RegExp(`(^|[^\\p{L}\\p{N}])${escaped(other)}(?![\\p{L}\\p{N}])`, "u"),
        (_, before: string) => before + rack.name,
      )
    : found;
  const used = devices
    .map((device) => split(device.name))
    .filter((parts) => parts?.[1]?.toLowerCase() === stem.toLowerCase())
    .map((parts) => Number(parts?.[2]));
  const name = stem + String(Math.max(0, ...used) + 1).padStart(digits.length, "0");
  return name.length > NAME_MAX ? "" : name;
}
