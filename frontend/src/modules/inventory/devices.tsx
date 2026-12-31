/* Gemeinsames der Seiten Hardware, Arbeitsplätze und Stellen: Symbol je Geräteart, Stand eines
   Geräts, kurze Aufzählung in einer Zelle. */
import { useState, type ReactNode } from "react";
import { Icon, type IconName } from "../../components/Icon";
import { SiteTag, type SiteMark } from "../../components/SiteTag";
import { formatDay, type DeviceReason, type DeviceUse, type HardwareSummary } from "./api";

/** Wörter im Namen der Art (in den Stammdaten frei wählbar) und das passende Symbol */
const SIGNS: readonly [RegExp, IconName][] = [
  [/dock|hub\b|replikator/, "dockingstation"],
  [/monitor|bildschirm|display|fernseher|\btv\b/, "monitor"],
  [/tablet|ipad/, "tablet"],
  [/notebook|laptop|convertible|ultrabook/, "notebook"],
  [/headset|kopfhörer/, "headset"],
  [/drucker|plotter|multifunktion|\bmfp\b|scanner/, "drucker"],
  [/telefon|handy|smartphone|iphone|mobil/, "telefon"],
  [/\bpc\b|desktop|workstation|thin ?client|rechner|computer|server/, "pc"],
];

export function kindSign(kind: string): IconName {
  const name = kind.toLowerCase();
  return SIGNS.find(([pattern]) => pattern.test(name))?.[1] ?? "geraet";
}

/** Symbol der Geräteart; der Name steht als Text daneben oder in `title`. */
export function KindSign({ kind, large = false }: { kind: string; large?: boolean }) {
  return (
    <span className={large ? "kind-sign kind-sign-large" : "kind-sign"} title={kind}>
      <Icon name={kindSign(kind)} />
      <span className="visually-hidden">{kind}</span>
    </span>
  );
}

const USES: Record<DeviceUse, { label: string; tone: string }> = {
  zugeordnet: { label: "in Benutzung", tone: "ok" },
  frei: { label: "frei", tone: "info" },
  verliehen: { label: "verliehen", tone: "todo" },
  reserviert: { label: "reserviert", tone: "neutral" },
  rack: { label: "im Rack", tone: "neutral" },
  ungeklaert: { label: "zu klären", tone: "todo" },
  ausgemustert: { label: "ausgemustert", tone: "neutral" },
};

export function UsePill({ use }: { use: DeviceUse }) {
  return <span className={`pill pill-${USES[use].tone}`}>{USES[use].label}</span>;
}

/** Offene Punkte an einem Gerät; geklärt werden sie im Verleih bzw. im Vorgang */
export const DEVICE_REASONS: Record<
  DeviceReason,
  { label: string; since: (day: string) => string }
> = {
  ueberfaellig: {
    label: "Rückgabe überfällig",
    since: (day) => `Rückgabe war am ${formatDay(day)} vereinbart`,
  },
  weg: {
    label: "Nicht mehr in NinjaOne",
    since: (day) => `Vorgang offen seit ${formatDay(day)}`,
  },
  rueckgabe: {
    label: "Rückgabe prüfen",
    since: (day) => `Vorgang offen seit ${formatDay(day)}`,
  },
};

/** Die ersten drei Einträge, dann „+ 21 weitere“; alle stehen im Detail. */
export function Few({ items, max = 3 }: { items: readonly ReactNode[]; max?: number }) {
  const rest = items.length - max;
  return (
    <>
      {items.slice(0, max)}
      {rest > 0 && <span className="small">+ {rest} weitere</span>}
    </>
  );
}

/** Auf der Detailseite: die ersten fünf, die übrigen auf Knopfdruck */
export function AllOf({ items }: { items: readonly ReactNode[] }) {
  const [all, setAll] = useState(false);
  return (
    <>
      {all ? items : items.slice(0, 5)}
      {items.length > 5 && (
        <button
          type="button"
          className="button button-ghost button-dense"
          aria-expanded={all}
          onClick={() => setAll(!all)}
        >
          {all ? "Weniger zeigen" : `Alle ${items.length} zeigen`}
        </button>
      )}
    </>
  );
}

/** Raum, darunter Etage und Standort als Marke */
export function RoomLines({
  room,
  floor,
  site,
}: {
  room: string | null | undefined;
  floor: string | null | undefined;
  site: SiteMark | null;
}) {
  if (!room) {
    return <span className="fg-sub">unbekannt</span>;
  }
  return (
    <>
      {room}
      {floor && <span className="fg-sub">{floor}</span>}
      {site && (
        <span className="site-tag-line">
          <SiteTag site={site} small />
        </span>
      )}
    </>
  );
}

/** Kurz, wem ein Gerät zugeordnet ist, wenn es niemand persönlich hat */
export function holderFallback(device: Pick<HardwareSummary, "holder">): string {
  return device.holder ? "unbesetzt" : "niemand";
}
