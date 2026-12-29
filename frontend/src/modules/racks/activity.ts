import type { Device, Kind } from "./api";

/** Aktiv heißt: eigene Technik mit Firmware, Wartung und IP-Adressen. Die Regel je Art kommt vom Server. */
export const ruleOf = (kinds: readonly Kind[], kind: string) =>
  kinds.find((entry) => entry.key === kind)?.rule ?? "aktiv";

/** Gilt das Gerät mit diesen Angaben als aktiv? `network`: hat einen Netzwerkanschluss */
export function isActive(
  kinds: readonly Kind[],
  kind: string,
  { passive, network }: { passive: boolean; network: boolean },
): boolean {
  switch (ruleOf(kinds, kind)) {
    case "passiv":
      return false;
    case "anschluss":
      return network;
    case "wahl":
      return !passive;
    default:
      return true;
  }
}

/** Kupfer und LWL; eigene Anschlussarten (z. B. „C13“) können auch Steckdosen sein */
export const hasNetwork = (groups: readonly { kind: string }[]) =>
  groups.some((group) => group.kind === "kupfer" || group.kind === "lwl");

export const activityText = ({ active }: Pick<Device, "active">) => (active ? "aktiv" : "passiv");
