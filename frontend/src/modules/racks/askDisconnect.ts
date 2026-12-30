import type { useConfirm } from "../../components/ConfirmDialog";
import { disconnectCable, type Way } from "./api";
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
