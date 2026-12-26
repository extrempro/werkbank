import { useState } from "react";
import { errorText } from "../../api";
import { CheckChips } from "../../components/Field";
import type { FeedbackMessage } from "../../components/Feedback";
import { ListChoice } from "../../components/ListChoice";
import { exportTables, type Exchange } from "./api";

/** Reiter „Exportieren“: Listen wählen, eingrenzen, als CSV oder ZIP herunterladen. */
export function ExportPanel({
  data,
  onMessage,
}: {
  data: Exchange;
  onMessage: (message: FeedbackMessage) => void;
}) {
  const all = data.tables.map((table) => table.key);
  const [chosen, setChosen] = useState<string[]>(all);
  const [area, setArea] = useState("");
  const [site, setSite] = useState("");
  const [busy, setBusy] = useState(false);
  const everything = chosen.length === all.length;
  const limited = area !== "" || site !== "";
  const unscoped = data.tables.filter((table) => !table.scoped && chosen.includes(table.key));

  const run = (template: boolean) => {
    const only = data.tables.find((table) => table.key === chosen[0]);
    const zip = template ? "vorlagen.zip" : `werkbank-${new Date().toLocaleDateString("sv")}.zip`;
    setBusy(true);
    exportTables(
      {
        tables: chosen,
        area_id: area ? Number(area) : null,
        site_id: site ? Number(site) : null,
        template,
      },
      chosen.length === 1 && only ? only.file : zip,
    )
      .catch((problem: unknown) =>
        onMessage({ kind: "alert", text: errorText(problem, "Der Export ist fehlgeschlagen.") }),
      )
      .finally(() => setBusy(false));
  };

  return (
    <>
      <div className="form-grid">
        <CheckChips
          legend="Listen"
          value={chosen}
          options={data.tables.map((table) => ({ value: table.key, label: table.title }))}
          onChange={setChosen}
          hint="Jede Liste wird eine CSV-Datei, mehrere zusammen ein ZIP."
        />
        <div className="actions field-wide">
          <button
            type="button"
            className="button button-ghost"
            onClick={() => setChosen(everything ? [] : all)}
          >
            {everything ? "Alle abwählen" : "Alle wählen"}
          </button>
        </div>
        {data.areas.length > 0 && (
          <ListChoice
            label="Bereich"
            options={data.areas.map((entry) => ({ id: entry.id, label: entry.name }))}
            value={area}
            onChange={setArea}
            none="Alle Bereiche"
            unit="Bereiche"
          />
        )}
        {data.sites.length > 0 && (
          <ListChoice
            label="Standort"
            options={data.sites.map((entry) => ({ id: entry.id, label: entry.name }))}
            value={site}
            onChange={setSite}
            none="Alle Standorte"
            unit="Standorte"
          />
        )}
        {limited && unscoped.length > 0 && (
          <p className="field-wide small">
            Diese Listen gehören zu keinem Bereich und Standort und kommen ganz mit:{" "}
            {unscoped.map((table) => table.title).join(", ")}.
          </p>
        )}
        <div className="actions field-wide">
          <button
            type="button"
            className="button button-primary"
            disabled={busy || chosen.length === 0}
            onClick={() => run(false)}
          >
            Exportieren
          </button>
          <button
            type="button"
            className="button button-secondary"
            disabled={busy || chosen.length === 0}
            onClick={() => run(true)}
          >
            Leere Vorlagen
          </button>
        </div>
      </div>
      <section className="exchange-columns" aria-labelledby="exchange-columns-title">
        <h2 id="exchange-columns-title">Spalten der Dateien</h2>
        <p className="small">
          Du brauchst nicht alle Spalten: Was in der Datei fehlt, bleibt beim Import, wie es ist.
        </p>
        {data.tables.map((table) => (
          <details key={table.key}>
            <summary>{table.title}</summary>
            <dl className="exchange-column-list">
              {table.columns.map((column) => (
                <div key={column.name}>
                  <dt>
                    {column.name}
                    {column.required && <span className="small"> (nötig)</span>}
                  </dt>
                  <dd>{column.help || "Text"}</dd>
                </div>
              ))}
            </dl>
          </details>
        ))}
      </section>
    </>
  );
}
