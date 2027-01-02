import { useState, type FormEvent } from "react";
import { ApiError, errorText } from "../../api";
import { ErrorSummary, type Problem } from "../../components/Field";
import { FormDialog } from "../../components/FormDialog";
import { InfoTip } from "../../components/InfoTip";
import { FixedChoice } from "../../components/ListChoice";
import { setLeaveGuard } from "../../router";
import { DeviceTag } from "./BehindDevice";
import { deviceTitle, type BehindDevice } from "./behindApi";
import { adressen } from "./SubnetForms";
import { takeUsed, USED_MAX, type UsedLevel, type UsedRow } from "./usedApi";

/* Genutzte Adressen gesammelt übernehmen: Kasten am Netz und über allen Netzen, dazu das Fenster.
   Was sicher ist, entscheidet der Server (network/used_hosts.py). */

const LEVELS: { level: UsedLevel; title: string; text: string }[] = [
  {
    level: "sicher",
    title: "Gerät sicher erkannt",
    text: "Seriennummer, Zuordnung im IT-Monitoring oder FortiGate passen. Schon ausgewählt.",
  },
  {
    level: "vermutet",
    title: "Gerät vermutet",
    text: "Es gibt nur einen Hinweis auf das Gerät. Bitte kurz prüfen und selbst anhaken.",
  },
  {
    level: "mehrere",
    title: "Mehrere Geräte möglich",
    text: "Wähl das richtige Gerät, oder trag die Adresse ohne Gerät ein.",
  },
  {
    level: "ohne",
    title: "Kein Gerät gefunden",
    text: "Eingetragen wird nur der Name, zum Beispiel bei virtuellen Servern.",
  },
];

const netCount = (rows: readonly UsedRow[]) => new Set(rows.map((row) => row.subnet_id)).size;
const inNets = (count: number) => (count === 1 ? "1 Netz" : `${count} Netzen`);
const keyOf = (device: BehindDevice) => `${device.source}-${device.id}`;

function Row({
  row,
  on,
  name,
  choice,
  withNet,
  onToggle,
  onName,
  onChoice,
}: {
  row: UsedRow;
  on: boolean;
  name: string;
  choice: string;
  withNet: boolean;
  onToggle: (on: boolean) => void;
  onName: (name: string) => void;
  onChoice: (key: string) => void;
}) {
  const id = `genutzt-${row.address}`;
  return (
    <li data-on={on ? "" : undefined}>
      <input
        type="checkbox"
        className="check"
        id={id}
        aria-label={`${row.address} übernehmen`}
        checked={on}
        onChange={(event) => onToggle(event.target.checked)}
      />
      <label className="used-address" htmlFor={id}>
        <span className="mono dns-wrap">{row.address}</span>
        {withNet && <span className="cell-sub">{row.net || row.cidr}</span>}
      </label>
      <div className="used-name">
        {row.host_id === null ? (
          <input
            type="text"
            id={`${id}-name`}
            aria-label={`Name für ${row.address}`}
            value={name}
            maxLength={120}
            autoComplete="off"
            onChange={(event) => onName(event.target.value)}
          />
        ) : (
          <>
            <strong className="dns-wrap">{row.name}</strong>
            <span className="cell-sub">schon eingetragen, nur das Gerät kommt dazu</span>
          </>
        )}
      </div>
      <div className="used-device">
        {row.device ? (
          <DeviceTag device={row.device} />
        ) : row.choices.length > 0 ? (
          <FixedChoice<string>
            label={`Gerät für ${row.address}`}
            value={choice}
            options={[
              { value: "", label: "ohne Gerät" },
              ...row.choices.map((device) => ({
                value: keyOf(device),
                label: device.name,
                hint: device.place || device.kind_text,
              })),
            ]}
            onChange={onChoice}
          />
        ) : (
          <span className="budget-muted">kein Gerät</span>
        )}
        <span className="cell-sub">{row.reason}</span>
      </div>
    </li>
  );
}

/** Überschrift einer Stufe mit dem Kästchen für alle */
function LevelHead({
  id,
  title,
  text,
  count,
  on,
  onToggle,
}: {
  id: string;
  title: string;
  text: string;
  count: number;
  on: number;
  onToggle: (on: boolean) => void;
}) {
  return (
    <div className="used-head">
      <input
        type="checkbox"
        className="check"
        aria-label={`Alle auswählen: ${title}`}
        checked={on === count}
        ref={(box) => {
          if (box) {
            box.indeterminate = on > 0 && on < count;
          }
        }}
        onChange={(event) => onToggle(event.target.checked)}
      />
      <div>
        <h3 id={id}>
          {title} <span className="budget-muted">({count})</span>
        </h3>
        <p className="small">{text}</p>
      </div>
    </div>
  );
}

function UsedDialog({
  rows,
  sub,
  withNet,
  onClose,
  onStale,
  onDone,
}: {
  rows: readonly UsedRow[];
  sub: string;
  withNet: boolean;
  onClose: () => void;
  onStale: () => void;
  onDone: (text: string) => void;
}) {
  const [picked, setPicked] = useState<ReadonlySet<string>>(
    () => new Set(rows.filter((row) => row.level === "sicher").map((row) => row.address)),
  );
  const [start] = useState(picked);
  const [names, setNames] = useState<Record<string, string>>({});
  const [choices, setChoices] = useState<Record<string, string>>({});
  const [problems, setProblems] = useState<Problem[]>([]);
  const [failure, setFailure] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const pick = (list: readonly UsedRow[], on: boolean) =>
    setPicked((old) => {
      const next = new Set(old);
      for (const { address } of list) {
        if (on) {
          next.add(address);
        } else {
          next.delete(address);
        }
      }
      return next;
    });
  const nameOf = (row: UsedRow) => names[row.address] ?? row.name;
  const deviceOf = (row: UsedRow) =>
    row.device ?? row.choices.find((one) => keyOf(one) === choices[row.address]) ?? null;
  const chosen = rows.filter((row) => picked.has(row.address));
  const linked = chosen.filter(deviceOf).length;
  const dirty =
    picked !== start || Object.keys(names).length > 0 || Object.keys(choices).length > 0;

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const missing = chosen.filter((row) => nameOf(row).trim() === "");
    setProblems(
      missing.map((row) => ({
        id: `genutzt-${row.address}-name`,
        label: row.address,
        text: "Trag einen Namen ein.",
      })),
    );
    if (missing.length > 0 || chosen.length === 0 || busy) {
      return;
    }
    setBusy(true);
    setFailure(null);
    takeUsed(
      chosen.map((row) => {
        const device = deviceOf(row);
        return {
          subnet_id: row.subnet_id,
          address: row.address,
          host_id: row.host_id,
          name: nameOf(row).trim(),
          kind: row.gateway ? "gateway" : "vergeben",
          device: device && { source: device.source, id: device.id },
        };
      }),
    ).then(
      ({ count, devices }) => {
        setLeaveGuard(null);
        onDone(`${adressen(count)} übernommen, ${devices} mit Gerät.`);
      },
      (problem: unknown) => {
        setFailure(errorText(problem, "Die Adressen ließen sich nicht übernehmen."));
        setBusy(false);
        // Inzwischen hat jemand etwas geändert: Die Liste im Fenster kommt neu
        if (problem instanceof ApiError && problem.status === 409) {
          onStale();
        }
      },
    );
  };

  return (
    <FormDialog
      wide
      title="Genutzte Adressen übernehmen"
      sub={sub}
      dirty={dirty}
      busy={busy}
      error={failure}
      summary={
        chosen.length > 0
          ? `${adressen(chosen.length)} ausgewählt, ${
              linked === chosen.length ? "alle mit Gerät" : `${linked} mit Gerät`
            }`
          : "Nichts ausgewählt"
      }
      onClose={onClose}
      onSubmit={submit}
      actions={
        <button
          type="submit"
          className="button button-primary"
          disabled={chosen.length === 0 || busy}
        >
          {chosen.length > 0 ? `${adressen(chosen.length)} übernehmen` : "Übernehmen"}
        </button>
      }
    >
      <ErrorSummary problems={problems} />
      <div className="field-wide used-levels">
        {LEVELS.map(({ level, title, text }) => {
          const list = rows.filter((row) => row.level === level);
          return (
            list.length > 0 && (
              <section key={level} aria-labelledby={`genutzt-${level}`}>
                <LevelHead
                  id={`genutzt-${level}`}
                  title={title}
                  text={text}
                  count={list.length}
                  on={list.filter((row) => picked.has(row.address)).length}
                  onToggle={(on) => pick(list, on)}
                />
                <ul className="used-list">
                  {list.map((row) => (
                    <Row
                      key={row.address}
                      row={row}
                      on={picked.has(row.address)}
                      name={nameOf(row)}
                      choice={choices[row.address] ?? ""}
                      withNet={withNet}
                      onToggle={(on) => pick([row], on)}
                      onName={(name) => setNames((old) => ({ ...old, [row.address]: name }))}
                      onChoice={(key) => {
                        setChoices((old) => ({ ...old, [row.address]: key }));
                        if (key) {
                          pick([row], true);
                        }
                      }}
                    />
                  ))}
                </ul>
              </section>
            )
          );
        })}
      </div>
    </FormDialog>
  );
}

/** Kasten „N Adressen genutzt, aber nicht eingetragen“ mit dem Weg ins Fenster */
export function UsedBox({
  rows,
  total = rows.length,
  net = null,
  others = [],
  canEdit,
  onOpen,
  onReload,
  onDone,
}: {
  rows: readonly UsedRow[];
  /** Alle, wenn der Server nur die ersten liefert */
  total?: number;
  /** Am Netz; null: über allen Netzen */
  net?: { cidr: string; name: string } | null;
  /** Genutzt, lassen sich aber nicht vergeben (Netz- und Broadcast-Adresse) */
  others?: readonly string[];
  canEdit: boolean;
  /** Eine Adresse einzeln öffnen */
  onOpen?: (address: string) => void;
  onReload: () => void;
  onDone: (text: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [listed, setListed] = useState(false);
  const known = rows.filter((row) => row.host_id !== null).length;
  const fresh = rows.filter((row) => row.host_id === null);
  const count = total - known + others.length;
  const sure = rows.filter((row) => row.level === "sicher").length;
  const title = [
    count > 0 && `${adressen(count)} genutzt, aber nicht eingetragen`,
    known > 0 && `${count > 0 ? known : adressen(known)} ohne Gerät`,
  ].filter(Boolean);
  const single = [
    ...fresh.map((row) => ({
      address: row.address,
      text: row.device ? deviceTitle(row.device) : row.name,
    })),
    ...others.map((address) => ({ address, text: "lässt sich nicht vergeben" })),
  ];
  return (
    <>
      {title.length > 0 && (
        <section className="hint-box hint-warn used-box" aria-label="Genutzte Adressen">
          <div>
            <h2 className="net-hint-title">
              {title.join(", ")} <InfoTip term="netz.hinweis" />
            </h2>
            <p>
              {sure > 0
                ? `Bei ${sure} von ${rows.length} ist das Gerät sicher erkannt.`
                : "Kein Gerät ist sicher erkannt, bitte prüfen."}
              {!net &&
                ` Verteilt auf ${netCount(rows) === 1 ? "1 Netz" : `${netCount(rows)} Netze`}.`}
            </p>
            {onOpen && single.length > 0 && (
              <details open={listed} onToggle={(event) => setListed(event.currentTarget.open)}>
                <summary>Adressen einzeln zeigen</summary>
                {listed && (
                  <ul className="net-seen">
                    {single.map(({ address, text }) => (
                      <li key={address}>
                        <button
                          type="button"
                          className="button button-ghost button-dense mono"
                          onClick={() => onOpen(address)}
                        >
                          {address}
                        </button>
                        <span className="small dns-wrap">{text || "Name nicht bekannt"}</span>
                      </li>
                    ))}
                  </ul>
                )}
              </details>
            )}
          </div>
          {canEdit && rows.length > 0 && (
            <button type="button" className="button button-primary" onClick={() => setOpen(true)}>
              Ansehen und übernehmen
            </button>
          )}
        </section>
      )}
      {open && (
        <UsedDialog
          rows={rows}
          sub={`${
            net ? [net.cidr, net.name].filter(Boolean).join(" ") : `In ${inNets(netCount(rows))}`
          }, ${adressen(rows.length)}${rows.length >= USED_MAX ? ", weitere danach" : ""}`}
          withNet={!net}
          onClose={() => setOpen(false)}
          onStale={onReload}
          onDone={(text) => {
            setOpen(false);
            onDone(text);
          }}
        />
      )}
    </>
  );
}

/** In der Maske „Adresse vergeben“: was vorausgefüllt ist und woher es kommt */
export function UsedSource({ row }: { row: UsedRow }) {
  return (
    <div className="hint-box field-wide">
      <strong>
        {row.level === "sicher"
          ? "Name und Gerät sind vorausgefüllt."
          : row.device
            ? "Name und Gerät sind vorgeschlagen, bitte prüfen."
            : row.name
              ? "Der Name ist vorausgefüllt."
              : "Diese Adresse wird schon genutzt."}
      </strong>
      <div className="small">
        {row.reason}.
        {row.choices.length > 0 &&
          ` Infrage kommen ${row.choices.map((device) => device.name).join(" und ")}.`}
      </div>
    </div>
  );
}
