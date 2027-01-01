import { useRef, useState } from "react";
import { errorText } from "../../api";
import { readRunTest, type Report, type Run } from "./api";
import { numbersText } from "./poe";
import type { Mapping } from "./readings";

export type Reading =
  | { state: "leer" | "liest" | "unlesbar" }
  | { state: "fehler"; text: string }
  | { state: "gelesen"; report: Report };

const START: Mapping = { fibers: "", first: "1", perNumber: 2 };
const isPdf = (file: File) => file.name.toLowerCase().endsWith(".pdf");

/** Liest ein gewähltes Prüfprotokoll auf dem Server; es zählt nur die zuletzt gewählte Datei. */
export function useReport(run: Run, onRead: (report: Report | null) => void) {
  const [reading, setReading] = useState<Reading>({ state: "leer" });
  const [mapping, setMapping] = useState<Mapping>(START);
  const turn = useRef(0);

  /** `null`: Die Datei ist wieder entfernt */
  const read = (file: File | null) => {
    turn.current += 1;
    const own = turn.current;
    setMapping(START);
    onRead(null);
    if (!file || !isPdf(file)) {
      setReading({ state: file ? "unlesbar" : "leer" });
      return;
    }
    setReading({ state: "liest" });
    readRunTest(run.id, file).then(
      (report) => {
        if (own !== turn.current) {
          return;
        }
        setReading(report ? { state: "gelesen", report } : { state: "unlesbar" });
        if (report) {
          const fibers = report.fibers.map((entry) => entry.fiber).sort((a, b) => a - b);
          setMapping({ ...START, fibers: numbersText(fibers.slice(0, run.count * 2)) });
          onRead(report);
        }
      },
      (problem: unknown) => {
        if (own === turn.current) {
          const text = errorText(problem, "Das Protokoll ließ sich nicht lesen.");
          setReading({ state: "fehler", text });
        }
      },
    );
  };
  return { reading, mapping, setMapping, read };
}
