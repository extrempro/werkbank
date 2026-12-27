import { createContext, useContext, type ReactNode } from "react";
import { Icon } from "../../components/Icon";
import { PageTabs } from "../../components/PageTabs";
import type { PlannedSplit, Service } from "./api";

/** Kopf einer Seite der Lizenzverwaltung. */
export function LicensingHead({
  title,
  sub,
  actions,
}: {
  title: ReactNode;
  sub: ReactNode;
  actions?: ReactNode;
}) {
  return (
    <header className="page-head fg-head">
      <div>
        <p className="module-label">Microsoft 365 › Lizenzverwaltung</p>
        <h1>{title}</h1>
        <p className="page-sub">{sub}</p>
      </div>
      {actions && <div className="fg-head-actions no-print">{actions}</div>}
    </header>
  );
}

/**
 * Kopf der Seiten unter „Zu klären“: überall dieselbe Überschrift, darunter die Reiter. Was der
 * Reiter zeigt, steht als eigene Überschrift über seinem Inhalt.
 */
export function ClarifyHead({
  title,
  sub,
  actions,
  note,
}: {
  /** Name des Reiters */
  title: ReactNode;
  sub: ReactNode;
  actions?: ReactNode;
  /** Hinweis für Personen, die nur einen Teil sehen */
  note?: ReactNode;
}) {
  return (
    <>
      <LicensingHead
        title="Zu klären"
        sub="Alles, was eine Entscheidung braucht, an einer Stelle. Die Werkbank ändert nichts in Entra."
        actions={actions}
      />
      {note}
      <PageTabs label="Zu klären" />
      <div className="tab-intro">
        <h2>{title}</h2>
        <p className="page-sub">{sub}</p>
      </div>
    </>
  );
}

/** „Geplant setzt sich zusammen aus“: Stellen, Kontingente und Konten ohne Stelle. */
export function PlannedSplitLines({ split }: { split: PlannedSplit }) {
  const count = (value: number) => value.toLocaleString("de-DE");
  return (
    <section aria-labelledby="lz-geplant-aus">
      <h3 id="lz-geplant-aus">Geplant setzt sich zusammen aus</h3>
      <dl className="lz-lines">
        <dt>Stellen</dt>
        <dd>{count(split.positions)}</dd>
        <dt className="lz-sub">davon frei, vorgehalten</dt>
        <dd>{count(split.free_positions)}</dd>
        {(split.handovers ?? 0) > 0 && (
          <>
            <dt className="lz-sub">davon doppelt, Übergabezeit</dt>
            <dd>{count(split.handovers ?? 0)}</dd>
          </>
        )}
        <dt>Kontingente</dt>
        <dd>{count(split.quotas)}</dd>
        <dt>Konten ohne Stelle</dt>
        <dd>{count(split.accounts)}</dd>
      </dl>
    </section>
  );
}

/** Gruppe für Dienste ohne bekannten Namen; steht immer am Ende und ist eingeklappt. */
const OTHER_GROUP = "Weitere (technische Namen)";

function ServiceItems({ services }: { services: readonly Service[] }) {
  return (
    <ul className="lz-services">
      {services.map((service) => (
        <li key={service.name} className={service.on ? "lz-on" : "lz-off"}>
          <Icon name={service.on ? "haken" : "schliessen"} small />
          {service.name}
          <span className="visually-hidden">{service.on ? ", an" : ", aus"}</span>
        </li>
      ))}
    </ul>
  );
}

/**
 * Dienste eines Pakets: oben, wie viele an und welche aus sind; die ganze Liste nach Gruppen
 * zum Aufklappen, technische Namen ohne Übersetzung darin noch einmal eingeklappt.
 */
export function ServiceList({ services }: { services: readonly Service[] }) {
  if (services.length === 0) {
    return <span className="small">–</span>;
  }
  const off = services.filter((service) => !service.on);
  const groups = new Map<string, Service[]>();
  for (const service of services) {
    const group = service.group || OTHER_GROUP;
    groups.set(group, [...(groups.get(group) ?? []), service]);
  }
  const named = [...groups.entries()].filter(([group]) => group !== OTHER_GROUP);
  const technical = groups.get(OTHER_GROUP) ?? [];
  return (
    <div className="lz-service-box">
      <p className="lz-service-sum">
        {services.length - off.length} an
        {off.length > 0 ? ` · ${off.length} aus` : " · alle an"}
      </p>
      {off.length > 0 && (
        <p className="lz-service-off">
          <span className="small">Aus: </span>
          {off.map((service) => service.name).join(", ")}
        </p>
      )}
      <details className="more lz-service-all">
        <summary>Alle {services.length} Dienste</summary>
        {named.map(([group, items]) => (
          <section key={group} className="lz-service-group" aria-label={group}>
            <h4>{group}</h4>
            <ServiceItems services={items} />
          </section>
        ))}
        {technical.length > 0 && (
          <details className="more lz-service-group">
            <summary>
              {OTHER_GROUP}: {technical.length}
              {technical.some((service) => !service.on)
                ? `, davon ${technical.filter((service) => !service.on).length} aus`
                : ""}
            </summary>
            <ServiceItems services={technical} />
          </details>
        )}
      </details>
    </div>
  );
}

/** Darf die Person ändern (Lizenz-Verwalter) oder nur lesen (`Lizenzen.Leser`)? */
export const LicensingEditContext = createContext(true);

export function useCanEditLicensing(): boolean {
  return useContext(LicensingEditContext);
}

/** Hinweis oben auf den Seiten der Lizenzverwaltung für Lesende. */
export function LicensingReadOnlyNote() {
  if (useCanEditLicensing()) {
    return null;
  }
  return (
    <p className="hint-box budget-readonly">
      <strong>Nur Lesezugriff.</strong> Du siehst Planung, Abgleich und gekaufte Lizenzen, kannst
      aber nichts ändern. Die Rolle kommt aus der Entra-Gruppe.
    </p>
  );
}

/** Zahl und ausgeschaltete Dienste in einer Zeile, für Listen. */
export function serviceSummary(services: readonly Service[]): string {
  if (services.length === 0) {
    return "–";
  }
  const off = services.filter((service) => !service.on).length;
  return off > 0 ? `${services.length - off} an · ${off} aus` : `${services.length} an`;
}
