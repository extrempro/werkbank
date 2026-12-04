import { useState, type FormEvent } from "react";
import { Field, RequiredNote, Segmented } from "../components/Field";
import {
  errorText,
  saveAuditRetention,
  saveSmtpSettings,
  sendTestMail,
  type AdminSettings,
  type SmtpUpdate,
} from "../api";
import { CredentialWarnSettings } from "./CredentialWarnSettings";
import { NetboxSettings } from "./NetboxSettings";
import { ZabbixSettings } from "./ZabbixSettings";
import { PushSettings } from "./PushSettings";
import { TeamsSettings } from "./TeamsSettings";
import { ToolsInternetSettings } from "./ToolsInternetSettings";

type Message = { kind: "status" | "alert"; text: string };

const SECURITY_OPTIONS = [
  { value: "starttls", label: "STARTTLS (üblich auf Port 587)" },
  { value: "tls", label: "TLS von Anfang an (üblich auf Port 465)" },
  { value: "none", label: "Keine Verschlüsselung (nur internes Relay ohne Anmeldung)" },
];

/** Teile, die eine Seite der Verwaltung zeigt. */
export type SettingsPart =
  "smtp" | "aufbewahrung" | "teams" | "push" | "ablauf" | "netbox" | "zabbix" | "internet";

const ALL_PARTS: SettingsPart[] = [
  "smtp",
  "aufbewahrung",
  "teams",
  "push",
  "ablauf",
  "netbox",
  "zabbix",
  "internet",
];

interface GeneralSettingsProps {
  settings: AdminSettings;
  onChange: (settings: AdminSettings) => void;
  /** Ohne Angabe alle Teile. */
  parts?: SettingsPart[];
}

/** Verwaltung › Allgemein: SMTP-Server, Aufbewahrungsfrist des Audit-Logs, Vorlauf für Abläufe. */
export function GeneralSettings({ settings, onChange, parts = ALL_PARTS }: GeneralSettingsProps) {
  const smtp = settings.smtp;
  const [host, setHost] = useState(smtp.host);
  const [port, setPort] = useState(String(smtp.port));
  const [security, setSecurity] = useState<string>(smtp.security);
  const [username, setUsername] = useState(smtp.username);
  const [senderAddress, setSenderAddress] = useState(smtp.sender_address);
  const [senderName, setSenderName] = useState(smtp.sender_name);
  const [password, setPassword] = useState("");
  const [removePassword, setRemovePassword] = useState(false);
  const [smtpMessage, setSmtpMessage] = useState<Message | null>(null);
  const [days, setDays] = useState(String(settings.audit_retention_days));
  const [auditMessage, setAuditMessage] = useState<Message | null>(null);
  const [busy, setBusy] = useState(false);

  const onSaveSmtp = (event: FormEvent) => {
    event.preventDefault();
    const update: SmtpUpdate = {
      host: host.trim(),
      port: Number(port),
      security,
      username: username.trim(),
      sender_address: senderAddress.trim(),
      sender_name: senderName.trim(),
    };
    if (removePassword) {
      update.password = "";
    } else if (password !== "") {
      update.password = password;
    }
    setBusy(true);
    setSmtpMessage(null);
    saveSmtpSettings(update)
      .then((result) => {
        onChange(result);
        setPassword("");
        setRemovePassword(false);
        setSmtpMessage({ kind: "status", text: "Der SMTP-Server ist gespeichert." });
      })
      .catch((error: unknown) => {
        setSmtpMessage({
          kind: "alert",
          text: errorText(error, "Die Angaben konnten nicht gespeichert werden. Bitte prüf sie."),
        });
      })
      .finally(() => setBusy(false));
  };

  const onTest = () => {
    setBusy(true);
    setSmtpMessage(null);
    sendTestMail()
      .then((result) => {
        setSmtpMessage({
          kind: "status",
          text: `Die Testmail ist an ${result.recipient} unterwegs. Bitte sieh im Postfach nach.`,
        });
      })
      .catch((error: unknown) => {
        setSmtpMessage({
          kind: "alert",
          text: `Die Testmail konnte nicht gesendet werden: ${errorText(error, "unbekannter Fehler")}`,
        });
      })
      .finally(() => setBusy(false));
  };

  const onSaveAudit = (event: FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setAuditMessage(null);
    saveAuditRetention(Number(days))
      .then((result) => {
        onChange(result);
        setAuditMessage({ kind: "status", text: "Die Aufbewahrungsfrist ist gespeichert." });
      })
      .catch((error: unknown) => {
        setAuditMessage({
          kind: "alert",
          text: errorText(
            error,
            `Bitte trag eine Zahl zwischen ${settings.audit_retention_min} und ${settings.audit_retention_max} ein.`,
          ),
        });
      })
      .finally(() => setBusy(false));
  };

  return (
    <>
      {parts.includes("smtp") && (
        <section className="panel" aria-labelledby="smtp-titel">
          <div className="panel-head">
            <h3 id="smtp-titel">Mailversand (SMTP)</h3>
            <span className={smtp.host ? "pill pill-ok" : "pill pill-neutral"}>
              {smtp.host ? "eingerichtet" : "nicht eingerichtet"}
            </span>
          </div>
          <form className="detail-body settings-form" onSubmit={onSaveSmtp}>
            <p className="small">
              Über diesen Server versendet die Werkbank Mails, auch die Benachrichtigungen. Welche
              Benachrichtigungen jemand per Mail bekommt, stellt jede Person im Konto selbst ein.
            </p>
            <RequiredNote />
            <div className="form-grid">
              <Field label="Server" required>
                {(control) => (
                  <input
                    {...control}
                    required
                    type="text"
                    value={host}
                    maxLength={253}
                    autoComplete="off"
                    placeholder="smtp.example.com"
                    onChange={(event) => setHost(event.target.value)}
                  />
                )}
              </Field>
              <Field label="Port" required>
                {(control) => (
                  <input
                    {...control}
                    required
                    type="number"
                    value={port}
                    min={1}
                    max={65535}
                    onChange={(event) => setPort(event.target.value)}
                  />
                )}
              </Field>
              <Segmented
                label="Verschlüsselung"
                wide
                value={security}
                options={SECURITY_OPTIONS}
                onChange={setSecurity}
              />
              <Field label="Absenderadresse" required>
                {(control) => (
                  <input
                    {...control}
                    required
                    type="email"
                    value={senderAddress}
                    maxLength={320}
                    autoComplete="off"
                    placeholder="werkbank@example.com"
                    onChange={(event) => setSenderAddress(event.target.value)}
                  />
                )}
              </Field>
              <Field label="Absendername (freiwillig)">
                {(control) => (
                  <input
                    {...control}
                    type="text"
                    value={senderName}
                    maxLength={100}
                    autoComplete="off"
                    onChange={(event) => setSenderName(event.target.value)}
                  />
                )}
              </Field>
              <Field label="Benutzername (freiwillig)">
                {(control) => (
                  <input
                    {...control}
                    type="text"
                    value={username}
                    maxLength={320}
                    autoComplete="off"
                    onChange={(event) => setUsername(event.target.value)}
                  />
                )}
              </Field>
              <Field
                label={smtp.password_set ? "Neues Passwort" : "Passwort (freiwillig)"}
                hint={
                  <>
                    {!smtp.password_storage_available
                      ? "Auf dem Server fehlt die Schlüsseldatei „settings_key“. Ohne sie kann kein Passwort gespeichert werden (siehe Deployment-Anleitung)."
                      : smtp.password_set
                        ? "Ein Passwort ist gespeichert und wird nie angezeigt. Leer lassen, um es zu behalten."
                        : "Das Passwort liegt verschlüsselt in der Datenbank und wird nie angezeigt."}
                  </>
                }
              >
                {(control) => (
                  <input
                    {...control}
                    type="password"
                    value={password}
                    maxLength={500}
                    autoComplete="new-password"
                    disabled={!smtp.password_storage_available || removePassword}
                    onChange={(event) => setPassword(event.target.value)}
                  />
                )}
              </Field>
            </div>
            {smtp.password_set && (
              <label className="check-label">
                <input
                  type="checkbox"
                  className="check"
                  checked={removePassword}
                  onChange={(event) => setRemovePassword(event.target.checked)}
                />
                Gespeichertes Passwort löschen
              </label>
            )}
            <div className="actions">
              <button type="submit" className="button button-primary" disabled={busy}>
                SMTP-Server speichern
              </button>
              <button
                type="button"
                className="button button-secondary"
                disabled={busy || !smtp.host}
                onClick={onTest}
              >
                Testmail an mich senden
              </button>
            </div>
            {!smtp.host && (
              <p className="small">Die Testmail geht erst, wenn ein Server gespeichert ist.</p>
            )}
            {smtpMessage && (
              <p
                role={smtpMessage.kind}
                className={smtpMessage.kind === "alert" ? "hint-box hint-bad" : "hint-box"}
              >
                {smtpMessage.text}
              </p>
            )}
          </form>
        </section>
      )}

      {parts.includes("aufbewahrung") && (
        <section className="panel" aria-labelledby="aufbewahrung-titel">
          <div className="panel-head">
            <h3 id="aufbewahrung-titel">Audit-Log</h3>
            <span className="small">Aufbewahrung</span>
          </div>
          <form className="detail-body settings-form" onSubmit={onSaveAudit}>
            <RequiredNote />
            <Field
              label="Einträge löschen nach (Tage)"
              className="narrow"
              required
              hint={
                <>
                  Ältere Einträge löscht die Werkbank stündlich und endgültig. Erlaubt sind{" "}
                  {settings.audit_retention_min} bis {settings.audit_retention_max} Tage. Das
                  Protokoll der Evergreen-Vorgänge ist davon nicht betroffen.
                </>
              }
            >
              {(control) => (
                <input
                  {...control}
                  type="number"
                  value={days}
                  required
                  min={settings.audit_retention_min}
                  max={settings.audit_retention_max}
                  onChange={(event) => setDays(event.target.value)}
                />
              )}
            </Field>
            <div className="actions">
              <button type="submit" className="button button-primary" disabled={busy}>
                Aufbewahrung speichern
              </button>
            </div>
            {auditMessage && (
              <p
                role={auditMessage.kind}
                className={auditMessage.kind === "alert" ? "hint-box hint-bad" : "hint-box"}
              >
                {auditMessage.text}
              </p>
            )}
          </form>
        </section>
      )}

      {parts.includes("teams") && settings.teams && (
        <TeamsSettings teams={settings.teams} onChange={onChange} />
      )}
      {parts.includes("push") && settings.push && (
        <PushSettings push={settings.push} onChange={onChange} />
      )}
      {parts.includes("ablauf") && (
        <CredentialWarnSettings settings={settings} onChange={onChange} />
      )}
      {parts.includes("netbox") && <NetboxSettings />}
      {parts.includes("zabbix") && <ZabbixSettings />}
      {parts.includes("internet") && (
        <ToolsInternetSettings settings={settings} onChange={onChange} />
      )}
    </>
  );
}
