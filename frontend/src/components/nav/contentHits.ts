import { useEffect, useRef, useState } from "react";
import { searchAll, type SearchHit, type SearchResult } from "../../api";
import { handbookHits, MIN_LENGTH, toolHits } from "../../pages/SearchPage";

/** So lange nach dem letzten Buchstaben, bis die Werkbank die Inhalte durchsucht. */
export const TYPING_PAUSE_MS = 250;
/** Die Schnellsuche zeigt nur die ersten Treffer; keine Art soll die anderen verdrängen. */
const SHOWN = 8;
const PER_KIND = 3;

/** 0: genau der Suchbegriff, 1: beginnt damit, 2: enthält ihn, 3: Treffer anderswo. */
function rank(title: string, query: string): number {
  const value = title.toLowerCase();
  const text = query.toLowerCase();
  if (value === text) {
    return 0;
  }
  return value.startsWith(text) ? 1 : value.includes(text) ? 2 : 3;
}

/** Die besten Treffer: zuerst nach dem Titel, höchstens drei je Art. */
export function bestHits(hits: readonly SearchHit[], query: string): SearchHit[] {
  const perKind = new Map<string, number>();
  return hits
    .map((hit) => ({ hit, rank: rank(hit.title, query) }))
    .sort((a, b) => a.rank - b.rank)
    .filter(({ hit }) => {
      const key = `${hit.module}|${hit.kind}`;
      const count = perKind.get(key) ?? 0;
      perKind.set(key, count + 1);
      return count < PER_KIND;
    })
    .slice(0, SHOWN)
    .map(({ hit }) => hit);
}

export interface ContentHits {
  status: "idle" | "loading" | "ready" | "failed";
  hits: SearchHit[];
  /** Ein Bereich hat nicht geantwortet, seine Treffer fehlen. */
  incomplete: boolean;
}

/**
 * Treffer aus den Inhalten zu dem, was gerade in der Schnellsuche steht. Es läuft immer nur eine
 * Anfrage: Wer weitertippt, während sie läuft, bekommt danach die Suche nach dem neuesten Stand.
 * Der Server lässt je Person nur wenige Suchen zugleich zu, überholte sollen ihn nicht belegen.
 */
export function useContentHits(query: string, roles: readonly string[]): ContentHits {
  const [answer, setAnswer] = useState<{ query: string; result: SearchResult | null } | null>(null);
  const wanted = useRef<string | null>(null);
  const running = useRef(false);

  useEffect(() => {
    if (query.length < MIN_LENGTH) {
      return;
    }
    const run = async () => {
      if (running.current) {
        return;
      }
      running.current = true;
      while (wanted.current !== null) {
        const next = wanted.current;
        wanted.current = null;
        const result = await searchAll(next).catch(() => null);
        setAnswer({ query: next, result });
      }
      running.current = false;
    };
    const timer = window.setTimeout(() => {
      wanted.current = query;
      void run();
    }, TYPING_PAUSE_MS);
    return () => {
      window.clearTimeout(timer);
      // Überholt oder Fenster zu: nicht mehr suchen
      wanted.current = null;
    };
  }, [query]);

  if (query.length < MIN_LENGTH) {
    return { status: "idle", hits: [], incomplete: false };
  }
  if (answer?.query !== query) {
    return { status: "loading", hits: [], incomplete: false };
  }
  // IT-Tools und Handbuch sucht der Browser selbst. Sie kommen erst mit der Antwort des Servers
  // dazu, damit die Liste nicht unter dem markierten Treffer verrutscht.
  const own = [
    ...(roles.includes("Tools.User") ? toolHits(query) : []),
    ...handbookHits(query, roles),
  ];
  return {
    status: answer.result ? "ready" : "failed",
    hits: bestHits([...(answer.result?.hits ?? []), ...own], query),
    incomplete: answer.result?.incomplete ?? false,
  };
}
