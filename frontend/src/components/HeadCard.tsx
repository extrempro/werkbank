import type { ReactNode } from "react";
import { formatDate } from "../modules/inventory/api";
import type { HelpKey } from "../help/terms";
import { Icon, type IconName } from "./Icon";
import { InfoTip } from "./InfoTip";
import { PersonName } from "./PersonName";
import { SiteTag, type SiteMark } from "./SiteTag";

/**
 * Kopf einer Detailseite im IT-Bestand (docs/design.md, „Kopf der Detailseiten“): oben wer es ist
 * und was man tun kann, in der Mitte Kennzahlen (`HeadFigures`), unten die Verwaltung (`HeadFacts`).
 */
export function HeadCard({
  icon,
  sign,
  title,
  sub,
  more,
  actions,
  children,
}: {
  /** Symbol der Art; ohne steckt das Zeichen im Titel (VLAN: die Nummer) */
  icon?: IconName;
  /** Fertiges Zeichen statt `icon` */
  sign?: ReactNode;
  /** Die Überschrift der Seite (h1) */
  title: ReactNode;
  /** Art und Zusatz, leise neben dem Namen */
  sub: ReactNode;
  /** Unter dem Namen, z. B. ein Link zum selben Gerät in einem anderen Modul */
  more?: ReactNode;
  actions?: ReactNode;
  /** Kennzahlen und Band; fehlt, wenn es beides nicht gibt (Abteilung) */
  children?: ReactNode;
}) {
  return (
    <div className="head-card">
      <header className="page-head head-top">
        {icon ? (
          <span className="kind-sign kind-sign-large">
            <Icon name={icon} />
          </span>
        ) : (
          sign
        )}
        <div className="head-name">
          <div className="head-title">
            {title}
            <p className="page-sub dns-wrap">{sub}</p>
          </div>
          {more}
        </div>
        {actions && <div className="actions">{actions}</div>}
      </header>
      {children}
    </div>
  );
}

interface FactProps {
  label: string;
  info?: HelpKey;
  className?: string;
  children: ReactNode;
}

/** Name und Wert; `className` nur für die Lage in der Zeile */
function Fact({ label, info, className, children }: FactProps) {
  return (
    <div className={className}>
      <dt>
        {label}
        {info && <InfoTip term={info} />}
      </dt>
      <dd>{children}</dd>
    </div>
  );
}

/** Was man auf der Seite nachschlägt, als `HeadFigure`; gibt es nichts, entfällt die Reihe. */
export function HeadFigures({ children }: { children: ReactNode }) {
  return <dl className="head-figures">{children}</dl>;
}

/** Eine Kennzahl; `wide` für einen Balken */
export const HeadFigure = ({
  wide = false,
  ...rest
}: Omit<FactProps, "className"> & { wide?: boolean }) => (
  <Fact className={wide ? "is-wide" : undefined} {...rest} />
);

export interface HeadFact {
  label: string;
  info?: HelpKey;
  value: ReactNode;
}

/**
 * Angaben zur Verwaltung, auf jeder Seite in derselben Reihenfolge und mit denselben Wörtern. Eine
 * Seite nennt nur, was sie hat; was sie nicht kennt (`undefined`), fehlt.
 */
export function HeadFacts({
  sites,
  siteInfo,
  noSite,
  at,
  owner,
  department,
  area,
  areaInfo = "netz.bereich",
  facts = [],
  changed,
  note,
}: {
  /** Leer: keiner eingetragen */
  sites?: readonly SiteMark[];
  siteInfo?: HelpKey;
  noSite?: string;
  /** Genauer Ort hinter der Marke, z. B. Raum und Rack */
  at?: ReactNode;
  /** Wer zuständig ist */
  owner?: ReactNode;
  /** Wozu es gehört, wenn das keine Zuständigkeit ist (Stelle, Pool) */
  department?: ReactNode;
  area?: { name: string } | null;
  areaInfo?: HelpKey;
  /** Eigene Angaben der Seite; leere entfallen */
  facts?: readonly (HeadFact | null | false)[];
  changed?: { updated_by: string; updated_by_oid: string | null; updated_at: string };
  note?: string | null;
}) {
  return (
    <dl className="head-facts">
      {sites && (
        <Fact label="Standort" info={siteInfo}>
          {sites.map((site) => (
            <SiteTag key={site.name} site={site} />
          ))}
          {/* Ein Ort ohne Standort sagt genug */}
          {sites.length === 0 && !at && <SiteTag site={null} none={noSite} />}
          {at && <span>{at}</span>}
        </Fact>
      )}
      {owner && <Fact label="Zuständig">{owner}</Fact>}
      {department && <Fact label="Abteilung">{department}</Fact>}
      {area !== undefined && (
        <Fact label="Bereich" info={areaInfo}>
          {area?.name ?? "–"}
        </Fact>
      )}
      {facts.map(
        (fact) =>
          fact && (
            <Fact key={fact.label} label={fact.label} info={fact.info}>
              {fact.value}
            </Fact>
          ),
      )}
      {changed?.updated_by && (
        <Fact label="Geändert" className="head-changed">
          <PersonName name={changed.updated_by} oid={changed.updated_by_oid} />
          <span className="budget-muted">{formatDate(changed.updated_at)}</span>
        </Fact>
      )}
      {note && (
        <Fact label="Notiz" className="head-note">
          <span className="net-note">{note}</span>
        </Fact>
      )}
    </dl>
  );
}
