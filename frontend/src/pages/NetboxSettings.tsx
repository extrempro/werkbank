import { useEffect, useState, type FormEvent } from "react";
import { errorText } from "../api";
import { useConfirm } from "../components/ConfirmDialog";
import { Feedback } from "../components/Feedback";
import { Field } from "../components/Field";
import { Link } from "../components/Link";
import { FixedChoice, ListChoice } from "../components/ListChoice";
import {
  applyNetboxImport,
  fetchNetboxSettings,
  fetchNetzDnsSettings,
  previewNetboxImport,
  removeNetbox,
  saveNetboxSettings,
  saveNetzDnsSettings,
  testInternalServers,
  testNetbox,
  type NetboxImport,
  type NetboxSettings as Settings,
  type NetboxTest,
  type NetboxUpdate,
  type NetzDnsSettings as DnsSettings,
} from "../modules/network/adminApi";
import { EXCHANGE_PATH, NETZ_DNS_PATH } from "../navigation";

type Message = { kind: "status" | "alert"; text: string };

/** Verwaltung › Verbindungen: DNS-Abgleich und die Übernahme aus NetBox. */
export function NetboxSettings() {
  return (
    <>
      <NetzDnsPanel />
      <NetboxPanel />
    </>
  );
}

/** Resolver, TTL-Vergleich und Schalter des DNS-Abgleichs (IT-Bestand › Netz). */
function NetzDnsPanel() {
  const [stored, setStored] = useState<DnsSettings | null>(null);
  const [failed, setFailed] = useState(false);
  const [enabled, setEnabled] = useState(false);
  const [resolver, setResolver] = useState("");
  const [compareTtl, setCompareTtl] = useState(true);
  const [server1, setServer1] = useState("");
  const [server2, setServer2] = useState("");
  const [message, setMessage] = useState<Message | null>(null);
  const [busy, setBusy] = useState(false);

  const take = (settings: DnsSettings) => {
    setStored(settings);
    setEnabled(settings.enabled);
    setResolver(settings.resolver);
    setCompareTtl(settings.compare_ttl);
    setServer1(settings.internal_servers[0] ?? "");
    setServer2(settings.internal_servers[1] ?? "");
  };

  useEffect(() => {
    let active = true;
    fetchNetzDnsSettings().then(
      (settings) => {
        if (!active) {
          return;
        }
        // Ältere Server kennen den DNS-Abgleich im IT-Bestand noch nicht
        if (Array.isArray(settings.resolvers)) {
          take(settings);
        } else {
          setFailed(true);
        }
      },
      () => active && setFailed(true),
    );
    return () => {
      active = false;
    };
  }, []);

  if (failed) {
    return <p className="hint-box hint-bad">Der DNS-Abgleich konnte nicht geladen werden.</p>;
  }
  if (!stored) {
    return null;
  }

  const onSave = (event: FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setMessage(null);
    saveNetzDnsSettings({
      enabled,
      resolver,
      compare_ttl: compareTtl,
      internal_servers: [server1, server2].map((value) => value.trim()).filter(Boolean),
    })
      .then((settings) => {
        take(settings);
        setMessage({ kind: "status", text: "Der DNS-Abgleich ist gespeichert." });
      })
      .catch((error: unknown) =>
        setMessage({
          kind: "alert",
          text: errorText(error, "Die Angaben konnten nicht gespeichert werden."),
        }),
      )
      .finally(() => setBusy(false));
  };

  const onTestInternal = () => {
    setBusy(true);
    setMessage(null);
    testInternalServers()
      .then((result) => {
        const failed = result.servers.filter((item) => !item.ok);
        setMessage({
          kind: failed.length ? "alert" : "status",
          text: result.servers
            .map((item) => `${item.server}: ${item.message}`)
            .join(" ")
            .concat(` (geprüft mit der Zone ${result.zone})`),
        });
      })
      .catch((error: unknown) =>
        setMessage({
          kind: "alert",
          text: errorText(error, "Die DNS-Server ließen sich nicht prüfen."),
        }),
      )
      .finally(() => setBusy(false));
  };

  return (
    <section className="panel" aria-labelledby="netz-dns-titel">
      <div className="panel-head">
        <h3 id="netz-dns-titel">DNS-Abgleich (IT-Bestand › Netz)</h3>
        <span className={stored.enabled ? "pill pill-ok" : "pill pill-neutral"}>
          {stored.enabled ? "eingeschaltet" : "ausgeschaltet"}
        </span>
      </div>
      <form className="detail-body settings-form" onSubmit={onSave}>
        <p className="small">
          Alle 4 Stunden prüft die Werkbank die Einträge der{" "}
          <Link to={NETZ_DNS_PATH}>DNS-Zonen</Link> mit Prüfung: öffentliche über den Resolver,
          interne über die internen DNS-Server.
        </p>
        <FixedChoice
          label="Öffentlicher Resolver"
          wide
          value={resolver}
          options={stored.resolvers.map((entry) => ({ value: entry.id, label: entry.name }))}
          onChange={setResolver}
        />
        <label className="check-label">
          <input
            type="checkbox"
            className="check"
            checked={compareTtl}
            onChange={(event) => setCompareTtl(event.target.checked)}
          />
          TTL vergleichen (öffentlich größer als in der Zone gilt als Abweichung)
        </label>
        <Field
          label="Interner DNS-Server 1"
          hint="IP-Adresse, z. B. eines Domänencontrollers. Gefragt werden nur interne Zonen mit Prüfung „interne DNS-Server“, auf Port 53."
        >
          {(control) => (
            <input
              {...control}
              type="text"
              inputMode="decimal"
              className={`${control.className} mono`}
              value={server1}
              maxLength={45}
              autoComplete="off"
              spellCheck={false}
              placeholder="10.0.0.10"
              onChange={(event) => setServer1(event.target.value)}
            />
          )}
        </Field>
        <Field
          label="Interner DNS-Server 2 (freiwillig)"
          hint="Mit zwei Servern zeigt der Abgleich, wenn sie unterschiedlich antworten."
        >
          {(control) => (
            <input
              {...control}
              type="text"
              inputMode="decimal"
              className={`${control.className} mono`}
              value={server2}
              maxLength={45}
              autoComplete="off"
              spellCheck={false}
              placeholder="10.0.0.11"
              onChange={(event) => setServer2(event.target.value)}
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
          DNS-Abgleich einschalten
        </label>
        <div className="actions">
          <button type="submit" className="button button-primary" disabled={busy}>
            DNS-Abgleich speichern
          </button>
          <button
            type="button"
            className="button button-secondary"
            disabled={busy || stored.internal_servers.length === 0}
            onClick={onTestInternal}
          >
            DNS-Server prüfen
          </button>
        </div>
        <Feedback message={message} onClose={() => setMessage(null)} />
      </form>
    </section>
  );
}

/** NetBox: nur noch, um die Zonen einmalig in die Werkbank zu übernehmen. */
function NetboxPanel() {
  const [stored, setStored] = useState<{ settings: Settings; version: number } | null>(null);
  const [failed, setFailed] = useState(false);
  const [saved, setSaved] = useState<Message | null>(null);

  useEffect(() => {
    let active = true;
    fetchNetboxSettings().then(
      (settings) => active && setStored({ settings, version: 0 }),
      () => active && setFailed(true),
    );
    return () => {
      active = false;
    };
  }, []);

  if (failed) {
    return (
      <p className="hint-box hint-bad">Die Anbindung an NetBox konnte nicht geladen werden.</p>
    );
  }
  if (!stored) {
    return null;
  }
  const replace = (settings: Settings, text: string) => {
    setSaved({ kind: "status", text });
    setStored({ settings, version: stored.version + 1 });
  };
  return (
    <NetboxForm
      key={stored.version}
      stored={stored.settings}
      initialMessage={saved}
      onSaved={(settings) => replace(settings, "Die Anbindung an NetBox ist gespeichert.")}
      onRemoved={(settings) => replace(settings, "Die Anbindung an NetBox ist entfernt.")}
    />
  );
}

function NetboxForm({
  stored,
  initialMessage,
  onSaved,
  onRemoved,
}: {
  stored: Settings;
  initialMessage: Message | null;
  onSaved: (settings: Settings) => void;
  onRemoved: (settings: Settings) => void;
}) {
  const [url, setUrl] = useState(stored.url);
  const [token, setToken] = useState("");
  const [ca, setCa] = useState("");
  const [removeCa, setRemoveCa] = useState(false);
  const [viewId, setViewId] = useState<number | null>(stored.view_id);
  const [tested, setTested] = useState<NetboxTest | null>(null);
  const [preview, setPreview] = useState<NetboxImport | null>(null);
  const [message, setMessage] = useState<Message | null>(initialMessage);
  const [busy, setBusy] = useState(false);
  const [ask, confirmDialog] = useConfirm();
  const ready = stored.token_set && stored.url !== "";

  const onSave = (event: FormEvent) => {
    event.preventDefault();
    const update: NetboxUpdate = { url: url.trim(), view_id: viewId };
    if (token.trim()) {
      update.token = token.trim();
    }
    if (removeCa) {
      update.ca_pem = "";
    } else if (ca.trim()) {
      update.ca_pem = ca.trim();
    }
    setBusy(true);
    setMessage(null);
    saveNetboxSettings(update)
      .then(onSaved)
      .catch((error: unknown) => {
        setMessage({
          kind: "alert",
          text: errorText(error, "Die Angaben konnten nicht gespeichert werden. Bitte prüf sie."),
        });
        setBusy(false);
      });
  };

  const run = <T,>(call: () => Promise<T>, done: (result: T) => void, fail: string) => {
    setBusy(true);
    setMessage(null);
    call()
      .then(done)
      .catch((error: unknown) =>
        setMessage({ kind: "alert", text: `${fail}: ${errorText(error, "unbekannter Fehler")}` }),
      )
      .finally(() => setBusy(false));
  };

  const onTest = () =>
    run(
      testNetbox,
      (result) => {
        setTested(result);
        setMessage({
          kind: result.missing.length > 0 ? "alert" : "status",
          text:
            `Verbindung in Ordnung: NetBox ${result.version}, ${result.dns_plugin ? `Plugin netbox-dns ${result.dns_plugin}, ${result.zones} ${result.zones === 1 ? "Zone" : "Zonen"}` : "ohne das Plugin netbox-dns, DNS-Zonen lassen sich nicht übernehmen"}.` +
            (result.missing.length > 0
              ? ` Für „Aus NetBox holen“ darf der Token diese Listen nicht lesen: ${result.missing.join(", ")}.`
              : ""),
        });
      },
      "NetBox ist nicht erreichbar",
    );

  const onPreview = () =>
    run(previewNetboxImport, setPreview, "Die Zonen ließen sich nicht aus NetBox lesen");

  const newZones = preview?.zones.filter((zone) => !zone.exists) ?? [];
  const onApply = () =>
    ask(
      {
        title: "Zonen aus NetBox übernehmen?",
        text: `${newZones.length === 1 ? "1 Zone" : `${newZones.length} Zonen`} mit ${preview?.records ?? 0} Einträgen kommen in die Werkbank. Zonen, die es schon gibt, bleiben unverändert.`,
        action: "Übernehmen",
      },
      () =>
        applyNetboxImport()
          .then((result) => {
            setPreview(null);
            setMessage({
              kind: "status",
              text: `Übernommen: ${result.zones.filter((zone) => !zone.exists).length} Zonen mit ${result.records} Einträgen.`,
            });
          })
          .catch((error: unknown) =>
            setMessage({
              kind: "alert",
              text: errorText(error, "Die Zonen ließen sich nicht übernehmen."),
            }),
          ),
    );

  const onRemove = () =>
    ask(
      {
        title: "Verbindung zu NetBox entfernen?",
        text: "Adresse, Token und CA-Zertifikat werden gelöscht. Die übernommenen Zonen bleiben in der Werkbank.",
        action: "Entfernen",
        danger: true,
      },
      () =>
        removeNetbox()
          .then(onRemoved)
          .catch((error: unknown) =>
            setMessage({
              kind: "alert",
              text: errorText(error, "Die Verbindung ließ sich nicht entfernen."),
            }),
          ),
    );

  const views = tested?.views ?? [];

  return (
    <section className="panel" aria-labelledby="netbox-titel">
      <div className="panel-head">
        <h3 id="netbox-titel">NetBox (Übernahme)</h3>
        <span className={ready ? "pill pill-info" : "pill pill-neutral"}>
          {ready ? "verbunden" : "nicht eingerichtet"}
        </span>
      </div>
      <form className="detail-body settings-form" onSubmit={onSave}>
        <p className="small">
          Die DNS-Zonen pflegst du jetzt in der Werkbank. Hast du sie bisher in NetBox (Plugin
          netbox-dns) gepflegt, übernimmst du sie hier einmalig. Racks, Geräte, Anschlüsse und Kabel
          holst du über dieselbe Verbindung unter IT-Bestand ›{" "}
          <Link to={`${EXCHANGE_PATH}?reiter=import`}>Import und Export</Link>. Der Token braucht
          nur Leserecht. Ist alles übernommen, entfernst du die Verbindung.
          {stored.imported_at &&
            ` Zuletzt übernommen am ${new Date(stored.imported_at).toLocaleString("de-DE")}.`}
        </p>
        <Field label="Adresse von NetBox">
          {(control) => (
            <input
              {...control}
              type="url"
              value={url}
              maxLength={300}
              autoComplete="off"
              spellCheck={false}
              placeholder="https://netbox.example.com"
              onChange={(event) => setUrl(event.target.value)}
            />
          )}
        </Field>
        <Field
          label={stored.token_set ? "Neuer API-Token" : "API-Token"}
          hint={
            !stored.token_storage_available
              ? "Auf dem Server fehlt die Schlüsseldatei „settings_key“. Ohne sie kann kein Token gespeichert werden."
              : stored.token_set
                ? "Ein Token ist gespeichert und wird nie angezeigt. Leer lassen, um ihn zu behalten; bei einer neuen Adresse trag ihn neu ein."
                : "Der Token liegt verschlüsselt in der Datenbank und wird nie angezeigt."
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
              disabled={!stored.token_storage_available}
              onChange={(event) => setToken(event.target.value)}
            />
          )}
        </Field>
        <Field
          label={stored.ca_set ? "Neues CA-Zertifikat (PEM)" : "CA-Zertifikat (PEM, optional)"}
          hint={
            <>
              Nur nötig, wenn das Zertifikat von NetBox aus einer eigenen Zertifizierungsstelle
              stammt.
              {stored.ca_set && " Ein Zertifikat ist gespeichert. Leer lassen, um es zu behalten."}
            </>
          }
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
        {stored.ca_set && (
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
        <ListChoice
          label="View"
          none="Alle Views"
          unit="Views"
          placeholder="Name der View …"
          hint="Die Liste der Views füllt „Verbindung prüfen“."
          options={[
            ...(viewId !== null && !views.some((view) => view.id === viewId)
              ? [{ id: viewId, label: `View ${viewId}` }]
              : []),
            ...views.map((view) => ({ id: view.id, label: view.name })),
          ]}
          value={viewId === null ? "" : String(viewId)}
          onChange={(value) => setViewId(value === "" ? null : Number(value))}
        />
        <div className="actions">
          <button type="submit" className="button button-primary" disabled={busy}>
            NetBox speichern
          </button>
          <button
            type="button"
            className="button button-secondary"
            disabled={busy || !ready}
            onClick={onTest}
          >
            Verbindung prüfen
          </button>
          <button
            type="button"
            className="button button-secondary"
            disabled={busy || !ready}
            onClick={onPreview}
          >
            Übernahme ansehen
          </button>
          {stored.configured && (
            <button
              type="button"
              className="button button-secondary button-danger"
              disabled={busy}
              onClick={onRemove}
            >
              Verbindung entfernen
            </button>
          )}
        </div>
        {preview && (
          <div className="hint-box" role="status">
            <p>
              {newZones.length === 0
                ? "Alle Zonen aus NetBox gibt es schon in der Werkbank."
                : `${newZones.length === 1 ? "1 Zone" : `${newZones.length} Zonen`} mit ${preview.records} Einträgen kämen dazu${preview.inactive > 0 ? `, davon ${preview.inactive} nicht aktiv` : ""}.`}
              {preview.accepted > 0 &&
                ` ${preview.accepted} bewusst so gelassene Abweichungen bleiben erhalten.`}
            </p>
            <ul className="plain small">
              {preview.zones.map((zone) => (
                <li key={zone.name}>
                  <span className="mono">{zone.name}</span> · {zone.records} Einträge
                  {zone.exists && " · schon vorhanden, bleibt unverändert"}
                  {zone.unchecked && " · ohne Prüfung"}
                </li>
              ))}
            </ul>
            {preview.skipped.length > 0 && (
              <>
                <p className="small">Nicht übernommen:</p>
                <ul className="plain small">
                  {preview.skipped.map((line) => (
                    <li key={line}>{line}</li>
                  ))}
                </ul>
              </>
            )}
            {newZones.length > 0 && (
              <div className="actions">
                <button
                  type="button"
                  className="button button-primary"
                  disabled={busy}
                  onClick={onApply}
                >
                  Übernehmen
                </button>
              </div>
            )}
          </div>
        )}
        <Feedback message={message} onClose={() => setMessage(null)} />
      </form>
      {confirmDialog}
    </section>
  );
}
