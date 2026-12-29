import { useEffect, useRef, useState } from "react";
import { errorText } from "../../api";
import { Feedback } from "../../components/Feedback";
import { PAGE_SIZE } from "./api";

/** Wert erst übernehmen, wenn eine Weile nichts mehr getippt wurde. */
export function useDebounced<T>(value: T, delay = 300): T {
  const [settled, setSettled] = useState(value);
  useEffect(() => {
    const timer = window.setTimeout(() => setSettled(value), delay);
    return () => window.clearTimeout(timer);
  }, [value, delay]);
  return settled;
}

export interface Page<T, S> {
  items: T[];
  total: number;
  /** Zusatzangaben der ersten Seite, z. B. Zähler für die Filter */
  extra: S;
}

export interface PagedList<T, S> {
  items: T[] | null;
  total: number;
  extra: S | null;
  error: string | null;
  loadingMore: boolean;
  more: () => void;
}

/**
 * Liste seitenweise laden. Ändert sich ``key`` (Filter, Suche), beginnt sie von vorn;
 * ändert sich ``reload``, lädt sie so viele Einträge neu, wie schon zu sehen waren.
 */
export function usePagedList<T, S>(
  key: string,
  reload: number,
  load: (offset: number, limit: number) => Promise<Page<T, S>>,
  failText: string,
): PagedList<T, S> {
  const [state, setState] = useState<{
    key: string;
    items: T[];
    total: number;
    extra: S;
  } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const loadRef = useRef(load);
  useEffect(() => {
    loadRef.current = load;
  });
  const shown = useRef(0);
  const lastKey = useRef(key);

  useEffect(() => {
    let active = true;
    const sameKey = lastKey.current === key;
    lastKey.current = key;
    const limit = sameKey ? Math.max(PAGE_SIZE, Math.min(shown.current, 200)) : PAGE_SIZE;
    loadRef.current(0, limit).then(
      (page) => {
        if (active) {
          setError(null);
          setState({ key, items: page.items, total: page.total, extra: page.extra });
        }
      },
      (problem: unknown) => active && setError(errorText(problem, failText)),
    );
    return () => {
      active = false;
    };
  }, [key, reload, failText]);

  useEffect(() => {
    shown.current = state ? state.items.length : 0;
  }, [state]);

  const current = state && state.key === key ? state : null;
  const more = () => {
    if (!current || loadingMore) {
      return;
    }
    setLoadingMore(true);
    loadRef.current(current.items.length, PAGE_SIZE).then(
      (page) => {
        setState((previous) => {
          if (!previous || previous.key !== key) {
            return previous;
          }
          const known = new Set(previous.items.map((item) => JSON.stringify(item)));
          const items = [
            ...previous.items,
            ...page.items.filter((item) => !known.has(JSON.stringify(item))),
          ];
          return { ...previous, items, total: page.total };
        });
        setLoadingMore(false);
      },
      (problem: unknown) => {
        setError(errorText(problem, failText));
        setLoadingMore(false);
      },
    );
  };

  return {
    items: current ? current.items : null,
    total: current ? current.total : 0,
    extra: current ? current.extra : null,
    error,
    loadingMore,
    more,
  };
}

/**
 * Der letzte geladene Stand, solange neu geladen wird: Zahlen an den Filtern und „Zu klären“
 * bleiben beim Filtern stehen, sonst springt die Seite.
 */
export function useLast<T>(value: T | null): T | null {
  const [last, setLast] = useState<T | null>(value);
  if (value !== null && value !== last) {
    setLast(value);
  }
  return value ?? last;
}

const listSearch = new Map<string, string>();

/** Merkt sich den Filter einer Liste in der Adresse, damit „Alle Geräte“ dorthin zurückführt. */
export function rememberList(path: string, search: string): void {
  listSearch.set(path, search);
}

export function listPath(path: string): string {
  return `${path}${listSearch.get(path) ?? ""}`;
}

/** „50 von 312“ und „Weitere N anzeigen“ unter einer Liste. */
export function MoreButton({
  shown,
  total,
  loading,
  onMore,
}: {
  shown: number;
  total: number;
  loading: boolean;
  onMore: () => void;
}) {
  if (total === 0) {
    return null;
  }
  return (
    <div className="list-more">
      <p className="small" role="status">
        {shown} von {total}
      </p>
      {shown < total && (
        <button
          type="button"
          className="button button-secondary"
          onClick={onMore}
          disabled={loading}
        >
          {loading ? "Wird geladen …" : `Weitere ${Math.min(PAGE_SIZE, total - shown)} anzeigen`}
        </button>
      )}
    </div>
  );
}

/**
 * Kopf einer Kartenliste (Ausgaben, Verleih, Rückgaben): Trefferzahl „N von M“ und
 * „Excel-Export“ aller Treffer. Ein fehlgeschlagener Export erscheint als Rückmeldung.
 */
export function ListCount({
  shown,
  total,
  noun,
  onExport,
}: {
  shown: number;
  total: number;
  /** z. B. ["Ausgabe", "Ausgaben"] */
  noun: [string, string];
  onExport: () => Promise<void>;
}) {
  const [failed, setFailed] = useState<string | null>(null);
  return (
    <div className="list-head">
      <p className="small" role="status">
        {shown < total ? `${shown} von ${total}` : total} {total === 1 ? noun[0] : noun[1]}
      </p>
      <span className="list-head-actions">
        <button
          type="button"
          className="button button-secondary"
          onClick={() =>
            void onExport().catch((problem: unknown) =>
              setFailed(errorText(problem, "Der Excel-Export ist fehlgeschlagen.")),
            )
          }
        >
          Excel-Export
        </button>
      </span>
      <Feedback
        message={failed ? { kind: "alert", text: failed } : null}
        onClose={() => setFailed(null)}
      />
    </div>
  );
}
