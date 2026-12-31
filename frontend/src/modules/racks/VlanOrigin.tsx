import { useEffect, useState } from "react";
import { errorText } from "../../api";
import { Field } from "../../components/Field";
import { Icon } from "../../components/Icon";
import { InfoTip } from "../../components/InfoTip";
import { TodoPanel } from "../../components/TodoPanel";
import { useDirty } from "../../components/useDirty";
import { fetchDeviceHistory, type Port } from "./api";
import { EditDialog, useSave } from "./DeviceForms";
import { entriesOf, type HistoryEntry, type HistoryPort } from "./deviceHistory";
import { spanOf } from "./DeviceHistory";
import { portCount, portSpan } from "./portVlans";
import { savePortOrigin, type OriginMode, type SwitchVlansDetail } from "./vlanCheckApi";
import { openNumbers, ORIGIN_NAMES, type Origin } from "./vlanOrigin";

/** Zeichen auf einer Kachel: Schloss oder „R“; der Text dazu steht in ihrer Beschriftung.
 *  Das „R“ kommt aus der Gestaltung: Als Text gehörte es zum Namen der Kachel (WCAG 2.5.3). */
export function OriginSign({ origin }: { origin: Origin | null }) {
  if (origin === "fest") {
    return <Icon name="schloss" small />;
  }
  return origin === "radius" ? <span className="origin-r" /> : null;
}

/** „festgehalten“ mit seinem Zeichen, für Tabelle und Blase */
export function OriginMark({ origin }: { origin: Origin }) {
  return (
    <span className="origin-mark">
      <OriginSign origin={origin} /> {ORIGIN_NAMES[origin]}
    </span>
  );
}

export function OriginLegend() {
  return (
    <p className="small origin-legend">
      <span className="origin-mark">
        <OriginSign origin="fest" /> festgehalten, bleibt wie eingetragen
      </span>
      <span className="origin-mark">
        <OriginSign origin="radius" /> VLAN vergibt RADIUS, gezeigt wird das zuletzt gelesene
      </span>
      <span>
        ohne Zeichen: kommt vom Switch <InfoTip term="racks.vlan-herkunft" />
      </span>
    </p>
  );
}

/** Was an einem umgestellten Switch noch jemand wissen muss: VLANs, die fehlen, und RADIUS. */
export function OriginTodos({
  read,
  ports,
  busy,
  onCreate,
  onAnswer,
}: {
  read: SwitchVlansDetail;
  ports: readonly Port[];
  busy: boolean;
  onCreate: (number: number) => void;
  onAnswer: (ports: Port[], mode: OriginMode) => void;
}) {
  const open = [...openNumbers(ports)];
  const missing = open.filter(([number]) => !read.unclear.includes(number));
  const unclear = open.filter(([number]) => read.unclear.includes(number));
  const asked = ports.filter((port) => read.asks_radius.includes(port.id));
  return (
    <>
      {read.can_create ? (
        <TodoPanel
          title={
            missing.length === 1
              ? "1 VLAN ist noch nicht angelegt"
              : `${missing.length} VLANs sind noch nicht angelegt`
          }
          items={missing.map(([number, at]) => ({
            key: String(number),
            what: `VLAN ${number}`,
            text: `Gelesen an Anschluss ${portSpan(at)}. Es steht dort schon mit seiner Nummer, Name und Abteilung fehlen.`,
            action: "Anlegen",
            run: () => onCreate(number),
          }))}
        />
      ) : (
        missing.length > 0 && (
          <p className="hint-box">
            Noch nicht angelegt: VLAN {missing.map(([number]) => number).join(", ")}. Anlegen kann
            es, wer VLANs pflegt.
          </p>
        )
      )}
      {unclear.length > 0 && (
        <p className="hint-box hint-warn">
          VLAN {unclear.map(([number]) => number).join(", ")} gibt es an mehreren Standorten. Bau
          den Switch in ein Rack ein, dann ist klar, welches gemeint ist.
        </p>
      )}
      {asked.length > 0 && (
        <div className="hint-box vlan-hint">
          <p>
            <strong>
              {asked.length === 1
                ? `Anschluss ${portSpan(asked)} hat`
                : `Die Anschlüsse ${portSpan(asked)} haben`}{" "}
              in 7 Tagen mindestens 3-mal das VLAN gewechselt.
            </strong>{" "}
            Vergibt dort RADIUS das VLAN? Dann stehen Wechsel nicht mehr im Verlauf.
          </p>
          <div className="actions">
            <button
              type="button"
              className="button button-primary"
              disabled={busy}
              onClick={() => onAnswer(asked, "radius")}
            >
              Ja, RADIUS
            </button>
            <button
              type="button"
              className="button button-secondary"
              disabled={busy}
              onClick={() => onAnswer(asked, "kein_radius")}
            >
              Nein
            </button>
          </div>
        </div>
      )}
    </>
  );
}

/** Anschlüsse festhalten, auf Wunsch mit Grund. */
export function HoldForm({
  device,
  ports,
  words,
  onSaved,
  onCancel,
}: {
  device: number;
  ports: readonly Port[];
  /** Was an einem einzelnen Anschluss steht */
  words: string;
  onSaved: (text: string) => void;
  onCancel: () => void;
}) {
  const [reason, setReason] = useState("");
  const one = ports.length === 1;
  const span = portSpan(ports);
  const state = useSave(() =>
    onSaved(
      one ? `Anschluss ${span} ist festgehalten.` : `${portCount(ports.length)} sind festgehalten.`,
    ),
  );
  return (
    <EditDialog
      title={one ? `Anschluss ${span} festhalten` : `${portCount(ports.length)} festhalten`}
      narrow
      dirty={useDirty(reason)}
      state={state}
      action="Festhalten"
      onSubmit={() =>
        state.save([], () =>
          savePortOrigin(
            device,
            ports.map((port) => port.id),
            "fest",
            reason.trim(),
          ),
        )
      }
      onCancel={onCancel}
    >
      <p className="field-wide">
        Die VLANs bleiben, wie sie jetzt sind. Liest die Werkbank am Switch etwas anderes, meldet
        sie das, statt es zu übernehmen.
      </p>
      <p className="field-wide">
        <strong>{one ? words || "kein VLAN" : `Anschluss ${span}`}</strong>
      </p>
      <Field
        label="Grund (freiwillig)"
        wide
        hint="Zum Beispiel: Verbindung zu einem anderen Switch."
      >
        {(control) => (
          <input
            {...control}
            type="text"
            maxLength={300}
            value={reason}
            onChange={(event) => setReason(event.target.value)}
          />
        )}
      </Field>
    </EditDialog>
  );
}

/** „Zuletzt geändert …: vorher → nachher“; ohne Eintrag nichts */
export function LastChange({
  device,
  port,
  round,
  onHistory,
}: {
  device: number;
  port: HistoryPort;
  round: number;
  onHistory: () => void;
}) {
  const [entry, setEntry] = useState<HistoryEntry | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const { group, number } = port;
  useEffect(() => {
    let active = true;
    fetchDeviceHistory(device).then(
      (rows) => {
        if (active) {
          setEntry(entriesOf(rows, "vlan", { group, number })[0] ?? null);
          setFailed(null);
        }
      },
      (problem: unknown) =>
        active && setFailed(errorText(problem, "Der Verlauf konnte nicht geladen werden.")),
    );
    return () => {
      active = false;
    };
  }, [device, group, number, round]);
  const line = entry?.lines.at(-1);
  if (failed) {
    return <p className="small">{failed}</p>;
  }
  return entry && line ? (
    <div className="origin-last">
      <p className="small">
        Zuletzt geändert {new Date(entry.at).toLocaleDateString("de-DE")}, {spanOf(entry)}
        {line.ports ? `: ${line.before || "kein VLAN"} → ${line.after || "kein VLAN"}` : ""}
      </p>
      <button type="button" className="button button-ghost button-dense" onClick={onHistory}>
        Verlauf
      </button>
    </div>
  ) : null;
}
