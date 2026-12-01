import { useEffect, useState } from "react";
import { formatDateTime } from "../../api";
import { InfoTip } from "../../components/InfoTip";
import { Link } from "../../components/Link";
import { fetchInventoryLicense, type InventoryLicense } from "./api";
import { ServiceList } from "./shared";

const VIA_LABELS = {
  manuell: "von Hand verknüpft",
  person: "über die Person",
  kontingent: "über ein Kontingent",
} as const;

/** IT-Bestand › Stelle: geplante Lizenz, Stand in Entra und ob beides passt. */
export function InventoryLicenseBlock({ positionId }: { positionId: number }) {
  const [data, setData] = useState<InventoryLicense | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let active = true;
    fetchInventoryLicense(positionId).then(
      (result) => active && setData(result),
      () => active && setFailed(true),
    );
    return () => {
      active = false;
    };
  }, [positionId]);

  if (failed) {
    return null;
  }
  return (
    <section className="panel" aria-labelledby="stelle-lizenz">
      <div className="panel-head">
        <h2 id="stelle-lizenz">
          Lizenz <InfoTip term="lizenzen.bestand" />
        </h2>
        {data?.manage_path && <Link to={data.manage_path}>In der Lizenzverwaltung öffnen</Link>}
      </div>
      <div className="detail-body">
        {!data && <p role="status">Wird geladen …</p>}
        {data && data.via === null && data.groups.length === 0 && (
          <p className="small">Für diese Stelle ist in der Lizenzverwaltung nichts geplant.</p>
        )}
        {data && (data.via !== null || data.groups.length > 0) && (
          <dl className="lz-license-facts">
            <div>
              <dt>Geplant</dt>
              <dd>
                {data.planned_package ?? "keine Lizenz"}
                {data.planned_license && <span className="fg-sub">{data.planned_license}</span>}
                {data.via && <span className="fg-sub">{VIA_LABELS[data.via]}</span>}
              </dd>
            </div>
            <div>
              <dt>In Entra</dt>
              <dd>
                {data.groups.length ? data.groups.join(", ") : "in keiner Paketgruppe"}
                {data.enabled === false && (
                  <span className="fg-sub">
                    <span className="pill pill-bad">Konto deaktiviert</span>
                  </span>
                )}
                {data.fetched_at && (
                  <span className="fg-sub">Stand {formatDateTime(data.fetched_at)}</span>
                )}
              </dd>
            </div>
            {data.services.length > 0 && (
              <div>
                <dt>Dienste</dt>
                <dd>
                  <ServiceList services={data.services} />
                </dd>
              </div>
            )}
          </dl>
        )}
        {data && data.hints.length > 0 && (
          <div className="hint-box hint-bad">
            <strong>Planung und Entra passen nicht</strong>
            <ul>
              {data.hints.map((hint) => (
                <li key={hint}>{hint}</li>
              ))}
            </ul>
          </div>
        )}
        {data && data.via !== null && data.hints.length === 0 && data.fetched_at && (
          <p className="small">
            <span className="pill pill-ok">passt</span> Planung und Lizenzgruppe in Entra stimmen
            überein.
          </p>
        )}
      </div>
    </section>
  );
}
