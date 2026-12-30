import type { Device } from "./api";

const NAME_MAX = 80;
/** „SW-07“ in „SW-“ und „07“; ohne Nummer am Ende oder bei sehr langen null */
const split = (name: string) => /^(|.*\D)(\d{1,9})$/.exec(name);
const escaped = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
/** Name eines Racks als ganzes Wort; `rest` ist, was danach kommen darf */
const word = (rack: string, rest: string) =>
  new RegExp(`(^|[^\\p{L}\\p{N}])${escaped(rack)}${rest}`, "iu");

/**
 * Vorschlag für den Namen eines neuen Geräts: zählt weiter, wie die Geräte desselben Modells
 * heißen, zuerst in diesem Rack; sonst wie die derselben Art darin. Steht der Name eines anderen
 * Racks darin („PF-B1-02“), beginnt die Reihe mit dem Namen dieses Racks. Endet der Name mit dem
 * des Racks („usv-rack-001“), ist das keine Nummer zum Weiterzählen. Ohne Vorbild leer.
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
  const own = sample.place?.rack ?? "";
  const put = (_: string, before: string) => before + rack.name;
  const taken = new Set(devices.map((device) => device.name.toLowerCase()));
  const usable = (name: string) =>
    name.length > NAME_MAX || taken.has(name.toLowerCase()) ? "" : name;
  if (/\p{L}/u.test(own) && word(own, "$").test(sample.name)) {
    return here(sample) ? "" : usable(sample.name.replace(word(own, "$"), put));
  }
  const [, found = "", digits = ""] = split(sample.name) ?? [];
  const stem = own && !here(sample) ? found.replace(word(own, "(?![\\p{L}\\p{N}])"), put) : found;
  // Vom Vorbild aus die nächste freie Nummer; eine neue Reihe beginnt bei 1
  let number = stem === found ? Number(digits) + 1 : 1;
  const named = () => stem + String(number).padStart(digits.length, "0");
  while (taken.has(named().toLowerCase())) {
    number += 1;
  }
  return usable(named());
}
