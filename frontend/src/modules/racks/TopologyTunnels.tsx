import { Fragment, useEffect, useState } from "react";
import { errorText, formatDateTime } from "../../api";
import { Field } from "../../components/Field";
import { FormDialog } from "../../components/FormDialog";
import { Loading } from "../../components/Loading";
import { PersonName } from "../../components/PersonName";
import { setLeaveGuard } from "../../router";
import {
  anchorOf,
  fetchTunnels,
  savePeer,
  saveWay,
  wayName,
  type Net,
  type TunnelRow,
  type TunnelWay,
} from "./topology";

const keyOf = (row: TunnelRow) => `${row.gate_id}-${row.name}`;
const NOT_OURS = "fremd";

const chosenIn = (row: TunnelRow) =>
  row.state === "fremd" ? NOT_OURS : row.state === "zugeordnet" ? String(row.peer_id) : "";

const setWayIn = (row: TunnelRow): TunnelWay => (row.way_by ? row.way : "");
const WAYS = { internet: "Internet", eigen: "Eigene Leitung" };
/** Eine Leitung im Plan hat ein Tunnel nur, wenn seine Gegenseite dort steht */
const isDrawn = (row: TunnelRow) => row.state === "erkannt" || row.state === "zugeordnet";

/** Was die Firewall als Gegenseite eingetragen hat */
const remoteText = (row: TunnelRow) =>
  [
    row.remote ? `Gegenstelle ${row.remote}` : "Einwahl, ohne feste Adresse",
    row.interface && `an ${row.interface}`,
  ]
    .filter(Boolean)
    .join(", ");

function Known({ row }: { row: TunnelRow }) {
  const text = {
    erkannt: `verbunden mit ${row.peer}`,
    zugeordnet: `zugeordnet: ${row.peer}`,
    fehlt: `führt zu ${row.peer}. Diese FortiGate steht bisher nur im IT-Monitoring. Leg sie unter „Gefundene Geräte“ an, dann erscheint der Tunnel im Plan.`,
    fremd: "gehört nicht zu uns",
    offen: "Gegenseite unbekannt",
  }[row.state];
  return <p className="small">{text}</p>;
}

/** Worüber der Tunnel läuft: nach den Adressen oder von Hand */
function WayField({
  row,
  title,
  value,
  onChange,
}: {
  row: TunnelRow;
  title: string;
  value: TunnelWay;
  onChange: (way: TunnelWay) => void;
}) {
  const seen = row.seen_way === "" ? "nicht zu erkennen" : WAYS[row.seen_way];
  return (
    <Field
      label={`${title}: läuft über`}
      wide
      hint={
        <>
          {/* Der Alias gehört zur Schnittstelle und hilft beim Wiedererkennen */}
          {[remoteText(row), row.way_name].filter(Boolean).join(", ")}
          {row.way_at && (
            <>
              {" · "}
              <PersonName oid={row.way_by_oid} name={row.way_by} />, {formatDateTime(row.way_at)}
            </>
          )}
        </>
      }
    >
      {(control) => (
        <select
          {...control}
          value={value}
          onChange={(event) => onChange(event.target.value as TunnelWay)}
        >
          <option value="">Automatisch: {seen}</option>
          {Object.entries(WAYS).map(([way, name]) => (
            <option key={way} value={way}>
              {name}
            </option>
          ))}
        </select>
      )}
    </Field>
  );
}

/** VPN-Tunnel der Firewalls: wohin sie führen, und die Gegenseite, wo die Werkbank sie nicht kennt */
export function TunnelsDialog({
  net,
  unitId,
  onDone,
  onClose,
}: {
  net: Net;
  /** nur die Tunnel dieser Firewall */
  unitId: number | null;
  onDone: () => void;
  onClose: () => void;
}) {
  const [rows, setRows] = useState<TunnelRow[] | null>(null);
  const [draft, setDraft] = useState<Record<string, string>>({});
  const [ways, setWays] = useState<Record<string, TunnelWay>>({});
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let active = true;
    fetchTunnels().then(
      (found) => active && setRows(found),
      (problem: unknown) =>
        active && setError(errorText(problem, "Die Tunnel konnten nicht geladen werden.")),
    );
    return () => {
      active = false;
    };
  }, []);
  const nameOf = (id: number) => net.units.get(id)?.ha?.name ?? net.units.get(id)?.name ?? "";
  const chosen = unitId === null ? undefined : net.units.get(unitId);
  // Bei HA gehören die Tunnel dem ganzen Verbund
  const gate = chosen ? anchorOf(chosen) : unitId;
  // Offene zuerst: Ihretwegen öffnet man das Fenster meist
  const shown = (rows ?? [])
    .filter((row) => gate === null || row.unit_id === gate)
    .sort((a, b) => Number(b.state === "offen") - Number(a.state === "offen"));
  const changed = shown.filter((row) => (draft[keyOf(row)] ?? chosenIn(row)) !== chosenIn(row));
  const rerouted = shown.filter((row) => (ways[keyOf(row)] ?? setWayIn(row)) !== setWayIn(row));
  const editable = shown.some((row) => row.can_edit && row.state !== "fehlt");
  const touched = changed.length + rerouted.length > 0;

  const save = async () => {
    setBusy(true);
    setError(null);
    try {
      for (const row of changed) {
        await savePeer(row, draft[keyOf(row)] ?? "");
      }
      for (const row of rerouted) {
        await saveWay(row, ways[keyOf(row)] ?? "");
      }
    } catch (problem) {
      // Was schon gespeichert ist, steht danach richtig da
      setBusy(false);
      setError(errorText(problem, "Das ließ sich nicht speichern."));
      fetchTunnels().then(setRows, () => undefined);
      return;
    }
    setLeaveGuard(null);
    onDone();
  };

  return (
    <FormDialog
      title={unitId === null ? "VPN-Tunnel" : `VPN-Tunnel von ${nameOf(unitId)}`}
      sub="Aus der Konfiguration der FortiGates. Ob ein Tunnel gerade steht, siehst du hier nicht."
      dirty={touched}
      busy={busy}
      error={error}
      onClose={onClose}
      onSubmit={(event) => {
        event.preventDefault();
        if (touched && !busy) {
          void save();
        }
      }}
      actions={
        editable && (
          <button type="submit" className="button button-primary" disabled={busy || !touched}>
            Speichern
          </button>
        )
      }
    >
      {!rows && !error && <Loading />}
      {rows && shown.length === 0 && <p>Hier sind keine VPN-Tunnel eingerichtet.</p>}
      {shown.map((row) => {
        const title = unitId === null ? `${nameOf(row.unit_id)}, ${row.name}` : row.name;
        const fixed = row.state === "erkannt" || row.state === "fehlt" || !row.can_edit;
        const peer = fixed ? (
          <section className="field field-wide" aria-label={title}>
            <strong className="field-label dns-wrap">{title}</strong>
            <Known row={row} />
            {isDrawn(row) && !row.can_edit && wayName(row) && (
              <p className="small">läuft über {wayName(row)}</p>
            )}
          </section>
        ) : (
          <Field
            label={title}
            wide
            hint={
              <>
                {remoteText(row)}
                {row.at && (
                  <>
                    {" · "}
                    <PersonName oid={row.by_oid} name={row.by} />, {formatDateTime(row.at)}
                  </>
                )}
              </>
            }
          >
            {(control) => (
              <select
                {...control}
                value={draft[keyOf(row)] ?? chosenIn(row)}
                onChange={(event) => setDraft({ ...draft, [keyOf(row)]: event.target.value })}
              >
                <option value="">Gegenseite unbekannt</option>
                {net.data.units
                  .filter(
                    (unit) =>
                      unit.kind !== "switch" &&
                      unit.id !== row.unit_id &&
                      // Vom Verbund steht ein Mitglied zur Wahl, es gilt für alle
                      unit.id === anchorOf(unit),
                  )
                  .map(({ id, room }) => (
                    <option key={id} value={id}>
                      {[nameOf(id), room?.site].filter(Boolean).join(", ")}
                    </option>
                  ))}
                <option value={NOT_OURS}>Gehört nicht zu uns</option>
              </select>
            )}
          </Field>
        );
        return (
          <Fragment key={keyOf(row)}>
            {peer}
            {isDrawn(row) && row.can_edit && (
              <WayField
                row={row}
                title={title}
                value={ways[keyOf(row)] ?? setWayIn(row)}
                onChange={(way) => setWays({ ...ways, [keyOf(row)]: way })}
              />
            )}
          </Fragment>
        );
      })}
    </FormDialog>
  );
}
