import { Icon } from "../../components/Icon";
import type { Cassette, PluggedCassette } from "./api";
import { ALL_SLOTS, cassetteText, endsText, stateOf } from "./cassettes";

/** Vorderseite eines Rahmens: 24 schmale Plätze. Farbe trägt nichts allein, der Name nennt alles. */
export function CassetteFront({
  label,
  cassettes,
  selected,
  usable,
  onSlot,
}: {
  label: string;
  cassettes: readonly (Cassette | PluggedCassette)[];
  /** Platz, der gerade gewählt ist */
  selected: number | null;
  /** Lässt sich dieser Platz anklicken? */
  usable: (cassette: Cassette | undefined) => boolean;
  onSlot: (slot: number, cassette: Cassette | undefined) => void;
}) {
  const bySlot = new Map(cassettes.map((cassette) => [cassette.slot, cassette]));
  return (
    <div className="cassette-rail">
      <div className="cassette-front" role="group" aria-label={label}>
        {ALL_SLOTS.map((slot) => {
          const cassette = bySlot.get(slot);
          const on = usable(cassette);
          const state = cassette ? stateOf(cassette) : "leer";
          const text = cassette
            ? [
                `Kassette ${slot}`,
                cassette.label,
                cassetteText(cassette),
                state,
                "ends" in cassette && endsText(cassette),
              ]
                .filter(Boolean)
                .join(", ")
            : `Platz ${slot}, leer${on ? ", Kassette einsetzen" : ""}`;
          return (
            <button
              key={slot}
              type="button"
              className="cassette-slot"
              data-kassette={slot}
              data-farbe={cassette?.color}
              data-zustand={state}
              aria-pressed={slot === selected}
              aria-label={text}
              title={text}
              disabled={!on}
              onClick={() => onSlot(slot, cassette)}
            >
              {state === "defekt" ? (
                <Icon name="warnung" small />
              ) : state === "leer" && on ? (
                <Icon name="plus" small />
              ) : (
                slot
              )}
            </button>
          );
        })}
      </div>
    </div>
  );
}
