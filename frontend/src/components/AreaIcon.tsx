import { Icon, type IconName } from "./Icon";

/** Symbol und Name je Bereich, wie in der Bereichsleiste (AreaIcon.test.tsx vergleicht beides). */
export const AREA_ICONS: Record<string, { icon: IconName; label: string }> = {
  m365: { icon: "m365", label: "Microsoft 365" },
  monitoring: { icon: "monitoring", label: "IT-Monitoring" },
  tickets: { icon: "tickets", label: "Tickets" },
  bestand: { icon: "bestand", label: "IT-Bestand" },
  doku: { icon: "doku", label: "Dokumentation" },
  budget: { icon: "budget", label: "IT-Budget" },
  projekte: { icon: "projekte", label: "IT-Projekte" },
  "it-tools": { icon: "werkzeuge", label: "IT-Tools" },
  verwaltung: { icon: "verwaltung", label: "Verwaltung" },
};

/**
 * Symbol des Bereichs vor einer Zeile, hergeleitet aus ihrem Ziel („/budget/…“). Rein schmückend:
 * Der Bereich steht zusätzlich als Text in der Zeile.
 */
export function AreaIcon({ link }: { link: string }) {
  const area = AREA_ICONS[link.split(/[/?#]/)[1] ?? ""];
  return (
    <span className="area-icon" title={area?.label}>
      <Icon name={area?.icon ?? "start"} />
    </span>
  );
}
