import { createContext, useState } from "react";
import { readView, saveView } from "../views";

/** Suche und Filter eingeklappt: `FilterBar` zeigt dann nur noch, dass gefiltert ist. */
export const FiltersFolded = createContext(false);

/** Suche und Filter über einer langen Liste eingeklappt, am Konto gemerkt. `storageKey` endet auf „-ansicht“. */
export function useFilterFold(storageKey: string): readonly [boolean, () => void] {
  const [folded, setFolded] = useState(() => readView(storageKey) === "zu");
  return [
    folded,
    () => {
      setFolded(!folded);
      saveView(storageKey, folded ? "auf" : "zu");
    },
  ];
}
