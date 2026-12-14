import { useState } from "react";
import { errorText } from "../../api";
import { Feedback } from "../../components/Feedback";
import { InfoTip } from "../../components/InfoTip";
import {
  formatDate,
  formatDay,
  refreshLenovo,
  WARRANTY_SOON_DAYS,
  warrantyDaysLeft,
  type Hardware,
  type WarrantyStatus,
} from "./api";

/** Kurzer Stand der Garantie als Hinweis: läuft, endet bald, abgelaufen, keine Daten. */
export function warrantyState(
  end: string | null | undefined,
  status: WarrantyStatus | null | undefined,
  now = new Date(),
): { text: string; tone: "ok" | "todo" | "neutral" | "bad" } | null {
  if (end) {
    const days = warrantyDaysLeft(end, now);
    if (days < 0) {
      return { text: "abgelaufen", tone: "neutral" };
    }
    if (days <= WARRANTY_SOON_DAYS) {
      return { text: days === 0 ? "endet heute" : `endet in ${days} Tagen`, tone: "todo" };
    }
    return { text: "läuft", tone: "ok" };
  }
  if (!status) {
    return null;
  }
  if (status === "mehrdeutig") {
    return { text: "Seriennummer mehrdeutig", tone: "neutral" };
  }
  if (status === "fehler") {
    return { text: "Abruf fehlgeschlagen", tone: "bad" };
  }
  return { text: "keine Daten bei Lenovo", tone: "neutral" };
}

export function WarrantyPill({
  end,
  status,
}: {
  end: string | null | undefined;
  status: WarrantyStatus | null | undefined;
}) {
  const state = warrantyState(end, status);
  if (!state) {
    return null;
  }
  return <span className={`pill pill-${state.tone}`}>{state.text}</span>;
}

/** Reiter Technik: Garantie laut Lenovo Support-API, mit Abruf auf Zuruf. */
export function WarrantyPanel({
  device,
  canEdit,
  onChange,
}: {
  device: Hardware;
  canEdit: boolean;
  onChange: (device: Hardware) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ kind: "status" | "alert"; text: string } | null>(null);
  const warranty = device.warranty ?? null;
  const lenovo = (device.maker ?? "").trim().toLowerCase() === "lenovo";
  if (!warranty && !(canEdit && lenovo && device.serial)) {
    return null;
  }

  async function refresh() {
    setBusy(true);
    setMessage(null);
    try {
      const next = await refreshLenovo(device.id);
      onChange(next);
      const state = next.warranty;
      setMessage(
        !state || state.error
          ? { kind: "alert", text: "Die Abfrage bei Lenovo ist fehlgeschlagen." }
          : state.status === "ok"
            ? { kind: "status", text: "Die Garantie ist aktuell." }
            : { kind: "status", text: "Lenovo hat zu dieser Seriennummer keine Garantiedaten." },
      );
    } catch (error) {
      setMessage({
        kind: "alert",
        text: errorText(error, "Die Garantie konnte nicht bei Lenovo abgefragt werden."),
      });
    } finally {
      setBusy(false);
    }
  }

  const entries = warranty?.entries ?? [];
  return (
    <section className="panel" aria-labelledby="geraet-garantie">
      <div className="panel-head">
        <h2 id="geraet-garantie">
          Garantie <InfoTip term="bestand.garantie" />
        </h2>
        <WarrantyPill end={warranty?.ends_on} status={warranty?.status} />
      </div>
      <div className="detail-body tech-list">
        {!warranty ? (
          <p className="empty">Für dieses Gerät wurde die Garantie noch nicht abgefragt.</p>
        ) : (
          <>
            {warranty.ends_on && (
              <p>
                Garantie bis <strong>{formatDay(warranty.ends_on)}</strong>
              </p>
            )}
            {entries.length > 0 && (
              <div className="table-wrap">
                <table className="table">
                  <caption className="visually-hidden">Garantien laut Lenovo</caption>
                  <thead>
                    <tr>
                      <th scope="col">Garantie</th>
                      <th scope="col">Art</th>
                      <th scope="col">Beginn</th>
                      <th scope="col">Ende</th>
                    </tr>
                  </thead>
                  <tbody>
                    {entries.map((entry, index) => (
                      <tr key={`${entry.name}-${index}`}>
                        <td>{entry.name || "–"}</td>
                        <td>{entry.type || "–"}</td>
                        <td>{formatDay(entry.start)}</td>
                        <td>{formatDay(entry.end)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            {warranty.status !== "ok" && !warranty.ends_on && (
              <p className="small">
                {warranty.status === "mehrdeutig"
                  ? "Die Seriennummer gibt es bei Lenovo mehrfach. Mit einem Modell, das ein Maschinentyp ist, fragt die Werkbank genauer nach."
                  : "Lenovo hat zu dieser Seriennummer keine Garantiedaten."}
              </p>
            )}
            {(warranty.shipped_on ||
              warranty.purchased_on ||
              warranty.country ||
              warranty.mtm ||
              warranty.product) && (
              <dl className="facts">
                {warranty.shipped_on && (
                  <div>
                    <dt>Ausgeliefert</dt>
                    <dd>{formatDay(warranty.shipped_on)}</dd>
                  </div>
                )}
                {warranty.purchased_on && (
                  <div>
                    <dt>Gekauft laut Lenovo</dt>
                    <dd>{formatDay(warranty.purchased_on)}</dd>
                  </div>
                )}
                {warranty.country && (
                  <div>
                    <dt>Lieferland</dt>
                    <dd>{warranty.country}</dd>
                  </div>
                )}
                {warranty.mtm && (
                  <div>
                    <dt>Maschinentyp-Modell</dt>
                    <dd className="mono">{warranty.mtm}</dd>
                  </div>
                )}
                {warranty.product && (
                  <div>
                    <dt>Produkt laut Lenovo</dt>
                    <dd className="mono">{warranty.product}</dd>
                  </div>
                )}
              </dl>
            )}
            {warranty.status === "ok" && !warranty.mtm && warranty.mtm_error && (
              <p className="small">
                Ohne Maschinentyp-Modell gibt es keine Daten aus PSREF. {warranty.mtm_error}
              </p>
            )}
            {warranty.error && <p className="field-error">Letzter Abruf: {warranty.error}</p>}
            <p className="small">
              Stand {formatDate(warranty.checked_at)} · aus der Lenovo Support-API, gesendet wird
              nur die Seriennummer
            </p>
          </>
        )}
        {canEdit && lenovo && device.serial && (
          <p>
            <button
              type="button"
              className="button button-secondary"
              onClick={() => void refresh()}
              disabled={busy}
            >
              {busy ? "Wird abgefragt …" : "Jetzt bei Lenovo abfragen"}
            </button>
          </p>
        )}
        <Feedback message={message} onClose={() => setMessage(null)} />
      </div>
    </section>
  );
}
