import type { VlanSide } from "./vlanCheckApi";

export const taggedText = (side: VlanSide) =>
  side.everything
    ? "alle"
    : [...side.tagged, side.more > 0 && `+ ${side.more} weitere`].filter(Boolean).join(", ");
/** Zum Kopieren, z. B. in die Oberfläche des Switches */
export const sideText = (side: VlanSide) =>
  `Untagged: ${side.untagged || "keins"}, tagged: ${taggedText(side) || "keine"}`;
