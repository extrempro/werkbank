import type { Flow, Plug } from "./api";

/** In C13 und C19 steckt ein Verbraucher, in C14 und C20 die Zuleitung. */
export const FLOW_OF: Record<Plug, Flow> = {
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
  /** Kurzform, wie sie am Gerät oder im Datenblatt steht */
  short: string;
  text: string;
  group: "netz" | "ein" | "aus";
  /** übliche Größe der Öffnung in Millimetern */
  size: readonly [number, number];
}
const power = (plug: Exclude<Plug, "">, name: string, text: string, size: [number, number]) => ({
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
    short: "SFP, QSFP",
    text: "Flacher Schacht für Module.",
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
export const formOf = ({ kind, plug }: { kind: string; plug: Plug }) =>
  PORT_FORMS.find((form) => form.kind === kind && form.plug === plug);
export const formName = (art: { kind: string; plug: Plug }) =>
  formOf(art)?.name ?? (art.kind === "strom" ? "Strom, andere Form" : art.kind);
