import { useEffect, useState } from "react";
import { flushSync } from "react-dom";
import { errorText } from "../../api";
import { problemFor, type Problem } from "../../components/Field";
import { ListChoice } from "../../components/ListChoice";
import { Loading } from "../../components/Loading";
import { useDirty } from "../../components/useDirty";
import {
  connectPorts,
  createRun,
  fetchDevice,
  fetchFreePorts,
  fetchPanels,
  PORTS_MAX,
  updateCable,
  updateRun,
  type Cassette,
  type DeviceDetail,
  type FreePorts,
  type Panel,
  type Port,
  type Run,
  type Way,
  type WayStop,
} from "./api";
import { CassetteChoice } from "./CassetteChoice";
import { numberIn, suggested, type Seat } from "./cassettes";
import { EditDialog, useSave } from "./DeviceForms";
import { fiberHint, fiberOfCassette } from "./fiber";
import { FiberField } from "./FiberField";
import { firstFree, freeRuns, lineOf, type PanelPort } from "./layout";
import { countOf, portTitle, seatText, TextField } from "./parts";
import { POE_WAY_OUT } from "./poe";
import { TargetPorts } from "./TargetPorts";
import { usePoeHint } from "./usePoeHint";

const CABLE_HINT = "Was auf dem Kabel steht, z. B. „CU-0001“.";

type Start = Pick<WayStop, "port_id" | "port" | "device" | "device_id">;

/** Nächster Anschluss derselben Gruppe, an dem noch nichts steckt */
export function nextPort(
  detail: Pick<DeviceDetail, "ports"> | null,
  port: number,
  used: readonly number[],
) {
  const group = detail?.ports.find((entry) => entry.ports.some(({ id }) => id === port));
  const at = group?.ports.findIndex(({ id }) => id === port) ?? 0;
  return group?.ports
    .slice(at + 1)
    .find((entry) => !entry.connected && !entry.access_point && !used.includes(entry.id));
}

/** Verbindet ein Kabel oder gleich mehrere hintereinander: Das Gerät am anderen Ende bleibt, und
 *  auf beiden Seiten ist der nächste freie Anschluss gewählt. */
export function ConnectForm({
  port,
  single = false,
  onSaved,
  onCancel,
}: {
  port: WayStop;
  /** Es geht um genau dieses Kabel: kein „Verbinden und nächstes“ */
  single?: boolean;
  /** mit der Rückmeldung, darin der Name des Kabels */
  onSaved: (message: string) => void;
  onCancel: () => void;
}) {
  const [start, setStart] = useState<Start>(port);
  const [own, setOwn] = useState<DeviceDetail | null>(null);
  /** Was schon eingetragen ist, das letzte zuletzt */
  const [done, setDone] = useState<Connected[]>([]);
  useEffect(() => {
    let active = true;
    // Klappt es nicht, gibt es nur „Verbinden“ ohne das nächste
    fetchDevice(port.device_id).then(
      (detail) => active && setOwn(detail),
      () => undefined,
    );
    return () => {
      active = false;
    };
  }, [port.device_id]);
  const used = done.flatMap((entry) => [entry.from, entry.to]);
  const last = done.at(-1);
  const all = (list: readonly Connected[]) =>
    list.length === 1 && list[0] ? list[0].text : `${list.length} Kabel sind eingetragen.`;
  return (
    <ConnectOne
      key={start.port_id}
      port={start}
      last={last ?? null}
      next={(to) => (single ? undefined : nextPort(own, start.port_id, [...used, to]))}
      onSaved={(connected, next) => {
        const list = [...done, connected];
        if (!next) {
          onSaved(all(list));
          return;
        }
        setDone(list);
        setStart({ ...start, port_id: next.id, port: next.name });
      }}
      onCancel={() => (done.length > 0 ? onSaved(all(done)) : onCancel())}
    />
  );
}

/** Ein eingetragenes Kabel und was sich daraus für das nächste ergibt */
interface Connected {
  from: number;
  to: number;
  /** Gerät am anderen Ende */
  device: string;
  /** Freie Anschlüsse dort nach dem eben belegten */
  after: number[];
  /** Gewählter Fasertyp: Meist sind es lauter gleiche Kabel */
  fiber: string;
  text: string;
  note: string;
}

/** Kabel vom gewählten Anschluss zu einem freien im selben Raum; das Gerät dort steht mit allen
 *  Anschlüssen da. */
function ConnectOne({
  port,
  last,
  next,
  onSaved,
  onCancel,
}: {
  port: Start;
  /** Das Kabel davor: Dessen Gerät ist wieder gewählt */
  last: Connected | null;
  /** Wohin es nach diesem Kabel weitergeht, wenn es am Anschluss `to` endet */
  next: (to: number) => Port | undefined;
  onSaved: (done: Connected, next: Port | undefined) => void;
  onCancel: () => void;
}) {
  const [free, setFree] = useState<FreePorts | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [device, setDevice] = useState(last?.device ?? "");
  /** null: der vorgeschlagene Anschluss */
  const [chosenPort, setOther] = useState<string | null>(null);
  /** null: Die Werkbank vergibt die Nummer */
  const [label, setLabel] = useState<string | null>(null);
  const [fiber, setFiber] = useState(last?.fiber ?? "");
  /** Kassette, null: loses Patchkabel; nicht gesetzt: der Vorschlag gilt */
  const [picked, setPicked] = useState<Cassette | null>();
  const state = useSave(() => undefined);
  const dirty = useDirty([device, chosenPort, label, fiber, picked?.id]);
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

  const chosen = free?.devices.find((entry) => String(entry.id) === device);
  // Meist ist es der nächste freie; ändern geht am Gerät darunter
  const proposed =
    chosen?.ports.find(
      (entry) => String(chosen.id) === last?.device && last.after.includes(entry.id),
    ) ?? chosen?.ports[0];
  const other = chosenPort ?? String(proposed?.id ?? "");
  const check = usePoeHint(portId, other ? Number(other) : null);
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

  const kind = free?.kind ?? "";
  const ends: Seat[] = free && chosen ? [free, chosen] : [];
  // Kabel aus einer Kassette gibt es nur im selben Raum
  const frames = free && !chosen?.room ? free.frames : [];
  const cassette =
    picked !== undefined || !free || !chosen
      ? (picked ?? null)
      : suggested(frames, kind, numberIn(port.port), ends);
  const pick = (id: string) => {
    setDevice(id);
    // Für ein anderes Gerät passt vielleicht eine andere Kassette
    setPicked(undefined);
    setOther(null);
  };
  const mixed = fiberHint([...check.fibers, cassette ? fiberOfCassette(cassette) : fiber]);
  const problems: Problem[] = !chosen
    ? [{ id: "kabel-geraet", label: "Gerät", text: "Wähl das Gerät am anderen Ende." }]
    : !other
      ? [{ id: "kabel-anschluss", label: "Anschluss", text: "Wähl den Anschluss dort." }]
      : [];
  const number = free?.number ?? "";
  // Unverändert gelassen: Der Server vergibt sie, auch wenn sie inzwischen vergeben ist
  const sent = number && (label === null || label.trim() === number) ? null : (label ?? "").trim();
  const following = other ? next(Number(other)) : undefined;
  const submit = (more: boolean) =>
    state.save(problems, () =>
      connectPorts(portId, Number(other), sent, cassette?.id ?? null, fiber).then(
        ({ label: name }) => {
          const cable = `Kabel${name ? ` ${name}` : ""}${cassette ? ` aus Kassette ${cassette.slot}` : ""}`;
          const ports = chosen?.ports ?? [];
          const at = ports.findIndex((entry) => String(entry.id) === other);
          onSaved(
            {
              from: portId,
              to: Number(other),
              device,
              after: ports.slice(at + 1).map((entry) => entry.id),
              fiber,
              text: `Das ${cable} ist eingetragen.`,
              note: `${cable} ist eingetragen: ${portTitle(port.device, port.port)} an ${portTitle(chosen?.name ?? "", ports[at]?.name ?? "")}. Weiter mit dem nächsten freien Anschluss.`,
            },
            more ? following : undefined,
          );
        },
      ),
    );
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
      action={none || failed ? null : following ? "Verbinden und nächstes" : "Verbinden"}
      extra={
        !none &&
        !failed &&
        following && (
          <button
            type="button"
            className="button button-secondary"
            disabled={state.busy}
            onClick={() => void submit(false)}
          >
            Verbinden und schließen
          </button>
        )
      }
      closeLabel={last ? "Fertig" : undefined}
      onSubmit={() => void submit(true)}
      onCancel={onCancel}
    >
      {last && (
        <p role="status" className="hint-box hint-ok field-wide">
          {last.note}
        </p>
      )}
      {failed && (
        <p role="alert" className="hint-box hint-bad field-wide">
          {failed}
        </p>
      )}
      {!free && !failed && <Loading />}
      {free && none && (
        <p className="field-wide">
          In {free.room} gibt es keinen freien Anschluss der Art {free.kind_text}, den du verbinden
          darfst. Mindestens eins der beiden Geräte musst du pflegen dürfen.
        </p>
      )}
      {free && !none && (
        <>
          <p className="small field-wide">
            Zur Wahl stehen freie Anschlüsse der Art {free.kind_text} im selben Raum
            {free.devices.some((entry) => entry.room)
              ? " und, weil ein Gerät ohne Rack dabei ist, in anderen Räumen am Standort."
              : ". In andere Räume geht es über ein Patchfeld."}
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
              detail: [entry.kind_text, seatText(entry), `${entry.ports.length} frei`]
                .filter(Boolean)
                .join(", "),
            }))}
            value={device}
            onChange={pick}
          />
          {chosen && !loaded && <Loading text="Anschlüsse werden geladen …" />}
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
          {check.hint && (
            <p className="hint-box hint-warn field-wide" role="status">
              {check.hint} {POE_WAY_OUT}
            </p>
          )}
          {chosen && other && frames.length > 0 && (
            <CassetteChoice
              frames={frames}
              kind={kind}
              ends={ends}
              value={cassette}
              onChange={setPicked}
            />
          )}
          {kind === "lwl" && !cassette && <FiberField value={fiber} onChange={setFiber} />}
          {mixed && (
            <p className="hint-box hint-warn field-wide" role="status">
              {mixed}
            </p>
          )}
          {cassette ? (
            <p className="field-wide">
              {cassette.label ? (
                <>
                  Das Kabel heißt <strong>{cassette.label}</strong>. Die Nummer gehört zur Kassette.
                </>
              ) : (
                "Diese Kassette hat keine Nummer."
              )}
            </p>
          ) : number && label === null ? (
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

/** Bezeichnung und bei LWL den Fasertyp eines Kabels ändern. */
export function CableForm({
  cable,
  kind,
  onSaved,
  onCancel,
}: {
  cable: Pick<NonNullable<Way["cable"]>, "id" | "label" | "fiber" | "cassette">;
  kind: string;
  onSaved: () => void;
  onCancel: () => void;
}) {
  const [label, setLabel] = useState(cable.label);
  const [fiber, setFiber] = useState(cable.fiber);
  const state = useSave(onSaved);
  const dirty = useDirty([label, fiber]);
  // Bei einer Kassette steht der Fasertyp an ihr
  const hasFiber = kind === "lwl" && !cable.cassette;
  return (
    <EditDialog
      title="Kabel bearbeiten"
      narrow
      dirty={dirty}
      state={state}
      action="Speichern"
      onSubmit={() =>
        state.save([], () => updateCable(cable.id, label.trim(), hasFiber ? fiber : null))
      }
      onCancel={onCancel}
    >
      <TextField
        label="Bezeichnung (freiwillig)"
        wide
        hint={cable.cassette ? `${CABLE_HINT} Die Kassette heißt danach genauso.` : CABLE_HINT}
        max={40}
        value={label}
        onChange={setLabel}
      />
      {hasFiber && <FiberField value={fiber} onChange={setFiber} />}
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
  const [fiber, setFiber] = useState("");
  const a = useEnd("von");
  const b = useEnd("nach");
  const state = useSave(onSaved);
  const dirty = useDirty([name, a.panel, b.panel, count, fiber]);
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
  const isLwl = kinds[0] === "lwl" && kinds[1] === "lwl";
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
            fiber: isLwl ? fiber : "",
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
      {!panels && !failed && <Loading />}
      {few && (
        <p className="hint-box field-wide">
          Für jedes Ende brauchst du ein Patchfeld in einem Rack oder Raum mit freien Anschlüssen.
          Leg es vorher unter „Infrastruktur“ an.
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
          {isLwl && <FiberField value={fiber} onChange={setFiber} />}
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

/** Name und bei LWL den Fasertyp einer festen Leitung ändern. */
export function RunEditForm({
  run,
  onSaved,
  onCancel,
}: {
  run: Run;
  onSaved: () => void;
  onCancel: () => void;
}) {
  const [name, setName] = useState(run.name);
  const [fiber, setFiber] = useState(run.fiber);
  const state = useSave(onSaved);
  const dirty = useDirty([name, fiber]);
  return (
    <EditDialog
      title="Feste Leitung bearbeiten"
      narrow
      dirty={dirty}
      state={state}
      action="Speichern"
      onSubmit={() =>
        state.save(name.trim() ? [] : [NAME_PROBLEM], () => updateRun(run.id, name.trim(), fiber))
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
      {run.kind === "lwl" && <FiberField value={fiber} onChange={setFiber} />}
    </EditDialog>
  );
}
