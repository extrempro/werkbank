import { useEffect, useState } from "react";
import { checkPoe } from "./api";

interface Check {
  hint: string;
  fibers: readonly string[];
}
const NOTHING: Check = { hint: "", fibers: [] };

/** Passt PoE? Der Server prüft bis ans Ende des Wegs, auch hinter Patchfeldern; `hint` leer: ja.
 *  `fibers`: Fasertypen, die schon auf dem Weg liegen. */
export function usePoeHint(port: number | null, other: number | null): Check {
  const [power, setPower] = useState({ port: 0, other: 0, ...NOTHING });
  useEffect(() => {
    if (port === null || other === null) {
      return;
    }
    let active = true;
    checkPoe(port, other).then(
      ({ hint, fibers }) => active && setPower({ port, other, hint, fibers }),
      // Nur ein Hinweis; ohne ihn lässt sich trotzdem verbinden
      () => active && setPower({ port, other, ...NOTHING }),
    );
    return () => {
      active = false;
    };
  }, [port, other]);
  return power.port === port && power.other === other ? power : NOTHING;
}
