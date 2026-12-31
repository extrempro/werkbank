import { useEffect, useState, type FormEvent } from "react";
import { errorText, formatDateTime } from "../../../api";
import { ConfirmButton, useConfirm } from "../../../components/ConfirmDialog";
import { Feedback, type FeedbackMessage } from "../../../components/Feedback";
import { Field, RequiredNote } from "../../../components/Field";
import { InfoTip } from "../../../components/InfoTip";
import {
  createFgDevice,
  deleteFgDevice,
  fetchFgAdmin,
  fetchFgRules,
  fetchRetentionPreview,
  saveFgRules,
  testFgAnalyzer,
  fetchFgAnalyzerDevices,
  mapFgAnalyzerDevice,
  saveFgSettings,
  testFgDevice,
  pinFgAnalyzerCertificate,
  pinFgCertificate,
  readFgAnalyzerCertificate,
  readFgCertificate,
  unpinFgAnalyzerCertificate,
  unpinFgCertificate,
  updateFgDevice,
  type FgAdminDevice,
  type FgAnalyzerDevice,
  type FgAnalyzerTest,
  type FgCertificate,
  type FgAdminSettings,
  type FgRules,
  type FgSettingsUpdate,
} from "./api";
import { Loading } from "../../../components/Loading";

/* Verwaltung › FortiGate: Geräte, Zugang, FortiAnalyzer, Abruf und Aufbewahrung. */

const MONTHS = [1, 2, 3, 6, 9, 12, 18, 24, 36];

function intervalLabel(minutes: number): string {
  if (minutes < 60) {
    return `alle ${minutes} Minuten`;
  }
  return minutes === 60 ? "stündlich" : `alle ${minutes / 60} Stunden`;
}

function monthLabel(months: number): string {
  return months === 1 ? "1 Monat" : `${months} Monate`;
}

export function FortigateAdminPage() {
  const [data, setData] = useState<FgAdminSettings | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<FeedbackMessage | null>(null);
  useEffect(() => {
    let active = true;
    fetchFgAdmin().then(
      (value) => active && setData(value),
      (caught: unknown) =>
        active && setError(errorText(caught, "Die Einstellungen konnten nicht geladen werden.")),
    );
    return () => {
      active = false;
    };
  }, []);

  return (
    <div className="page page-wide">
      <header className="page-head">
        <div>
          <p className="module-label">Verwaltung</p>
          <h1>FortiGate</h1>
          <p className="page-sub">
            Geräte für IT-Monitoring › FortiGate. Die Werkbank liest die Firewalls nur, sie ändert
            nie etwas an ihnen.
          </p>
        </div>
      </header>
      {error && (
        <p role="alert" className="hint-box hint-bad">
          {error}
        </p>
      )}
      {!data && !error && <Loading page />}
      {data && (
        <>
          <Devices data={data} onChanged={setData} onMessage={setMessage} />
          <SettingsForm
            key={JSON.stringify([
              data.interval_minutes,
              data.retention_months,
              data.ca_set,
              data.analyzer_enabled,
              data.analyzer_url,
              data.analyzer_adom,
              data.analyzer_key_set,
            ])}
            data={data}
            onSaved={setData}
            onMessage={setMessage}
          />
          {data.analyzer_enabled && data.analyzer_key_set && data.devices.length > 0 && (
            <AnalyzerMapping data={data} onChanged={setData} onMessage={setMessage} />
          )}
          <RulesSection onMessage={setMessage} />
        </>
      )}
      <Feedback message={message} onClose={() => setMessage(null)} />
    </div>
  );
}

// --- Geräte -------------------------------------------------------------------------------

/** Angaben im Dialog „Zertifikat bestätigen“ */
function CertDetails({ cert, analyzer = false }: { cert: FgCertificate; analyzer?: boolean }) {
  return (
    <>
      <p>
        {analyzer
          ? "Vergleiche den Fingerabdruck mit dem auf dem FortiAnalyzer (System Settings › Certificates) oder im Browser. Danach vertraut die Werkbank beim FortiAnalyzer nur noch genau diesem Zertifikat."
          : "Vergleiche den Fingerabdruck mit dem auf dem Gerät (System › Zertifikate) oder im Browser. Danach vertraut die Werkbank bei diesem Gerät nur noch genau diesem Zertifikat."}
      </p>
      <dl className="fg-cert">
        <dt>Fingerabdruck (SHA-256)</dt>
        <dd className="mono fg-cert-fingerprint">{cert.fingerprint}</dd>
        <dt>Ausgestellt für</dt>
        <dd className="mono">{cert.subject}</dd>
        <dt>Ausgestellt von</dt>
        <dd className="mono">{cert.self_signed ? "selbst signiert" : cert.issuer}</dd>
        <dt>Gültig</dt>
        <dd>
          {formatDateTime(cert.not_before)} bis {formatDateTime(cert.not_after)}
        </dd>
      </dl>
    </>
  );
}

function Devices({
  data,
  onChanged,
  onMessage,
}: {
  data: FgAdminSettings;
  onChanged: (data: FgAdminSettings) => void;
  onMessage: (message: FeedbackMessage) => void;
}) {
  const [editing, setEditing] = useState<FgAdminDevice | "neu" | null>(null);
  const [busy, setBusy] = useState<number | null>(null);
  const [ask, dialog] = useConfirm();

  const checkCert = (device: FgAdminDevice) => {
    setBusy(device.id);
    readFgCertificate(device.id)
      .then((cert) => {
        if (cert.pinned) {
          onMessage({
            kind: "status",
            text: `${device.name}: Das Gerät zeigt das bestätigte Zertifikat.`,
          });
        } else if (cert.expired) {
          onMessage({
            kind: "alert",
            text: `${device.name}: Das Zertifikat ist abgelaufen. Bitte auf dem Gerät ein gültiges hinterlegen.`,
          });
        } else {
          ask(
            {
              title: `Zertifikat von ${device.name} bestätigen?`,
              text: <CertDetails cert={cert} />,
              action: "Bestätigen",
            },
            () =>
              pinFgCertificate(device.id, cert.sha256).then(
                (next) => {
                  onChanged(next);
                  onMessage({
                    kind: "status",
                    text: `${device.name}: Zertifikat bestätigt.`,
                  });
                },
                (error: unknown) =>
                  onMessage({
                    kind: "alert",
                    text: `${device.name}: ${errorText(error, "Das Zertifikat konnte nicht bestätigt werden.")}`,
                  }),
              ),
          );
        }
      })
      .catch((error: unknown) =>
        onMessage({
          kind: "alert",
          text: `${device.name}: ${errorText(error, "Das Gerät ist nicht erreichbar.")}`,
        }),
      )
      .finally(() => setBusy(null));
  };

  const test = (device: FgAdminDevice) => {
    setBusy(device.id);
    testFgDevice(device.id)
      .then((result) =>
        onMessage({
          kind: "status",
          text: `${device.name}: Verbindung in Ordnung. ${result.model || "FortiGate"} ${result.version}, ${result.policies} Policies lesbar.`,
        }),
      )
      .catch((error: unknown) =>
        onMessage({
          kind: "alert",
          text: `${device.name}: ${errorText(error, "Das Gerät ist nicht erreichbar.")}`,
        }),
      )
      .finally(() => setBusy(null));
  };

  return (
    <section className="panel" aria-labelledby="fg-admin-geraete">
      <div className="panel-head">
        <h2 id="fg-admin-geraete">Geräte</h2>
        <button
          type="button"
          className="button button-secondary"
          disabled={!data.token_storage_available}
          onClick={() => setEditing("neu")}
        >
          Gerät hinzufügen
        </button>
      </div>
      <div className="detail-body">
        <p className="small">
          Je Gerät ein eigener API-Benutzer mit Nur-Lese-Profil und Trusted Hosts, die den Server
          der Werkbank zulassen. Bei einem HA-Cluster die Adresse des Clusters eintragen. Tokens
          liegen verschlüsselt in der Datenbank und werden nie wieder angezeigt.
        </p>
        {!data.token_storage_available && (
          <p className="hint-box hint-bad">
            Auf dem Server fehlt die Schlüsseldatei „settings_key“. Ohne sie kann kein Token
            gespeichert werden.
          </p>
        )}
        {editing === "neu" && (
          <DeviceForm
            device={null}
            onCancel={() => setEditing(null)}
            onSaved={(next, name) => {
              onChanged(next);
              setEditing(null);
              onMessage({ kind: "status", text: `${name} ist angelegt.` });
            }}
          />
        )}
        {data.devices.length === 0 ? (
          <p className="empty">Noch kein Gerät eingetragen.</p>
        ) : (
          <div className="table-wrap card-wrap">
            <table className="table-cards">
              <thead>
                <tr>
                  <th scope="col">Name</th>
                  <th scope="col">Adresse</th>
                  <th scope="col">Abruf</th>
                  <th scope="col">
                    Zertifikat <InfoTip term="fortigate.zertifikat" />
                  </th>
                  <th scope="col">Letzter Abruf</th>
                  <th scope="col">
                    <span className="visually-hidden">Aktionen</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {data.devices.map((device) =>
                  editing !== "neu" && editing?.id === device.id ? (
                    <tr key={device.id}>
                      <td colSpan={6}>
                        <DeviceForm
                          device={device}
                          onCancel={() => setEditing(null)}
                          onSaved={(next, name) => {
                            onChanged(next);
                            setEditing(null);
                            onMessage({ kind: "status", text: `${name} ist gespeichert.` });
                          }}
                        />
                      </td>
                    </tr>
                  ) : (
                    <tr key={device.id}>
                      <th scope="row">{device.name}</th>
                      <td data-label="Adresse" className="mono">
                        {device.url}
                      </td>
                      <td data-label="Abruf">
                        {device.enabled ? (
                          <span className="pill pill-ok">ein</span>
                        ) : (
                          <span className="pill pill-neutral">aus</span>
                        )}
                      </td>
                      <td data-label="Zertifikat">
                        {device.cert_fingerprint ? (
                          <>
                            <span className="pill pill-ok">bestätigt</span>{" "}
                            <span className="small mono" title={device.cert_fingerprint}>
                              {device.cert_fingerprint.slice(0, 23)} …
                            </span>
                            {device.cert_not_after && (
                              <span className="small">
                                {" "}
                                bis {formatDateTime(device.cert_not_after)}
                              </span>
                            )}
                          </>
                        ) : (
                          <span className="small">übliche Prüfung</span>
                        )}
                      </td>
                      <td data-label="Letzter Abruf">
                        {device.last_run_at ? formatDateTime(device.last_run_at) : "noch keiner"}
                        {device.last_ok === false && (
                          <span className="small fg-error"> {device.last_error}</span>
                        )}
                      </td>
                      <td data-label="Aktionen">
                        <div className="actions fg-row-actions">
                          <button
                            type="button"
                            className="button button-secondary"
                            disabled={busy === device.id}
                            onClick={() => test(device)}
                          >
                            Verbindung prüfen
                          </button>
                          <button
                            type="button"
                            className="button button-secondary"
                            disabled={busy === device.id}
                            onClick={() => checkCert(device)}
                          >
                            Zertifikat prüfen
                          </button>
                          {device.cert_fingerprint && (
                            <ConfirmButton
                              className="button button-secondary"
                              confirm={{
                                title: `Bestätigung für ${device.name} aufheben?`,
                                text: "Danach gilt wieder die übliche Prüfung über die Zertifizierungsstellen. Mit einem selbst signierten Zertifikat schlägt der Abruf dann fehl.",
                                action: "Aufheben",
                              }}
                              onConfirm={() =>
                                unpinFgCertificate(device.id).then(
                                  (next) => {
                                    onChanged(next);
                                    onMessage({
                                      kind: "status",
                                      text: `${device.name}: Bestätigung aufgehoben.`,
                                    });
                                  },
                                  (error: unknown) =>
                                    onMessage({
                                      kind: "alert",
                                      text: errorText(
                                        error,
                                        "Die Bestätigung konnte nicht aufgehoben werden.",
                                      ),
                                    }),
                                )
                              }
                            >
                              Bestätigung aufheben
                            </ConfirmButton>
                          )}
                          <button
                            type="button"
                            className="button button-secondary"
                            onClick={() => setEditing(device)}
                          >
                            Bearbeiten
                          </button>
                          <ConfirmButton
                            className="button button-secondary"
                            confirm={{
                              title: `${device.name} entfernen?`,
                              text: "Das Gerät wird nicht mehr abgerufen. Alle gespeicherten Konfigurationsstände und Abrufe dieses Geräts werden gelöscht.",
                              action: "Entfernen",
                              danger: true,
                            }}
                            onConfirm={() =>
                              deleteFgDevice(device.id).then(
                                (next) => {
                                  onChanged(next);
                                  onMessage({
                                    kind: "status",
                                    text: `${device.name} ist entfernt.`,
                                  });
                                },
                                (error: unknown) =>
                                  onMessage({
                                    kind: "alert",
                                    text: errorText(
                                      error,
                                      "Das Gerät konnte nicht entfernt werden.",
                                    ),
                                  }),
                              )
                            }
                          >
                            Entfernen
                          </ConfirmButton>
                        </div>
                      </td>
                    </tr>
                  ),
                )}
              </tbody>
            </table>
          </div>
        )}
      </div>
      {dialog}
    </section>
  );
}

function DeviceForm({
  device,
  onCancel,
  onSaved,
}: {
  device: FgAdminDevice | null;
  onCancel: () => void;
  onSaved: (data: FgAdminSettings, name: string) => void;
}) {
  const [name, setName] = useState(device?.name ?? "");
  const [url, setUrl] = useState(device?.url ?? "");
  const [token, setToken] = useState("");
  const [enabled, setEnabled] = useState(device?.enabled ?? true);
  const [problems, setProblems] = useState<{ name?: string; url?: string; token?: string }>({});
  const [failure, setFailure] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const found: typeof problems = {};
    if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,79}$/.test(name.trim())) {
      found.name = "Nur Buchstaben, Ziffern, Punkt, Bindestrich und Unterstrich, z. B. fw-edge.";
    }
    if (!/^https:\/\/[^\s/?#]+\/?$/.test(url.trim())) {
      found.url = "Bitte die https-Adresse der Verwaltung, z. B. https://fw-edge.example.com.";
    }
    if (!device && !token.trim()) {
      found.token = "Das API-Token fehlt.";
    }
    setProblems(found);
    if (Object.keys(found).length > 0) {
      return;
    }
    const input = {
      name: name.trim(),
      url: url.trim(),
      enabled,
      ...(token.trim() ? { token: token.trim() } : {}),
    };
    setBusy(true);
    setFailure(null);
    (device ? updateFgDevice(device.id, input) : createFgDevice(input))
      .then((next) => onSaved(next, input.name))
      .catch((error: unknown) => {
        setFailure(errorText(error, "Das Gerät konnte nicht gespeichert werden."));
        setBusy(false);
      });
  };

  return (
    <form className="settings-form fg-device-form" onSubmit={submit} noValidate>
      <h3>{device ? `${device.name} bearbeiten` : "Neues Gerät"}</h3>
      <RequiredNote />
      <Field
        label="Name"
        required
        error={problems.name}
        hint="So erscheint das Gerät in den Listen."
      >
        {(control) => (
          <input
            {...control}
            value={name}
            maxLength={80}
            autoComplete="off"
            spellCheck={false}
            placeholder="fw-edge"
            onChange={(event) => setName(event.target.value)}
          />
        )}
      </Field>
      <Field label="Adresse der Verwaltung" required error={problems.url}>
        {(control) => (
          <input
            {...control}
            type="url"
            value={url}
            maxLength={300}
            autoComplete="off"
            spellCheck={false}
            placeholder="https://fw-edge.example.com"
            onChange={(event) => setUrl(event.target.value)}
          />
        )}
      </Field>
      <Field
        label={device ? "Neues API-Token" : "API-Token"}
        required={!device}
        error={problems.token}
        hint={
          device
            ? "Ein Token ist gespeichert. Leer lassen, um es zu behalten."
            : "Token des REST-API-Benutzers mit Nur-Lese-Profil."
        }
      >
        {(control) => (
          <input
            {...control}
            type="password"
            value={token}
            maxLength={500}
            autoComplete="off"
            spellCheck={false}
            onChange={(event) => setToken(event.target.value)}
          />
        )}
      </Field>
      <label className="check-label">
        <input
          type="checkbox"
          className="check"
          checked={enabled}
          onChange={(event) => setEnabled(event.target.checked)}
        />
        Gerät abrufen
      </label>
      {failure && (
        <p role="alert" className="hint-box hint-bad">
          {failure}
        </p>
      )}
      <div className="actions">
        <button type="submit" className="button button-primary" disabled={busy}>
          {device ? "Speichern" : "Hinzufügen"}
        </button>
        <button type="button" className="button button-secondary" onClick={onCancel}>
          Abbrechen
        </button>
      </div>
    </form>
  );
}

// --- Abruf, Aufbewahrung, Zugang, FortiAnalyzer -------------------------------------------

function SettingsForm({
  data,
  onSaved,
  onMessage,
}: {
  data: FgAdminSettings;
  onSaved: (data: FgAdminSettings) => void;
  onMessage: (message: FeedbackMessage) => void;
}) {
  const [interval, setInterval] = useState(data.interval_minutes);
  const [months, setMonths] = useState(data.retention_months);
  const [ca, setCa] = useState("");
  const [removeCa, setRemoveCa] = useState(false);
  const [fazEnabled, setFazEnabled] = useState(data.analyzer_enabled);
  const [fazUrl, setFazUrl] = useState(data.analyzer_url);
  const [fazAdom, setFazAdom] = useState(data.analyzer_adom);
  const [fazKey, setFazKey] = useState("");
  const [busy, setBusy] = useState(false);
  const [testing, setTesting] = useState(false);
  const [test, setTest] = useState<FgAnalyzerTest | null>(null);
  const [ask, confirmDialog] = useConfirm();

  const save = () => {
    const update: FgSettingsUpdate = {
      interval_minutes: interval,
      retention_months: months,
      analyzer_enabled: fazEnabled,
      analyzer_url: fazUrl.trim(),
      analyzer_adom: fazAdom.trim() || "root",
    };
    if (removeCa) {
      update.ca_pem = "";
    } else if (ca.trim()) {
      update.ca_pem = ca.trim();
    }
    if (fazKey.trim()) {
      update.analyzer_key = fazKey.trim();
    }
    setBusy(true);
    saveFgSettings(update)
      .then((next) => {
        onSaved(next);
        onMessage({ kind: "status", text: "Die Einstellungen für FortiGate sind gespeichert." });
      })
      .catch((error: unknown) => {
        onMessage({
          kind: "alert",
          text: errorText(error, "Die Einstellungen konnten nicht gespeichert werden."),
        });
        setBusy(false);
      });
  };

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (months >= data.retention_months) {
      save();
      return;
    }
    setBusy(true);
    fetchRetentionPreview(months)
      .then((preview) => {
        setBusy(false);
        ask(
          {
            title: `Aufbewahrung auf ${monthLabel(months)} verkürzen?`,
            text:
              preview.runs + preview.snapshots === 0
                ? "Ältere Daten gibt es derzeit nicht. Künftig werden Abrufe und Konfigurationsstände nach dieser Zeit gelöscht."
                : `Beim nächsten Aufräumlauf fallen ${preview.runs} Abrufe und ${preview.snapshots} Konfigurationsstände weg. Der jüngste Stand je Gerät bleibt immer.`,
            action: "Verkürzen",
            danger: preview.runs + preview.snapshots > 0,
          },
          save,
        );
      })
      .catch((error: unknown) => {
        setBusy(false);
        onMessage({
          kind: "alert",
          text: errorText(error, "Es ließ sich nicht prüfen, was wegfallen würde."),
        });
      });
  };

  return (
    <section className="panel" aria-labelledby="fg-admin-einstellungen">
      <div className="panel-head">
        <h2 id="fg-admin-einstellungen">Abruf, Aufbewahrung und Zugang</h2>
      </div>
      <form className="detail-body settings-form" onSubmit={submit}>
        <Field label="Abrufabstand" hint="Wie oft die Werkbank jedes Gerät abfragt.">
          {(control) => (
            <select
              {...control}
              value={interval}
              onChange={(event) => setInterval(Number(event.target.value))}
            >
              {data.intervals.map((value) => (
                <option key={value} value={value}>
                  {intervalLabel(value)}
                </option>
              ))}
            </select>
          )}
        </Field>
        <div className="fg-field-tip">
          <Field
            label="Aufbewahrung"
            hint="Abrufe und Konfigurationsstände werden danach automatisch gelöscht. Der jüngste Stand je Gerät bleibt immer."
          >
            {(control) => (
              <select
                {...control}
                value={months}
                onChange={(event) => setMonths(Number(event.target.value))}
              >
                {MONTHS.map((value) => (
                  <option key={value} value={value}>
                    {monthLabel(value)}
                  </option>
                ))}
              </select>
            )}
          </Field>
          <InfoTip term="fortigate.aufbewahrung" />
        </div>
        <Field
          label={data.ca_set ? "Neues CA-Zertifikat (PEM)" : "CA-Zertifikat (PEM, optional)"}
          hint={`Nur nötig, wenn die Zertifikate der FortiGates aus einer eigenen Zertifizierungsstelle stammen. Gilt für alle Geräte und den FortiAnalyzer.${data.ca_set ? " Ein Zertifikat ist gespeichert; leer lassen, um es zu behalten." : ""}`}
        >
          {(control) => (
            <textarea
              {...control}
              rows={4}
              value={ca}
              maxLength={20000}
              spellCheck={false}
              disabled={removeCa}
              placeholder="-----BEGIN CERTIFICATE-----"
              onChange={(event) => setCa(event.target.value)}
            />
          )}
        </Field>
        {data.ca_set && (
          <label className="check-label">
            <input
              type="checkbox"
              className="check"
              checked={removeCa}
              onChange={(event) => setRemoveCa(event.target.checked)}
            />
            Gespeichertes CA-Zertifikat löschen
          </label>
        )}
        <fieldset className="fg-fieldset">
          <legend>FortiAnalyzer (freiwillig)</legend>
          <p className="small">
            Mit dem FortiAnalyzer zeigt „Änderungen“ auch, wer etwas geändert hat (aus den
            Event-Logs). Ohne ihn steht dort nur, was sich geändert hat.
          </p>
          <label className="check-label">
            <input
              type="checkbox"
              className="check"
              checked={fazEnabled}
              onChange={(event) => setFazEnabled(event.target.checked)}
            />
            „Geändert von“ aus dem FortiAnalyzer lesen
          </label>
          <Field label="Adresse">
            {(control) => (
              <input
                {...control}
                type="url"
                value={fazUrl}
                maxLength={300}
                autoComplete="off"
                spellCheck={false}
                placeholder="https://faz.example.com"
                onChange={(event) => setFazUrl(event.target.value)}
              />
            )}
          </Field>
          <Field label="ADOM" hint="Meist „root“.">
            {(control) => (
              <input
                {...control}
                value={fazAdom}
                maxLength={64}
                autoComplete="off"
                spellCheck={false}
                onChange={(event) => setFazAdom(event.target.value)}
              />
            )}
          </Field>
          <Field
            label={data.analyzer_key_set ? "Neuer API-Schlüssel" : "API-Schlüssel"}
            hint={
              data.analyzer_key_set
                ? "Ein Schlüssel ist gespeichert. Leer lassen, um ihn zu behalten."
                : "REST-API-Admin mit „JSON API Access: Read-Write“ und einem eigenen Profil: „Log View/FortiView: Read-Write“, „Device Manager: Read-Only“, sonst „None“."
            }
          >
            {(control) => (
              <input
                {...control}
                type="password"
                value={fazKey}
                maxLength={500}
                autoComplete="off"
                spellCheck={false}
                disabled={!data.token_storage_available}
                onChange={(event) => setFazKey(event.target.value)}
              />
            )}
          </Field>
          {data.analyzer_url && (
            <AnalyzerCertificate data={data} onChanged={onSaved} onMessage={onMessage} />
          )}
          {data.analyzer_enabled && data.analyzer_key_set && (
            <div className="actions">
              <button
                type="button"
                className="button button-secondary"
                disabled={testing}
                onClick={() => {
                  setTesting(true);
                  testFgAnalyzer()
                    .then(
                      (result) => {
                        setTest(result);
                        onMessage(
                          result.ok
                            ? {
                                kind: "status",
                                text: `Der FortiAnalyzer antwortet: ${result.events} Änderungen an ${result.device} in den letzten 7 Tagen.`,
                              }
                            : {
                                kind: "alert",
                                text: "Die Prüfung des FortiAnalyzers ist nicht durchgelaufen. Die Schritte stehen unter dem Knopf.",
                              },
                        );
                      },
                      (error: unknown) => {
                        setTest(null);
                        onMessage({
                          kind: "alert",
                          text: errorText(error, "Der FortiAnalyzer ließ sich nicht abfragen."),
                        });
                      },
                    )
                    .finally(() => setTesting(false));
                }}
              >
                {testing ? "Wird geprüft …" : "FortiAnalyzer prüfen"}
              </button>
            </div>
          )}
          {test && <AnalyzerSteps test={test} />}
        </fieldset>
        <div className="actions">
          <button type="submit" className="button button-primary" disabled={busy}>
            Einstellungen speichern
          </button>
        </div>
        {confirmDialog}
      </form>
    </section>
  );
}

/** Bestätigtes Zertifikat des FortiAnalyzers: anzeigen, prüfen, bestätigen, aufheben */
/** Zuordnung FortiGate → Gerät im FortiAnalyzer; ohne Zuordnung über die Seriennummer, sonst Hostname. */
function AnalyzerMapping({
  data,
  onChanged,
  onMessage,
}: {
  data: FgAdminSettings;
  onChanged: (data: FgAdminSettings) => void;
  onMessage: (message: FeedbackMessage) => void;
}) {
  const [devices, setDevices] = useState<FgAnalyzerDevice[] | null>(null);
  const [loading, setLoading] = useState(false);
  const [choice, setChoice] = useState<Record<number, string>>({});
  const [saving, setSaving] = useState<number | null>(null);
  const load = () => {
    setLoading(true);
    fetchFgAnalyzerDevices()
      .then(
        (result) => setDevices(result.devices),
        (error: unknown) =>
          onMessage({
            kind: "alert",
            text: errorText(error, "Die Geräte des FortiAnalyzers ließen sich nicht lesen."),
          }),
      )
      .finally(() => setLoading(false));
  };
  const label = (device: FgAnalyzerDevice) =>
    [device.hostname && device.hostname !== device.name ? device.hostname : "", device.sn]
      .filter(Boolean)
      .join(", ");
  return (
    <section className="panel" aria-labelledby="fg-admin-faz-zuordnung">
      <div className="panel-head">
        <h2 id="fg-admin-faz-zuordnung">Geräte im FortiAnalyzer</h2>
        <button type="button" className="button button-secondary" disabled={loading} onClick={load}>
          {loading
            ? "Wird gelesen …"
            : devices
              ? "Neu lesen"
              : "Geräte aus dem FortiAnalyzer lesen"}
        </button>
      </div>
      <p className="detail-body small">
        Für „Geändert von“ sucht die Werkbank die FortiGate im FortiAnalyzer über ihre Seriennummer
        (bei HA die eines Mitglieds), sonst unter ihrem Hostnamen. Findet sie das Gerät so nicht,
        ordne hier das passende Gerät zu; die Zuordnung geht vor.
      </p>
      <div className="table-wrap card-wrap" tabIndex={0} role="region" aria-label="Zuordnung">
        <table className="table-cards">
          <caption className="visually-hidden">FortiGates und ihr Gerät im FortiAnalyzer</caption>
          <thead>
            <tr>
              <th scope="col">FortiGate</th>
              <th scope="col">Gerät im FortiAnalyzer</th>
              <th scope="col">Aktion</th>
            </tr>
          </thead>
          <tbody>
            {data.devices.map((device) => {
              const current = device.analyzer_name ?? "";
              const value = choice[device.id] ?? current;
              const known = devices?.some((entry) => entry.name === current) ?? true;
              const automatic = devices?.find(
                (entry) => entry.sn && device.serials.includes(entry.sn),
              );
              return (
                <tr key={device.id}>
                  <th scope="row">{device.name}</th>
                  <td data-label="Gerät im FortiAnalyzer">
                    {devices ? (
                      <select
                        aria-label={`Gerät im FortiAnalyzer für ${device.name}`}
                        value={value}
                        onChange={(event) =>
                          setChoice((prev) => ({ ...prev, [device.id]: event.target.value }))
                        }
                      >
                        <option value="">Automatisch</option>
                        {current && !known && (
                          <option value={current}>{current} (nicht gefunden)</option>
                        )}
                        {devices.map((entry) => (
                          <option key={entry.name} value={entry.name}>
                            {entry.name}
                            {label(entry) ? ` (${label(entry)})` : ""}
                          </option>
                        ))}
                      </select>
                    ) : (
                      current || <span className="small">Automatisch</span>
                    )}
                    {devices && !current && (
                      <p className="small">
                        {automatic
                          ? `Automatisch über die Seriennummer: ${automatic.name}`
                          : "Keine Seriennummer passt, die Werkbank nimmt den Hostnamen."}
                      </p>
                    )}
                  </td>
                  <td>
                    {devices && (
                      <button
                        type="button"
                        className="button button-secondary"
                        aria-label={`Zuordnung für ${device.name} speichern`}
                        disabled={value === current || saving === device.id}
                        onClick={() => {
                          setSaving(device.id);
                          mapFgAnalyzerDevice(device.id, value)
                            .then(
                              (saved) => {
                                onChanged(saved);
                                setChoice((prev) => {
                                  const next = { ...prev };
                                  delete next[device.id];
                                  return next;
                                });
                                onMessage({
                                  kind: "status",
                                  text: value
                                    ? `${device.name} ist dem Gerät ${value} im FortiAnalyzer zugeordnet.`
                                    : `${device.name} wird wieder automatisch gesucht.`,
                                });
                              },
                              (error: unknown) =>
                                onMessage({
                                  kind: "alert",
                                  text: errorText(
                                    error,
                                    "Die Zuordnung konnte nicht gespeichert werden.",
                                  ),
                                }),
                            )
                            .finally(() => setSaving(null));
                        }}
                      >
                        Speichern
                      </button>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </section>
  );
}

/** Ergebnis von „FortiAnalyzer prüfen“: je Schritt geklappt oder nicht, mit Text. */
function AnalyzerSteps({ test }: { test: FgAnalyzerTest }) {
  return (
    <section className="fg-faz-steps" aria-labelledby="fg-faz-steps-titel">
      <h3 id="fg-faz-steps-titel" className="small">
        Ergebnis der Prüfung
      </h3>
      <ol>
        {test.steps.map((step) => (
          <li key={step.label}>
            <span className={step.ok ? "pill pill-ok" : "pill pill-bad"}>
              {step.ok ? "geklappt" : "fehlgeschlagen"}
            </span>{" "}
            <strong>{step.label}:</strong> {step.text}
          </li>
        ))}
      </ol>
    </section>
  );
}

function AnalyzerCertificate({
  data,
  onChanged,
  onMessage,
}: {
  data: FgAdminSettings;
  onChanged: (data: FgAdminSettings) => void;
  onMessage: (message: FeedbackMessage) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [ask, dialog] = useConfirm();
  const fail = (error: unknown, fallback: string) =>
    onMessage({ kind: "alert", text: `FortiAnalyzer: ${errorText(error, fallback)}` });

  const check = () => {
    setBusy(true);
    readFgAnalyzerCertificate()
      .then((cert) => {
        if (cert.pinned) {
          onMessage({
            kind: "status",
            text: "FortiAnalyzer: Er zeigt das bestätigte Zertifikat.",
          });
        } else if (cert.expired) {
          onMessage({
            kind: "alert",
            text: "FortiAnalyzer: Das Zertifikat ist abgelaufen. Bitte auf dem FortiAnalyzer ein gültiges hinterlegen.",
          });
        } else {
          ask(
            {
              title: "Zertifikat des FortiAnalyzers bestätigen?",
              text: <CertDetails cert={cert} analyzer />,
              action: "Bestätigen",
            },
            () =>
              pinFgAnalyzerCertificate(cert.sha256).then(
                (next) => {
                  onChanged(next);
                  onMessage({ kind: "status", text: "FortiAnalyzer: Zertifikat bestätigt." });
                },
                (error: unknown) => fail(error, "Das Zertifikat konnte nicht bestätigt werden."),
              ),
          );
        }
      })
      .catch((error: unknown) => fail(error, "Der FortiAnalyzer ist nicht erreichbar."))
      .finally(() => setBusy(false));
  };

  return (
    <div className="fg-analyzer-cert">
      <p className="small">
        Zertifikat
        <InfoTip term="fortigate.zertifikat" />:{" "}
        {data.analyzer_cert_fingerprint ? (
          <>
            <span className="pill pill-ok">bestätigt</span>{" "}
            <span className="mono" title={data.analyzer_cert_fingerprint}>
              {data.analyzer_cert_fingerprint.slice(0, 23)} …
            </span>
            {data.analyzer_cert_not_after && (
              <> bis {formatDateTime(data.analyzer_cert_not_after)}</>
            )}
          </>
        ) : (
          "übliche Prüfung"
        )}
      </p>
      <div className="actions">
        <button type="button" className="button button-secondary" disabled={busy} onClick={check}>
          Zertifikat prüfen
        </button>
        {data.analyzer_cert_fingerprint && (
          <ConfirmButton
            className="button button-secondary"
            confirm={{
              title: "Bestätigung für den FortiAnalyzer aufheben?",
              text: "Danach gilt wieder die übliche Prüfung über die Zertifizierungsstellen. Mit einem selbst signierten Zertifikat schlägt die Abfrage dann fehl.",
              action: "Aufheben",
            }}
            onConfirm={() =>
              unpinFgAnalyzerCertificate().then(
                (next) => {
                  onChanged(next);
                  onMessage({ kind: "status", text: "FortiAnalyzer: Bestätigung aufgehoben." });
                },
                (error: unknown) => fail(error, "Die Bestätigung konnte nicht aufgehoben werden."),
              )
            }
          >
            Bestätigung aufheben
          </ConfirmButton>
        )}
      </div>
      {dialog}
    </div>
  );
}

// --- Prüfregeln ---------------------------------------------------------------------------

const SEVERITY_TEXT: Record<string, string> = {
  hoch: "hoch",
  mittel: "mittel",
  hinweis: "Hinweis",
};

function RulesSection({ onMessage }: { onMessage: (message: FeedbackMessage) => void }) {
  const [data, setData] = useState<FgRules | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let active = true;
    fetchFgRules().then(
      (value) => active && setData(value),
      (caught: unknown) =>
        active && setError(errorText(caught, "Die Prüfregeln konnten nicht geladen werden.")),
    );
    return () => {
      active = false;
    };
  }, []);
  return (
    <section className="panel" aria-labelledby="fg-admin-regeln">
      <div className="panel-head">
        <h2 id="fg-admin-regeln">Prüfregeln für Befunde</h2>
      </div>
      {error && (
        <p role="alert" className="hint-box hint-bad">
          {error}
        </p>
      )}
      {data && (
        <RulesForm key={JSON.stringify(data)} data={data} onSaved={setData} onMessage={onMessage} />
      )}
    </section>
  );
}

function RulesForm({
  data,
  onSaved,
  onMessage,
}: {
  data: FgRules;
  onSaved: (data: FgRules) => void;
  onMessage: (message: FeedbackMessage) => void;
}) {
  const [active, setActive] = useState<Set<string>>(
    () => new Set(data.rules.filter((rule) => rule.active).map((rule) => rule.code)),
  );
  const [zones, setZones] = useState(data.sensitive.join("\n"));
  const [days, setDays] = useState(data.unused_days);
  const [busy, setBusy] = useState(false);
  const [ask, confirmDialog] = useConfirm();

  const save = () => {
    setBusy(true);
    return saveFgRules({
      disabled: data.rules.filter((rule) => !active.has(rule.code)).map((rule) => rule.code),
      sensitive: zones
        .split(/[\n,]/)
        .map((name) => name.trim())
        .filter(Boolean),
      unused_days: days,
    })
      .then((next) => {
        onSaved(next);
        onMessage({ kind: "status", text: "Die Prüfregeln sind gespeichert." });
      })
      .catch((caught: unknown) => {
        onMessage({
          kind: "alert",
          text: errorText(caught, "Die Prüfregeln konnten nicht gespeichert werden."),
        });
        setBusy(false);
      });
  };

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const switchedOff = data.rules.filter((rule) => rule.active && !active.has(rule.code));
    if (switchedOff.length === 0) {
      void save();
      return;
    }
    ask(
      {
        title:
          switchedOff.length === 1
            ? "Prüfregel abschalten?"
            : `${switchedOff.length} Prüfregeln abschalten?`,
        text: `Befunde aus ${switchedOff.map((rule) => `„${rule.title}“`).join(", ")} erscheinen dann für niemanden mehr. Du kannst die Regel jederzeit wieder einschalten.`,
        action: "Abschalten",
      },
      save,
    );
  };

  return (
    <form className="detail-body settings-form" onSubmit={submit}>
      <fieldset className="fg-fieldset">
        <legend>Regeln</legend>
        {data.rules.map((rule) => (
          <label key={rule.code} className="check-label">
            <input
              type="checkbox"
              className="check"
              checked={active.has(rule.code)}
              onChange={(event) =>
                setActive((current) => {
                  const next = new Set(current);
                  if (event.target.checked) {
                    next.add(rule.code);
                  } else {
                    next.delete(rule.code);
                  }
                  return next;
                })
              }
            />
            <span>
              {rule.title} ({SEVERITY_TEXT[rule.severity] ?? rule.severity})
              <span className="fg-sub">{rule.description}</span>
            </span>
          </label>
        ))}
      </fieldset>
      <div className="fg-field-tip">
        <Field
          label="Schützenswerte Zonen"
          hint="Namen von Interfaces oder Zonen, eine je Zeile, z. B. dmz-server. Gilt auf allen Geräten."
        >
          {(control) => (
            <textarea
              {...control}
              rows={3}
              value={zones}
              spellCheck={false}
              onChange={(event) => setZones(event.target.value)}
            />
          )}
        </Field>
        <InfoTip term="fortigate.schuetzenswert" />
      </div>
      <Field
        label="Zeitraum für „keine Treffer“ und „unbenutzt“"
        hint="Ab dann gibt es einen Hinweis zu Policies ohne Treffer und zu unbenutzten Objekten."
      >
        {(control) => (
          <select
            {...control}
            value={days}
            onChange={(event) => setDays(Number(event.target.value))}
          >
            {data.unused_days_options.map((value) => (
              <option key={value} value={value}>
                {value} Tage
              </option>
            ))}
          </select>
        )}
      </Field>
      <div className="actions">
        <button type="submit" className="button button-primary" disabled={busy}>
          Prüfregeln speichern
        </button>
      </div>
      {confirmDialog}
    </form>
  );
}
