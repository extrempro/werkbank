import { Icon, type IconName } from "../../components/Icon";
import type { RunEnd, TechRoom } from "./api";
import { PortDrawing } from "./PortForms";

const DEVICES: Record<string, IconName> = {
  switch: "rack-switch",
  router: "rack-router",
  firewall: "rack-firewall",
  server: "rack-server",
  speicher: "rack-speicher",
  usv: "rack-usv",
  leiste: "rack-leiste",
  patchfeld: "rack-patchfeld",
};
const CABLES: Record<string, IconName> = {
  kupfer: "art-kupfer",
  lwl: "art-lwl",
  strom: "art-strom",
};

/** Symbol einer Geräteart; eigene Arten bekommen ein neutrales. Der Name steht immer daneben. */
export const deviceIcon = (kind: string): IconName => DEVICES[kind] ?? "geraet";
export const roomIcon = ({ kind }: Pick<TechRoom, "kind">): IconName =>
  kind ? "rack" : "arbeitsplatz";

/** Stecker in der Farbe der Kabelart; die Art steht immer als Text daneben */
export function CableIcon({ kind }: { kind: string }) {
  return (
    <span className="cable-symbol" data-art={kind}>
      <Icon name={CABLES[kind] ?? "link"} />
    </span>
  );
}

/** „RJ45“, „LC“ oder „LC, SC“ (gemischte Anschlüsse): je Form ihre Zeichnung */
const plugArts = (plug: string, kind: string) =>
  plug.split(", ").map((name) => (kind === "lwl" ? `lwl:${name}` : kind));

/** Steckerform an einem Ende einer festen Leitung, gezeichnet und mit Namen. Bei LWL steht auch
 * da, dass sie fehlt. */
export function RunPlug({ end, kind }: { end: RunEnd; kind: string }) {
  return end.plug || kind === "lwl" ? (
    <span className="run-plug" data-leer={end.plug ? undefined : ""}>
      {end.plug ? (
        plugArts(end.plug, kind).map((art) => <PortDrawing key={art} art={art} />)
      ) : (
        <CableIcon kind={kind} />
      )}
      {end.plug || "Stecker nicht angegeben"}
    </span>
  ) : null;
}

/** „Kupfer (RJ45)“ vom Server; neben Symbol und Strich genügt „Kupfer“ */
export const shortKind = (text: string) => text.replace(/ \(.*\)$/, "");
