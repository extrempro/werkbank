import { useEffect, useState } from "react";
import { formatDate } from "../inventory/api";
import { DeptTag } from "../../components/DeptTag";
import { InfoTip } from "../../components/InfoTip";
import { Link } from "../../components/Link";
import { PersonName } from "../../components/PersonName";
import { fetchBacklinks, pagePath, type Backlink } from "../doku/api";
import { CHECK_LABELS, KIND_LABELS, type Zone } from "./api";

const PAGES_MAX = 2;

/** Seiten der Doku, die auf die Zone verweisen; ohne eine steht nichts da */
function ZonePagesFact({ id }: { id: number }) {
  const [pages, setPages] = useState<Backlink[]>([]);
  useEffect(() => {
    let active = true;
    fetchBacklinks("zone", String(id)).then(
      (found) => active && setPages(found),
      // Ohne Zugang zur Dokumentation fehlt die Angabe
      () => undefined,
    );
    return () => {
      active = false;
    };
  }, [id]);
  return pages.length === 0 ? null : (
    <span>
      <span className="budget-muted">Doku</span>{" "}
      {pages.slice(0, PAGES_MAX).map((page, index) => (
        <span key={page.id}>
          {index > 0 && ", "}
          <Link to={pagePath(page.id)}>{page.title}</Link>
        </span>
      ))}
      {pages.length > PAGES_MAX && ` + ${pages.length - PAGES_MAX} weitere`}
    </span>
  );
}

/** Angaben einer Zone in einer Zeile unter ihrem Namen; was leer ist, fehlt */
export function ZoneFacts({ zone }: { zone: Zone }) {
  return (
    <div className="zone-facts">
      {zone.department && <DeptTag department={zone.department} small />}
      <span>
        {KIND_LABELS[zone.kind]} · {CHECK_LABELS[zone.check]}
      </span>
      {zone.provider && (
        <span>
          <span className="budget-muted">Anbieter</span> {zone.provider}
        </span>
      )}
      {zone.contract && (
        <span>
          <span className="budget-muted">Vertrag</span>{" "}
          {zone.contract.title && zone.contract.link ? (
            <Link to={zone.contract.link}>{zone.contract.title}</Link>
          ) : (
            "verknüpft (kein Zugriff aufs IT-Budget)"
          )}
        </span>
      )}
      {zone.default_ttl !== null && (
        <span>
          <span className="budget-muted">TTL</span> {zone.default_ttl} s <InfoTip term="netz.ttl" />
        </span>
      )}
      <ZonePagesFact id={zone.id} />
      {zone.updated_by && (
        <span className="zone-facts-person">
          <span className="budget-muted">Geändert</span>
          <PersonName name={zone.updated_by} oid={zone.updated_by_oid} />
          <span className="budget-muted">{formatDate(zone.updated_at)}</span>
        </span>
      )}
      {zone.note && <span>{zone.note}</span>}
    </div>
  );
}
