/** Aus einem Prüfprotokoll gelesene Werte: Auswertung für die Anzeige, ohne Bewertung nach Norm. */
import type { FiberValues, Readings, Report, Run, RunTest } from "./api";

function median(values: readonly number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = sorted.length >> 1;
  const upper = sorted[mid] ?? 0;
  return sorted.length % 2 ? upper : ((sorted[mid - 1] ?? upper) + upper) / 2;
}

/** Werte, die es gibt: Ein Messgerät kann eine Wellenlänge auslassen */
const given = (values: readonly (number | null)[]) => values.filter((value) => value !== null);

/** „0,42“, ohne Wert „–“ */
export const decimal = (value: number | null, places: number) =>
  value === null ? "–" : value.toFixed(places).replace(".", ",").replace("-", "−");

/** Fasern, unter denen ein Vergleich etwas aussagt */
const COMPARE_MIN = 4;

/** Was an einer Faser gegenüber den übrigen auffällt, je Faser als Satzteil */
export function oddOf(fibers: readonly FiberValues[]): Map<number, string> {
  const out = new Map<number, string>();
  if (fibers.length < COMPARE_MIN) {
    return out;
  }
  const length = median(given(fibers.map((entry) => entry.length)));
  const waves = Math.max(...fibers.map((entry) => entry.loss.length));
  const usual = Array.from({ length: waves }, (_, at) =>
    median(given(fibers.map((entry) => entry.loss[at] ?? null))),
  );
  for (const entry of fibers) {
    const high = entry.loss.some((value, at) => {
      const normal = usual[at] ?? 0;
      return value !== null && value > normal * 2 && value > normal + 0.3;
    });
    if (high) {
      out.set(entry.fiber, "Dämpfung viel höher als bei den übrigen");
    } else if (entry.length !== null && Math.abs(entry.length - length) > length * 0.05) {
      out.set(entry.fiber, `Länge weicht ab, üblich sind ${decimal(length, 0)} m`);
    }
  }
  return out;
}

/** Größter Wert unter den Fasern einer Nummer, für die Zeile „42 m, höchstens 0,35 dB“ */
export function worstText(fibers: readonly FiberValues[]): string {
  const loss = given(fibers.flatMap((entry) => entry.loss));
  const length = given(fibers.map((entry) => entry.length));
  return [
    length.length > 0 && `${decimal(Math.max(...length), 0)} m`,
    loss.length > 0 && `höchstens ${decimal(Math.max(...loss), 2)} dB`,
  ]
    .filter(Boolean)
    .join(", ");
}

/** „23 bestanden, 1 auffällig“; leer, wenn das Messgerät kein Ergebnis nennt */
export function countText(fibers: readonly FiberValues[]): string {
  const odd = oddOf(fibers);
  const count = (test: (entry: FiberValues) => boolean) => fibers.filter(test).length;
  return [
    { count: count((entry) => entry.passed === true), word: "bestanden" },
    { count: count((entry) => entry.passed === false), word: "durchgefallen" },
    {
      count: count((entry) => entry.passed !== false && odd.has(entry.fiber)),
      word: "auffällig",
    },
  ]
    .filter((part) => part.count > 0)
    .map((part) => `${part.count} ${part.word}`)
    .join(", ");
}

/** Gilt das Protokoll für diese Nummer als bestanden? Ohne einzelne Mängel zählt das Ganze. */
export const passedFor = ({ passed, faults }: RunTest, no: number) =>
  passed || (faults.length > 0 && !faults.includes(no));

/** Singlemode misst man ab 1310 nm, Multimode darunter */
export const isSingle = (waves: readonly number[]) => waves.some((wave) => wave >= 1310);

/** Passt die Wellenlänge nicht zum eingetragenen Fasertyp? */
export const wrongFiber = (report: Report, run: Run) =>
  report.waves.length > 0 &&
  run.fiber !== "" &&
  isSingle(report.waves) !== run.fiber.startsWith("os");

/** „1-8, 11“ als Liste; null, wenn eine Nummer nicht in `known` steht */
export function listOf(text: string, known: readonly number[]): number[] | null {
  const allowed = new Set(known);
  const out = new Set<number>();
  for (const part of text.split(",")) {
    const found = /^\s*(\d{1,4})(?:\s*(?:-|bis)\s*(\d{1,4}))?\s*$/.exec(part);
    const from = Number(found?.[1]);
    const to = Number(found?.[2] ?? found?.[1]);
    if (!found || from > to) {
      return null;
    }
    for (let fiber = from; fiber <= to; fiber += 1) {
      if (!allowed.has(fiber)) {
        return null;
      }
      out.add(fiber);
    }
  }
  return [...out].sort((a, b) => a - b);
}

/** Ergebnis laut Messgerät; null, wenn es bei mindestens einer Faser nicht eindeutig dasteht */
export function resultOf({ fibers }: Readings): boolean | null {
  return fibers.some((entry) => entry.passed === null)
    ? null
    : fibers.every((entry) => entry.passed);
}

/** Was die Person für die Fasern ohne eindeutiges Ergebnis gewählt hat */
export const chosenResult = ({ passed, faults, readings }: RunTest) =>
  passed ||
  Boolean(readings?.fibers.some((entry) => entry.passed === null && !faults.includes(entry.no)));

export interface Mapping {
  fibers: string;
  first: string;
  perNumber: 1 | 2;
}

/** Die gewählten Fasern auf die Nummern verteilt wie auf dem Server, sonst was daran nicht passt */
export function assign(
  report: Report,
  run: Run,
  { fibers, first, perNumber }: Mapping,
): { readings: Readings } | { wrong: "fasern" | "nummer" } {
  const byFiber = new Map(report.fibers.map((entry) => [entry.fiber, entry]));
  const chosen = listOf(fibers, [...byFiber.keys()]);
  if (!chosen) {
    return { wrong: "fasern" };
  }
  const start = /^\d{1,3}$/.test(first.trim()) ? Number(first) : 0;
  // Fehlt eine Faser, bleibt ihr Platz frei; ein Paar beginnt bei einer ungeraden
  const lowest = chosen[0] ?? 1;
  const base = perNumber === 2 ? lowest - ((lowest - 1) % 2) : lowest;
  const noOf = (fiber: number) => start + Math.floor((fiber - base) / perNumber);
  if (start < 1 || noOf(chosen.at(-1) ?? 0) > run.count) {
    return { wrong: "nummer" };
  }
  return {
    readings: {
      device: report.device,
      waves: report.waves,
      fibers: chosen.flatMap((fiber) => {
        const values = byFiber.get(fiber);
        return values ? [{ ...values, no: noOf(fiber) }] : [];
      }),
    },
  };
}
