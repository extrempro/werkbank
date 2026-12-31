import { useEffect, useState } from "react";
import { errorText } from "../../api";
import { Loading } from "../../components/Loading";
import {
  AREA_PARAM,
  areaPicks,
  OWN_AREAS,
  PickField,
  SITE_PARAM,
  usePick,
} from "../../components/PickFilter";
import { INVENTORY_ROLES, NETZ_ROLES, RACK_ROLES } from "../../navigation";
import { replaceParams } from "../monitoring/fortigate/params";
import { fetchOverview, options, type Overview } from "./overviewApi";
import { StatisticsDetails } from "./StatisticsDetails";
import { StatisticsOverview } from "./StatisticsOverview";
import { StatisticsPlanning } from "./StatisticsPlanning";

type Tab = "ueberblick" | "planung" | "geraete";

const LABELS: Record<Tab, string> = {
  ueberblick: "Überblick",
  planung: "Planung",
  geraete: "Geräte im Detail",
};

const ID = /^[1-9]\d{0,8}$/;

const has = (roles: readonly string[], wanted: readonly string[]) =>
  roles.some((role) => wanted.includes(role));

/** Was die Filter nicht eingrenzen, damit niemand eine Zahl falsch liest */
function scopeNote(site: string, area: string): string {
  if (area) {
    return "Zu sehen ist nur, was einen Pflegebereich hat. Kabel und Anschlüsse zählen zum Bereich ihres Geräts.";
  }
  return site
    ? "Stellen, Software, Vorgänge, DNS-Zonen und öffentliche IPs haben keinen Standort und zählen immer ganz."
    : "";
}

/** IT-Bestand › Statistik: Überblick, Planung und Auswertungen der Geräte. */
export function InventoryStatisticsPage({ roles }: { roles: readonly string[] }) {
  const [siteParam, setSite] = usePick(SITE_PARAM);
  const [wanted, setArea] = usePick(AREA_PARAM);
  // Was hier kein Standort oder Bereich sein kann, zeigt alles statt eines Fehlers
  const site = ID.test(siteParam) ? siteParam : "";
  // Früher stand hier der Abschnitt der Seite („bereich=alter“); alte Links zeigen alles
  const area = wanted === OWN_AREAS || ID.test(wanted) ? wanted : "";
  const [tabParam, setTab] = usePick("reiter");
  const [data, setData] = useState<{ key: string; overview: Overview } | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const key = `${site}|${area}`;

  useEffect(() => {
    let active = true;
    fetchOverview(site, area).then(
      (overview) => {
        if (active) {
          setFailed(null);
          setData({ key: `${site}|${area}`, overview });
        }
      },
      (problem: unknown) =>
        active && setFailed(errorText(problem, "Die Statistik konnte nicht geladen werden.")),
    );
    return () => {
      active = false;
    };
  }, [site, area]);

  const tabs: Tab[] = [
    "ueberblick",
    ...(has(roles, [...NETZ_ROLES, ...RACK_ROLES]) ? (["planung"] as const) : []),
    ...(has(roles, INVENTORY_ROLES) ? (["geraete"] as const) : []),
  ];
  const tab = tabs.find((entry) => entry === tabParam) ?? "ueberblick";
  const overview = data?.overview;
  // Geräte im Bestand haben keinen Pflegebereich
  const withArea = overview !== undefined && overview.areas.length > 0 && tab !== "geraete";
  const note = scopeNote(site, withArea ? area : "");

  return (
    <div className="page page-wide stat-page">
      <header className="page-head stat-page-head">
        <div>
          <p className="module-label">IT-Bestand</p>
          <h1>Statistik</h1>
          <p className="page-sub">
            Der ganze IT-Bestand auf einen Blick. Jede Zahl öffnet die passende Liste.
          </p>
        </div>
        <button
          type="button"
          className="button button-secondary no-print"
          onClick={() => window.print()}
        >
          Drucken oder als PDF
        </button>
      </header>

      {overview && (overview.sites.length > 0 || withArea) && (
        <section className="panel stat-filters" aria-label="Filter">
          {overview.sites.length > 0 && (
            <PickField
              label="Standort"
              all="Alle Standorte"
              value={site}
              options={options(overview.sites)}
              onChange={setSite}
            />
          )}
          {withArea && (
            <PickField
              label="Pflegebereich"
              all="Alle Bereiche"
              value={area}
              options={areaPicks(overview.areas, overview.own_areas)}
              onChange={setArea}
            />
          )}
          {(site !== "" || (withArea && area !== "")) && (
            <button
              type="button"
              className="button button-secondary no-print"
              onClick={() => replaceParams({ [SITE_PARAM]: "", [AREA_PARAM]: "" })}
            >
              Filter aufheben
            </button>
          )}
          <p className="small stat-loading" role="status">
            {data?.key !== key ? "Wird aktualisiert …" : ""}
          </p>
        </section>
      )}

      {failed && (
        <p role="alert" className="hint-box hint-bad">
          {failed}
        </p>
      )}
      {!overview && !failed && <Loading page />}

      {overview && (
        <>
          {tabs.length > 1 && (
            <nav className="project-tabs no-print" aria-label="Bereiche der Statistik">
              {tabs.map((entry) => (
                <button
                  key={entry}
                  type="button"
                  className={entry === tab ? "project-tab project-tab-on" : "project-tab"}
                  aria-current={entry === tab ? "page" : undefined}
                  onClick={() => setTab(entry === "ueberblick" ? "" : entry)}
                >
                  {LABELS[entry]}
                </button>
              ))}
            </nav>
          )}
          {tab !== "ueberblick" && <h2 className="print-only">{LABELS[tab]}</h2>}
          <p className="stat-intro">{tab === "ueberblick" ? note : ""}</p>
          {tab === "ueberblick" && (
            <StatisticsOverview cards={overview.cards} bySite={overview.by_site} />
          )}
          {tab === "planung" && <StatisticsPlanning site={site} area={area} />}
          {tab === "geraete" && <StatisticsDetails site={site} onSite={setSite} />}
        </>
      )}
    </div>
  );
}
