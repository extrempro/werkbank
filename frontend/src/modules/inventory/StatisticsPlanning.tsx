import { useEffect, useId, useState, type ReactNode } from "react";
import { errorText } from "../../api";
import { Link } from "../../components/Link";
import { Loading } from "../../components/Loading";
import { subnetPath } from "../network/subnetsApi";
import { devicePath, roomPath } from "../racks/api";
import { heText } from "../racks/layout";
import {
  fetchPlanning,
  monthsText,
  namesText,
  numberText,
  type OutageRow,
  type Planning,
  type RoomSpace,
} from "./overviewApi";

/** So bald, dass die Zahl hervorgehoben wird */
const SOON = 6;
const GAPS = [1, 2, 4, 8, 12];
const PORTS = [0, 1, 4, 12, 24];

function Answer({
  title,
  text,
  note,
  children,
}: {
  title: string;
  /** Die Antwort in einem Satz */
  text: ReactNode;
  note: string;
  children: ReactNode;
}) {
  const heading = useId();
  return (
    <section className="panel stat-card" aria-labelledby={heading}>
      <div className="panel-head stat-head">
        <h2 id={heading}>{title}</h2>
      </div>
      <div className="detail-body">
        <p className="stat-answer">{text}</p>
        {children}
        <p className="small stat-note">{note}</p>
      </div>
    </section>
  );
}

function Table({
  label,
  head,
  children,
}: {
  label: string;
  /** Spalten; `num`: rechtsbündig */
  head: readonly { label: string; num?: boolean }[];
  children: ReactNode;
}) {
  return (
    <div className="table-wrap" tabIndex={0} role="region" aria-label={label}>
      <table className="stat-tile-table">
        <thead>
          <tr>
            {head.map((column) => (
              <th key={column.label} scope="col" className={column.num ? "num" : undefined}>
                {column.label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>{children}</tbody>
      </table>
    </div>
  );
}

function FillingNets({ nets }: { nets: NonNullable<Planning["nets"]> }) {
  const [first] = nets.rows;
  const none =
    nets.later > 0 ? "In den nächsten zwei Jahren keins." : "Dazu lässt sich noch nichts sagen.";
  return (
    <Answer
      title="Welches Netz läuft voll?"
      text={
        first ? (
          first.free === 0 ? (
            <>
              <strong>{first.name}</strong> hat schon jetzt keine freie Adresse mehr.
            </>
          ) : (
            <>
              <strong>{first.name}</strong> hat in etwa {monthsText(first.months)} keine freie
              Adresse mehr.
            </>
          )
        ) : (
          none
        )
      }
      note={[
        nets.later > 0 &&
          `${nets.later === 1 ? "Ein weiteres Netz reicht" : `${nets.later} weitere Netze reichen`} über zwei Jahre.`,
        nets.early > 0 &&
          `Noch zu früh für eine Aussage bei ${nets.early === 1 ? "einem Netz" : `${nets.early} Netzen`}: Es braucht drei Monate Verlauf.`,
        "„Neu“ ist eingetragen minus freigegeben im letzten halben Jahr. Tage mit über 20 neuen Adressen in einem Netz zählen als Übernahme und nicht mit. Nur IPv4, ohne Netze, in denen DHCP die meisten Adressen vergibt.",
      ]
        .filter(Boolean)
        .join(" ")}
    >
      {nets.rows.length > 0 && (
        <Table
          label="Netze, die voll laufen"
          head={[
            { label: "Netz" },
            { label: "Frei", num: true },
            { label: "Neu", num: true },
            { label: "Voll in etwa", num: true },
          ]}
        >
          {nets.rows.map((net) => (
            <tr key={net.id}>
              <th scope="row">
                <Link to={subnetPath(net.id)}>{net.name || net.cidr}</Link>
                {net.name && <small>{net.cidr}</small>}
              </th>
              <td className="num">{net.free}</td>
              <td className="num">{net.plus}</td>
              <td className={net.months <= SOON ? "num stat-attention" : "num"}>
                {net.free === 0 ? "voll" : monthsText(net.months).replace("Monaten", "Monate")}
              </td>
            </tr>
          ))}
        </Table>
      )}
    </Answer>
  );
}

function Space({ rooms }: { rooms: RoomSpace[] }) {
  const [gap, setGap] = useState(2);
  const [ports, setPorts] = useState(4);
  const fits = (room: RoomSpace) => room.gap >= gap && room.free >= ports;
  // Passende zuerst, sonst wie vom Server: der größte Platz oben
  const sorted = [...rooms].sort((left, right) => Number(fits(right)) - Number(fits(left)));
  const found = rooms.filter(fits).length;
  const select = (
    label: string,
    value: number,
    values: readonly number[],
    set: (value: number) => void,
    text: (value: number) => string,
  ) => (
    <label className="filter-field">
      {label}
      <select value={value} onChange={(event) => set(Number(event.target.value))}>
        {values.map((entry) => (
          <option key={entry} value={entry}>
            {text(entry)}
          </option>
        ))}
      </select>
    </label>
  );
  return (
    <Answer
      title="Wo passt es hin?"
      text={
        rooms.length === 0 ? (
          "Hier gibt es noch keine Racks."
        ) : found > 0 ? (
          <>
            Passt in{" "}
            <strong>
              {found} von {rooms.length} {rooms.length === 1 ? "Raum" : "Räumen"}
            </strong>
            .
          </>
        ) : (
          "Passt in keinen Raum."
        )
      }
      note="„Frei“ heißt: kein Kabel eingetragen. Switches ohne ein einziges eingetragenes Kabel zählen nicht mit. Der Platz ist vorn und hinten frei."
    >
      {rooms.length > 0 && (
        <>
          <div className="stat-need">
            {select("Platz am Stück", gap, GAPS, setGap, (value) => `${value} HE`)}
            {select("Freie Anschlüsse", ports, PORTS, setPorts, (value) => String(value || "egal"))}
          </div>
          <Table
            label="Platz je Raum"
            head={[
              { label: "Raum" },
              { label: "Passt" },
              { label: "Größter Platz", num: true },
              { label: "Freie Anschlüsse", num: true },
              { label: "davon mit PoE", num: true },
            ]}
          >
            {sorted.map((room) => (
              <tr key={room.id}>
                <th scope="row">
                  <Link to={roomPath(room.id)}>{room.name}</Link>
                  <small>
                    Rack {room.rack}, {room.place}
                  </small>
                </th>
                <td>
                  {fits(room) ? (
                    <span className="pill pill-ok">passt</span>
                  ) : (
                    <span className="pill pill-neutral">zu wenig</span>
                  )}
                </td>
                <td className="num">{heText(room.gap)} HE</td>
                <td className="num">{room.free}</td>
                <td className="num">{room.poe}</td>
              </tr>
            ))}
          </Table>
        </>
      )}
    </Answer>
  );
}

function OutageList({
  title,
  head,
  rows,
  empty,
}: {
  title: string;
  head: readonly [string, string];
  rows: OutageRow[];
  empty: string;
}) {
  return (
    <div>
      <h3>{title}</h3>
      {rows.length === 0 ? (
        <p className="empty">{empty}</p>
      ) : (
        <Table
          label={title}
          head={[{ label: head[0] }, { label: head[1] }, { label: "Anzahl", num: true }]}
        >
          {rows.map((row) => (
            <tr key={row.id}>
              <th scope="row">
                <Link to={devicePath(row.id)}>{row.name}</Link>
                {row.place && <small>{row.place}</small>}
              </th>
              <td>{namesText(row)}</td>
              <td className="num">{numberText(row.count)}</td>
            </tr>
          ))}
        </Table>
      )}
    </div>
  );
}

function Outages({ outages }: { outages: NonNullable<Planning["outages"]> }) {
  const [worst] = outages.ups;
  return (
    <Answer
      title="Was fällt aus, wenn …?"
      text={
        worst ? (
          <>
            Fällt <strong>{worst.name}</strong> aus,{" "}
            {worst.count === 1 ? (
              <>
                geht <strong>1 Gerät</strong> aus, das
              </>
            ) : (
              <>
                gehen <strong>{worst.count} Geräte</strong> aus, die
              </>
            )}{" "}
            keinen zweiten Stromweg {worst.count === 1 ? "hat" : "haben"}.
          </>
        ) : outages.has_ups ? (
          "An keiner USV hängt etwas, das keinen zweiten Stromweg hat."
        ) : (
          "Es ist noch keine USV eingetragen."
        )
      }
      note="Aus den eingetragenen Kabeln, jeweils die zehn mit den meisten. Was nicht verkabelt ist, fehlt hier."
    >
      <div className="stat-two">
        <OutageList
          title="… eine USV ausfällt"
          head={["USV", "Ohne zweiten Stromweg"]}
          rows={outages.ups}
          empty="Nichts gefunden."
        />
        <OutageList
          title="… ein Switch ausfällt"
          head={["Switch", "Access Points daran"]}
          rows={outages.switches}
          empty="Kein Access Point ist an einem Switch eingetragen."
        />
      </div>
    </Answer>
  );
}

/** Reiter „Planung“: Fragen, die keine Liste beantwortet; oben die Antwort, darunter die Grundlage. */
export function StatisticsPlanning({ site, area }: { site: string; area: string }) {
  const [loaded, setLoaded] = useState<Planning | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  useEffect(() => {
    let active = true;
    fetchPlanning(site, area).then(
      (result) => {
        if (active) {
          setFailed(null);
          setLoaded(result);
        }
      },
      (problem: unknown) =>
        active && setFailed(errorText(problem, "Die Planung konnte nicht geladen werden.")),
    );
    return () => {
      active = false;
    };
  }, [site, area]);
  if (failed) {
    return (
      <p role="alert" className="hint-box hint-bad">
        {failed}
      </p>
    );
  }
  if (!loaded) {
    return <Loading page />;
  }
  return (
    <div className="stat-answers">
      {loaded.nets && <FillingNets nets={loaded.nets} />}
      {loaded.rooms && <Space rooms={loaded.rooms} />}
      {loaded.outages && <Outages outages={loaded.outages} />}
    </div>
  );
}
