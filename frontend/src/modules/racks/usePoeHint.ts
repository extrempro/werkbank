import { useEffect, useState } from "react";
import { checkPoe } from "./api";

/** Passt PoE? Der Server prüft bis ans Ende des Wegs, auch hinter Patchfeldern. Leer: ja. */
export function usePoeHint(port: number | null, other: number | null): string {
  const [power, setPower] = useState({ port: 0, other: 0, hint: "" });
  useEffect(() => {
    if (port === null || other === null) {
      return;
    }
    let active = true;
    checkPoe(port, other).then(
      ({ hint }) => active && setPower({ port, other, hint }),
      // Nur ein Hinweis; ohne ihn lässt sich trotzdem verbinden
      () => active && setPower({ port, other, hint: "" }),
    );
    return () => {
      active = false;
    };
  }, [port, other]);
  return power.port === port && power.other === other ? power.hint : "";
}
