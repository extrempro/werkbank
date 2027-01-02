import { Icon, type IconName } from "../../components/Icon";
import { paletteClass, type PaletteColor } from "../../palette";
import type { RunEnd, TechRoom } from "./api";
import { lookOf } from "./fiber";
import { PortDrawing } from "./PortForms";

// Maps statt Objekte: Eigene Arten heißen, wie man will, auch wie eine Eigenschaft von Objekten
const DEVICES = new Map<string, IconName>([
  ["switch", "rack-switch"],
  ["router", "rack-router"],
  ["firewall", "rack-firewall"],
  ["server", "rack-server"],
  ["speicher", "rack-speicher"],
  ["usv", "rack-usv"],
  ["leiste", "rack-leiste"],
  ["patchfeld", "rack-patchfeld"],
]);
const KIND_COLORS = new Map<string, PaletteColor>([
  ["switch", "blau"],
  ["router", "petrol"],
  ["firewall", "rot"],
  ["server", "violett"],
  ["speicher", "orange"],
  ["usv", "gruen"],
]);
const CABLES = new Map<string, IconName>([
  ["kupfer", "art-kupfer"],
  ["lwl", "art-lwl"],
  ["strom", "art-strom"],
]);

/** Symbol einer Geräteart; eigene Arten bekommen ein neutrales. Der Name steht immer daneben. */
export const deviceIcon = (kind: string): IconName => DEVICES.get(kind) ?? "geraet";
/** Art als Kachel vor dem Namen; Passives bleibt grau */
export function KindTile({ kind, passive }: { kind: string; passive: boolean }) {
  const color = passive ? undefined : KIND_COLORS.get(kind);
  return (
    <span
      className={
        color ? `kind-tile kind-tile-color ${paletteClass(color)}` : "kind-tile kind-tile-plain"
      }
    >
      <Icon name={deviceIcon(kind)} />
    </span>
  );
}

export const roomIcon = ({ kind }: Pick<TechRoom, "kind">): IconName =>
  kind ? "rack" : "arbeitsplatz";

export const cableIcon = (kind: string): IconName => CABLES.get(kind) ?? "link";

/** Stecker in der Farbe der Kabelart; die Art steht immer als Text daneben */
export function CableIcon({ kind, fiber = "" }: { kind: string; fiber?: string }) {
  return (
    <span className="cable-symbol" {...lookOf(kind, fiber)}>
      <Icon name={cableIcon(kind)} />
    </span>
  );
}

/** Steckerform, gezeichnet und mit Namen. An einer festen Leitung auch „LC, SC“, wenn das
 * Patchfeld dort gemischte Anschlüsse hat: je Form ihre Zeichnung. */
export function PlugTag({ plug, kind }: { plug: string; kind: string }) {
  return plug ? (
    <span className="plug-tag">
      {plug.split(", ").map((name) => (
        <PortDrawing key={name} art={kind === "kupfer" ? kind : `${kind}:${name}`} />
      ))}
      {plug}
    </span>
  ) : null;
}

/** Stecker an einem Ende einer festen Leitung. Bei LWL steht auch da, dass er fehlt. */
export function RunPlug({ end, kind }: { end: RunEnd; kind: string }) {
  return end.plug ? (
    <PlugTag plug={end.plug} kind={kind} />
  ) : kind === "lwl" ? (
    <span className="plug-tag" data-leer="">
      <CableIcon kind={kind} />
      Stecker nicht angegeben
    </span>
  ) : null;
}

/** „Kupfer (RJ45)“ vom Server; neben Symbol und Strich genügt „Kupfer“ */
export const shortKind = (text: string) => text.replace(/ \(.*\)$/, "");
