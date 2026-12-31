import type { VlanSide } from "./vlanCheckApi";

export const taggedText = (side: VlanSide) =>
  side.everything
    ? "alle"
    : [...side.tagged, side.more > 0 && `+ ${side.more} weitere`].filter(Boolean).join(", ");
/** „1, über Uplink 20 Clients“, wenn der Switch VLAN 1 meldet und es darüber anders heißt */
export const untaggedText = (side: VlanSide) =>
  side.via ? `${side.untagged}, über Uplink ${side.via}` : side.untagged;
/** Zum Kopieren, z. B. in die Oberfläche des Switches */
export const sideText = (side: VlanSide) =>
  `Untagged: ${untaggedText(side) || "keins"}, tagged: ${taggedText(side) || "keine"}`;
