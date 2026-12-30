import { useEffect, useState } from "react";
import { flushSync } from "react-dom";
import { errorText } from "../../api";
import { problemFor, type Problem } from "../../components/Field";
import { ListChoice } from "../../components/ListChoice";
import { useDirty } from "../../components/useDirty";
import {
  checkPoe,
  connectPorts,
  createRun,
  fetchDevice,
  fetchFreePorts,
  fetchPanels,
  PORTS_MAX,
  renameCable,
  renameRun,
  type DeviceDetail,
  type FreePorts,
  type Panel,
  type Run,
  type Way,
  type WayStop,
} from "./api";
import { EditDialog, useSave } from "./DeviceForms";
import { firstFree, freeRuns, lineOf, type PanelPort } from "./layout";
import { countOf, portTitle, TextField } from "./parts";
import { POE_WAY_OUT } from "./poe";
import { TargetPorts } from "./TargetPorts";

const CABLE_HINT = "Was auf dem Kabel steht, z. B. „CU-0001“.";

/** Kabel vom gewählten Anschluss zu einem freien im selben Raum; das Gerät dort steht mit allen
 *  Anschlüssen da. */
export function ConnectForm({
  port,
  onSaved,
  onCancel,
}: {
  port: WayStop;
  /** mit der Rückmeldung, darin der Name des Kabels */
  onSaved: (message: string) => void;
  onCancel: () => void;
}) {
  const [free, setFree] = useState<FreePorts | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [device, setDevice] = useState("");
  const [other, setOther] = useState("");
  /** null: Die Werkbank vergibt die Nummer */
  const [label, setLabel] = useState<string | null>(null);
  const state = useSave(() => undefined);
  const dirty = useDirty([device, other, label]);
  const { port_id: portId } = port;
  useEffect(() => {
    let active = true;
    fetchFreePorts(portId).then(
      (result) => active && setFree(result),
      (problem: unknown) =>
        active && setFailed(errorText(problem, "Freie Anschlüsse konnten nicht geladen werden.")),
    );
    return () => {
      active = false;
    };
  }, [portId]);

  // Passt PoE? Der Server prüft bis ans Ende des Wegs, auch hinter Patchfeldern
  const [power, setPower] = useState({ other: "", hint: "" });
  useEffect(() => {
    if (!other) {
      return;
    }
    let active = true;
    checkPoe(portId, Number(other)).then(
      ({ hint }) => active && setPower({ other, hint }),
      // Nur ein Hinweis; ohne ihn lässt sich trotzdem verbinden
      () => active && setPower({ other, hint: "" }),
    );
    return () => {
      active = false;
    };
  }, [portId, other]);

  const [target, setTarget] = useState<{ id: string; detail: DeviceDetail | null } | null>(null);
  useEffect(() => {
    if (!device) {
      return;
    }
    let active = true;
    fetchDevice(Number(device)).then(
      (detail) => active && setTarget({ id: device, detail }),
      // Dann tut es die Auswahlliste
      () => active && setTarget({ id: device, detail: null }),
    );
    return () => {
      active = false;
    };
  }, [device]);

  const chosen = free?.devices.find((entry) => String(entry.id) === device);
  const pick = (id: string) => {
    setDevice(id);
    // Meist ist es der nächste freie; ändern geht am Gerät darunter
    const ports = free?.devices.find((entry) => String(entry.id) === id)?.ports ?? [];
    setOther(ports[0] ? String(ports[0].id) : "");
  };
  const problems: Problem[] = !chosen
    ? [{ id: "kabel-geraet", label: "Gerät", text: "Wähl das Gerät am anderen Ende." }]
    : !other
      ? [{ id: "kabel-anschluss", label: "Anschluss", text: "Wähl den Anschluss dort." }]
      : [];
  const number = free?.number ?? "";
  // Unverändert gelassen: Der Server vergibt sie, auch wenn sie inzwischen vergeben ist
  const sent = number && (label === null || label.trim() === number) ? null : (label ?? "").trim();
  const done = ({ label: name }: { label: string }) =>
    onSaved(name ? `Das Kabel ${name} ist eingetragen.` : "Das Kabel ist eingetragen.");
  const change = () => {
    flushSync(() => setLabel(number));
    // Der Knopf ist weg; der Fokus geht ins Feld, das seinen Platz hat
    document.querySelector<HTMLInputElement>("#kabel-bezeichnung")?.select();
    document.getElementById("kabel-bezeichnung")?.focus();
  };
  const loaded = target?.id === device ? target : null;
  const none = free?.devices.length === 0;
  return (
    <EditDialog
      title={`${portTitle(port.device, port.port)} verbinden`}
      dirty={dirty}
      state={state}
      action={none || failed ? null : "Verbinden"}
      onSubmit={() =>
        state.save(problems, () => connectPorts(portId, Number(other), sent).then(done))
      }
      onCancel={onCancel}
    >
      {failed && (
        <p role="alert" className="hint-box hint-bad field-wide">
          {failed}
        </p>
      )}
      {!free && !failed && <p role="status">Wird geladen …</p>}
      {free && none && (
        <p className="field-wide">
          In {free.room} gibt es keinen freien Anschluss der Art {free.kind_text}, den du verbinden
          darfst. Mindestens eins der beiden Geräte musst du pflegen dürfen.
        </p>
      )}
      {free && !none && (
        <>
          <p className="small field-wide">
            Zur Wahl stehen freie Anschlüsse der Art {free.kind_text} im selben Raum. In andere
            Räume geht es über ein Patchfeld.
          </p>
          <ListChoice
            id="kabel-geraet"
            label="Gerät"
            required
            error={problemFor(state.problems, "kabel-geraet")}
            unit="Geräte"
            placeholder="Name oder Rack …"
            options={free.devices.map((entry) => ({
              id: entry.id,
              label: entry.name,
              detail: `${entry.kind_text}, ${entry.place}, ${entry.ports.length} frei`,
            }))}
            value={device}
            onChange={pick}
          />
          {chosen && !loaded && <p role="status">Anschlüsse werden geladen …</p>}
          {chosen && loaded?.detail && (
            <TargetPorts
              detail={loaded.detail}
              free={chosen}
              from={portId}
              value={other}
              onChange={setOther}
            />
          )}
          {chosen && loaded && !loaded.detail && (
            <ListChoice
              key={chosen.id}
              id="kabel-anschluss"
              label="Anschluss"
              required
              error={problemFor(state.problems, "kabel-anschluss")}
              unit="Anschlüsse"
              placeholder="Nummer oder Beschriftung …"
              options={chosen.ports.map((entry) => ({
                id: entry.id,
                label: portTitle("", entry.name),
                detail: [entry.label, entry.poe, entry.leads_to && `führt nach ${entry.leads_to}`]
                  .filter(Boolean)
                  .join(", "),
              }))}
              value={other}
              onChange={setOther}
            />
          )}
          {power.hint && power.other === other && (
            <p className="hint-box hint-warn field-wide" role="status">
              {power.hint} {POE_WAY_OUT}
            </p>
          )}
          {number && label === null ? (
            <p className="cable-number field-wide">
              <span>
                Das Kabel bekommt die Nummer <strong>{number}</strong>.
              </span>
              <button
                type="button"
                className="button button-ghost"
                aria-label="Nummer ändern"
                onClick={change}
              >
                Ändern
              </button>
            </p>
          ) : (
            <TextField
              id="kabel-bezeichnung"
              label="Bezeichnung des Kabels (freiwillig)"
              wide
              hint={number ? "Lass das Feld leer, wenn das Kabel keine Nummer hat." : CABLE_HINT}
              max={40}
              value={label ?? ""}
              onChange={setLabel}
            />
          )}
        </>
      )}
    </EditDialog>
  );
}

/** Bezeichnung eines Kabels ändern. */
export function CableForm({
  cable,
  onSaved,
  onCancel,
}: {
  cable: Pick<NonNullable<Way["cable"]>, "id" | "label">;
  onSaved: () => void;
  onCancel: () => void;
}) {
  const [label, setLabel] = useState(cable.label);
  const state = useSave(onSaved);
  const dirty = useDirty([label]);
  return (
    <EditDialog
      title="Kabel bezeichnen"
      narrow
      dirty={dirty}
      state={state}
      action="Speichern"
      onSubmit={() => state.save([], () => renameCable(cable.id, label.trim()))}
      onCancel={onCancel}
    >
      <TextField
        label="Bezeichnung (freiwillig)"
        wide
        hint={CABLE_HINT}
        max={40}
        value={label}
        onChange={setLabel}
      />
    </EditDialog>
  );
}

const NAME_PROBLEM = {
  id: "strecke-name",
  label: "Name",
  text: "Gib der festen Leitung einen Namen.",
};

/** Ein Ende der neuen festen Leitung: Patchfeld und erster Anschluss, der hinten frei ist */
function useEnd(id: string) {
  const [panel, setPanel] = useState("");
  const [start, setStart] = useState("");
  const [loaded, setLoaded] = useState<{ panel: string; ports: PanelPort[] } | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (!panel) {
      return;
    }
    let active = true;
    fetchDevice(Number(panel)).then(
      (detail) => {
        if (active) {
          const ports = lineOf(detail.ports);
          setLoaded({ panel, ports });
          setStart(String(firstFree(ports)?.id ?? ""));
          setFailed(false);
        }
      },
      () => active && setFailed(true),
    );
    return () => {
      active = false;
    };
  }, [panel]);
  const ports = loaded?.panel === panel ? loaded.ports : [];
  // Wie viele Anschlüsse ab hier nacheinander passen
  const chain = freeRuns(ports, Number(start));
  return {
    id,
    panel,
    choose: (value: string) => {
      setPanel(value);
      setStart("");
    },
    start,
    setStart,
    ports,
    chain,
    failed,
  };
}
type End = ReturnType<typeof useEnd>;

function EndFields({
  label,
  end,
  panels,
  problems,
}: {
  label: string;
  end: End;
  panels: readonly Panel[];
  problems: Problem[];
}) {
  return (
    <>
      <ListChoice
        id={`strecke-${end.id}`}
        label={label}
        required
        error={problemFor(problems, `strecke-${end.id}`)}
        unit="Patchfelder"
        placeholder="Name, Raum oder Rack …"
        options={panels.map((panel) => ({
          id: panel.id,
          label: panel.name,
          detail: `${panel.room}, ${panel.site}, ${panel.place}, ${panel.free} frei`,
        }))}
        value={end.panel}
        onChange={end.choose}
      />
      {end.failed && (
        <p role="alert" className="hint-box hint-bad field-wide">
          Die Anschlüsse konnten nicht geladen werden.
        </p>
      )}
      {end.ports.length > 0 && (
        <ListChoice
          key={end.panel}
          id={`strecke-${end.id}-ab`}
          label={`${label}: ab Anschluss`}
          required
          error={problemFor(problems, `strecke-${end.id}-ab`)}
          unit="Anschlüsse"
          options={end.ports
            .filter((port) => !port.used)
            .map((port) => ({ id: port.id, label: portTitle("", port.name) }))}
          value={end.start}
          onChange={end.setStart}
        />
      )}
    </>
  );
}

/** Feste Leitung anlegen: zwei Patchfelder, erster Anschluss auf jeder Seite und die Anzahl. */
export function RunForm({
  suggestion,
  onSaved,
  onCancel,
}: {
  /** vorgeschlagener Name */
  suggestion: string;
  onSaved: () => void;
  onCancel: () => void;
}) {
  const [panels, setPanels] = useState<Panel[] | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [name, setName] = useState(suggestion);
  const [count, setCount] = useState<string | null>(null);
  const a = useEnd("von");
  const b = useEnd("nach");
  const state = useSave(onSaved);
  const dirty = useDirty([name, a.panel, b.panel, count]);
  useEffect(() => {
    let active = true;
    fetchPanels().then(
      (result) => active && setPanels(result),
      (problem: unknown) =>
        active && setFailed(errorText(problem, "Die Patchfelder konnten nicht geladen werden.")),
    );
    return () => {
      active = false;
    };
  }, []);

  const most = Math.min(a.chain.length, b.chain.length);
  const amount = count ?? (most > 0 ? String(most) : "");
  const total = countOf(amount, PORTS_MAX);
  const kinds = [a.chain[0]?.kind, b.chain[0]?.kind];
  const mismatch = kinds[0] && kinds[1] && kinds[0] !== kinds[1];
  const problems: Problem[] = [
    ...(name.trim() ? [] : [NAME_PROBLEM]),
    ...[a, b].flatMap((end) => {
      const label = end.id === "von" ? "Von Patchfeld" : "Nach Patchfeld";
      if (!end.panel) {
        return [{ id: `strecke-${end.id}`, label, text: "Wähl ein Patchfeld." }];
      }
      return end.start
        ? []
        : [{ id: `strecke-${end.id}-ab`, label, text: "Wähl den ersten Anschluss." }];
    }),
    ...(a.panel && a.panel === b.panel
      ? [{ id: "strecke-nach", label: "Nach Patchfeld", text: "Wähl ein anderes Patchfeld." }]
      : []),
    ...(mismatch
      ? [
          {
            id: "strecke-nach",
            label: "Nach Patchfeld",
            text: `Die Arten passen nicht zusammen: ${kinds.join(" und ")}.`,
          },
        ]
      : []),
    ...(a.start && b.start && !mismatch && (total === undefined || total > most)
      ? [
          {
            id: "strecke-anzahl",
            label: "Anzahl",
            text: `Trag eine Zahl von 1 bis ${most} ein.`,
          },
        ]
      : []),
  ];
  const span = (end: End) => {
    const last = total ? end.chain[total - 1] : undefined;
    const panel = panels?.find((entry) => String(entry.id) === end.panel);
    return last && panel && end.chain[0]
      ? `${panel.name}, Anschluss ${end.chain[0].name}${last.id === end.chain[0].id ? "" : ` bis ${last.name}`}`
      : null;
  };
  const own = panels?.some((panel) => panel.can_edit) ?? false;
  const few = panels !== null && (panels.length < 2 || !own);
  const spans = [span(a), span(b)];
  return (
    <EditDialog
      title="Feste Leitung anlegen"
      dirty={dirty}
      state={state}
      action={few || failed ? null : "Feste Leitung anlegen"}
      onSubmit={() =>
        state.save(problems, () =>
          createRun({
            name: name.trim(),
            a_port_id: Number(a.start),
            b_port_id: Number(b.start),
            count: total ?? 0,
          }),
        )
      }
      onCancel={onCancel}
    >
      <p className="small field-wide">
        Eine feste Leitung ist verlegt und verbindet zwei Patchfelder. Du trägst sie einmal ein,
        danach steckst du nur noch vorn. Mindestens ein Patchfeld musst du pflegen dürfen.
      </p>
      {failed && (
        <p role="alert" className="hint-box hint-bad field-wide">
          {failed}
        </p>
      )}
      {!panels && !failed && <p role="status">Wird geladen …</p>}
      {few && (
        <p className="hint-box field-wide">
          Für jedes Ende brauchst du ein eingebautes Patchfeld mit freien Anschlüssen. Leg es vorher
          unter „Rack-Geräte“ an.
        </p>
      )}
      {panels && !few && (
        <>
          <TextField
            label="Name"
            id="strecke-name"
            required
            wide
            max={40}
            hint="Muss eindeutig sein, z. B. „S1“."
            value={name}
            onChange={setName}
            problems={state.problems}
          />
          <EndFields label="Von Patchfeld" end={a} panels={panels} problems={state.problems} />
          <EndFields
            label="Nach Patchfeld"
            end={b}
            panels={panels.filter((panel) => String(panel.id) !== a.panel)}
            problems={state.problems}
          />
          {a.start && b.start && (
            <TextField
              label="Anzahl"
              id="strecke-anzahl"
              required
              numeric
              max={2}
              hint={`Nacheinander frei auf beiden Seiten: ${most}.`}
              value={amount}
              onChange={setCount}
              problems={state.problems}
            />
          )}
          {spans[0] && spans[1] && !mismatch && (
            <p className="hint-box field-wide" role="status">
              {spans[0]} führt der Reihe nach zu {spans[1]}.
            </p>
          )}
        </>
      )}
    </EditDialog>
  );
}

/** Name einer festen Leitung ändern. */
export function RunNameForm({
  run,
  onSaved,
  onCancel,
}: {
  run: Run;
  onSaved: () => void;
  onCancel: () => void;
}) {
  const [name, setName] = useState(run.name);
  const state = useSave(onSaved);
  const dirty = useDirty([name]);
  return (
    <EditDialog
      title="Feste Leitung umbenennen"
      narrow
      dirty={dirty}
      state={state}
      action="Speichern"
      onSubmit={() =>
        state.save(name.trim() ? [] : [NAME_PROBLEM], () => renameRun(run.id, name.trim()))
      }
      onCancel={onCancel}
    >
      <TextField
        label="Name"
        id="strecke-name"
        required
        wide
        max={40}
        value={name}
        onChange={setName}
        problems={state.problems}
      />
    </EditDialog>
  );
}
