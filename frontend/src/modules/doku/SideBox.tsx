import { useState, type ReactNode } from "react";
import { Icon } from "../../components/Icon";

/** Auf- und Zuklappen eines Kastens in der Leiste rechts, im Browser gemerkt. */
export interface Collapse {
  open: boolean;
  setOpen: (open: boolean) => void;
}

const KEY = "werkbank-doku-leiste-";

function stored(name: string): boolean {
  try {
    return window.localStorage.getItem(KEY + name) !== "zu";
  } catch {
    return true;
  }
}

/** `forceOpen`: beim Öffnen der Seite aufgeklappt, z. B. für einen Kommentar aus der Adresse. */
export function useCollapse(name: string, forceOpen = false): Collapse {
  const [open, setState] = useState(() => forceOpen || stored(name));
  const setOpen = (next: boolean) => {
    setState(next);
    try {
      window.localStorage.setItem(KEY + name, next ? "auf" : "zu");
    } catch {
      // ohne Speicher gilt die Wahl bis zum Neuladen
    }
  };
  return { open, setOpen };
}

/** Überschrift eines Kastens: mit `collapse` ein Knopf zum Auf- und Zuklappen. */
export function BoxTitle({
  id,
  bodyId,
  collapse,
  children,
}: {
  id: string;
  bodyId: string;
  collapse?: Collapse;
  children: ReactNode;
}) {
  if (!collapse) {
    return <h2 id={id}>{children}</h2>;
  }
  return (
    <h2 id={id}>
      <button
        type="button"
        className="doku-box-toggle"
        aria-expanded={collapse.open}
        aria-controls={bodyId}
        onClick={() => collapse.setOpen(!collapse.open)}
      >
        <Icon name="pfeil-rechts" small />
        <span>{children}</span>
      </button>
    </h2>
  );
}
