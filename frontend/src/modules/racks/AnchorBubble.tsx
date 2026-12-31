import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
} from "react";
import { PHONE_QUERY, useMediaQuery } from "../../components/FilterBar";
import { IconButton } from "../../components/IconButton";
import { useModal } from "../../components/nav/useModal";

/** Abstand zum Rand des Fensters und zwischen Kachel und Blase */
const EDGE = 8;
const GAP = 10;
/** Ein Klick hierauf schließt die Blase nicht: andere Anschlüsse und Kassetten verschieben sie nur */
const KEEPS_OPEN = "[data-port], [data-port-bild], [data-port-zeile], [data-kassette], .feedback";

interface Place {
  top: number;
  left: number;
  /** Lage der Spitze, vom linken Rand der Blase */
  arrow: number;
  above: boolean;
  /** Höhe des Inhalts, wenn die Blase sonst nirgends ganz ins Fenster passt; dann scrollt er */
  limit: number | undefined;
}

/** Weniger Inhalt zeigt sie nie: Dann kommt sie beim Scrollen der Seite ins Bild */
const BODY_MIN = 120;

const dialogOpen = () => document.querySelector('[aria-modal="true"]') !== null;

/** Lage neben `anchor`: darunter, sonst darüber. Passt sie in ein niedriges Fenster an keine der
 *  beiden Stellen, steht sie dort, wo mehr Platz ist, und ihr Inhalt scrollt */
function placeAt(anchor: HTMLElement, box: HTMLElement, body: HTMLElement): Place {
  const own = anchor.getBoundingClientRect();
  // Unter dem ganzen Paar, damit der Nachbar unter der Kachel frei bleibt
  const pair = (anchor.closest(".port-column") ?? anchor).getBoundingClientRect();
  const width = box.offsetWidth;
  const frame = box.offsetHeight - (body.parentElement ?? body).offsetHeight;
  const full = frame + body.offsetHeight;
  const center = own.left + own.width / 2;
  const left = Math.max(EDGE, Math.min(center - 40, window.innerWidth - width - EDGE));
  const head = document.querySelector(".app-header")?.getBoundingClientRect().bottom ?? 0;
  const room = {
    below: window.innerHeight - pair.bottom - GAP - EDGE,
    above: pair.top - GAP - head,
  };
  const above = full > room.below && (full <= room.above || room.above > room.below);
  const space = Math.max(above ? room.above : room.below, 0) - frame;
  // Nur gekürzt, wenn genug zum Lesen bleibt
  const limit = full - frame > space && space >= BODY_MIN ? Math.floor(space) : undefined;
  if (above && full > room.above && limit === undefined) {
    return {
      top: pair.bottom + GAP,
      left,
      arrow: Math.max(14, Math.min(center - left, width - 14)),
      above: false,
      limit,
    };
  }
  const height = limit === undefined ? full : frame + limit;
  return {
    top: above ? pair.top - GAP - height : pair.bottom + GAP,
    left,
    arrow: Math.max(14, Math.min(center - left, width - 14)),
    above,
    limit,
  };
}

/**
 * Blase mit Spitze zu dem, was angeklickt ist; die Seite bleibt dabei stehen. Am Handy dasselbe
 * als Blatt von unten. Gemeinsam für Anschlüsse und Kassetten.
 */
export function AnchorBubble({
  label,
  title,
  anchor,
  home = anchor,
  settled,
  onClose,
  children,
}: {
  /** Name für Screenreader */
  label: string;
  title: ReactNode;
  /** Element, neben dem die Blase steht; muss gleich bleiben (useCallback) */
  anchor: () => HTMLElement | null;
  /** Wohin der Fokus nach Esc geht, wenn sich `anchor` nicht fokussieren lässt */
  home?: () => HTMLElement | null;
  /** Ändert sich, wenn der gedrückte Knopf weg sein kann, z. B. nach dem Trennen */
  settled: unknown;
  onClose: () => void;
  children: ReactNode;
}) {
  const phone = useMediaQuery(PHONE_QUERY);
  const box = useRef<HTMLDivElement>(null);
  const body = useRef<HTMLDivElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const [place, setPlace] = useState<Place | null>(null);
  useModal(box, phone, onClose, heading);

  useLayoutEffect(() => {
    if (phone) {
      return;
    }
    const update = () => {
      const at = anchor();
      if (at && box.current && body.current) {
        setPlace(placeAt(at, box.current, body.current));
      }
    };
    // Nur wer über einen Link kommt, hat die Kachel noch nicht im Bild
    const rect = anchor()?.getBoundingClientRect();
    if (rect && (rect.bottom < 0 || rect.top > window.innerHeight)) {
      anchor()?.scrollIntoView?.({ block: "center" });
    }
    update();
    const watch = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(update);
    if (box.current) {
      watch?.observe(box.current);
    }
    // Ist die Höhe begrenzt, wächst nur noch der Inhalt
    if (body.current) {
      watch?.observe(body.current);
    }
    window.addEventListener("resize", update);
    window.addEventListener("scroll", update, true);
    return () => {
      watch?.disconnect();
      window.removeEventListener("resize", update);
      window.removeEventListener("scroll", update, true);
    };
  }, [anchor, phone]);

  const placed = place !== null;
  useEffect(() => {
    if (placed && !phone) {
      heading.current?.focus({ preventScroll: true });
    }
  }, [placed, phone]);
  // Ist der gedrückte Knopf weg, bleibt der Fokus in der Blase
  useEffect(() => {
    if (settled && document.activeElement === document.body && !dialogOpen()) {
      heading.current?.focus({ preventScroll: true });
    }
  }, [settled]);

  useEffect(() => {
    if (phone) {
      return;
    }
    const outside = (target: EventTarget | null) =>
      target instanceof Element &&
      !dialogOpen() &&
      !box.current?.contains(target) &&
      !target.closest(KEEPS_OPEN);
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !event.defaultPrevented && !dialogOpen()) {
        home()?.focus({ preventScroll: true });
        onClose();
      }
    };
    const onLeave = (event: Event) => {
      if (outside(event.target)) {
        onClose();
      }
    };
    document.addEventListener("keydown", onKey);
    document.addEventListener("pointerdown", onLeave);
    document.addEventListener("focusin", onLeave);
    return () => {
      document.removeEventListener("keydown", onKey);
      document.removeEventListener("pointerdown", onLeave);
      document.removeEventListener("focusin", onLeave);
    };
  }, [home, onClose, phone]);

  const content = (
    <>
      <div className="port-bubble-head">
        <h2 ref={heading} tabIndex={-1}>
          {title}
        </h2>
        <IconButton icon="schliessen" label="Schließen" onClick={onClose} />
      </div>
      <div
        className="port-bubble-body"
        data-scrollt={(!phone && place?.limit !== undefined) || undefined}
        style={phone ? undefined : { maxHeight: place?.limit }}
      >
        <div ref={body}>{children}</div>
      </div>
    </>
  );
  return phone ? (
    <div
      className="sheet-backdrop"
      onMouseDown={(event) => event.target === event.currentTarget && onClose()}
    >
      <div
        ref={box}
        className="sheet port-sheet"
        role="dialog"
        aria-modal="true"
        aria-label={label}
      >
        {content}
      </div>
    </div>
  ) : (
    <div
      ref={box}
      className="port-bubble"
      role="dialog"
      aria-label={label}
      data-oben={place?.above || undefined}
      style={
        place
          ? ({
              top: place.top,
              left: place.left,
              "--pfeil-x": `${place.arrow}px`,
            } as CSSProperties)
          : { visibility: "hidden", top: 0, left: 0 }
      }
    >
      {content}
    </div>
  );
}
