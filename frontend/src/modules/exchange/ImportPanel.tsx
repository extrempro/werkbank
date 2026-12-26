import { useMemo, useRef, useState } from "react";
import { errorText } from "../../api";
import { useConfirm } from "../../components/ConfirmDialog";
import type { FeedbackMessage } from "../../components/Feedback";
import { FileDrop } from "../../components/FileDrop";
import { IconButton } from "../../components/IconButton";
import { ListChoice } from "../../components/ListChoice";
import {
  applyImport,
  previewImport,
  type Exchange,
  type ImportFile,
  type ImportResult,
  type ImportRow,
  type RoomChoice,
  type UploadFile,
} from "./api";
import { ImportPlaces } from "./ImportPlaces";
import { ImportRows } from "./ImportRows";
import { chosenRows, countText, errorCsv } from "./rows";

/** Wie der Server: alle Dateien zusammen */
const MAX_BYTES = 10 * 1024 * 1024;

interface Chosen extends UploadFile {
  size: number;
}

function read(file: File): Promise<Chosen> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const text = String(reader.result);
      resolve({ name: file.name, size: file.size, data: text.slice(text.indexOf(",") + 1) });
    };
    reader.onerror = () => reject(new Error("Lesen fehlgeschlagen"));
    reader.readAsDataURL(file);
  });
}

function save(text: string, name: string) {
  const link = document.createElement("a");
  link.href = URL.createObjectURL(new Blob(["\ufeff", text], { type: "text/csv;charset=utf-8" }));
  link.download = name;
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(link.href), 1000);
}

/** Je Datei: als welche Liste sie erkannt ist, was fehlt, Fehlerzeilen zum Berichtigen */
function FileSummary({
  file,
  index,
  result,
  title,
}: {
  file: ImportFile;
  index: number;
  result: ImportResult;
  title: string;
}) {
  const failed = result.rows.filter((row) => row.file === index && row.status === "fehler");
  return (
    <li>
      <div>
        <strong className="dns-wrap">{file.name}</strong>
        {file.error ? (
          <p className="field-error">{file.error}</p>
        ) : (
          <p className="small">
            {file.origin && `Aus NetBox (${file.origin}): `}
            {title}, {file.rows} {file.rows === 1 ? "Zeile" : "Zeilen"}
            {file.unchanged > 0 && `, davon ${file.unchanged} unverändert`}
          </p>
        )}
        {file.notes.map((note) => (
          <p key={note} className="small">
            {note}
          </p>
        ))}
        {file.ignored.length > 0 && (
          <p className="small dns-wrap">
            Diese Spalten liest die Werkbank nicht: {file.ignored.join(", ")}.
          </p>
        )}
      </div>
      {failed.length > 0 && (
        <button
          type="button"
          className="button button-secondary"
          onClick={() =>
            save(errorCsv(file, failed), `${file.name.replace(/\.csv$/i, "")}-fehler.csv`)
          }
        >
          {failed.length === 1 ? "Zeile mit Fehler" : `${failed.length} Zeilen mit Fehlern`} als CSV
        </button>
      )}
    </li>
  );
}

const ready = (row: ImportRow) => row.status !== "fehler";

const areaOf = (value: string) => (value ? Number(value) : null);

/** Gewählte Dateien mit Vorschau: Jede Änderung an Dateien oder Bereich rechnet neu. */
function usePreview(ownAreas: Exchange["own_areas"]) {
  const [files, setFiles] = useState<Chosen[]>([]);
  const [area, setArea] = useState(ownAreas.length === 1 ? String(ownAreas[0]?.id) : "");
  const [rooms, setRooms] = useState<RoomChoice>({});
  const [result, setResult] = useState<ImportResult | null>(null);
  const [off, setOff] = useState<ReadonlySet<string>>(new Set());
  const [done, setDone] = useState<ImportResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // Nur die Antwort auf die letzte Auswahl zählt
  const round = useRef(0);

  /** Mit `nextRooms` bleibt die Vorschau stehen, bis die neue da ist, samt dem, was abgewählt ist */
  const check = (next: Chosen[], nextArea: string, nextRooms?: RoomChoice) => {
    const seen = new Set(
      nextRooms && result ? result.rows.filter(ready).map((row) => row.key) : [],
    );
    const placed = nextRooms ?? rooms;
    round.current += 1;
    const mine = round.current;
    setFiles(next);
    setRooms(placed);
    setDone(null);
    if (!nextRooms) {
      setResult(null);
    }
    setError(null);
    if (next.length === 0) {
      setBusy(false);
      return;
    }
    setBusy(true);
    previewImport(
      next.map(({ name, data: content }) => ({ name, data: content })),
      areaOf(nextArea),
      placed,
    )
      .then((answer) => {
        if (mine === round.current) {
          setResult(answer);
          // Was Excel verändert haben könnte, erst nach dem Ansehen
          const doubtful = answer.rows.filter((row) => row.hints.length > 0 && !seen.has(row.key));
          setOff(
            (current) =>
              new Set([...(nextRooms ? current : []), ...doubtful.map((row) => row.key)]),
          );
        }
      })
      .catch((problem: unknown) => {
        if (mine === round.current) {
          setResult(null);
          setError(errorText(problem, "Die Dateien ließen sich nicht lesen."));
        }
      })
      .finally(() => mine === round.current && setBusy(false));
  };

  const add = (list: File[]) => {
    const names = new Set(list.map((file) => file.name));
    const kept = files.filter((file) => !names.has(file.name));
    if ([...kept, ...list].reduce((sum, file) => sum + file.size, 0) > MAX_BYTES) {
      setError("Die Dateien sind zusammen größer als 10 MB.");
      return;
    }
    Promise.all(list.map(read)).then(
      (added) => check([...kept, ...added], area),
      () => setError("Eine Datei ließ sich nicht lesen."),
    );
  };

  const toggle = (keys: string[], on: boolean) =>
    setOff((current) => {
      const next = new Set(current);
      for (const key of keys) {
        if (on) {
          next.delete(key);
        } else {
          next.add(key);
        }
      }
      return next;
    });

  /** Nach dem Übernehmen: Ergebnis statt Vorschau */
  const finish = (answer: ImportResult) => {
    setDone(answer);
    setResult(null);
    setFiles([]);
  };

  return {
    files,
    area,
    setArea,
    rooms,
    result,
    off,
    done,
    error,
    busy,
    setBusy,
    check,
    add,
    toggle,
    finish,
  };
}

/** Reiter „Importieren“: Dateien wählen, Vorschau ansehen, gewählte Zeilen übernehmen. */
export function ImportPanel({
  data,
  onMessage,
}: {
  data: Exchange;
  onMessage: (message: FeedbackMessage | null) => void;
}) {
  const preview = usePreview(data.own_areas);
  const { files, area, result, off, done, error, busy, check, toggle } = preview;
  const [ask, confirmDialog] = useConfirm();
  const titles = new Map(data.tables.map((table) => [table.key, table.title]));
  const chosen = useMemo(() => chosenRows(result?.rows ?? [], off), [result, off]);
  const picked = (result?.rows ?? []).filter((row) => chosen.has(row.key));

  const apply = () =>
    ask(
      {
        title: picked.length === 1 ? "1 Zeile übernehmen?" : `${picked.length} Zeilen übernehmen?`,
        text: `${countText(picked)}. Gelöscht wird nichts; was nicht in den Dateien steht, bleibt.`,
        action: "Übernehmen",
      },
      () => {
        preview.setBusy(true);
        return applyImport(
          files.map(({ name, data: content }) => ({ name, data: content })),
          areaOf(area),
          preview.rooms,
          Object.fromEntries(picked.map((row) => [row.key, row.digest])),
        )
          .then((answer) => {
            const failed = answer.rows.filter((row) => row.status === "fehler").length;
            const text = countText(answer.rows);
            preview.finish(answer);
            onMessage({
              kind: failed > 0 ? "alert" : "status",
              text:
                (text ? `Übernommen: ${text}.` : "Nichts übernommen.") +
                (failed > 0 ? ` ${failed} ${failed === 1 ? "Zeile" : "Zeilen"} nicht.` : ""),
            });
          })
          .catch((problem: unknown) =>
            onMessage({
              kind: "alert",
              text: errorText(problem, "Der Import ist fehlgeschlagen. Es wurde nichts geändert."),
            }),
          )
          .finally(() => preview.setBusy(false));
      },
    );

  const shown = result ?? done;
  return (
    <div className="exchange-import">
      <div className="form-grid">
        <div className="field-wide">
          <FileDrop
            label="Dateien (.csv oder .zip, zusammen bis 10 MB)"
            hint="Eigene Listen und CSV-Dateien aus NetBox, auch mehrere auf einmal: Die Werkbank erkennt an den Spalten, welche Liste es ist. Erst kommt eine Vorschau, geändert wird noch nichts."
            accept=".csv,.txt,.zip,text/csv,application/zip"
            multiple
            disabled={busy}
            error={error}
            onFiles={preview.add}
          />
          {files.length > 0 && (
            <ul className="plain ticket-upload-list" aria-label="Gewählte Dateien">
              {files.map((file) => (
                <li key={file.name} className="file-drop-card">
                  <span className="file-drop-name">
                    <strong>{file.name}</strong>
                    <span className="small">{Math.max(1, Math.round(file.size / 1024))} KB</span>
                  </span>
                  <IconButton
                    icon="schliessen"
                    label={`${file.name} entfernen`}
                    disabled={busy}
                    onClick={() =>
                      check(
                        files.filter((entry) => entry !== file),
                        area,
                      )
                    }
                  />
                </li>
              ))}
            </ul>
          )}
        </div>
        {data.own_areas.length > 0 && files.length > 0 && (
          <ListChoice
            label="Bereich für neue Einträge"
            hint="Gilt für neue Netze, Racks und Geräte, bei denen in der Datei keiner steht."
            options={data.own_areas.map((entry) => ({ id: entry.id, label: entry.name }))}
            value={area}
            onChange={(value) => {
              preview.setArea(value);
              check(files, value);
            }}
            none="Keiner"
            unit="Bereiche"
          />
        )}
      </div>
      {busy && <p role="status">Wird gerechnet …</p>}
      {shown && (
        <section aria-labelledby="exchange-result">
          <h2 id="exchange-result">{result ? "Vorschau" : "Ergebnis"}</h2>
          <ul className="plain rows exchange-files">
            {shown.files.map((file, index) => (
              <FileSummary
                key={`${file.name}-${index}`}
                file={file}
                index={index}
                result={shown}
                title={titles.get(file.table ?? "") ?? ""}
              />
            ))}
          </ul>
          {result && result.places.length > 0 && (
            <ImportPlaces
              places={result.places.map((place) => ({
                ...place,
                room_id:
                  (Object.hasOwn(preview.rooms, place.key)
                    ? preview.rooms[place.key]
                    : place.room_id) || null,
              }))}
              rooms={result.rooms}
              onChange={(key, room) => check(files, area, { ...preview.rooms, [key]: room })}
            />
          )}
          {shown.rows.length === 0 && shown.files.every((file) => !file.error) && (
            <p className="panel panel-empty">
              Es ändert sich nichts: Alles steht schon so in der Werkbank.
            </p>
          )}
          {shown.rows.length > 0 && (
            <ImportRows
              key={result ? "vorschau" : "ergebnis"}
              result={shown}
              tables={data.tables}
              chosen={result ? chosen : new Set(shown.rows.map((row) => row.key))}
              off={off}
              onToggle={result ? toggle : undefined}
            />
          )}
        </section>
      )}
      {result && result.rows.some((row) => row.status !== "fehler") && (
        <div className="form-actions">
          <button
            type="button"
            className="button button-primary"
            disabled={busy || picked.length === 0}
            onClick={apply}
          >
            {picked.length === 1 ? "1 Zeile übernehmen" : `${picked.length} Zeilen übernehmen`}
          </button>
          <button
            type="button"
            className="button button-secondary"
            disabled={busy}
            onClick={() => check([], area)}
          >
            Abbrechen
          </button>
        </div>
      )}
      {confirmDialog}
    </div>
  );
}
