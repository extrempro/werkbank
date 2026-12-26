import { useEffect, useRef, type RefObject } from "react";
import { errorText } from "../../api";
import type { FeedbackMessage } from "../../components/Feedback";
import { moveDevice, type Mounted, type RackView } from "./api";
import { unitText } from "./layout";
import { useRackDrag, type Target } from "./rackDrag";

/**
 * Gezogene Geräte umsetzen, danach „Rückgängig“ in der Meldung anbieten. Die Seite, vorn oder
 * hinten, bleibt. `view` ist die Fläche mit den Racks, `onMoved` lädt sie neu.
 */
export function useDeviceMove(
  racks: readonly RackView[],
  view: RefObject<HTMLElement | null>,
  setMessage: (message: FeedbackMessage) => void,
  onMoved: () => void,
) {
  const moving = useRef(false);
  const refocus = useRef<number | null>(null);

  function move(moved: Mounted, from: Target, to: Target, undo = false) {
    if (moving.current) {
      return;
    }
    moving.current = true;
    const rack = racks.find((entry) => entry.rack.id === to.rack)?.rack.name ?? "";
    const place = ({ rack: rack_id, unit }: Target) => ({ rack_id, unit, side: moved.side });
    moveDevice(moved.id, place(to), place(from))
      .then(
        () => {
          const where = `Rack ${rack}, ${unitText(to.unit, moved.units)}`;
          setMessage({
            kind: "status",
            text: `${moved.name} sitzt ${undo ? "wieder" : "jetzt"} in ${where}.`,
            action: undo
              ? undefined
              : { label: "Rückgängig", onClick: () => move(moved, to, from, true) },
          });
          refocus.current = undo ? moved.id : null;
        },
        (problem: unknown) =>
          setMessage({
            kind: "alert",
            text: errorText(problem, `${moved.name} ließ sich nicht umsetzen.`),
          }),
      )
      .finally(() => {
        moving.current = false;
        onMoved();
      });
  }

  // „Rückgängig“ verschwindet mit der Meldung: Sind die Racks neu da, geht der Fokus zum Gerät
  useEffect(() => {
    if (refocus.current !== null) {
      view.current
        ?.querySelector<HTMLElement>(`[data-geraet="${refocus.current}"] a`)
        ?.focus({ preventScroll: true });
      refocus.current = null;
    }
  }, [racks, view]);

  return useRackDrag(racks, move);
}
