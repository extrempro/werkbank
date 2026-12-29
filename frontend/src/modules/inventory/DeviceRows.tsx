import { useState, type ReactNode } from "react";
import { Link } from "../../components/Link";
import { PersonName } from "../../components/PersonName";
import { ShowMore, useShowMore } from "../../components/ShowMore";
import { hardwarePath, modelLabel, type HardwareSummary, type KindCount } from "./api";
import { kindSign, KindSign } from "./devices";
import { Icon } from "../../components/Icon";
import { WarrantyPill, warrantyState } from "./Warranty";

/** Ab so vielen Geräten lässt sich die Liste nach Art einschränken */
const FILTER_FROM = 11;
const STEP = 10;

/** „Notebook, 2 Monitore“ als Symbole; die Wörter stehen als Hinweis und für Screenreader dabei */
export function KindList({ kinds }: { kinds: readonly KindCount[] }) {
  if (kinds.length === 0) {
    return <span className="fg-sub">keine Geräte</span>;
  }
  const words = kinds
    .map(({ kind, count }) => (count === 1 ? kind : `${count} x ${kind}`))
    .join(", ");
  return (
    <span className="kind-list" title={words}>
      <span className="visually-hidden">{words}</span>
      {kinds.map(({ kind, count }) => (
        <span key={kind} aria-hidden="true">
          <Icon name={kindSign(kind)} />
          {count > 1 && <strong>{count}</strong>}
        </span>
      ))}
    </span>
  );
}

function DeviceRow({ device, extra }: { device: HardwareSummary; extra?: ReactNode }) {
  const warranty = warrantyState(device.warranty_end, device.warranty_status);
  const model = modelLabel(device);
  return (
    <li>
      <KindSign kind={device.kind} />
      <span className="asset-row-name">
        <Link to={hardwarePath(device.id)}>{device.name}</Link>
        <span className="fg-sub">
          {model === "–" ? device.kind : model}
          {extra && <> · {extra}</>}
        </span>
        {device.owner && (
          <span className="fg-sub">
            ausgegeben an <PersonName oid={device.owner_oid} name={device.owner} />
          </span>
        )}
      </span>
      {warranty?.tone === "todo" && (
        <WarrantyPill end={device.warranty_end} status={device.warranty_status} />
      )}
      <span className="mono small">{device.inventory_no ?? "ohne Inventurnummer"}</span>
    </li>
  );
}

/** Zeile der Vorlage, für die ein Gerät fehlt */
export function MissingRow({
  label,
  kind,
  count,
  onAssign,
}: {
  label: string;
  /** Eine passende Art, für das Symbol */
  kind: string;
  count: number;
  onAssign?: () => void;
}) {
  return (
    <li className="asset-row-missing">
      <KindSign kind={kind} />
      <span className="asset-row-name">
        <strong>{count > 1 ? `${count} x ${label} fehlen` : `${label} fehlt`}</strong>
        <span className="fg-sub">laut Vorlage</span>
      </span>
      {onAssign && (
        <button
          type="button"
          className="button button-secondary button-dense"
          aria-label={`${label} zuordnen`}
          onClick={onAssign}
        >
          Zuordnen
        </button>
      )}
    </li>
  );
}

/** Geräte als Zeilen: erst zehn, dann „Weitere anzeigen“; ab elf mit Auswahl nach Art. */
export function DeviceRows({
  devices,
  label,
  extra,
  before,
}: {
  devices: readonly HardwareSummary[];
  /** Wofür die Auswahl der Art gilt, z. B. „Arbeitsplatz AP-002“ */
  label: string;
  /** Zusatz je Gerät hinter dem Modell */
  extra?: (device: HardwareSummary) => ReactNode;
  /** Zeilen davor, z. B. was fehlt */
  before?: ReactNode;
}) {
  const [wanted, setWanted] = useState("");
  const kinds = [...new Set(devices.map((device) => device.kind))].sort((a, b) =>
    a.localeCompare(b, "de"),
  );
  // Verschwindet die Art (z. B. nach dem Zuordnen), gilt wieder „Alle“
  const kind = kinds.includes(wanted) ? wanted : "";
  const shown = devices.filter((device) => !kind || device.kind === kind);
  const paging = useShowMore(STEP, kind);
  return (
    <>
      {devices.length >= FILTER_FROM && kinds.length > 1 && (
        <label className="filter-field asset-kind-filter">
          Art
          <select
            aria-label={`Art, ${label}`}
            value={kind}
            onChange={(event) => setWanted(event.target.value)}
          >
            <option value="">Alle ({devices.length})</option>
            {kinds.map((name) => (
              <option key={name} value={name}>
                {name} ({devices.filter((device) => device.kind === name).length})
              </option>
            ))}
          </select>
        </label>
      )}
      <ul className="asset-rows" aria-label={label}>
        {!kind && before}
        {shown.slice(0, paging.limit).map((device) => (
          <DeviceRow key={device.id} device={device} extra={extra?.(device)} />
        ))}
      </ul>
      <ShowMore
        shown={Math.min(paging.limit, shown.length)}
        total={shown.length}
        onMore={paging.more}
        onAll={paging.all}
      />
    </>
  );
}
