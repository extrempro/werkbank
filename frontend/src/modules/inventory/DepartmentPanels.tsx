import { useState, type ReactNode } from "react";
import { InfoTip } from "../../components/InfoTip";
import { Link } from "../../components/Link";
import { PersonName } from "../../components/PersonName";
import { rowLink } from "../../components/rowLink";
import { ShowMore, useShowMore } from "../../components/ShowMore";
import {
  INVENTORY_HARDWARE_PATH,
  INVENTORY_POSITIONS_PATH,
  INVENTORY_WORKPLACES_PATH,
  LICENSING_QUOTAS_PATH,
} from "../../navigation";
import { formatEuro } from "../budget/api";
import { softwarePath } from "../software/api";
import { KindList } from "./DeviceRows";
import { Few, holderFallback, KindSign } from "./devices";
import {
  deviceSub,
  hardwarePath,
  positionPath,
  workplaceName,
  workplacePath,
  type HardwareSummary,
} from "./api";
import {
  DUTIES,
  dutyList,
  dutyTitle,
  filteredList,
  type DepartmentPageData,
  type DepartmentPosition,
  type Duty,
} from "./departmentsApi";
import { roomTitle } from "./roomKinds";

const STEP = 10;

function Panel({
  id,
  title,
  aside,
  children,
}: {
  id: string;
  title: ReactNode;
  aside?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section className="panel dept-panel" aria-labelledby={id}>
      <div className="panel-head">
        <h2 id={id}>{title}</h2>
        {aside}
      </div>
      {children}
    </section>
  );
}

const Jump = ({ to, children }: { to: string; children: ReactNode }) => (
  <Link to={to} className="button button-ghost button-dense">
    {children}
  </Link>
);

function Table({
  label,
  head,
  children,
}: {
  label: string;
  head: readonly string[];
  children: ReactNode;
}) {
  return (
    <div className="table-wrap card-wrap" role="region" aria-label={label} tabIndex={0}>
      <table className="table-cards dept-table">
        <caption className="visually-hidden">{label}</caption>
        <thead>
          <tr>
            {head.map((text) => (
              <th key={text} scope="col">
                {text}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>{children}</tbody>
      </table>
    </div>
  );
}

function PositionRow({ row }: { row: DepartmentPosition }) {
  const seats = row.seats ?? [];
  return (
    <tr {...rowLink({ href: positionPath(row.id) })}>
      <th scope="row">
        <Link to={positionPath(row.id)}>{row.name}</Link>
        <span className="fg-sub mono">{row.number}</span>
      </th>
      <td data-label="Besetzt durch">
        {row.person || row.person_text ? (
          <PersonName
            name={row.person?.name ?? row.person_text ?? ""}
            oid={row.person?.oid}
            link={false}
          />
        ) : (
          <span className="pill pill-neutral">unbesetzt</span>
        )}
      </td>
      <td data-label="Arbeitsplatz">
        {seats.length > 0 ? (
          <Few
            items={seats.map((seat) => (
              <span key={seat.id} className="seat-line">
                {seat.room ? roomTitle(seat.room) : "ohne Raum"}
                <span className="fg-sub">
                  {[seat.number, seat.shared && "geteilt"].filter(Boolean).join(", ")}
                </span>
              </span>
            ))}
          />
        ) : (row.pool_workplaces ?? 0) > 0 ? (
          "Pool der Abteilung"
        ) : (
          <span className="fg-sub">keiner</span>
        )}
      </td>
      <td data-label="Geräte">
        <KindList kinds={row.kinds ?? []} />
      </td>
      <td data-label="M365-Paket">
        {row.packages.names.length > 0 ? (
          <>
            {row.packages.names.join(", ")}
            {row.packages.quota && <span className="fg-sub">über ein Kontingent</span>}
          </>
        ) : (
          <span className="fg-sub">keins</span>
        )}
      </td>
    </tr>
  );
}

export function SeatsPanels({ data }: { data: DepartmentPageData }) {
  const paging = useShowMore(STEP, "");
  const { positions, pool, hidden } = data;
  return (
    <>
      <Panel
        id="abteilung-stellen"
        title={`Stellen (${positions.length})`}
        aside={
          <Jump to={filteredList(INVENTORY_POSITIONS_PATH, data.id)}>In „Stellen“ öffnen</Jump>
        }
      >
        {positions.length === 0 ? (
          <p className="asset-note">Keine Stelle gehört zu dieser Abteilung.</p>
        ) : (
          <Table
            label="Stellen der Abteilung"
            head={["Stelle", "Besetzt durch", "Arbeitsplatz", "Geräte", "M365-Paket"]}
          >
            {positions.slice(0, paging.limit).map((row) => (
              <PositionRow key={row.id} row={row} />
            ))}
          </Table>
        )}
        <ShowMore
          shown={Math.min(paging.limit, positions.length)}
          total={positions.length}
          onMore={paging.more}
          onAll={paging.all}
        />
        {hidden > 0 && (
          <p className="asset-note small">
            {hidden === 1 ? "Eine weitere Stelle" : `${hidden} weitere Stellen`} ohne Konto,
            Arbeitsplatz und Gerät {hidden === 1 ? "ist" : "sind"} ausgeblendet{" "}
            <InfoTip term="stellenplan.ausgeblendet" />
          </p>
        )}
      </Panel>
      {pool.length > 0 && (
        <Panel
          id="abteilung-pool"
          title={`Pool-Arbeitsplätze (${pool.length})`}
          aside={
            <Jump to={filteredList(INVENTORY_WORKPLACES_PATH, data.id, "&ansicht=pool")}>
              In „Arbeitsplätze“ öffnen
            </Jump>
          }
        >
          <Table
            label="Pool-Arbeitsplätze der Abteilung"
            head={["Arbeitsplatz", "Zweck", "Raum", "Geräte"]}
          >
            {pool.map((seat) => (
              <tr key={seat.id} {...rowLink({ href: workplacePath(seat.id) })}>
                <th scope="row">
                  <Link to={workplacePath(seat.id)}>{workplaceName(seat)}</Link>
                </th>
                <td data-label="Zweck">{seat.purpose ?? "ohne Zweck"}</td>
                <td data-label="Raum">{seat.place ?? "ohne Raum"}</td>
                <td data-label="Geräte">
                  <KindList kinds={seat.kinds} />
                </td>
              </tr>
            ))}
          </Table>
        </Panel>
      )}
    </>
  );
}

function Holder({ device }: { device: HardwareSummary }) {
  const people = device.lent ? [device.lent.person] : device.people;
  return (
    <>
      {people.length > 0 ? (
        <span className="person-stack">
          <Few
            items={people.map((person) => (
              <PersonName
                key={person.oid ?? person.name}
                name={person.name}
                oid={person.oid}
                link={false}
              />
            ))}
          />
        </span>
      ) : device.use === "rack" ? (
        "im Rack"
      ) : (
        holderFallback(device)
      )}
      <span className="fg-sub">{device.lent ? "verliehen" : device.holder}</span>
    </>
  );
}

export function DevicesPanel({ data }: { data: DepartmentPageData }) {
  const [kind, setKind] = useState("");
  const paging = useShowMore(STEP, kind);
  const rows = data.devices.filter((device) => kind === "" || device.kind === kind);
  const kindId = kind === "" ? null : rows[0]?.kind_id;
  const shared = data.shared_devices;
  return (
    <Panel
      id="abteilung-geraete"
      title={
        <>
          Geräte ({data.devices.length}) <InfoTip term="bestand.geraet-abteilung" />
        </>
      }
      aside={
        <Jump
          to={filteredList(INVENTORY_HARDWARE_PATH, data.id, kindId ? `&art=${kindId}` : undefined)}
        >
          In „Hardware“ öffnen
        </Jump>
      }
    >
      {data.devices.length === 0 ? (
        <p className="asset-note">Die Abteilung nutzt keine Geräte.</p>
      ) : (
        <>
          {data.kinds.length > 1 && (
            <div className="dept-chips" role="group" aria-label="Art der Geräte">
              {[{ kind: "", count: data.devices.length }, ...data.kinds].map((entry) => (
                <button
                  key={entry.kind}
                  type="button"
                  className="chip chip-filter"
                  aria-pressed={entry.kind === kind}
                  onClick={() => setKind(entry.kind)}
                >
                  {entry.kind || "Alle"} ({entry.count})
                </button>
              ))}
            </div>
          )}
          <Table label="Geräte der Abteilung" head={["Gerät", "Inventurnummer", "Bei wem", "Raum"]}>
            {rows.slice(0, paging.limit).map((device) => (
              <tr key={device.id} {...rowLink({ href: hardwarePath(device.id) })}>
                <th scope="row">
                  <span className="with-kind">
                    <KindSign kind={device.kind} />
                    <span>
                      <Link to={hardwarePath(device.id)}>{device.label}</Link>
                      <span className="fg-sub">{deviceSub(device) || device.kind}</span>
                    </span>
                  </span>
                </th>
                <td data-label="Inventurnummer">
                  {device.inventory_no ? (
                    <span className="mono">{device.inventory_no}</span>
                  ) : (
                    <span className="fg-sub">ohne</span>
                  )}
                </td>
                <td data-label="Bei wem">
                  <Holder device={device} />
                </td>
                <td data-label="Raum">
                  {device.where ?? <span className="fg-sub">unbekannt</span>}
                </td>
              </tr>
            ))}
          </Table>
          <ShowMore
            shown={Math.min(paging.limit, rows.length)}
            total={rows.length}
            onMore={paging.more}
            onAll={paging.all}
          />
        </>
      )}
      {shared > 0 && (
        <p className="asset-note small">
          {shared === 1
            ? "1 Gerät nutzt auch eine andere Abteilung, zum Beispiel an einem geteilten Arbeitsplatz. Es zählt bei beiden."
            : `${shared} Geräte nutzt auch eine andere Abteilung, zum Beispiel an einem geteilten Arbeitsplatz. Sie zählen bei beiden.`}
        </p>
      )}
    </Panel>
  );
}

/** Summe der bekannten Preise; null ohne einen einzigen */
export function softwareSum(data: DepartmentPageData): number | null {
  const known = (data.software ?? []).flatMap((row) => row.cents ?? []);
  return known.length > 0 ? known.reduce((sum, cents) => sum + cents, 0) : null;
}

function SoftwarePanel({ data }: { data: DepartmentPageData }) {
  const rows = data.software ?? [];
  const sum = softwareSum(data);
  const gaps = rows.filter((row) => row.incomplete || row.cents === null).map((row) => row.name);
  return (
    <Panel
      id="abteilung-software"
      title={
        <>
          Software ({rows.length}) <InfoTip term="software.kosten" />
        </>
      }
      aside={sum !== null && <strong>{formatEuro(sum)} netto im Jahr</strong>}
    >
      {rows.length === 0 ? (
        <p className="asset-note">Niemand in der Abteilung hat eine Softwarelizenz.</p>
      ) : (
        <Table
          label="Software der Abteilung"
          head={["Software", "Personen", "Je Lizenz im Jahr", "Zusammen im Jahr"]}
        >
          {rows.map((row) => (
            <tr key={row.id} {...rowLink({ href: softwarePath(row.id) })}>
              <th scope="row">
                <Link to={softwarePath(row.id)}>{row.name}</Link>
              </th>
              <td data-label="Personen">{row.persons}</td>
              <td data-label="Je Lizenz im Jahr">
                {row.price_cents !== null ? (
                  formatEuro(row.price_cents)
                ) : (
                  <span className="fg-sub">
                    {row.cents === null ? "ohne Preis" : "verschieden"}
                  </span>
                )}
              </td>
              <td data-label="Zusammen im Jahr">
                {row.cents === null ? "unbekannt" : formatEuro(row.cents)}
                {row.incomplete && row.cents !== null && (
                  <span className="fg-sub">ein Teil ohne Preis</span>
                )}
              </td>
            </tr>
          ))}
        </Table>
      )}
      {gaps.length > 0 && (
        <p className="asset-note small">In der Summe fehlen Preise bei {gaps.join(", ")}.</p>
      )}
    </Panel>
  );
}

export function LicensesPanels({ data }: { data: DepartmentPageData }) {
  const quotas = data.quotas ?? [];
  return (
    <>
      {data.software && <SoftwarePanel data={data} />}
      <Panel
        id="abteilung-m365"
        title="M365-Lizenzen"
        aside={
          quotas.length > 0 && (
            <Jump to={filteredList(LICENSING_QUOTAS_PATH, data.id)}>In „Kontingente“ öffnen</Jump>
          )
        }
      >
        {data.packages.length + quotas.length === 0 ? (
          <p className="asset-note">An den Stellen der Abteilung ist kein Paket geplant.</p>
        ) : (
          <Table label="M365-Lizenzen der Abteilung" head={["Paket", "Woher", "Anzahl"]}>
            {data.packages.map((row) => (
              <tr key={row.name}>
                <th scope="row">{row.name}</th>
                <td data-label="Woher">geplant an den Stellen</td>
                <td data-label="Anzahl">{row.count}</td>
              </tr>
            ))}
            {quotas.map((row) => (
              <tr key={`kontingent-${row.id}`}>
                <th scope="row">{row.package ?? "ohne Paket"}</th>
                <td data-label="Woher">
                  <Link to={`${LICENSING_QUOTAS_PATH}?auswahl=${row.id}`}>
                    Kontingent {row.name}
                  </Link>
                </td>
                <td data-label="Anzahl">
                  {row.used} von {row.amount} vergeben
                </td>
              </tr>
            ))}
          </Table>
        )}
      </Panel>
    </>
  );
}

function DutyPanel({ department, duty }: { department: number; duty: Duty }) {
  const paging = useShowMore(24, "");
  const list = dutyList(duty.key, department);
  return (
    <Panel
      id={`abteilung-${duty.key}`}
      title={`${dutyTitle(duty.key)} (${duty.items.length})`}
      aside={list && <Jump to={list}>In „{DUTIES[duty.key].list}“ öffnen</Jump>}
    >
      <ul className="dept-grid">
        {duty.items.slice(0, paging.limit).map((item) => (
          <li key={item.link}>
            <Link to={item.link}>{item.name}</Link>
            {item.sub && <span className="fg-sub">{item.sub}</span>}
          </li>
        ))}
      </ul>
      <ShowMore
        shown={Math.min(paging.limit, duty.items.length)}
        total={duty.items.length}
        onMore={paging.more}
        onAll={paging.all}
      />
    </Panel>
  );
}

/** Wer direkt statt über eine Stelle eingetragen ist, gehört zu keiner Abteilung */
export const DIRECT_NOTE =
  "Software, Laufwerke, Teams, Konten ohne Stelle und M365-Einstellungen zählen nur über eine Stelle der Abteilung. Wer dort direkt als Person eingetragen ist, fehlt hier.";

export function DutiesPanels({ data }: { data: DepartmentPageData }) {
  return (
    <>
      {data.duties.length === 0 && (
        <section className="panel" aria-label="Zuständig für">
          <p className="asset-note">Für diese Abteilung ist nichts eingetragen, was du siehst.</p>
        </section>
      )}
      {data.duties.map((duty) => (
        <DutyPanel key={duty.key} department={data.id} duty={duty} />
      ))}
      <p className="small">{DIRECT_NOTE}</p>
    </>
  );
}
