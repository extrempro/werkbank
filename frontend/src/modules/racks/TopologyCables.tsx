import { useEffect, useState } from "react";
import { errorText } from "../../api";
import { FormDialog } from "../../components/FormDialog";
import { Loading } from "../../components/Loading";
import { setLeaveGuard } from "../../router";
import { fetchOffers, OFFERS_MAX, offerKey, takeOffers, type CableOffer } from "./topology";
import { PortLinks } from "./TopologyPoint";

/** So viele Zeilen je Abschnitt auf einmal */
const ROWS = 50;

function Rows({
  title,
  text,
  rows,
  picked,
  onPick,
}: {
  title: string;
  text: string;
  rows: readonly CableOffer[];
  /** Ohne Auswahl nur zum Ansehen */
  picked?: ReadonlySet<string>;
  onPick?: (next: ReadonlySet<string>) => void;
}) {
  const [shown, setShown] = useState(ROWS);
  if (rows.length === 0) {
    return null;
  }
  const all = picked && rows.every((row) => picked.has(offerKey(row)));
  const toggle = (row: CableOffer) => {
    const next = new Set(picked);
    if (!next.delete(offerKey(row))) {
      next.add(offerKey(row));
    }
    onPick?.(next);
  };
  const more = Math.min(ROWS, rows.length - shown);
  return (
    <fieldset className="field-wide topo-offers">
      <legend className="field-label">
        {title} ({rows.length.toLocaleString("de")})
      </legend>
      <p className="small">{text}</p>
      {picked && rows.length > 1 && (
        <div className="actions">
          <button
            type="button"
            className="button button-ghost"
            onClick={() => onPick?.(new Set(all ? [] : rows.map(offerKey)))}
          >
            {all ? "Auswahl aufheben" : "Alle wählen"}
          </button>
        </div>
      )}
      <ul>
        {rows.slice(0, shown).map((row, index) => (
          <li key={`${offerKey(row)}-${index}`}>
            {picked ? (
              <label className="check-label">
                <input
                  type="checkbox"
                  className="check"
                  checked={picked.has(offerKey(row))}
                  onChange={() => toggle(row)}
                />
                <span className="dns-wrap">
                  {row.a} und {row.b}
                  <span className="topo-offer-sub small">{row.rooms[0]}</span>
                </span>
              </label>
            ) : (
              <div className="dns-wrap">
                <PortLinks ends={[row.a_link, row.b_link].filter((link) => link !== null)} />
                {[!row.a_link && row.a, !row.b_link && row.b].filter(Boolean).map((end) => (
                  <div key={String(end)}>{end}</div>
                ))}
                <div className="topo-offer-sub small">
                  {row.state === "raum" ? row.rooms.join(" und ") : row.problem}
                </div>
              </div>
            )}
          </li>
        ))}
      </ul>
      {more > 0 && (
        <button
          type="button"
          className="button button-ghost"
          onClick={() => setShown(shown + ROWS)}
        >
          Weitere {more} anzeigen
        </button>
      )}
    </fieldset>
  );
}

/** Gefundene Verbindungen als Kabel eintragen; jede lässt sich einzeln abwählen */
export function CablesDialog({
  onDone,
  onClose,
}: {
  onDone: (count: number, skipped: number) => void;
  onClose: () => void;
}) {
  const [offers, setOffers] = useState<CableOffer[] | null>(null);
  const [picked, setPicked] = useState<ReadonlySet<string>>(new Set());
  const [touched, setTouched] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let active = true;
    fetchOffers().then(
      (found) => {
        if (active) {
          setOffers(found);
          setPicked(new Set(found.filter((row) => row.state === "geht").map(offerKey)));
        }
      },
      (problem: unknown) =>
        active && setError(errorText(problem, "Die Verbindungen konnten nicht geladen werden.")),
    );
    return () => {
      active = false;
    };
  }, []);
  const rows = (state: CableOffer["state"]) => (offers ?? []).filter((row) => row.state === state);
  const chosen = rows("geht").filter((row) => picked.has(offerKey(row)));
  const save = () => {
    if (busy || chosen.length === 0) {
      return;
    }
    setBusy(true);
    setError(null);
    takeOffers(chosen).then(
      (result) => {
        setLeaveGuard(null);
        onDone(result.affected, result.skipped);
      },
      (problem: unknown) => {
        setBusy(false);
        setError(errorText(problem, "Die Kabel ließen sich nicht eintragen."));
      },
    );
  };
  return (
    <FormDialog
      title="Als Kabel übernehmen"
      sub="Verbindungen, die ein Switch meldet und für die noch kein Kabel eingetragen ist. Der Netzplan zeigt sie auch ohne Kabel."
      dirty={touched}
      busy={busy}
      error={error}
      onClose={onClose}
      onSubmit={(event) => {
        event.preventDefault();
        save();
      }}
      actions={
        <button
          type="submit"
          className="button button-primary"
          disabled={busy || chosen.length === 0}
        >
          {chosen.length > 0
            ? `${chosen.length.toLocaleString("de")} Kabel eintragen`
            : "Nichts gewählt"}
        </button>
      }
    >
      {!offers && !error && <Loading />}
      {offers?.length === 0 && <p>Es gibt nichts zu übernehmen.</p>}
      <Rows
        title="Im selben Raum"
        text="Hier ist ein direktes Kabel wahrscheinlich. Liegt doch ein Patchfeld dazwischen, wähl die Verbindung ab."
        rows={rows("geht")}
        picked={picked}
        onPick={(next) => {
          setTouched(true);
          setPicked(next);
        }}
      />
      {rows("geht").length >= OFFERS_MAX && (
        <p className="small">
          Es gibt noch mehr. Der Rest steht hier, sobald diese eingetragen sind.
        </p>
      )}
      <Rows
        title="Zwischen zwei Räumen"
        text="Dazwischen liegen Patchfelder, die kein Switch sieht. Öffne einen Anschluss und trag den Weg dort ein."
        rows={rows("raum")}
      />
      <Rows
        title="Geht gerade nicht"
        text="Was im Weg steht, siehst du an der Verbindung."
        rows={rows("nicht")}
      />
    </FormDialog>
  );
}
