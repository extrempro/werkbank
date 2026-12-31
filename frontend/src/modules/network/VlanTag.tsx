import { Link } from "../../components/Link";
import { paletteClass } from "../../palette";
import { vlanPath, type VlanColored } from "./vlansApi";

/** Nummer eines VLANs auf seiner Farbe, daneben der Name. */
export function VlanMark({ vlan }: { vlan: VlanColored }) {
  // Ohne eigenen Namen heißt es „VLAN 20“, das steht mit der Nummer schon da
  const own = vlan.name !== `VLAN ${vlan.number}`;
  return (
    <>
      {!own && <span className="visually-hidden">VLAN</span>}
      {!own && <> </>}
      <b className={`vlan-number ${paletteClass(vlan.color)}`}>{vlan.number}</b>
      {own && <> </>}
      {own && <span className="vlan-name dns-wrap">{vlan.name}</span>}
    </>
  );
}

/** Ein VLAN mit Farbe, Nummer und Name; führt zum VLAN (design.md, „VLANs anzeigen“). */
export function VlanTag({ vlan, link = true }: { vlan: VlanColored; link?: boolean }) {
  return link ? (
    <Link to={vlanPath(vlan.id)} className="vlan-tag">
      <VlanMark vlan={vlan} />
    </Link>
  ) : (
    <span className="vlan-tag">
      <VlanMark vlan={vlan} />
    </span>
  );
}

/** Am Switch gelesene Nummer, zu der es noch kein VLAN gibt */
export function OpenVlan({ number }: { number: number }) {
  return (
    <span className="vlan-tag">
      <b className="vlan-number vlan-number-open">{number}</b>{" "}
      <span className="vlan-name">nicht angelegt</span>
    </span>
  );
}

/** Mehrere VLANs hintereinander, ab `limit` nur noch als Zahl. */
export function VlanTags({
  vlans,
  limit = Number.MAX_SAFE_INTEGER,
  open = [],
}: {
  vlans: readonly VlanColored[];
  limit?: number;
  /** Nummern ohne VLAN; sie stehen immer da */
  open?: readonly number[];
}) {
  if (vlans.length + open.length === 0) {
    return <span className="budget-muted">–</span>;
  }
  return (
    <ul className="vlan-tags">
      {vlans.slice(0, limit).map((vlan) => (
        <li key={vlan.id}>
          <VlanTag vlan={vlan} />
        </li>
      ))}
      {open.map((number) => (
        <li key={`offen-${number}`}>
          <OpenVlan number={number} />
        </li>
      ))}
      {vlans.length > limit && <li className="small">+ {vlans.length - limit} weitere</li>}
    </ul>
  );
}
