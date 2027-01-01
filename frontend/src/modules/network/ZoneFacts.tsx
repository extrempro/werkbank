import { useEffect, useState } from "react";
import { DeptTag } from "../../components/DeptTag";
import { HeadFacts } from "../../components/HeadCard";
import { Link } from "../../components/Link";
import { fetchBacklinks, pagePath, type Backlink } from "../doku/api";
import { CHECK_LABELS, KIND_LABELS, type Zone } from "./api";

const PAGES_MAX = 2;

/** Seiten der Doku, die auf die Zone verweisen; ohne eine steht nichts da */
function useZonePages(id: number): Backlink[] {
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
  return pages;
}

/** Angaben einer Zone im Kopf ihrer Seite; was leer ist, fehlt */
export function ZoneFacts({ zone }: { zone: Zone }) {
  const pages = useZonePages(zone.id);
  return (
    <HeadFacts
      owner={zone.department && <DeptTag department={zone.department} />}
      facts={[
        { label: "Art", value: `${KIND_LABELS[zone.kind]} · ${CHECK_LABELS[zone.check]}` },
        zone.provider !== "" && { label: "Anbieter", value: zone.provider },
        zone.contract && {
          label: "Vertrag",
          value:
            zone.contract.title && zone.contract.link ? (
              <Link to={zone.contract.link}>{zone.contract.title}</Link>
            ) : (
              "verknüpft (kein Zugriff aufs IT-Budget)"
            ),
        },
        zone.default_ttl !== null && {
          label: "TTL",
          info: "netz.ttl",
          value: `${zone.default_ttl} s`,
        },
        pages.length > 0 && {
          label: "Doku",
          value: (
            <span>
              {pages.slice(0, PAGES_MAX).map((page, index) => (
                <span key={page.id}>
                  {index > 0 && ", "}
                  <Link to={pagePath(page.id)}>{page.title}</Link>
                </span>
              ))}
              {pages.length > PAGES_MAX && ` + ${pages.length - PAGES_MAX} weitere`}
            </span>
          ),
        },
      ]}
      changed={zone}
      note={zone.note}
    />
  );
}
