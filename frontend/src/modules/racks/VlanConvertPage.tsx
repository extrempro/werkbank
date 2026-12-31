import { useEffect, useState } from "react";
import { errorText, formatDateTime } from "../../api";
import { BackLink } from "../../components/BackLink";
import { useConfirm } from "../../components/ConfirmDialog";
import { Feedback, type FeedbackMessage } from "../../components/Feedback";
import { Field, Segmented } from "../../components/Field";
import { InfoTip } from "../../components/InfoTip";
import { useLeaveGuard } from "../../components/LeaveGuard";
import { Loading } from "../../components/Loading";
import { leaveMessage } from "../../components/nextMessage";
import { ShowMore, useShowMore } from "../../components/ShowMore";
import { NETZ_VLANS_CHECK_PATH } from "../../navigation";
import { navigate, setLeaveGuard } from "../../router";
import { devicePath } from "./api";
import { portCount } from "./portVlans";
import {
  convertSwitches,
  fetchConvertPlan,
  KIND_NAMES,
  STATE_NAMES,
  type ConvertSwitch,
  type PortRef,
} from "./vlanCheckApi";
import { Side } from "./VlanDeviation";

const STEP = 200;

/** Was die Person für einen Switch gewählt hat */
interface Choice {
  held: ReadonlySet<number>;
  /** Eingabe, z. B. „1-24, 30“ */
  radius: string;
}

const spanOf = (ports: readonly PortRef[]) => ports.map((port) => port.name).join(", ");

/** Bewusst Gelassenes und wichtige Verbindungen bleiben zunächst, wie sie eingetragen sind */
const startOf = (entry: ConvertSwitch): Choice => ({
  held: new Set([
    ...entry.held,
    ...entry.different.filter((row) => row.kept !== null).map((row) => row.id),
    ...entry.uplinks.map((row) => row.id),
  ]),
  radius: spanOf(entry.ports.filter((port) => entry.radius.includes(port.id))),
});

/** „1-24, SFP 1-2“ → Kennungen; dazu, was es am Switch nicht gibt */
export function portsIn(
  text: string,
  ports: readonly PortRef[],
): { ids: Set<number>; unknown: string[] } {
  const key = (name: string) => name.replace(/\s+/g, " ").trim().toLocaleLowerCase("de");
  const byName = new Map<string, number[]>();
  for (const port of ports) {
    byName.set(key(port.name), [...(byName.get(key(port.name)) ?? []), port.id]);
  }
  const ids = new Set<number>();
  const unknown: string[] = [];
  for (const part of text
    .split(/[,;\n]/)
    .map((entry) => entry.trim())
    .filter(Boolean)) {
    const range = /^(.*?)(\d{1,4})\s*[-–]\s*(\d{1,4})$/.exec(part);
    const [from, to] = [Number(range?.[2]), Number(range?.[3])];
    const names =
      range && !byName.has(key(part))
        ? Array.from({ length: Math.max(0, to - from + 1) }, (_, index) =>
            key(`${range[1]?.trim() ?? ""} ${from + index}`),
          )
        : [key(part)];
    const found = names.map((name) => byName.get(name));
    if (found.length === 0 || found.some((entry) => !entry)) {
      unknown.push(part);
    }
    for (const id of found.flatMap((entry) => entry ?? [])) {
      ids.add(id);
    }
  }
  return { ids, unknown };
}

const switches = (count: number) => (count === 1 ? "1 Switch" : `${count} Switches`);

function sourceState(entry: ConvertSwitch): string {
  if (entry.kind === "") {
    return "keine, bleibt von Hand gepflegt";
  }
  if (entry.unclear > 0) {
    const kept = entry.unclear === 1 ? "1 Eintrag bleibt" : `${entry.unclear} Einträge bleiben`;
    return `Uplink unklar: Trag am Switch zuerst das Kabel zum Switch darüber ein. ${kept} so lange stehen.`;
  }
  const read = entry.read_at ? `, ${formatDateTime(entry.read_at)}` : "";
  return `${KIND_NAMES[entry.kind]}${read}${entry.ready ? "" : `: ${STATE_NAMES[entry.state]}`}`;
}

/** Alle Switches der Person mit dem, was beim Umstellen zu entscheiden ist. */
function SwitchList({
  rows,
  picked,
  onPick,
}: {
  rows: readonly ConvertSwitch[];
  picked: ReadonlySet<number>;
  onPick: (ids: readonly number[], on: boolean) => void;
}) {
  const more = useShowMore(STEP, "");
  const ready = rows.filter((entry) => entry.ready).map((entry) => entry.id);
  const every = ready.length > 0 && ready.every((id) => picked.has(id));
  return (
    <section className="panel" aria-labelledby="umstellen-switches">
      <h2 id="umstellen-switches">Welche Switches</h2>
      <p>Du kannst mit einem Switch anfangen und die übrigen später umstellen.</p>
      <div className="list-head">
        <p role="status" className="small budget-muted">
          {picked.size} von {switches(rows.length)} gewählt
        </p>
        {ready.length > 1 && (
          <button
            type="button"
            className="button button-ghost"
            onClick={() => onPick(ready, !every)}
          >
            {every ? "Auswahl aufheben" : "Alle wählen"}
          </button>
        )}
      </div>
      <div className="table-wrap card-wrap table-sticky table-adapt">
        <table className="table-cards">
          <caption className="visually-hidden">Switches zum Umstellen</caption>
          <thead>
            <tr>
              <th scope="col">Switch</th>
              <th scope="col">Passt schon</th>
              <th scope="col">Noch leer</th>
              <th scope="col">Eintrag anders</th>
              <th scope="col">Quelle</th>
            </tr>
          </thead>
          <tbody>
            {rows.slice(0, more.limit).map((entry) => (
              <tr key={entry.id}>
                <th scope="row">
                  <label className="check-label">
                    <input
                      type="checkbox"
                      className="check"
                      disabled={!entry.ready}
                      checked={picked.has(entry.id)}
                      onChange={(event) => onPick([entry.id], event.target.checked)}
                    />
                    <span className="dns-wrap">{entry.name}</span>
                  </label>
                  {entry.place && <div className="cell-sub">{entry.place}</div>}
                </th>
                <td data-label="Passt schon">{entry.ready ? entry.same : "–"}</td>
                <td data-label="Noch leer">{entry.ready ? entry.blank : "–"}</td>
                <td data-label="Eintrag anders">{entry.ready ? entry.different.length : "–"}</td>
                <td data-label="Quelle">{sourceState(entry)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <ShowMore
        shown={Math.min(more.limit, rows.length)}
        total={rows.length}
        onMore={more.more}
        onAll={more.all}
      />
    </section>
  );
}

/** Anschlüsse, an denen etwas anderes eingetragen ist: je Zeile die Wahl. */
function Differences({
  entry,
  choice,
  radius,
  onHold,
}: {
  entry: ConvertSwitch;
  choice: Choice;
  radius: ReadonlySet<number>;
  onHold: (ids: readonly number[], on: boolean) => void;
}) {
  const more = useShowMore(STEP, "");
  const rows = entry.different;
  const link = new Map(entry.uplinks.map((row) => [row.id, row.to]));
  const all = (on: boolean) =>
    onHold(
      rows.map((row) => row.id),
      on,
    );
  return (
    <section className="panel" aria-labelledby={`anders-${entry.id}`}>
      <h2 id={`anders-${entry.id}`}>{entry.name}: Hier ist etwas anderes eingetragen</h2>
      <p>
        „Vom Switch nehmen“ ersetzt den Eintrag, der alte Wert steht danach im Verlauf. „Festhalten“
        lässt ihn stehen und meldet, solange der Switch anders eingestellt ist.
      </p>
      <div className="list-head">
        <p className="small budget-muted">{portCount(rows.length)}</p>
        {rows.length > 1 && (
          <span className="list-head-actions">
            <button type="button" className="button button-ghost" onClick={() => all(false)}>
              Alle vom Switch nehmen
            </button>
            <button type="button" className="button button-ghost" onClick={() => all(true)}>
              Alle festhalten
            </button>
          </span>
        )}
      </div>
      <div className="table-wrap card-wrap table-sticky table-adapt">
        <table className="table-cards">
          <caption className="visually-hidden">
            Anschlüsse von {entry.name} mit anderem Eintrag
          </caption>
          <thead>
            <tr>
              <th scope="col">Anschluss</th>
              <th scope="col">Eingetragen</th>
              <th scope="col">Am Switch</th>
              <th scope="col">Danach</th>
            </tr>
          </thead>
          <tbody>
            {rows.slice(0, more.limit).map((row) => (
              <tr key={row.id}>
                <th scope="row">
                  {row.name}
                  {link.has(row.id) && (
                    <div className="cell-sub dns-wrap">Verbindung zu {link.get(row.id)}</div>
                  )}
                </th>
                <td data-label="Eingetragen">
                  <Side side={row.entered} />
                  {row.kept !== null && (
                    <div className="cell-sub dns-wrap">Bewusst so gelassen: {row.kept}</div>
                  )}
                </td>
                <td data-label="Am Switch">
                  <Side side={row.found} />
                </td>
                <td data-label="Danach">
                  {radius.has(row.id) ? (
                    <span className="small">vergibt RADIUS, siehe unten</span>
                  ) : (
                    <Segmented
                      compact
                      label={`${entry.name}, Anschluss ${row.name}`}
                      value={choice.held.has(row.id) ? "fest" : "nehmen"}
                      options={[
                        { value: "nehmen", label: "Vom Switch nehmen" },
                        { value: "fest", label: "Festhalten" },
                      ]}
                      onChange={(value) => onHold([row.id], value === "fest")}
                    />
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <ShowMore
        shown={Math.min(more.limit, rows.length)}
        total={rows.length}
        onMore={more.more}
        onAll={more.all}
      />
    </section>
  );
}

/** Alles zu einem gewählten Switch. */
function SwitchChoices({
  entry,
  choice,
  onChange,
}: {
  entry: ConvertSwitch;
  choice: Choice;
  onChange: (choice: Choice) => void;
}) {
  const { ids: radius, unknown } = portsIn(choice.radius, entry.ports);
  const hold = (ids: readonly number[], on: boolean) => {
    const held = new Set(choice.held);
    for (const id of ids) {
      if (on) {
        held.add(id);
      } else {
        held.delete(id);
      }
    }
    onChange({ ...choice, held });
  };
  const uplinks = entry.uplinks.filter((row) => !radius.has(row.id));
  return (
    <>
      {entry.different.length > 0 && (
        <Differences entry={entry} choice={choice} radius={radius} onHold={hold} />
      )}
      {uplinks.length > 0 && (
        <section className="panel" aria-labelledby={`wege-${entry.id}`}>
          <h2 id={`wege-${entry.id}`}>{entry.name}: Verbindungen zu Switches und Firewalls</h2>
          <p>
            Fehlt hier ein VLAN, kann ein ganzer Bereich ausfallen. Ist der Anschluss festgehalten,
            meldet die Werkbank jede Änderung.
          </p>
          <div role="group" aria-label={`${entry.name}: festhalten`}>
            {uplinks.map((row) => (
              <label key={row.id} className="check-label">
                <input
                  type="checkbox"
                  className="check"
                  checked={choice.held.has(row.id)}
                  onChange={(event) => hold([row.id], event.target.checked)}
                />
                <span className="dns-wrap">
                  Anschluss {row.name} zu {row.to} festhalten
                </span>
              </label>
            ))}
          </div>
        </section>
      )}
      <section className="panel" aria-labelledby={`radius-${entry.id}`}>
        <h2 id={`radius-${entry.id}`}>
          {entry.name}: Anschlüsse, an denen RADIUS das VLAN vergibt
        </h2>
        <p>
          Dort wechselt das VLAN mit dem Gerät. Die Werkbank zeigt das zuletzt gelesene, schreibt
          aber keinen Verlauf. Was du vergisst, schlägt sie später vor.
        </p>
        <Field
          id={`radius-feld-${entry.id}`}
          label="Anschlüsse"
          hint="Zum Beispiel: 1-24, 30. Leer, wenn es keine gibt."
          error={
            unknown.length > 0
              ? `Das gibt es am Switch nicht: ${unknown.join(", ")}. Schreib die Anschlüsse so, wie sie am Gerät heißen.`
              : null
          }
        >
          {(control) => (
            <input
              {...control}
              type="text"
              value={choice.radius}
              onChange={(event) => onChange({ ...choice, radius: event.target.value })}
            />
          )}
        </Field>
      </section>
    </>
  );
}

/** IT-Bestand › Netz › VLANs › Umstellen: Vorschau, bevor Gelesenes von selbst am Anschluss steht. */
export function VlanConvertPage() {
  const [start] = useState(
    () => Number(new URLSearchParams(window.location.search).get("geraet")) || null,
  );
  const [data, setData] = useState<ConvertSwitch[] | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [round, setRound] = useState(0);
  const [picked, setPicked] = useState<ReadonlySet<number>>(new Set(start ? [start] : []));
  const [choices, setChoices] = useState<ReadonlyMap<number, Choice>>(new Map());
  const [message, setMessage] = useState<FeedbackMessage | null>(null);
  const [busy, setBusy] = useState(false);
  const [ask, confirmDialog] = useConfirm();
  const leaveDialog = useLeaveGuard(choices.size > 0);

  useEffect(() => {
    let active = true;
    fetchConvertPlan().then(
      (rows) => active && setData(rows),
      (problem: unknown) =>
        active && setFailed(errorText(problem, "Die Vorschau konnte nicht geladen werden.")),
    );
    return () => {
      active = false;
    };
  }, [round]);

  const chosen = (data ?? []).filter((entry) => entry.ready && picked.has(entry.id));
  const choiceOf = (entry: ConvertSwitch) => choices.get(entry.id) ?? startOf(entry);
  const pick = (ids: readonly number[], on: boolean) => {
    const next = new Set(picked);
    for (const id of ids) {
      if (on) {
        next.add(id);
      } else {
        next.delete(id);
      }
    }
    setPicked(next);
  };
  const [only] = chosen;
  const name = chosen.length === 1 && only ? only.name : switches(chosen.length);
  const wrong = chosen.find(
    (entry) => portsIn(choiceOf(entry).radius, entry.ports).unknown.length > 0,
  );
  const send = () => {
    setBusy(true);
    const body = chosen.map((entry) => {
      const { held, radius } = choiceOf(entry);
      const { ids } = portsIn(radius, entry.ports);
      return {
        id: entry.id,
        value: entry.value,
        // Inzwischen gelöschte Anschlüsse hielten sonst jeden weiteren Versuch auf
        held: entry.ports.map((port) => port.id).filter((id) => held.has(id) && !ids.has(id)),
        radius: [...ids],
      };
    });
    return convertSwitches(body).then(
      () => {
        setLeaveGuard(null);
        leaveMessage(
          `${name} ${chosen.length === 1 ? "übernimmt" : "übernehmen"} gelesene VLANs jetzt von selbst.`,
        );
        navigate(chosen.length === 1 && only ? devicePath(only.id) : NETZ_VLANS_CHECK_PATH);
      },
      (problem: unknown) => {
        setBusy(false);
        setMessage({ kind: "alert", text: errorText(problem, "Das ließ sich nicht umstellen.") });
        // Hat sich der Stand geändert, zeigt die Vorschau gleich den neuen; die Wahl bleibt
        setRound((current) => current + 1);
      },
    );
  };
  const submit = () => {
    if (wrong) {
      document.getElementById(`radius-feld-${wrong.id}`)?.focus();
      return;
    }
    const replaced = chosen.reduce((sum, entry) => {
      const { held, radius } = choiceOf(entry);
      const { ids } = portsIn(radius, entry.ports);
      return sum + entry.different.filter((row) => ids.has(row.id) || !held.has(row.id)).length;
    }, 0);
    ask(
      {
        title: `${name} umstellen?`,
        text: `Gelesene VLANs stehen danach von selbst an den Anschlüssen. ${replaced === 0 ? "Kein Eintrag wird ersetzt" : `An ${replaced === 1 ? "1 Anschluss" : `${replaced} Anschlüssen`} wird der Eintrag ersetzt`}. Am Switch ändert sich nichts.`,
        action: "Umstellen",
      },
      send,
    );
  };
  return (
    <div className="page page-wide convert-page">
      <BackLink toOrigin to={NETZ_VLANS_CHECK_PATH}>
        VLAN-Abgleich
      </BackLink>
      <header className="page-head">
        <p className="module-label">IT-Bestand · Netz</p>
        <h1>VLANs vom Switch übernehmen</h1>
        <p className="page-sub">
          Vorschau: Bis du unten umstellst, ändert sich nichts. Am Switch ändert die Werkbank nie
          etwas. <InfoTip term="racks.vlan-herkunft" />
        </p>
      </header>
      {failed && (
        <p role="alert" className="hint-box hint-bad">
          {failed}
        </p>
      )}
      {!failed && !data && <Loading page />}
      {data?.length === 0 && (
        <p className="panel panel-empty">
          Hier gibt es nichts umzustellen: Alle Switches, die du pflegst, übernehmen gelesene VLANs
          schon von selbst.
        </p>
      )}
      {data && data.length > 0 && (
        <>
          <SwitchList rows={data} picked={new Set(chosen.map((entry) => entry.id))} onPick={pick} />
          {chosen.map((entry) => (
            <SwitchChoices
              key={entry.id}
              entry={entry}
              choice={choiceOf(entry)}
              onChange={(choice) => setChoices(new Map(choices).set(entry.id, choice))}
            />
          ))}
          <div className="actions">
            <button
              type="button"
              className="button button-primary"
              disabled={busy || chosen.length === 0}
              onClick={submit}
            >
              {chosen.length === 0 ? "Umstellen" : `${name} umstellen`}
            </button>
            <button
              type="button"
              className="button button-secondary"
              onClick={() => navigate(start ? devicePath(start) : NETZ_VLANS_CHECK_PATH)}
            >
              Abbrechen
            </button>
          </div>
        </>
      )}
      {confirmDialog}
      {leaveDialog}
      <Feedback message={message} onClose={() => setMessage(null)} />
    </div>
  );
}
