import { useState } from "react";
import { FilterBar } from "../../components/FilterBar";
import { ShowMore, useShowMore } from "../../components/ShowMore";
import type { ExchangeTable, ImportResult, ImportRow, RowStatus } from "./api";
import { missingNeed } from "./rows";

const STEP = 200;
const SHOWN = 4;
const PILLS: Record<RowStatus, [className: string, text: string]> = {
  neu: ["pill pill-info", "Neu"],
  geaendert: ["pill pill-todo", "Geändert"],
  fehler: ["pill pill-bad", "Fehler"],
};
type Filter = RowStatus | "alle" | "hinweis";

/** Was die Zeile bewirkt: neue Werte, vorher und nachher oder der Grund, warum sie nicht geht */
function Changes({ row }: { row: ImportRow }) {
  const [open, setOpen] = useState(false);
  if (row.status === "fehler") {
    return <span className="dns-wrap">{row.reason}</span>;
  }
  const shown = open ? row.changes : row.changes.slice(0, SHOWN);
  const more = row.changes.length - shown.length;
  return (
    <>
      <ul className="plain exchange-changes">
        {shown.map((change) => (
          <li key={change.field} className="dns-wrap">
            <span className="budget-muted">{change.field}:</span>{" "}
            {row.status === "geaendert" && (
              <>
                <del>{change.before || "leer"}</del> <span aria-hidden="true">→</span>
                <span className="visually-hidden">wird zu</span>{" "}
              </>
            )}
            <ins>{change.after || "leer"}</ins>
          </li>
        ))}
      </ul>
      {more > 0 && (
        <button
          type="button"
          className="button button-ghost button-dense"
          onClick={() => setOpen(true)}
        >
          {more} weitere zeigen
        </button>
      )}
    </>
  );
}

/** Zeilen der Vorschau: Filter, Auswahl und je Zeile, was mit ihr passiert. */
export function ImportRows({
  result,
  tables,
  chosen,
  off,
  onToggle,
}: {
  result: ImportResult;
  tables: readonly ExchangeTable[];
  /** wird übernommen */
  chosen: ReadonlySet<string>;
  /** abgewählt; ohne `onToggle` (nach dem Übernehmen) keine Auswahl */
  off: ReadonlySet<string>;
  onToggle?: (keys: string[], on: boolean) => void;
}) {
  const [filter, setFilter] = useState<Filter>("alle");
  const [search, setSearch] = useState("");
  const titles = new Map(tables.map((table) => [table.key, table.title]));
  const tests: Record<Filter, (row: ImportRow) => boolean> = {
    alle: () => true,
    neu: (row) => row.status === "neu",
    geaendert: (row) => row.status === "geaendert",
    fehler: (row) => row.status === "fehler",
    hinweis: (row) => row.hints.length > 0,
  };
  const labels: Record<Filter, string> = {
    alle: "Alle",
    neu: "Neu",
    geaendert: "Geändert",
    fehler: "Fehler",
    hinweis: "Bitte ansehen",
  };
  const wanted = search.trim().toLocaleLowerCase("de");
  const rows = result.rows.filter(
    (row) =>
      tests[filter](row) &&
      (!wanted ||
        [row.title, titles.get(row.table), row.reason, ...row.changes.map((change) => change.after)]
          .join(" ")
          .toLocaleLowerCase("de")
          .includes(wanted)),
  );
  const more = useShowMore(STEP, `${filter}|${wanted}`);
  const visible = rows.slice(0, more.limit);
  const pickable = rows.filter((row) => row.status !== "fehler");
  const allOn = pickable.length > 0 && pickable.every((row) => !off.has(row.key));
  const filtered = filter !== "alle" || wanted !== "";
  return (
    <>
      <FilterBar<Filter>
        search={{
          label: "Suchen",
          value: search,
          placeholder: "Name, Wert, Grund …",
          onChange: setSearch,
        }}
        status={{
          label: "Anzeigen",
          value: filter,
          onChange: setFilter,
          options: (Object.keys(labels) as Filter[])
            .map((value) => ({
              value,
              label: labels[value],
              count: result.rows.filter(tests[value]).length,
            }))
            .filter((option) => option.value === "alle" || option.count > 0),
        }}
        onReset={
          filtered
            ? () => {
                setFilter("alle");
                setSearch("");
              }
            : undefined
        }
      />
      <div className="list-head">
        <p role="status" className="small budget-muted">
          {filtered ? `${rows.length} von ${result.rows.length} Zeilen` : `${rows.length} Zeilen`}
        </p>
        {onToggle && pickable.length > 0 && (
          <span className="list-head-actions">
            <button
              type="button"
              className="button button-secondary"
              onClick={() =>
                onToggle(
                  pickable.map((row) => row.key),
                  !allOn,
                )
              }
            >
              {allOn ? "Diese abwählen" : "Diese wählen"}
            </button>
          </span>
        )}
      </div>
      {rows.length === 0 && <p className="panel panel-empty">Nichts passt zu Suche und Filter.</p>}
      {visible.length > 0 && (
        <div
          className="table-wrap card-wrap table-sticky table-adapt"
          tabIndex={0}
          role="region"
          aria-label="Zeilen"
        >
          <table className="table-cards">
            <caption className="visually-hidden">Zeilen der Dateien</caption>
            <thead>
              <tr>
                {onToggle && (
                  <th scope="col" className="col-pick">
                    <span className="visually-hidden">Auswahl</span>
                  </th>
                )}
                <th scope="col">Eintrag</th>
                <th scope="col">Was passiert</th>
                <th scope="col">Einzelheiten</th>
              </tr>
            </thead>
            <tbody>
              {visible.map((row) => {
                const [className, text] = PILLS[row.status];
                const need =
                  row.status !== "fehler" && !off.has(row.key)
                    ? missingNeed(row, result.rows, chosen)
                    : undefined;
                return (
                  <tr key={row.key}>
                    {onToggle && (
                      <td className="col-pick">
                        {row.status !== "fehler" && (
                          <input
                            type="checkbox"
                            className="check"
                            aria-label={`${row.title} übernehmen`}
                            checked={!off.has(row.key)}
                            onChange={(event) => onToggle([row.key], event.target.checked)}
                          />
                        )}
                      </td>
                    )}
                    <th scope="row">
                      <span className="dns-wrap">{row.title || "Ohne Namen"}</span>
                      <div className="cell-sub">
                        {titles.get(row.table) ?? row.table}, Zeile {row.line}
                        {row.ident && `, ${row.ident}`}
                      </div>
                    </th>
                    <td data-label="Was passiert">
                      <span className={className}>{text}</span>
                      {need && (
                        <div className="cell-sub">
                          Kommt nur mit, wenn du „{need.title}“ wählst.
                        </div>
                      )}
                    </td>
                    <td data-label="Einzelheiten">
                      <Changes row={row} />
                      {row.hints.map((hint) => (
                        <p key={hint} className="hint-box hint-warn small">
                          {hint}
                        </p>
                      ))}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      <ShowMore shown={visible.length} total={rows.length} onMore={more.more} onAll={more.all} />
    </>
  );
}
