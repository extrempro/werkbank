import type { useConfirm } from "../../components/ConfirmDialog";
import { disconnectCable, removeLine, type Way } from "./api";
import { seatName } from "./cassettes";

/** „Kabel trennen“ mit Rückfrage, in der Blase am Anschluss und im ganzen Weg */
export function askDisconnect(
  ask: ReturnType<typeof useConfirm>[0],
  /** Gerät und Anschluss an diesem Ende */
  here: string,
  cable: NonNullable<Way["cable"]>,
  onDone: (message: string) => void,
  onError: (problem: unknown) => void,
) {
  ask(
    {
      title: "Kabel trennen?",
      text: `Das Kabel${cable.label ? ` ${cable.label}` : ""} zwischen ${here} und ${cable.other} wird ausgetragen. ${
        cable.cassette
          ? `Beide Anschlüsse und ${seatName(cable.cassette)} sind danach frei. Die Nummer bleibt bei der Kassette.`
          : "Beide Anschlüsse sind danach frei."
      }`,
      action: "Kabel trennen",
      danger: true,
    },
    () => disconnectCable(cable.id).then(() => onDone("Das Kabel ist getrennt."), onError),
  );
}

/** „Leitung lösen“ mit Rückfrage, von beiden Enden aus */
export function askRemoveLine(
  ask: ReturnType<typeof useConfirm>[0],
  here: string,
  line: NonNullable<Way["line"]>,
  onDone: (message: string) => void,
  onError: (problem: unknown) => void,
) {
  ask(
    {
      title: "Leitung lösen?",
      text: `Die Leitung zwischen ${here} und ${line.other} wird ausgetragen. Was vorn am Patchfeld steckt, bleibt.`,
      action: "Leitung lösen",
      danger: true,
    },
    () => removeLine(line.port_id).then(() => onDone("Die Leitung ist gelöst."), onError),
  );
}
