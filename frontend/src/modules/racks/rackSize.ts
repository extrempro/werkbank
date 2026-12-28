import { useLayoutEffect, useState, type RefObject } from "react";
import { useMediaQuery } from "../../components/FilterBar";
import type { RackView, Side } from "./api";
import { slotsOf } from "./layout";

/** „auto“ füllt die Höhe des Fensters, „gross“ seine Breite, „kompakt“ ist die feste kleine Größe */
export type Size = "auto" | "gross" | "kompakt";
export const SIZES: Record<Size, string> = {
  auto: "Automatisch",
  gross: "Groß",
  kompakt: "Kompakt",
};

const SIZE_KEY = "werkbank-rack-groesse";
/** Höhe je HE in Pixeln: kleinste Größe, mit dem Finger, mindestens bei „Groß“ und höchstens */
const LEAST = 24;
const LEAST_TOUCH = 32;
const BIG = 40;
const MOST = 60;
/** Karte ohne Zeichnung, in der Höhe: Name, Angaben und Ränder */
const AROUND = 132;
/** Verhältnis der Zeichnung und was daneben steht; dieselben Werte in styles.css, `.rack-row` */
const RATIO = 11.4;
const BESIDE = 72;
const GAP = 16;

const isSize = (value: string | null): value is Size => value !== null && value in SIZES;

export const storedSize = (): Size => {
  try {
    const value = window.localStorage.getItem(SIZE_KEY);
    return isSize(value) ? value : "auto";
  } catch {
    return "auto";
  }
};

export const storeSize = (value: Size) => {
  try {
    window.localStorage.setItem(SIZE_KEY, value);
  } catch {
    // Ohne Speicher gilt die Wahl bis zum Verlassen der Seite
  }
};

/** Zeilen der Zeichnung: Eine geteilte Höheneinheit braucht zwei */
const linesOf = ({ rack, devices }: RackView, side: Side) =>
  rack.units +
  new Set(
    slotsOf(rack.units, devices, side)
      .filter((slot) => slot.units === 0.5)
      .map((slot) => Math.floor(slot.from)),
  ).size;

/** Höhe je HE in Pixeln für die gewählte Größe */
export function unitFor(
  size: Size,
  {
    height,
    width,
    lines,
    racks,
    strips = 0,
    touch = false,
  }: {
    /** Platz für die Racks im Fenster */
    height: number;
    width: number;
    /** Zeilen des höchsten Racks */
    lines: number;
    racks: number;
    /** senkrechte Leisten an einem Rack, höchstens */
    strips?: number;
    touch?: boolean;
  },
): number {
  const least = touch ? LEAST_TOUCH : LEAST;
  const fitted = Math.floor((height - AROUND) / Math.max(1, lines));
  const auto = Math.min(MOST, Math.max(least, fitted));
  if (size !== "gross") {
    return size === "auto" ? auto : least;
  }
  const card = (width - GAP * (racks - 1)) / Math.max(1, racks);
  // Eine Leiste ist samt Lücke eine halbe HE und 20 Pixel breit
  const wide = Math.floor((card - BESIDE - strips * 20) / (RATIO + strips / 2));
  return Math.min(MOST, Math.max(BIG, auto, wide));
}

/** Höhe je HE und Höhe der Fläche mit den Racks, passend zum Fenster */
export function useRackSize(
  field: RefObject<HTMLElement | null>,
  racks: readonly RackView[],
  side: Side,
  size: Size,
  /** ändert sich, wenn die Fläche woanders beginnt, z. B. im Vollbild */
  layout: string,
) {
  const touch = useMediaQuery("(pointer: coarse)");
  const [space, setSpace] = useState({ width: 0, height: 0 });
  const count = racks.length;
  useLayoutEffect(() => {
    const measure = () => {
      const box = field.current;
      if (!box) {
        return;
      }
      const top = box.getBoundingClientRect().top + window.scrollY;
      const height = Math.max(420, Math.floor(window.innerHeight - top - GAP));
      const width = box.clientWidth;
      setSpace((before) =>
        before.width === width && before.height === height ? before : { width, height },
      );
    };
    measure();
    window.addEventListener("resize", measure);
    return () => window.removeEventListener("resize", measure);
  }, [field, layout, count]);
  const strips = Math.max(0, ...racks.map((view) => view.upright.length));
  const lines = Math.max(1, ...racks.map((view) => linesOf(view, side)));
  return {
    unit: unitFor(size, { ...space, lines, racks: count, strips, touch }),
    height: space.height,
    strips,
  };
}
