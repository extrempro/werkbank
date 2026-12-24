import { useEffect, useRef, type RefObject } from "react";

const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

// Offene Dialoge, der oberste zuletzt. Tasten gehören nur ihm (z. B. Bestätigung über einer
// Geräte-Ansicht: Esc schließt nur die Bestätigung).
const stack: object[] = [];
// Wie viele Dialoge außerhalb der App offen sind (über ein Portal im Body). Solange einer offen
// ist, ist die App dahinter `inert`: nicht bedienbar, für Screenreader und Prüfwerkzeuge verdeckt.
let outsideOpen = 0;
// Fokus-Ziel in der App eines Dialogs, der zuging, während die App noch `inert` war
let waiting: HTMLElement | null = null;
// Beim Schließen bleibt die Seite stehen. Nach einem Klick in eine Tabellenzeile hatte der ganze
// Tabellenrahmen den Fokus; ihn zurückzugeben rückte sonst die lange Tabelle ins Bild.
const STAY: FocusOptions = { preventScroll: true };

/**
 * Verhalten eines modalen Dialogs: Fokus beim Öffnen hinein (auf `initial` oder das erste
 * bedienbare Element), Tab bleibt im Dialog, Esc schließt, danach kehrt der Fokus zurück.
 */
export function useModal(
  ref: RefObject<HTMLElement | null>,
  open: boolean,
  onClose: () => void,
  initial?: RefObject<HTMLElement | null>,
): void {
  // Neueste Fassung von onClose, ohne den Effekt neu zu starten: sonst springt der Fokus bei
  // jedem Neuzeichnen (z. B. jedem Tastendruck) wieder auf das erste Element.
  const closeRef = useRef(onClose);
  useEffect(() => {
    closeRef.current = onClose;
  });
  useEffect(() => {
    const dialog = ref.current;
    if (!open || !dialog) {
      return;
    }
    const token = {};
    stack.push(token);
    const app = document.getElementById("root");
    const outside = app !== null && !app.contains(dialog);
    if (outside) {
      outsideOpen += 1;
      app.inert = true;
    }
    const before = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const first = initial?.current ?? dialog.querySelector<HTMLElement>(FOCUSABLE);
    first?.focus();
    const onKey = (event: KeyboardEvent) => {
      if (stack[stack.length - 1] !== token) {
        return;
      }
      if (event.key === "Escape") {
        event.preventDefault();
        closeRef.current();
        return;
      }
      if (event.key !== "Tab") {
        return;
      }
      const items = Array.from(dialog.querySelectorAll<HTMLElement>(FOCUSABLE)).filter(
        (element) => element.getClientRects().length > 0 || element === document.activeElement,
      );
      const start = items[0];
      const end = items[items.length - 1];
      if (!start || !end) {
        event.preventDefault();
        return;
      }
      if (event.shiftKey && document.activeElement === start) {
        event.preventDefault();
        end.focus();
      } else if (!event.shiftKey && document.activeElement === end) {
        event.preventDefault();
        start.focus();
      } else if (!dialog.contains(document.activeElement)) {
        event.preventDefault();
        start.focus();
      }
    };
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("keydown", onKey);
      stack.splice(stack.indexOf(token), 1);
      if (outside) {
        outsideOpen -= 1;
        if (outsideOpen === 0) {
          app.inert = false;
        }
      }
      if (before?.isConnected) {
        if (app?.inert && app.contains(before)) {
          waiting = before;
        } else {
          before.focus(STAY);
        }
      } else if (outsideOpen === 0 && waiting?.isConnected) {
        // z. B. „Verwerfen“: Rückfrage und Maske gehen zusammen zu
        waiting.focus(STAY);
      }
      if (outsideOpen === 0) {
        waiting = null;
      }
    };
  }, [ref, open, initial]);
}
