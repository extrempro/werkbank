/** Ergebnis einer Messung; der Text sagt es, die Farbe hilft nur */
export function ResultPill({ passed }: { passed: boolean }) {
  return (
    <span className={passed ? "pill pill-ok" : "pill pill-bad"}>
      {passed ? "bestanden" : "mit Mängeln"}
    </span>
  );
}
