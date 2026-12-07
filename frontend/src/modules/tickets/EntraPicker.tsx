import { useEffect, useId, useState } from "react";
import { errorText } from "../../api";
import { searchEntra, type Found } from "./api";

/** Gruppe oder Person aus Entra suchen und wählen. */
export function EntraPicker({
  kind,
  onPick,
}: {
  kind: "group" | "person";
  onPick: (found: Found) => void;
}) {
  const inputId = useId();
  const [query, setQuery] = useState("");
  const [result, setResult] = useState<{ query: string; hits: Found[] } | null>(null);
  const [failed, setFailed] = useState<{ query: string; text: string } | null>(null);
  const term = query.trim();

  useEffect(() => {
    if (term.length < 2) {
      return;
    }
    let active = true;
    const timer = window.setTimeout(() => {
      searchEntra(kind, term).then(
        (hits) => active && setResult({ query: term, hits }),
        (problem: unknown) =>
          active &&
          setFailed({
            query: term,
            text: errorText(problem, "Die Suche in Entra hat nicht geklappt."),
          }),
      );
    }, 300);
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [term, kind]);

  const hits = result && result.query === term ? result.hits : null;
  const error = failed && failed.query === term ? failed.text : null;
  return (
    <div className="picker">
      <label htmlFor={inputId} className="picker-label">
        {kind === "group" ? "Gruppe in Entra suchen" : "Person in Entra suchen"}
      </label>
      <input
        id={inputId}
        type="search"
        value={query}
        maxLength={60}
        autoComplete="off"
        onChange={(event) => setQuery(event.target.value)}
      />
      <div className="picker-hits" aria-live="polite">
        {term.length >= 2 && hits === null && error === null && (
          <p className="small">Suche in Entra …</p>
        )}
        {error && (
          <p role="alert" className="hint-box hint-bad">
            {error}
          </p>
        )}
        {hits && hits.length === 0 && <p className="small">Nichts gefunden.</p>}
        {hits && hits.length > 0 && (
          <ul aria-label={kind === "group" ? "Gruppen aus Entra" : "Personen aus Entra"}>
            {hits.map((hit) => (
              <li key={hit.oid}>
                <button
                  type="button"
                  className="picker-hit"
                  onClick={() => {
                    onPick(hit);
                    setQuery("");
                  }}
                >
                  <strong>{hit.name}</strong>
                  {(hit.mail || hit.detail) && (
                    <span className="small">
                      {[hit.mail, hit.detail].filter(Boolean).join(" · ")}
                    </span>
                  )}
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
