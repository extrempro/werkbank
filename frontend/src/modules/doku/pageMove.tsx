import { useRef, useState } from "react";
import { errorText } from "../../api";
import type { FeedbackMessage } from "../../components/Feedback";
import { MoveRightsDialog } from "./MoveRightsDialog";
import {
  movePage,
  notifyPagesMoved,
  previewMove,
  type MovePreview,
  type MoveRequest,
  type Place,
  type TreePage,
  type TreeSpace,
} from "./api";
import { PageOrder } from "./treeOrder";

interface Asked {
  page: TreePage;
  where: string;
  request: MoveRequest;
  preview: MovePreview;
}

/**
 * Seite verschieben, für das Ziehen und für den Dialog: erst fragen, ob sich Rechte ändern (dann
 * mit Rückfrage), danach „Rückgängig“ in der Meldung anbieten. `onMoved` bekommt die Seite nach
 * jedem Verschieben, auch nach dem Rückgängigmachen.
 */
export function usePageMove(
  setMessage: (message: FeedbackMessage | null) => void,
  onMoved: (pageId: string) => void,
) {
  const [asked, setAsked] = useState<Asked | null>(null);
  const busy = useRef(false);

  const once = (work: () => Promise<void>, title: string) => {
    if (busy.current) {
      return;
    }
    busy.current = true;
    work()
      .catch((problem: unknown) => {
        setMessage({
          kind: "alert",
          text: errorText(problem, `„${title}“ ließ sich nicht verschieben.`),
        });
        // Meist hat jemand anderes etwas geändert: den neuen Stand zeigen
        notifyPagesMoved();
      })
      .finally(() => {
        busy.current = false;
      });
  };

  const undo = (page: TreePage, request: MoveRequest) =>
    once(async () => {
      await movePage(page.id, request);
      setMessage({ kind: "status", text: `„${page.title}“ ist wieder am alten Platz.` });
      onMoved(page.id);
      notifyPagesMoved();
    }, page.title);

  const send = async (page: TreePage, where: string, request: MoveRequest) => {
    const moved = await movePage(page.id, request);
    const back = moved.undo;
    setMessage({
      kind: "status",
      text: `„${page.title}“ verschoben. ${where}.`,
      action: back ? { label: "Rückgängig", onClick: () => undo(page, back) } : undefined,
    });
    onMoved(page.id);
    notifyPagesMoved();
  };

  const move = (space: TreeSpace, page: TreePage, place: Place) =>
    once(async () => {
      setMessage(null);
      const order = new PageOrder(space);
      const where = order.describe(place);
      const request = { ...place, seen: order.place(page), rights: null, check: null };
      const preview = await previewMove(page.id, place.parent_id);
      if (preview.changes.length > 0) {
        setAsked({ page, where, request, preview });
        return;
      }
      await send(page, where, request);
    }, page.title);

  const dialog = asked && (
    <MoveRightsDialog
      title={asked.page.title}
      where={asked.where}
      preview={asked.preview}
      onClose={() => setAsked(null)}
      onMove={(rights) => {
        setAsked(null);
        once(
          () =>
            send(asked.page, asked.where, { ...asked.request, rights, check: asked.preview.check }),
          asked.page.title,
        );
      }}
    />
  );
  return { move, dialog };
}
