import type { ReactNode } from "react";
import type { Service } from "./api";

/** Kopf einer Seite der Lizenzverwaltung. */
export function LicensingHead({
  title,
  sub,
  actions,
}: {
  title: string;
  sub: string;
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

/** Dienste eines Pakets als kurze Liste: an mit Haken, aus durchgestrichen. */
export function ServiceList({ services }: { services: readonly Service[] }) {
  if (services.length === 0) {
    return <span className="small">–</span>;
  }
  return (
    <ul className="lz-services" aria-label="Dienste">
      {services.map((service) => (
        <li key={service.name} className={service.on ? "lz-on" : "lz-off"}>
          <span aria-hidden="true">{service.on ? "✓ " : "✕ "}</span>
          {service.name}
          <span className="visually-hidden">{service.on ? ", an" : ", aus"}</span>
        </li>
      ))}
    </ul>
  );
}
