import { useMemo, useRef, useState } from "react";
import { errorText } from "../../api";
import { useConfirm } from "../../components/ConfirmDialog";
import type { FeedbackMessage } from "../../components/Feedback";
import { FileDrop } from "../../components/FileDrop";
import { Icon } from "../../components/Icon";
import { IconButton } from "../../components/IconButton";
import { ListChoice } from "../../components/ListChoice";
import { areaOptions, departmentNote } from "../network/ownArea";
import {
  applyImport,
  previewImport,
  type Exchange,
  type ImportDefaults,
  type ImportFile,
  type ImportResult,
  type ImportRow,
  type NetboxFetched,
  type RoomChoice,
  type UploadFile,
} from "./api";
import { inArea, startDefaults } from "./defaults";
import { ImportPlaces } from "./ImportPlaces";
import { ImportRows } from "./ImportRows";
import { NetboxDialog } from "./NetboxDialog";
import { chosenRows, countText, errorCsv } from "./rows";

/** Wie der Server: alle Dateien zusammen */
const MAX_BYTES = 10 * 1024 * 1024;

interface Chosen extends UploadFile {
  size: number;
  /** Aus NetBox geholt statt hochgeladen: Zahl der Einträge */
  rows?: number;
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

/** Erst nach dem Ansehen wählen: was Excel verändert haben könnte, was doppelt würde und wo
    NetBox etwas zurücksetzt, das hier geändert ist */
const doubtful = (row: ImportRow) => row.status !== "fehler" && (row.held || row.hints.length > 0);

/** Gewählte Dateien mit Vorschau: Jede Änderung an Dateien, Bereich oder Abteilung rechnet neu. */
function usePreview(data: Exchange) {
  const [files, setFiles] = useState<Chosen[]>([]);
  const [defaults, setDefaults] = useState<ImportDefaults>(() =>
    startDefaults({ areas: data.own_areas, departments: data.departments }),
  );
  const [rooms, setRooms] = useState<RoomChoice>({});
  const [result, setResult] = useState<ImportResult | null>(null);
  const [off, setOff] = useState<ReadonlySet<string>>(new Set());
  const [done, setDone] = useState<ImportResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // Hinweise zu dem, was aus NetBox geholt ist
  const [notes, setNotes] = useState<string[]>([]);
  // Nur die Antwort auf die letzte Auswahl zählt
  const round = useRef(0);

  /** Mit `nextRooms` bleibt die Vorschau stehen, bis die neue da ist, samt dem, was abgewählt ist */
  const check = (next: Chosen[], nextDefaults: ImportDefaults, nextRooms?: RoomChoice) => {
    const seen = new Set(
      nextRooms && result ? result.rows.filter(doubtful).map((row) => row.key) : [],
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
      nextDefaults,
      placed,
    )
      .then((answer) => {
        if (mine === round.current) {
          setResult(answer);
          const fresh = answer.rows.filter((row) => doubtful(row) && !seen.has(row.key));
          setOff(
            (current) => new Set([...(nextRooms ? current : []), ...fresh.map((row) => row.key)]),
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
      (added) => check([...kept, ...added], defaults),
      () => setError("Eine Datei ließ sich nicht lesen."),
    );
  };

  /** Neu Geholtes ersetzt das vorher Geholte; hochgeladene Dateien bleiben */
  const addFetched = (fetched: NetboxFetched, nextDefaults: ImportDefaults) => {
    const next = [...files.filter((file) => file.rows === undefined), ...fetched.files];
    if (next.reduce((sum, file) => sum + file.size, 0) > MAX_BYTES) {
      setError("Die Dateien sind zusammen größer als 10 MB.");
      return;
    }
    setNotes(fetched.notes);
    setDefaults(nextDefaults);
    check(next, nextDefaults);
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
    defaults,
    setDefaults,
    rooms,
    result,
    off,
    done,
    error,
    busy,
    setBusy,
    check,
    add,
    notes,
    addFetched,
    toggle,
    finish,
  };
}

/** Statt eines fehlenden Knopfs: woran es liegt und wer es ändert */
export function NetboxMissing({ reason }: { reason: Exchange["netbox_missing"] }) {
  if (reason === "") {
    return null;
  }
  return (
    <p className="small exchange-netbox-missing">
      <strong>Aus NetBox holen</strong> geht hier noch nicht:{" "}
      {reason === "recht"
        ? "Dafür brauchst du das Recht „Racks & Kabel“ oder „Netz“ und, wenn es Bereiche gibt, die Freigabe für mindestens einen. Beides vergibt ein Admin."
        : "Die Verbindung zu NetBox ist nicht eingerichtet oder nicht vollständig. Adresse und Token prüft ein Admin unter Verwaltung › Verbindungen › NetBox."}
    </p>
  );
}

/** Was gewählt ist: je hochgeladener Datei eine Karte, für alles aus NetBox zusammen eine */
function ChosenFiles({
  files,
  notes,
  busy,
  onChange,
}: {
  files: Chosen[];
  notes: string[];
  busy: boolean;
  onChange: (files: Chosen[]) => void;
}) {
  const fetched = files.filter((file) => file.rows !== undefined);
  return (
    <ul className="plain ticket-upload-list" aria-label="Gewählte Dateien">
      {fetched.length > 0 && (
        <li className="file-drop-card">
          <span className="file-drop-name">
            <strong>Aus NetBox geholt</strong>
            <span className="small">
              {fetched.reduce((sum, file) => sum + (file.rows ?? 0), 0)} Einträge in{" "}
              {fetched.length} {fetched.length === 1 ? "Liste" : "Listen"}
            </span>
            {notes.map((note) => (
              <span key={note} className="small">
                {note}
              </span>
            ))}
          </span>
          <IconButton
            icon="schliessen"
            label="Geholtes aus NetBox entfernen"
            disabled={busy}
            onClick={() => onChange(files.filter((file) => file.rows === undefined))}
          />
        </li>
      )}
      {files
        .filter((file) => file.rows === undefined)
        .map((file) => (
          <li key={file.name} className="file-drop-card">
            <span className="file-drop-name">
              <strong>{file.name}</strong>
              <span className="small">{Math.max(1, Math.round(file.size / 1024))} KB</span>
            </span>
            <IconButton
              icon="schliessen"
              label={`${file.name} entfernen`}
              disabled={busy}
              onClick={() => onChange(files.filter((entry) => entry !== file))}
            />
          </li>
        ))}
    </ul>
  );
}

const countEntries = (count: number) => (count === 1 ? "1 Eintrag" : `${count} Einträgen`);

/** Reiter „Importieren“: Dateien wählen, Vorschau ansehen, gewählte Zeilen übernehmen. */
export function ImportPanel({
  data,
  onMessage,
}: {
  data: Exchange;
  onMessage: (message: FeedbackMessage | null) => void;
}) {
  const preview = usePreview(data);
  const { files, defaults, result, off, done, error, busy, check, toggle } = preview;
  const [ask, confirmDialog] = useConfirm();
  const [picking, setPicking] = useState(false);
  const titles = new Map(data.tables.map((table) => [table.key, table.title]));
  const chosen = useMemo(() => chosenRows(result?.rows ?? [], off), [result, off]);
  const picked = (result?.rows ?? []).filter((row) => chosen.has(row.key));

  const held = (result?.rows ?? []).filter((row) => row.held && off.has(row.key)).length;
  const links = result?.links ?? 0;
  const noArea = defaults.area === "" ? (result?.area_missing ?? 0) : 0;
  const noDepartment = defaults.department === "" ? (result?.department_missing ?? 0) : 0;
  const linkText = `${links} ${links === 1 ? "vorhandener Eintrag merkt" : "vorhandene Einträge merken"} sich die Nummer aus NetBox.`;

  const apply = () =>
    ask(
      {
        title:
          picked.length === 0
            ? "Nummern aus NetBox merken?"
            : picked.length === 1
              ? "1 Zeile übernehmen?"
              : `${picked.length} Zeilen übernehmen?`,
        text: [
          picked.length > 0 && `${countText(picked)}.`,
          links > 0 && linkText,
          picked.length > 0
            ? "Gelöscht wird nichts; was nicht in den Dateien steht, bleibt."
            : "Sonst ändert sich nichts.",
        ]
          .filter(Boolean)
          .join(" "),
        action: "Übernehmen",
      },
      () => {
        preview.setBusy(true);
        return applyImport(
          files.map(({ name, data: content }) => ({ name, data: content })),
          defaults,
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
                (text
                  ? `Übernommen: ${text}.`
                  : answer.links > 0
                    ? "Nummern aus NetBox gemerkt."
                    : "Nichts übernommen.") +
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

  // Ohne die Wahl wäre jede neue Zeile ein Fehler, und was auf ihr aufbaut, gleich mit: Erst wählen
  const open = [
    noArea > 0 && data.own_areas.length > 0 && "Der Bereich",
    noDepartment > 0 && "Die zuständige Abteilung",
  ].filter(Boolean);
  const waiting = open.length > 0;
  const choices = { areas: data.own_areas, departments: data.departments };
  const choose = (change: Partial<ImportDefaults>) => {
    const next = { ...defaults, ...change };
    preview.setDefaults(next);
    check(files, next);
  };
  const shown = waiting ? null : (result ?? done);
  const troubled = (result?.files ?? [])
    .map((file, index) => ({ file, index }))
    .filter(({ file }) => file.error || file.notes.length > 0 || file.ignored.length > 0);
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
          {data.netbox && (
            <div className="actions exchange-netbox">
              <button
                type="button"
                className="button button-secondary with-icon"
                disabled={busy}
                onClick={() => setPicking(true)}
              >
                <Icon name="import" />
                Aus NetBox holen
              </button>
              <p className="small">
                {[
                  data.netbox_racks && "Racks und Geräte mit Modell, Anschlüssen und Kabeln",
                  data.netbox_nets &&
                    `Netze, VLANs${data.netbox_dns ? ", IP-Adressen und DNS-Zonen" : " und IP-Adressen"}`,
                  !data.netbox_nets && data.netbox_dns && "DNS-Zonen",
                ]
                  .filter(Boolean)
                  .join(" oder ")}{" "}
                ohne Datei übernehmen.
              </p>
            </div>
          )}
          <NetboxMissing reason={data.netbox_missing} />
          {files.length > 0 && (
            <ChosenFiles
              files={files}
              notes={preview.notes}
              busy={busy}
              onChange={(next) => check(next, defaults)}
            />
          )}
        </div>
        {data.own_areas.length > 0 && files.length > 0 && (
          <ListChoice
            label="Bereich für neue Einträge"
            id="import-bereich"
            required={defaults.area !== "" || noArea > 0}
            error={
              noArea > 0
                ? `Bei ${countEntries(noArea)} fehlt der Bereich. Wähl ihn hier, dann erscheint die Vorschau.`
                : null
            }
            hint="Gilt für alle Netze, VLANs, Racks und Geräte, die noch keinen Bereich haben und bei denen in der Datei keiner steht. Wer schon einen hat, behält ihn."
            options={areaOptions(data.own_areas)}
            value={defaults.area}
            onChange={(value) => choose(inArea(defaults, value, choices))}
            unit="Bereiche"
          />
        )}
        {data.departments.length > 0 && files.length > 0 && (
          <ListChoice
            label="Zuständige Abteilung für neue Einträge"
            id="import-abteilung"
            required={defaults.department !== "" || noDepartment > 0}
            error={
              noDepartment > 0
                ? `Bei ${countEntries(noDepartment)} fehlt die zuständige Abteilung. Wähl sie hier, dann erscheint die Vorschau.`
                : null
            }
            hint={
              departmentNote(defaults, choices) ??
              "Gilt für alle neuen Netze, VLANs, DNS-Zonen, öffentlichen Blöcke, Racks und Geräte. Was schon in der Werkbank steht, behält seine Abteilung."
            }
            options={data.departments.map((entry) => ({ id: entry.id, label: entry.name }))}
            value={defaults.department}
            onChange={(value) => choose({ department: value, ownDepartment: value !== "" })}
            unit="Abteilungen"
          />
        )}
      </div>
      {busy && <p role="status">Wird gerechnet …</p>}
      {waiting && (
        <p role="status" className="visually-hidden">
          {open.join(" und ").replace("und Die", "und die")} für neue Einträge{" "}
          {open.length > 1 ? "fehlen" : "fehlt"} noch.
        </p>
      )}
      {waiting && result && troubled.length > 0 && (
        <ul className="plain rows exchange-files" aria-label="Hinweise zu den Dateien">
          {troubled.map(({ file, index }) => (
            <FileSummary
              key={`${file.name}-${index}`}
              file={file}
              index={index}
              // Die Fehlerzeilen fehlen hier, die meisten erledigt die Wahl
              result={{ ...result, rows: [] }}
              title={titles.get(file.table ?? "") ?? ""}
            />
          ))}
        </ul>
      )}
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
              onChange={(key, room) => check(files, defaults, { ...preview.rooms, [key]: room })}
            />
          )}
          {result && links > 0 && (
            <p className="hint-box small">
              {linkText} So erkennt die Werkbank Racks und Geräte auch nach dem Umbenennen wieder.
              Das geschieht mit dem Übernehmen, auch bei nicht gewählten Zeilen.
            </p>
          )}
          {held > 0 && (
            <p className="hint-box small">
              {held === 1 ? "1 Änderung ist" : `${held} Änderungen sind`} nicht vorausgewählt: Hier
              steht in der Werkbank etwas anderes als in NetBox. Wähl nur, was du von dort
              überschreiben willst.
            </p>
          )}
          {shown.rows.length === 0 && shown.files.every((file) => !file.error) && (
            <p className="panel panel-empty">
              {shown.files.some((file) => file.notes.length > 0)
                ? "Es ändert sich nichts. Fehlt dir etwas, steht der Grund in den Hinweisen zu den Dateien."
                : "Es ändert sich nichts: Alles steht schon so in der Werkbank."}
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
      {result && !waiting && (links > 0 || result.rows.some((row) => row.status !== "fehler")) && (
        <div className="form-actions">
          <button
            type="button"
            className="button button-primary"
            disabled={busy || (picked.length === 0 && links === 0)}
            onClick={apply}
          >
            {picked.length === 0 && links > 0
              ? "Nummern merken"
              : picked.length === 1
                ? "1 Zeile übernehmen"
                : `${picked.length} Zeilen übernehmen`}
          </button>
          <button
            type="button"
            className="button button-secondary"
            disabled={busy}
            onClick={() => check([], defaults)}
          >
            Abbrechen
          </button>
        </div>
      )}
      {picking && (
        <NetboxDialog
          racks={data.netbox_racks}
          nets={data.netbox_nets}
          dns={data.netbox_dns}
          onClose={() => setPicking(false)}
          areas={data.own_areas}
          departments={data.departments}
          defaults={defaults}
          onFetched={(fetched, chosen) => {
            setPicking(false);
            preview.addFetched(fetched, chosen);
          }}
        />
      )}
      {confirmDialog}
    </div>
  );
}
