import { errorText } from "../../api";
import type { FeedbackMessage } from "../../components/Feedback";
import { linkHint, type Behind, type BehindDevice } from "./behindApi";

/** „Verknüpfen“ an einem Vorschlag: eintragen, sagen, was geschehen ist, und neu laden */
export function deviceLinker(onMessage: (message: FeedbackMessage) => void, onDone: () => void) {
  return ({ host_id: hostId, address }: Behind, device: BehindDevice): void => {
    if (hostId === null) {
      return;
    }
    linkHint(hostId, device).then(
      () => {
        onMessage({ kind: "status", text: `${device.name} ist mit ${address} verknüpft.` });
        onDone();
      },
      (problem: unknown) =>
        onMessage({
          kind: "alert",
          text: errorText(problem, "Das Gerät ließ sich nicht verknüpfen."),
        }),
    );
  };
}
