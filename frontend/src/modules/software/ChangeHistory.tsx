/** Verlauf der Nutzerliste: Zu- und Abgänge und Entscheidungen, neueste zuerst (12 Monate). */
import { useEffect, useState } from "react";
import { errorText, formatDateTime } from "../../api";
import { Loading } from "../../components/Loading";
import { PersonName } from "../../components/PersonName";
import { fetchChanges, type PersonChange } from "./api";

function sentence(change: PersonChange): string {
  const quoted = change.detail ? `„${change.detail}“` : "";
  switch (change.kind) {
    case "zugang":
      return change.source === "gruppe"
        ? "neu in der Gruppe"
        : change.source === "umstellung"
          ? "aus der Gruppe übernommen, beim Umstellen"
          : "in die Liste aufgenommen";
    case "abgang":
      return change.source === "gruppe"
        ? "nicht mehr in der Gruppe"
        : change.source === "umstellung"
          ? "nicht in der Gruppe, beim Umstellen entfallen"
          : change.source === "entra"
            ? "entfallen, das Konto ist in Entra gelöscht"
            : "aus der Liste genommen";
    case "verschoben_hin":
      return `verschoben von ${quoted}`;
    case "verschoben_weg":
      return `verschoben nach ${quoted}`;
    case "bewusst":
      return `bewusst so gelassen: ${change.detail}`;
    case "wieder_offen":
      return "wieder geöffnet";
    case "folgt_gruppe":
      return "Die Liste folgt ab hier der Gruppe.";
    case "zahl":
      return `In Benutzung: ${change.detail}`;
    case "von_hand":
      return "Die Liste wird ab hier von Hand geführt.";
  }
}

export function ChangeHistory({
  softwareId,
  quotaId,
  oid,
  round,
}: {
  softwareId: number;
  quotaId: number;
  /** Nur diese Person (im Prüfblatt); sonst das ganze Kontingent */
  oid?: string;
  /** Ändert sich nach jeder Änderung, damit der Verlauf neu lädt */
  round: unknown;
}) {
  const [data, setData] = useState<{ total: number; items: PersonChange[] } | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let active = true;
    fetchChanges(softwareId, quotaId, { oid }).then(
      (next) => {
        if (active) {
          setData(next);
          setFailed(null);
        }
      },
      (problem: unknown) =>
        active && setFailed(errorText(problem, "Der Verlauf ließ sich nicht laden.")),
    );
    return () => {
      active = false;
    };
  }, [softwareId, quotaId, oid, round]);

  if (failed) {
    return (
      <p role="alert" className="hint-box hint-bad">
        {failed}
      </p>
    );
  }
  if (!data) {
    return <Loading />;
  }
  if (data.items.length === 0) {
    return <p className="small">Noch keine Einträge.</p>;
  }
  const more = () => {
    setBusy(true);
    fetchChanges(softwareId, quotaId, { oid, offset: data.items.length })
      .then((next) => {
        const known = new Set(data.items.map((item) => item.id));
        setData({
          total: next.total,
          items: [...data.items, ...next.items.filter((item) => !known.has(item.id))],
        });
      })
      .catch((problem: unknown) =>
        setFailed(errorText(problem, "Der Verlauf ließ sich nicht laden.")),
      )
      .finally(() => setBusy(false));
  };
  return (
    <>
      <ol className="sw-history">
        {data.items.map((change) => (
          <li key={change.id}>
            <span className="small nowrap">{formatDateTime(change.at)}</span>
            <div>
              {!oid && change.oid && (
                <PersonName oid={change.oid} name={change.name} size="small" />
              )}
              <span>{sentence(change)}</span>
              {change.by_name && (
                <span className="sw-history-by small">
                  durch{" "}
                  <PersonName oid={change.by_oid || null} name={change.by_name} size="small" />
                </span>
              )}
              {change.confirmed_at && (
                <span className="sw-history-by small">
                  bestätigt am {formatDateTime(change.confirmed_at)} durch{" "}
                  <PersonName
                    oid={change.confirmed_by_oid || null}
                    name={change.confirmed_by_name}
                    size="small"
                  />
                </span>
              )}
              {change.pending && <span className="pill pill-todo">noch nicht bestätigt</span>}
            </div>
          </li>
        ))}
      </ol>
      {data.items.length < data.total && (
        <button type="button" className="button button-secondary" disabled={busy} onClick={more}>
          Weitere anzeigen ({data.items.length} von {data.total})
        </button>
      )}
    </>
  );
}
