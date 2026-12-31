import { Icon } from "../../components/Icon";
import { StateBadge } from "../inventory/AccessPointPins";
import { STATE_TEXT, stateOf, type ListedPoint, type PinState } from "./accessPoints";

type Tone = "ok" | "bad" | "warn" | "neutral";
const TONES: Record<PinState, Tone> = {
  online: "ok",
  offline: "bad",
  fehlt: "warn",
  unbekannt: "neutral",
  "": "neutral",
  leer: "neutral",
};
/** Reihenfolge im Kopf einer Gruppe */
const ORDER: readonly PinState[] = ["online", "offline", "fehlt", "unbekannt", "", "leer"];

/** Dasselbe runde Zeichen wie auf dem Grundriss, mit dem Stand als Marke am Rand */
export function AccessPointSign({ point }: { point: ListedPoint }) {
  const state = stateOf(point);
  return (
    <span
      className="ap-key ap-sign"
      data-leer={state === "leer" ? "" : undefined}
      aria-hidden="true"
    >
      <Icon name="wlan" />
      <StateBadge state={state} />
    </span>
  );
}

export function StateLine({ point }: { point: ListedPoint }) {
  const state = stateOf(point);
  return (
    <span className="ap-stand" data-ton={TONES[state]}>
      {STATE_TEXT[state]}
    </span>
  );
}

/** Zustände einer Gruppe: Balken nach Anteil, daneben die Zahlen, auf denen die Aussage beruht */
export function StateSum({ points }: { points: readonly ListedPoint[] }) {
  const parts = ORDER.map((state) => ({
    state,
    count: points.filter((point) => stateOf(point) === state).length,
  })).filter(({ count }) => count > 0);
  return (
    <span className="ap-sum">
      <span className="ap-bar" aria-hidden="true">
        {parts.map(({ state, count }) => (
          <span key={state} data-ton={TONES[state]} style={{ flexGrow: count }} />
        ))}
      </span>
      {parts.map(({ state, count }) => (
        <span key={state} data-ton={TONES[state]}>
          {count} {STATE_TEXT[state]}
        </span>
      ))}
    </span>
  );
}
