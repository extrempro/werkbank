import type { FiberPlug, Flow, Plug, PowerPlug } from "./api";

/** In C13 und C19 steckt ein Verbraucher, in C14 und C20 die Zuleitung. LWL hat keine Richtung. */
export const FLOW_OF: Partial<Record<Plug, Flow>> & Record<PowerPlug | "", Flow> = {
  "": "",
  C13: "ausgang",
  C19: "ausgang",
  C14: "eingang",
  C20: "eingang",
  Schuko: "ausgang",
};

/** Was sich auf dem Foto einzeichnen lässt und woran man es erkennt */
export interface PortForm {
  /** „kupfer“, „strom:C13“ (kindKey in photo/layout.ts) */
  key: string;
  kind: string;
  plug: Plug;
  name: string;
  /** Kurzform vom Gerät oder Datenblatt; bei LWL das Merkmal, an dem man es erkennt */
  short: string;
  text: string;
  group: "netz" | "schacht" | "buchse" | "ein" | "aus";
  /** übliche Größe der Öffnung in Millimetern */
  size: readonly [number, number];
}
const fiber = (
  plug: FiberPlug,
  short: string,
  text: string,
  size: [number, number],
  group: "schacht" | "buchse" = "buchse",
) => ({ key: `lwl:${plug}`, kind: "lwl", plug, name: plug, short, text, group, size });
const power = (plug: PowerPlug, name: string, text: string, size: [number, number]) => ({
  key: `strom:${plug}`,
  kind: "strom",
  plug,
  name,
  short: plug,
  text,
  group: FLOW_OF[plug] === "eingang" ? ("ein" as const) : ("aus" as const),
  size,
});
export const PORT_FORMS: readonly PortForm[] = [
  {
    key: "kupfer",
    kind: "kupfer",
    plug: "",
    name: "Kupfer",
    short: "RJ45",
    text: "Die normale Netzwerkbuchse.",
    group: "netz",
    size: [15, 13],
  },
  {
    key: "lwl",
    kind: "lwl",
    plug: "",
    name: "LWL",
    short: "Form offen",
    text: "Glasfaser, Form nicht angegeben. Die Werkbank rät sie nicht, du kannst sie selbst wählen.",
    group: "netz",
    size: [14.5, 10],
  },
  {
    key: "stacking",
    kind: "stacking",
    plug: "",
    name: "Stacking",
    short: "Stack-Kabel",
    text: "Verbindet Switches zu einem Stack.",
    group: "netz",
    size: [24, 11],
  },
  fiber(
    "SFP",
    "auch SFP+, SFP28",
    "Schmaler, flacher Schacht, in den ein Modul kommt. Üblich an Switches bis 25 Gbit/s.",
    [14.5, 10],
    "schacht",
  ),
  fiber(
    "QSFP",
    "breiter, ab 40 Gbit/s",
    "Wie SFP, aber deutlich breiter. Für schnelle Verbindungen ab 40 Gbit/s, auch QSFP+ und QSFP28.",
    [19.5, 10],
    "schacht",
  ),
  fiber(
    "LC",
    "klein, zwei nebeneinander",
    "Zwei kleine viereckige Öffnungen dicht nebeneinander. Die häufigste Buchse am Patchfeld.",
    [13, 9.5],
  ),
  fiber(
    "SC",
    "größer, eckig",
    "Zwei viereckige Öffnungen, etwa doppelt so groß wie bei LC. Der Stecker rastet beim Schieben ein.",
    [26, 9.5],
  ),
  fiber(
    "ST",
    "rund, zum Drehen",
    "Runde Buchsen aus Metall. Der Stecker wird aufgesteckt und mit einer Drehung verriegelt.",
    [22, 10],
  ),
  fiber(
    "E2000",
    "mit Klappe",
    "Eine kleine Klappe verschließt die Öffnung, solange nichts steckt. Heißt auch LSH.",
    [26, 10],
  ),
  fiber(
    "MPO",
    "viele Fasern in einem",
    "Eine flache, breite Öffnung für einen Stecker mit 8, 12 oder mehr Fasern. Heißt auch MTP.",
    [13, 9.5],
  ),
  power(
    "C14",
    "Kaltgeräte-Eingang",
    "Drei Stifte, quer zur Reihe. Üblich an Switches, Servern und PCs, bis 10 A.",
    [27, 20],
  ),
  power(
    "C20",
    "Großer Kaltgeräte-Eingang",
    "Drei Stifte, längs zur Reihe. An großen Servern und USVs, bis 16 A.",
    [31, 24],
  ),
  power(
    "C13",
    "Kaltgeräte-Buchse",
    "Drei Schlitze quer zur Reihe, zwei Ecken abgeschrägt. An Steckdosenleisten und USVs, bis 10 A.",
    [27, 20],
  ),
  power(
    "C19",
    "Große Kaltgeräte-Buchse",
    "Drei Schlitze längs zur Reihe, rechteckig. Für große Server, bis 16 A.",
    [31, 24],
  ),
  power("Schuko", "Schuko-Steckdose", "Die runde Steckdose wie in der Wand, bis 16 A.", [40, 40]),
];
/** Steckerform, soweit sie zur Art passt: Nach einem Wechsel der Art zählt die alte nicht mehr */
export const plugOf = ({ kind, plug }: { kind: string; plug: Plug }): Plug =>
  PORT_FORMS.some((form) => form.kind === kind && form.plug === plug) ? plug : "";
export const formOf = ({ kind, plug }: { kind: string; plug: Plug }) =>
  PORT_FORMS.find((form) => form.kind === kind && form.plug === plug);
export const formName = (art: { kind: string; plug: Plug }) =>
  formOf(art)?.name ?? (art.kind === "strom" ? "Strom, andere Form" : art.kind);
