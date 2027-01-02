import type { ReactNode } from "react";

/** Kompakter Kopf einer Listenseite: Titel, ein Satz, rechts Auswahl, Hauptknopf und „…“. Am Handy
 * bleibt nur der Titel neben den Knöpfen, damit die Liste früh beginnt. */
export function ListHead({
  module,
  title,
  sub,
  children,
}: {
  module: string;
  title: string;
  sub: string;
  children?: ReactNode;
}) {
  return (
    <header className="page-head project-head list-head">
      <div>
        <p className="module-label">{module}</p>
        <h1>{title}</h1>
        <p className="page-sub">{sub}</p>
      </div>
      {children && <div className="actions">{children}</div>}
    </header>
  );
}
