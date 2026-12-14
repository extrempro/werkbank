import { useEffect, useId, useState, type FormEvent } from "react";
import { errorText } from "../api";
import { Feedback } from "../components/Feedback";
import { Field } from "../components/Field";
import {
  fetchLenovoSettings,
  formatDate,
  saveLenovoSettings,
  testLenovo,
  type LenovoSettings as Settings,
  type LenovoUpdate,
} from "../modules/inventory/api";

type Message = { kind: "status" | "alert"; text: string };

/** Verwaltung › Verbindungen: Lenovo Support-API für die Garantie im IT-Bestand. */
export function LenovoSettings() {
  const [stored, setStored] = useState<{ settings: Settings; version: number } | null>(null);
  const [failed, setFailed] = useState(false);
  const [saved, setSaved] = useState<Message | null>(null);

  useEffect(() => {
    let active = true;
    fetchLenovoSettings().then(
      (settings) => active && setStored({ settings, version: 0 }),
      () => active && setFailed(true),
    );
    return () => {
      active = false;
    };
  }, []);

  if (failed) {
    return (
      <p className="hint-box hint-bad">Die Anbindung an Lenovo konnte nicht geladen werden.</p>
    );
  }
  if (!stored) {
    return null;
  }
  return (
    <LenovoForm
      key={stored.version}
      stored={stored.settings}
      initialMessage={saved}
      onSaved={(settings) => {
        setSaved({ kind: "status", text: "Die Anbindung an Lenovo ist gespeichert." });
        setStored({ settings, version: stored.version + 1 });
      }}
    />
  );
}

function LenovoForm({
  stored,
  initialMessage,
  onSaved,
}: {
  stored: Settings;
  initialMessage: Message | null;
  onSaved: (settings: Settings) => void;
}) {
  const [enabled, setEnabled] = useState(stored.enabled);
  const [clientId, setClientId] = useState("");
  const [removeId, setRemoveId] = useState(false);
  const [message, setMessage] = useState<Message | null>(initialMessage);
  const [busy, setBusy] = useState(false);
  const hintId = useId();
  const stats = stored.stats;

  const onSave = (event: FormEvent) => {
    event.preventDefault();
    const update: LenovoUpdate = { enabled };
    if (removeId) {
      update.client_id = "";
    } else if (clientId.trim()) {
      update.client_id = clientId.trim();
    }
    setBusy(true);
    setMessage(null);
    saveLenovoSettings(update)
      .then(onSaved)
      .catch((error: unknown) => {
        setMessage({
          kind: "alert",
          text: errorText(error, "Die Angaben konnten nicht gespeichert werden. Bitte prüf sie."),
        });
        setBusy(false);
      });
  };

  const onTest = () => {
    setBusy(true);
    setMessage(null);
    testLenovo()
      .then((result) =>
        setMessage({
          kind: "status",
          text: result.serial_checked
            ? result.status === "ok"
              ? "Verbindung in Ordnung: Lenovo hat die Garantie eines Geräts aus dem Bestand geliefert."
              : "Verbindung in Ordnung. Zum geprüften Gerät hat Lenovo keine Garantiedaten."
            : "Verbindung in Ordnung: Lenovo nimmt die Client-ID an. Im Bestand gibt es noch kein Lenovo-Gerät mit Seriennummer.",
        }),
      )
      .catch((error: unknown) =>
        setMessage({
          kind: "alert",
          text: `Lenovo ist nicht erreichbar: ${errorText(error, "unbekannter Fehler")}`,
        }),
      )
      .finally(() => setBusy(false));
  };

  const ready = stored.enabled && stored.client_id_set;
  return (
    <section className="panel" aria-labelledby="lenovo-titel">
      <div className="panel-head">
        <h3 id="lenovo-titel">Lenovo Support-API (IT-Bestand)</h3>
        <span className={ready ? "pill pill-ok" : "pill pill-neutral"}>
          {ready ? "eingeschaltet" : stored.client_id_set ? "ausgeschaltet" : "nicht eingerichtet"}
        </span>
      </div>
      <form className="detail-body settings-form" onSubmit={onSave}>
        <p className="small">
          Einmal pro Woche fragt die Werkbank für aktive Lenovo-Geräte mit Seriennummer die Garantie
          bei Lenovo ab (supportapi.lenovo.com). Gesendet wird nur die Seriennummer, die Werkbank
          liest nur. Bei Monitoren liefert Lenovo dabei auch den Maschinentyp, damit holt die
          Werkbank die technischen Daten aus PSREF. Ein fehlendes Kaufdatum trägt sie ein, ein
          vorhandenes bleibt.
        </p>
        <Field
          label={stored.client_id_set ? "Neue Client-ID" : "Client-ID"}
          hint={
            !stored.secret_storage_available
              ? "Auf dem Server fehlt die Schlüsseldatei „settings_key“. Ohne sie kann keine Client-ID gespeichert werden."
              : stored.client_id_set
                ? "Eine Client-ID ist gespeichert und wird nie angezeigt. Leer lassen, um sie zu behalten."
                : "Die Client-ID von Lenovo liegt verschlüsselt in der Datenbank und wird nie angezeigt."
          }
        >
          {(control) => (
            <input
              {...control}
              type="password"
              value={clientId}
              maxLength={200}
              autoComplete="off"
              spellCheck={false}
              disabled={!stored.secret_storage_available || removeId}
              onChange={(event) => setClientId(event.target.value)}
            />
          )}
        </Field>
        {stored.client_id_set && (
          <label className="check-label">
            <input
              type="checkbox"
              className="check"
              checked={removeId}
              onChange={(event) => setRemoveId(event.target.checked)}
            />
            Gespeicherte Client-ID löschen
          </label>
        )}
        <label className="check-label">
          <input
            type="checkbox"
            className="check"
            checked={enabled}
            onChange={(event) => setEnabled(event.target.checked)}
          />
          Abruf der Garantie einschalten
        </label>
        <div className="actions">
          <button type="submit" className="button button-primary" disabled={busy}>
            Lenovo speichern
          </button>
          <button
            type="button"
            className="button button-secondary"
            disabled={busy || !stored.client_id_set}
            onClick={onTest}
          >
            Verbindung prüfen
          </button>
        </div>
        <Feedback message={message} onClose={() => setMessage(null)} />
        <h4 id={`${hintId}-stand`}>Stand der Abrufe</h4>
        <dl className="facts" aria-labelledby={`${hintId}-stand`}>
          <div>
            <dt>Lenovo-Geräte mit Seriennummer</dt>
            <dd>{stats.devices}</dd>
          </div>
          <div>
            <dt>Mit Garantiedaten</dt>
            <dd>{stats.ok}</dd>
          </div>
          <div>
            <dt>Keine Daten bei Lenovo</dt>
            <dd>{stats.not_found}</dd>
          </div>
          <div>
            <dt>Seriennummer mehrdeutig</dt>
            <dd>{stats.ambiguous}</dd>
          </div>
          <div>
            <dt>Letzter Abruf fehlgeschlagen</dt>
            <dd>{stats.errors}</dd>
          </div>
          <div>
            <dt>Zuletzt abgefragt</dt>
            <dd>{stats.last_checked_at ? formatDate(stats.last_checked_at) : "noch nie"}</dd>
          </div>
          <div>
            <dt>Monitor-Modelle mit Maschinentyp von Lenovo</dt>
            <dd>
              {stats.models_with_mtm}, davon {stats.models_in_psref} in PSREF gefunden
            </dd>
          </div>
        </dl>
      </form>
    </section>
  );
}
