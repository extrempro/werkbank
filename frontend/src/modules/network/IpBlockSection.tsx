import { useState } from "react";
import { DeviceMark } from "./BehindDevice";
import type { Selection } from "../../components/Bulk";
import { CopyButton } from "../../components/CopyButton";
import { DeptTag } from "../../components/DeptTag";
import { PHONE_QUERY, useMediaQuery } from "../../components/FilterBar";
import { HeadCard, HeadFacts, HeadFigure, HeadFigures } from "../../components/HeadCard";
import { Icon, type IconName } from "../../components/Icon";
import { Link } from "../../components/Link";
import { NAME_TABLE_LIMIT, NameList } from "../../components/NameList";
import { rowLink } from "../../components/rowLink";
import { ShowMore, useShowMore } from "../../components/ShowMore";
import { siteMark, type SiteOption } from "../../components/SiteTag";
import { SortHeader, type SortGroup } from "../../components/SortGroup";
import { TodoPill } from "../../components/TodoPanel";
import {
  edgeLabel,
  ipv4Range,
  type FreeUse,
  type IpAddress,
  type IpBlock,
  type IpSort,
  type Purpose,
} from "./ipsApi";
import { UsageBar } from "./UsageBar";

/** Zusammenhängender freier Bereich; eine einzelne Adresse, wenn DNS oder Firewall sie nutzt */
export interface FreeRange {
  from: string;
  to: string;
  count: number;
  use: FreeUse | null;
}

/** Eine Zeile: eingetragene Adresse oder freier Bereich */
export type BlockLine = { item: IpAddress; range: null } | { item: null; range: FreeRange };

const single = (address: string, use: FreeUse | null): FreeRange => ({
  from: address,
  to: address,
  count: 1,
  use,
});

/** Adressen und freie Bereiche in der Reihenfolge des Blocks. Netz- und Broadcast-Adresse stehen
 *  nur da, wenn sie eingetragen oder genutzt sind. */
export function blockLines(block: IpBlock, rows: readonly IpAddress[]): BlockLine[] {
  const all = ipv4Range(block.cidr);
  const items = new Map(rows.map((item) => [item.address, item]));
  const uses = new Map(block.free_used.map((use) => [use.address, use]));
  const lines: BlockLine[] = [];
  let gap: FreeRange | null = null;
  for (const address of all) {
    const item = items.get(address);
    const use = uses.get(address) ?? null;
    if (item) {
      lines.push({ item, range: null });
      gap = null;
    } else if (use) {
      lines.push({ item: null, range: single(address, use) });
      gap = null;
    } else if (edgeLabel(block.cidr, address, all)) {
      gap = null;
    } else if (gap) {
      gap.to = address;
      gap.count += 1;
    } else {
      gap = single(address, null);
      lines.push({ item: null, range: gap });
    }
  }
  return lines;
}

/** Erste Adresse, die weder eingetragen ist noch von DNS oder Firewall genutzt wird */
export const nextFree = (block: IpBlock, taken: readonly IpAddress[]): string | null =>
  blockLines(block, taken).find(({ range }) => range && !range.use)?.range?.from ?? null;

const STEP = 200;
const lastPart = (address: string) => address.slice(address.lastIndexOf("."));
const rangeText = ({ from, to, count }: FreeRange) =>
  count === 1 ? from : `${from} bis ${lastPart(to)}`;

function FillIn({
  icon,
  cidr,
  text,
  onEdit,
}: {
  icon: IconName;
  cidr: string;
  text: string;
  onEdit: () => void;
}) {
  return (
    <button
      type="button"
      className="button button-ghost button-dense with-icon"
      aria-label={`${text}, ${cidr}`}
      onClick={onEdit}
    >
      <Icon name={icon} small />
      {text}
    </button>
  );
}

/** Kopf eines Blocks. Am Handy stehen mehrere untereinander, darum dort nur das Wichtigste. */
function BlockHead({
  block,
  taken,
  sites,
  hasDepartments,
  canEdit,
  onEdit,
}: {
  block: IpBlock;
  taken: readonly IpAddress[];
  sites: readonly SiteOption[];
  hasDepartments: boolean;
  canEdit: boolean;
  onEdit: () => void;
}) {
  const phone = useMediaQuery(PHONE_QUERY);
  const [open, setOpen] = useState(false);
  const { contract, department } = block;
  const site = siteMark(sites, block.site);
  const free = block.tiles ? nextFree(block, taken) : null;
  const fill = { cidr: block.cidr, onEdit };
  const rest = [block.provider, contract, block.updated_by, block.note].some(Boolean);
  const full = !phone || open;
  return (
    <HeadCard
      icon="netzwerk"
      title={
        <h2 id={`ip-block-${block.id}`} className="mono dns-wrap">
          {block.cidr}
        </h2>
      }
      sub={block.label || "ohne Bezeichnung"}
      actions={
        <>
          <HeadFigures>
            <HeadFigure label="Belegung" wide>
              {block.tiles ? (
                <UsageBar
                  used={block.used}
                  usable={block.usable}
                  free={block.usable - block.used}
                />
              ) : (
                `${block.used === 1 ? "1 Adresse" : `${block.used} Adressen`} eingetragen`
              )}
            </HeadFigure>
            {block.tiles && (
              <HeadFigure label="Nächste freie Adresse">
                {free ? (
                  <>
                    <span className="mono dns-wrap">{free}</span>
                    <CopyButton value={free} label={`Adresse ${free} kopieren`} />
                  </>
                ) : (
                  "keine"
                )}
              </HeadFigure>
            )}
          </HeadFigures>
          {canEdit && (
            <button
              type="button"
              className="button button-secondary with-icon"
              aria-label={`Block bearbeiten, ${block.cidr}`}
              onClick={onEdit}
            >
              <Icon name="bearbeiten" small />
              <span className="ip-block-word">Bearbeiten</span>
            </button>
          )}
        </>
      }
    >
      <div className="ip-block-band">
        <HeadFacts
          sites={site ? [site] : []}
          at={
            !site &&
            canEdit &&
            sites.length > 0 && <FillIn icon="ort-standort" text="Standort wählen" {...fill} />
          }
          owner={
            department || (hasDepartments && !canEdit) ? (
              <DeptTag department={department} none="ohne Abteilung" />
            ) : (
              hasDepartments && <FillIn icon="stellen" text="Abteilung wählen" {...fill} />
            )
          }
          facts={
            full
              ? [
                  block.provider !== "" && { label: "Provider", value: block.provider },
                  contract && {
                    label: "Vertrag",
                    value:
                      contract.title && contract.link ? (
                        <Link to={contract.link}>{contract.title}</Link>
                      ) : (
                        "verknüpft (kein Zugriff aufs IT-Budget)"
                      ),
                  },
                ]
              : []
          }
          changed={full ? block : undefined}
          note={full ? block.note : null}
        />
        {phone && rest && (
          <button
            type="button"
            className="button button-ghost button-dense with-icon"
            aria-expanded={open}
            aria-label={`${open ? "Weniger" : "Mehr"} zu ${block.cidr}`}
            onClick={() => setOpen(!open)}
          >
            <Icon name={open ? "pfeil-hoch" : "pfeil-runter"} small />
            {open ? "Weniger" : "Mehr"}
          </button>
        )}
      </div>
    </HeadCard>
  );
}

/** Ein Block: Kopf mit Belegung, darunter seine Adressen und freien Bereiche. */
export function IpBlockSection({
  block,
  rows,
  taken,
  uses,
  free,
  resetKey,
  sort,
  purposes,
  sites,
  hasDepartments,
  canEdit,
  selection,
  selected,
  onOpen,
}: {
  block: IpBlock;
  /** Eingetragene Adressen, gefiltert und sortiert */
  rows: readonly IpAddress[];
  /** Alle eingetragenen Adressen des Blocks, auch ausgefilterte */
  taken: readonly IpAddress[];
  /** Nicht eingetragene, aber genutzte Adressen, die zur Suche passen */
  uses: readonly FreeUse[];
  /** Freie Bereiche zeigen: nur ohne Suche und nach Adresse sortiert */
  free: boolean;
  resetKey: string;
  sort: SortGroup<IpSort, "keine">;
  purposes: Record<Purpose, string>;
  sites: readonly SiteOption[];
  /** Gibt es Abteilungen zur Auswahl? */
  hasDepartments: boolean;
  canEdit: boolean;
  selection: Selection;
  selected: number | null;
  onOpen: (key: string) => void;
}) {
  const more = useShowMore(STEP, resetKey);
  const lines: BlockLine[] =
    free && block.tiles
      ? blockLines(block, rows)
      : [
          ...rows.map((item) => ({ item, range: null })),
          ...uses.map((use) => ({ item: null, range: single(use.address, use) })),
        ];
  const visible = lines.slice(0, more.limit);
  const ids = visible.flatMap((line) => (line.item ? [line.item.id] : []));
  return (
    <section className="panel ip-block" aria-labelledby={`ip-block-${block.id}`}>
      <BlockHead
        block={block}
        taken={taken}
        sites={sites}
        hasDepartments={hasDepartments}
        canEdit={canEdit}
        onEdit={() => onOpen(`block-${block.id}`)}
      />
      {lines.length === 0 ? (
        <p className="panel-empty">Es ist noch keine Adresse eingetragen.</p>
      ) : (
        <div
          className="table-wrap card-wrap table-sticky table-adapt"
          tabIndex={0}
          role="region"
          aria-label={`Adressen in ${block.cidr}`}
        >
          <table className="table-cards ip-table">
            <caption className="visually-hidden">Adressen in {block.cidr}</caption>
            <thead>
              <tr>
                {canEdit && (
                  <th scope="col" className="col-pick">
                    {ids.length > 0 && (
                      <input
                        type="checkbox"
                        className="check"
                        aria-label={`Alle angezeigten Adressen in ${block.cidr} auswählen`}
                        checked={ids.every((id) => selection.has(id))}
                        onChange={(event) =>
                          ids.forEach((id) => selection.toggle(id, event.target.checked))
                        }
                      />
                    )}
                  </th>
                )}
                <SortHeader state={sort} sortKey="adresse">
                  Adresse
                </SortHeader>
                <SortHeader state={sort} sortKey="zweck">
                  Wofür
                </SortHeader>
                <th scope="col">Gerät und Ziel intern</th>
                <th scope="col">Namen im DNS</th>
              </tr>
            </thead>
            <tbody>
              {visible.map((line) =>
                line.item ? (
                  <AddressRow
                    key={line.item.id}
                    item={line.item}
                    purposes={purposes}
                    canEdit={canEdit}
                    selection={selection}
                    selected={selected === line.item.id}
                    onOpen={onOpen}
                  />
                ) : (
                  <FreeRow
                    key={line.range.from}
                    range={line.range}
                    canEdit={canEdit}
                    onOpen={onOpen}
                  />
                ),
              )}
            </tbody>
          </table>
        </div>
      )}
      <ShowMore shown={visible.length} total={lines.length} onMore={more.more} onAll={more.all} />
    </section>
  );
}

function TargetCell({ item }: { item: IpAddress }) {
  const { device, state } = item.behind;
  const target = item.target && <span className="mono">{item.target}</span>;
  if (device) {
    const port = device.port && `Anschluss ${device.port}`;
    return (
      <DeviceMark
        behind={item.behind}
        sub={target || [device.kind_text, port].filter(Boolean).join(" · ")}
      />
    );
  }
  if (!target) {
    return state === "verdeckt" ? (
      <DeviceMark behind={item.behind} />
    ) : (
      <span className="budget-muted">–</span>
    );
  }
  return (
    <>
      {target}
      <div className="cell-sub">
        {state === "verdeckt" ? "Gerät verknüpft, nicht sichtbar" : "kein Gerät"}
      </div>
    </>
  );
}

function AddressRow({
  item,
  purposes,
  canEdit,
  selection,
  selected,
  onOpen,
}: {
  item: IpAddress;
  purposes: Record<Purpose, string>;
  canEdit: boolean;
  selection: Selection;
  selected: boolean;
  onOpen: (key: string) => void;
}) {
  const open = () => onOpen(`ip-${item.id}`);
  return (
    <tr
      data-klaeren={item.hints.length > 0 ? "" : undefined}
      {...rowLink({ onOpen: open, selected })}
    >
      {canEdit && (
        <td className="col-pick">
          <input
            type="checkbox"
            className="check"
            aria-label={`${item.address} auswählen`}
            checked={selection.has(item.id)}
            onChange={(event) => selection.toggle(item.id, event.target.checked)}
          />
        </td>
      )}
      <th scope="row">
        <div className="cell-with-pill">
          {" "}
          <button type="button" className="button-link link-title mono dns-wrap" onClick={open}>
            {item.address}
          </button>
          <TodoPill count={item.hints.length} />
        </div>{" "}
      </th>
      <td data-label="Wofür">
        {item.service || purposes[item.purpose]}
        {item.service && <div className="cell-sub">{purposes[item.purpose]}</div>}
      </td>
      <td data-label="Gerät und Ziel intern">
        <TargetCell item={item} />
      </td>
      <td data-label="Namen im DNS">
        {item.dns.names.length > 0 ? (
          <span className="mono dns-wrap">
            <NameList
              names={item.dns.names}
              open={false}
              limit={NAME_TABLE_LIMIT}
              label={`Namen von ${item.address}`}
            />
          </span>
        ) : (
          <span className="budget-muted">–</span>
        )}
      </td>
    </tr>
  );
}

function FreeRow({
  range,
  canEdit,
  onOpen,
}: {
  range: FreeRange;
  canEdit: boolean;
  onOpen: (key: string) => void;
}) {
  const { from, count, use } = range;
  const names = use?.dns.names ?? [];
  return (
    <tr className="ip-free" data-klaeren={use && use.hints.length > 0 ? "" : undefined}>
      {canEdit && <td className="col-pick" />}
      <th scope="row">
        <span className="mono dns-wrap">{rangeText(range)}</span>{" "}
        <TodoPill count={use?.hints.length ?? 0} />
      </th>
      <td data-label="Wofür" colSpan={2}>
        {use ? "frei, aber genutzt" : count === 1 ? "frei" : `${count} Adressen frei`}
      </td>
      <td data-label={names.length > 0 ? "Namen im DNS" : undefined}>
        <div className="ip-free-end">
          {names.length > 0 && (
            <span className="mono dns-wrap">
              <NameList
                names={names}
                open={false}
                limit={NAME_TABLE_LIMIT}
                label={`Namen von ${from}`}
              />
            </span>
          )}
          {(canEdit || use) && (
            <button
              type="button"
              className="button button-secondary button-dense"
              aria-label={`${canEdit ? "Eintragen" : "Ansehen"}, ${from}`}
              onClick={() => onOpen(`frei-${from}`)}
            >
              {canEdit ? "Eintragen" : "Ansehen"}
            </button>
          )}
        </div>
      </td>
    </tr>
  );
}
