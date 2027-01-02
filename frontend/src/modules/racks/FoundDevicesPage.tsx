import { useEffect, useMemo, useState } from "react";
import { errorText } from "../../api";
import { BackLink } from "../../components/BackLink";
import { SelectionBar } from "../../components/Bulk";
import { Feedback, type FeedbackMessage } from "../../components/Feedback";
import { InfoTip } from "../../components/InfoTip";
import { Loading } from "../../components/Loading";
import { RACK_DEVICES_PATH } from "../../navigation";
import { formatDay } from "../inventory/api";
import { devicePath } from "./api";
import {
  CREATE_MAX,
  exportFound,
  fetchFound,
  type FoundData,
  type FoundDevice,
} from "./foundDevices";
import { FoundDevicesForm } from "./FoundDevicesForm";
import { GroupedList, type GroupDef, type SortDef } from "./GroupedList";
import { geraete } from "./parts";

interface Row extends FoundDevice {
  /** Platz in der Antwort; der Server kennt nur die Seriennummer */
  id: number;
}
type Sort = "name" | "typ" | "gate" | "gelesen";
type Group = "keine" | "art" | "typ" | "gate";

const compare = (left: string, right: string) => left.localeCompare(right, "de", { numeric: true });
const SORTS: SortDef<Row, Sort>[] = [
  {
    key: "name",
    label: "Name",
    up: "A bis Z",
    down: "Z bis A",
    compare: (left, right) => compare(left.name, right.name),
  },
  {
    key: "typ",
    label: "Typ",
    up: "A bis Z",
    down: "Z bis A",
    compare: (left, right) => compare(left.type, right.type),
  },
  {
    key: "gate",
    label: "FortiGate",
    up: "A bis Z",
    down: "Z bis A",
    compare: (left, right) => compare(left.gate, right.gate),
  },
  {
    key: "gelesen",
    label: "Zuletzt gelesen",
    up: "älteste zuerst",
    down: "neueste zuerst",
    compare: (left, right) => (left.read_at ?? "").localeCompare(right.read_at ?? ""),
  },
];
const GROUPS: GroupDef<Row, Group>[] = [
  { key: "keine", label: "nicht gruppieren" },
  { key: "art", label: "nach Art", of: (row) => row.kind_text },
  { key: "typ", label: "nach Typ", of: (row) => row.type },
  { key: "gate", label: "nach FortiGate", of: (row) => row.gate || "Eigenständig" },
];

/** IT-Bestand › Racks › Rack-Geräte › Gefundene Geräte: aus dem IT-Monitoring gesammelt anlegen */
export function FoundDevicesPage() {
  const [data, setData] = useState<FoundData | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [round, setRound] = useState(0);
  const [chosen, setChosen] = useState<FoundDevice[] | null>(null);
  const [message, setMessage] = useState<FeedbackMessage | null>(null);

  useEffect(() => {
    let active = true;
    fetchFound().then(
      (result) => active && setData(result),
      (problem: unknown) =>
        active && setFailed(errorText(problem, "Die Geräte konnten nicht geladen werden.")),
    );
    return () => {
      active = false;
    };
  }, [round]);

  const rows = useMemo(
    () => (data?.devices ?? []).map((device, id): Row => ({ ...device, id })),
    [data],
  );
  const known = rows.filter((row) => row.known).length;
  const exportRows = (ids: number[] | null) =>
    void exportFound(ids && ids.map((id) => rows[id]!.serial)).catch((problem: unknown) =>
      setMessage({
        kind: "alert",
        text: errorText(problem, "Der Excel-Export ist fehlgeschlagen."),
      }),
    );

  return (
    <div className="page page-wide">
      <BackLink toOrigin to={RACK_DEVICES_PATH}>
        Infrastruktur
      </BackLink>
      <header className="page-head">
        <p className="module-label">IT-Bestand · Racks &amp; Kabel</p>
        <h1>
          Gefundene Geräte <InfoTip term="racks.gefunden" />
        </h1>
        <p className="page-sub">
          FortiGates und ihre Switches aus dem IT-Monitoring, die noch nicht unter „Infrastruktur“
          stehen. Wähl die passenden aus und leg sie gesammelt an.
        </p>
      </header>
      {failed && (
        <p role="alert" className="panel panel-empty">
          {failed}
        </p>
      )}
      {!failed && !data && <Loading page />}
      {data && rows.length === 0 && (
        <p className="panel panel-empty">
          Hier fehlt nichts: Alles, was das IT-Monitoring gelesen hat, ist schon eingetragen.
        </p>
      )}
      {known > 0 && (
        <p className="hint-box">
          {geraete(known)} gibt es vermutlich schon. Öffne das vorhandene Gerät und trag dort die
          Seriennummer ein, dann verschwindet der Eintrag hier. Bei einem Switch reicht es auch, ihn
          dort unter „VLANs lesen aus“ zu wählen.
        </p>
      )}
      {rows.length > 0 && (
        <GroupedList<Row, Sort, Group>
          // Nach dem Anlegen stehen andere Zeilen da: Auswahl nicht mitnehmen
          key={round}
          rows={rows}
          noun={["Gerät", "Geräte"]}
          storageKey="werkbank-gefundene-geraete-ansicht"
          placeholder="Name, Seriennummer, Typ, FortiGate …"
          searchIn={(row) => [row.name, row.serial, row.type, row.gate, row.kind_text]}
          filters={[
            { value: "alle", label: "Alle", test: () => true },
            { value: "switches", label: "Switches", test: (row) => row.kind === "switch" },
            { value: "firewalls", label: "Firewalls", test: (row) => row.kind === "firewall" },
            ...(known > 0
              ? [
                  {
                    value: "vorhanden",
                    label: "Vermutlich vorhanden",
                    test: (row: Row) => row.known !== null,
                  },
                ]
              : []),
          ]}
          sorts={SORTS}
          groups={GROUPS}
          start={{ sort: { key: "name", up: true }, group: "keine" }}
          title={{ label: "Gerät", sort: "name" }}
          sub={(row) => (
            <>
              <div className="cell-sub dns-wrap">
                {row.kind_text} · {row.serial}
              </div>
              {row.known && (
                <div>
                  <span className="pill pill-todo">Vermutlich schon „{row.known.name}“</span>
                </div>
              )}
            </>
          )}
          target={(row) => (row.known ? { to: devicePath(row.known.id) } : {})}
          columns={[
            { label: "Typ", sort: "typ", cell: (row) => row.type },
            {
              label: "FortiGate",
              sort: "gate",
              cell: (row) => row.gate || <span className="budget-muted">–</span>,
            },
            {
              label: "Zuletzt gelesen",
              sort: "gelesen",
              cell: (row) => (
                <>
                  {row.read_at ? formatDay(row.read_at) : "–"}
                  {row.old && <div className="cell-sub">nicht mehr aktuell</div>}
                </>
              ),
            },
          ]}
          canPick={(row) => row.known === null}
          onExport={exportRows}
          selectionBar={(selection, total) => (
            <SelectionBar selection={selection} total={total} noun={["Gerät", "Geräte"]}>
              <button
                type="button"
                className="button button-primary"
                onClick={() =>
                  selection.count > CREATE_MAX
                    ? setMessage({
                        kind: "alert",
                        text: `Leg höchstens ${geraete(CREATE_MAX)} auf einmal an.`,
                      })
                    : setChosen(selection.ids.map((id) => rows[id]!))
                }
              >
                Anlegen
              </button>
              <button
                type="button"
                className="button button-secondary"
                onClick={() => exportRows(selection.ids)}
              >
                Auswahl exportieren
              </button>
            </SelectionBar>
          )}
        />
      )}
      {data && chosen && (
        <FoundDevicesForm
          devices={chosen}
          types={data.types}
          onCancel={() => setChosen(null)}
          onSaved={(count) => {
            setChosen(null);
            setRound(round + 1);
            setMessage({
              kind: "status",
              text: count === 1 ? "1 Gerät ist angelegt." : `${count} Geräte sind angelegt.`,
            });
          }}
        />
      )}
      <Feedback message={message} onClose={() => setMessage(null)} />
    </div>
  );
}
