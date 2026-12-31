import { useState } from "react";
import { errorText } from "../../api";
import { useConfirm } from "../../components/ConfirmDialog";
import { ComboField } from "../../components/ComboField";
import type { FeedbackMessage } from "../../components/Feedback";
import { ChoiceCards, problemFor, RequiredNote, type Problem } from "../../components/Field";
import { IconButton } from "../../components/IconButton";
import { InfoTip } from "../../components/InfoTip";
import { Link } from "../../components/Link";
import { useDirty } from "../../components/useDirty";
import { setLeaveGuard } from "../../router";
import type { ChoiceItem } from "../network/subnetsApi";
import {
  createStack,
  devicePath,
  dissolveStack,
  fetchStack,
  searchStacks,
  searchSwitches,
  updateStack,
  type DeviceDetail,
  type Stack,
  type StackMember,
} from "./api";
import { EditDialog, useSave } from "./DeviceForms";
import { heText } from "./layout";
import { roomName, TextField } from "./parts";
import { whereText } from "./placeText";

/** Anderes Mitglied des Stacks: Reiter und Herkunft aus dem Rack bleiben */
export function besidePath(id: number): string {
  const now = new URLSearchParams(window.location.search);
  const kept = new URLSearchParams();
  for (const name of ["reiter", "von"]) {
    const value = now.get(name);
    if (value) {
      kept.set(name, value);
    }
  }
  const query = kept.toString();
  return `${devicePath(id)}${query ? `?${query}` : ""}`;
}

/** Wie der Server */
const MEMBERS_MAX = 32;
const NUMBER_MAX = 255;

/** „Rack A1, HE 40“; der Raum steht dabei, wenn er ein anderer ist als `room` */
function memberPlace(member: StackMember, room: number | null): string {
  if (member.room_id !== null && !member.rack) {
    return `${roomName({ kind: "", name: member.room })}, ohne Rack`;
  }
  if (!member.rack || member.unit === null) {
    return "nicht eingebaut";
  }
  const where = `Rack ${member.rack}, HE ${heText(member.unit)}${member.side === "hinten" ? " hinten" : ""}`;
  return member.room_id === room ? where : `${where}, Raum\u00a0${member.room}`;
}

/** Der Stack eines Switches mit allen Mitgliedern; ohne Stack nur für Leute, die ihn zuordnen. */
export function DeviceStack({
  detail,
  selected,
  onOpen,
  onClose,
  onSaved,
  onMessage,
}: {
  detail: DeviceDetail;
  /** Was die Adresszeile gerade öffnet */
  selected: string;
  onOpen: (key: string) => void;
  onClose: () => void;
  onSaved: (text: string) => void;
  onMessage: (message: FeedbackMessage) => void;
}) {
  const { device, stack } = detail;
  const canEdit = device.can_edit;
  if (!stack && !(detail.stackable && canEdit)) {
    return null;
  }
  const room = (device.place ?? device.standing)?.room.id ?? null;
  return (
    <section className="panel rack-section" aria-labelledby="geraet-stack">
      <div className="rack-head">
        <h2 id="geraet-stack" className="dns-wrap">
          {stack ? stack.name : "Stack"} <InfoTip term="racks.stack" />
        </h2>
        {canEdit && (
          <button type="button" className="button button-secondary" onClick={() => onOpen("stack")}>
            {stack ? "Stack bearbeiten" : "Stack zuordnen"}
          </button>
        )}
      </div>
      {stack ? (
        <ul className="stack-list" aria-label={`Mitglieder von ${stack.name}`}>
          {stack.members.map((member) => {
            const here = member.device_id === device.id;
            return (
              <li key={member.device_id} aria-current={here || undefined}>
                <span className="stack-number">
                  <span className="visually-hidden">Nummer </span>
                  {member.number}
                </span>
                <span className="dns-wrap">
                  {here ? (
                    <strong>{member.name}</strong>
                  ) : (
                    <Link beside to={besidePath(member.device_id)}>
                      {member.name}
                    </Link>
                  )}{" "}
                  {member.master && <span className="pill pill-info">Master</span>}
                </span>
                <span>{memberPlace(member, room)}</span>
                <span className="small dns-wrap">{here ? "dieses Gerät" : member.address}</span>
              </li>
            );
          })}
        </ul>
      ) : (
        <p>Der Switch gehört zu keinem Stack.</p>
      )}
      {canEdit && selected === "stack" && (
        <StackForm
          detail={detail}
          onSaved={onSaved}
          onCancel={onClose}
          onFailed={(text) => onMessage({ kind: "alert", text })}
        />
      )}
    </section>
  );
}

interface Draft {
  id: number;
  name: string;
  place: string;
  number: string;
  /** Eigene Geräte; an anderen ändert sich hier nichts */
  own: boolean;
}

const draftOf = (member: StackMember, room: number | null): Draft => ({
  id: member.device_id,
  name: member.name,
  place: memberPlace(member, room),
  number: String(member.number),
  own: member.can_edit,
});

const numberOf = (text: string): number | undefined => {
  const clean = text.trim();
  return /^\d{1,3}$/.test(clean) && Number(clean) <= NUMBER_MAX ? Number(clean) : undefined;
};

const nextNumber = (members: readonly Draft[]) =>
  String(Math.max(0, ...members.map((member) => numberOf(member.number) ?? 0)) + 1);

const masterOf = (stack: Stack | null) =>
  stack?.members.find((member) => member.master)?.device_id ?? null;

function problemsOf(
  name: string,
  members: readonly Draft[],
  master: number | null,
  stack: Stack | null,
): Problem[] {
  const found: Problem[] = [];
  if (name.trim() === "") {
    found.push({ id: "stack-name", label: "Name", text: "Gib dem Stack einen Namen." });
  }
  // Aus NetBox kann ein Stack erst einmal nur ein Mitglied und keinen Master haben. Ebenso, wo
  // jemand eigene Switches herausnimmt und fremde bleiben (Regeln wie am Server)
  const foreign = members.filter((member) => !member.own).length;
  const leftToOthers = foreign > 0 && foreign === members.length;
  if (members.length < (stack?.members.length === 1 || leftToOthers ? 1 : 2)) {
    found.push({
      id: "stack-switch",
      label: "Mitglieder",
      text: "Ein Stack braucht mindestens zwei Switches.",
    });
  }
  const used = new Map<number, string>();
  for (const member of members) {
    const number = numberOf(member.number);
    const other = number === undefined ? undefined : used.get(number);
    if (number === undefined || other !== undefined) {
      found.push({
        id: `stack-nummer-${member.id}`,
        label: `Nummer von ${member.name}`,
        text: other
          ? `Die Nummer ${number} hat schon ${other}.`
          : `Trag eine Zahl von 0 bis ${NUMBER_MAX} ein.`,
      });
    } else {
      used.set(number, member.name);
    }
  }
  const before = masterOf(stack);
  const gone = foreign > 0 && before !== null && !members.some((member) => member.id === before);
  const needsMaster = (stack === null || before !== null) && !gone;
  if (needsMaster && members.length > 0 && !members.some((member) => member.id === master)) {
    found.push({
      id: `stack-master-${members[0]?.id ?? 0}`,
      label: "Master",
      text: "Wähl, welcher Switch der Master ist.",
    });
  }
  return found;
}

type Target = "neu" | "vorhanden";
const TARGETS: readonly { value: Target; label: string; hint: string }[] = [
  { value: "neu", label: "Neuer Stack", hint: "Mit diesem Switch und weiteren." },
  { value: "vorhanden", label: "Vorhandener Stack", hint: "Der Switch kommt dort dazu." },
];

/**
 * Stack anlegen, einem beitreten, ihn ändern oder auflösen (im Fenster). Bleibt trotz der Länge
 * zusammen: Alle Teile lesen und setzen denselben Stand der Maske, Prüfregeln stehen in problemsOf.
 */
function StackForm({
  detail,
  onSaved,
  onCancel,
  onFailed,
}: {
  detail: DeviceDetail;
  onSaved: (text: string) => void;
  onCancel: () => void;
  onFailed: (text: string) => void;
}) {
  const { device } = detail;
  const room = (device.place ?? device.standing)?.room.id ?? null;
  const self: Draft = {
    id: device.id,
    name: device.name,
    place: whereText(device),
    number: "1",
    own: true,
  };
  const [target, setTarget] = useState<Target>("neu");
  /** Der Stack, der sich ändert; null: ein neuer */
  const [stack, setStack] = useState<Stack | null>(detail.stack);
  const [name, setName] = useState(detail.stack?.name ?? "");
  const [members, setMembers] = useState<Draft[]>(
    detail.stack ? detail.stack.members.map((member) => draftOf(member, room)) : [self],
  );
  const [master, setMaster] = useState<number | null>(
    detail.stack ? masterOf(detail.stack) : device.id,
  );
  const [ask, confirmDialog] = useConfirm();
  const joining = !detail.stack && target === "vorhanden";
  const state = useSave(() =>
    onSaved(stack ? `${name.trim()} ist gespeichert.` : `${name.trim()} ist angelegt.`),
  );
  const dirty = useDirty([
    target,
    stack?.id ?? "",
    name,
    JSON.stringify(members.map(({ id, number }) => [id, number])),
    master ?? "",
  ]);

  // Was an den Geräten anderer Bereiche steht, ändert der Server hier nicht
  const allOwn = (stack?.members ?? []).every((member) => member.can_edit);
  const oldMaster = stack?.members.find((member) => member.master);
  const masterFree = !oldMaster || oldMaster.can_edit;

  const start = (value: Target) => {
    setTarget(value);
    setStack(null);
    setName("");
    setMembers([self]);
    setMaster(value === "neu" ? device.id : null);
  };
  const pickStack = (item: ChoiceItem | null) => {
    if (!item) {
      start("vorhanden");
      return;
    }
    fetchStack(item.id).then(
      (found) => {
        const drafts = found.members.map((member) => draftOf(member, room));
        setStack(found);
        setName(found.name);
        setMembers([...drafts, { ...self, number: nextNumber(drafts) }]);
        setMaster(masterOf(found));
      },
      (problem: unknown) => onFailed(errorText(problem, "Der Stack konnte nicht geladen werden.")),
    );
  };
  const change = (id: number, number: string) =>
    setMembers((current) =>
      current.map((member) => (member.id === id ? { ...member, number } : member)),
    );

  const submit = () => {
    if (joining && !stack) {
      state.save(
        [{ id: "stack-wahl", label: "Stack", text: "Wähl den Stack, zu dem er gehört." }],
        () => Promise.resolve(),
      );
      return;
    }
    const input = {
      name: name.trim(),
      members: members.map((member) => ({
        device_id: member.id,
        number: numberOf(member.number) ?? 0,
        master: member.id === master,
      })),
    };
    state.save(problemsOf(name, members, master, stack), () =>
      stack
        ? updateStack(stack.id, {
            ...input,
            known: {
              name: stack.name,
              members: stack.members.map(({ device_id, number, master: isMaster }) => ({
                device_id,
                number,
                master: isMaster,
              })),
            },
          })
        : createStack(input),
    );
  };
  const dissolve = (old: Stack) =>
    ask(
      {
        title: `${old.name} auflösen?`,
        text: "Die Switches bleiben mit Platz, Kabeln und Adressen erhalten. Nur Zugehörigkeit, Nummern und Master gehen verloren.",
        action: "Auflösen",
        danger: true,
      },
      () =>
        dissolveStack(old.id).then(
          () => {
            setLeaveGuard(null);
            onSaved(`${old.name} ist aufgelöst.`);
          },
          (problem: unknown) => onFailed(errorText(problem, "Der Stack ließ sich nicht auflösen.")),
        ),
    );
  const masterProblem = state.problems.find((problem) => problem.id.startsWith("stack-master-"));

  return (
    <EditDialog
      title={detail.stack ? `${detail.stack.name} bearbeiten` : `Stack für ${device.name}`}
      dirty={dirty}
      state={state}
      action={detail.stack ? undefined : joining ? "Zuordnen" : "Stack anlegen"}
      onSubmit={submit}
      onCancel={onCancel}
      extra={
        detail.stack &&
        allOwn && (
          <button
            type="button"
            className="button button-secondary button-danger"
            disabled={state.busy}
            onClick={() => detail.stack && dissolve(detail.stack)}
          >
            Stack auflösen
          </button>
        )
      }
    >
      <RequiredNote />
      <p className="small field-wide">
        Jeder Switch bleibt ein eigenes Gerät mit eigenem Platz und eigenen Kabeln. Er darf auch in
        einem anderen Rack oder Raum stehen.
      </p>
      {!detail.stack && (
        <ChoiceCards
          legend="Zu welchem Stack gehört er?"
          value={target}
          options={TARGETS}
          onChange={start}
        />
      )}
      {joining && (
        <div className="field-wide">
          <ComboField<ChoiceItem>
            id="stack-wahl"
            label="Stack"
            required
            value={stack ? { id: stack.id, label: stack.name, detail: memberCount(stack) } : null}
            onChange={pickStack}
            search={searchStacks}
            unit="Stacks"
            placeholder="Name des Stacks …"
            error={problemFor(state.problems, "stack-wahl")}
            nothingFound={() => "Keinen Stack gefunden."}
          />
        </div>
      )}
      {!joining && (
        <TextField
          label="Name des Stacks"
          id="stack-name"
          required
          wide
          max={80}
          value={name}
          onChange={allOwn ? setName : () => undefined}
          hint={allOwn ? undefined : "Den Namen ändert, wer alle Mitglieder pflegt."}
          readOnly={!allOwn}
          problems={state.problems}
        />
      )}
      {(!joining || stack) && (
        <div className="field-wide stack-form" role="group" aria-labelledby="stack-mitglieder">
          <h3 id="stack-mitglieder">Mitglieder</h3>
          <ul className="stack-edit">
            {members.map((member) => (
              <li key={member.id}>
                <TextField
                  label="Nummer"
                  id={`stack-nummer-${member.id}`}
                  numeric
                  max={3}
                  value={member.number}
                  readOnly={!member.own}
                  about={member.name}
                  onChange={(number) => change(member.id, number)}
                  problems={state.problems}
                />
                <span className="stack-who dns-wrap">
                  <strong>{member.name}</strong>
                  <span className="small">{member.place}</span>
                </span>
                <label className="check-label">
                  <input
                    type="radio"
                    className="check"
                    name="stack-master"
                    id={`stack-master-${member.id}`}
                    checked={member.id === master}
                    disabled={!member.own || !masterFree}
                    aria-label={`Master: ${member.name}`}
                    aria-describedby={masterProblem ? "stack-master-fehler" : undefined}
                    onChange={() => setMaster(member.id)}
                  />
                  Master
                </label>
                <IconButton
                  icon="schliessen"
                  variant="ghost"
                  label={`${member.name} aus dem Stack nehmen`}
                  disabled={!member.own || state.busy || (joining && member.id === device.id)}
                  onClick={() =>
                    setMembers((current) => current.filter((entry) => entry.id !== member.id))
                  }
                />
              </li>
            ))}
          </ul>
          {masterProblem && (
            <p id="stack-master-fehler" className="field-error">
              {masterProblem.text}
            </p>
          )}
          {members.some((member) => !member.own) && (
            <p className="small">Switches anderer Bereiche änderst du hier nicht.</p>
          )}
          {members.length < MEMBERS_MAX && (
            <ComboField<ChoiceItem>
              // Nach jeder Wahl wieder leer
              key={members.map((member) => member.id).join("-")}
              id="stack-switch"
              label="Switch dazunehmen"
              value={null}
              onChange={(item) =>
                item &&
                setMembers((current) => [
                  ...current,
                  {
                    id: item.id,
                    name: item.label,
                    place: item.detail || "nicht eingebaut",
                    number: nextNumber(current),
                    own: true,
                  },
                ])
              }
              search={searchSwitches}
              exclude={members.map((member) => member.id)}
              unit="Switches"
              placeholder="Name …"
              hint="Zur Wahl stehen Switches, die du pflegst und die zu keinem Stack gehören."
              error={problemFor(state.problems, "stack-switch")}
              nothingFound={() => "Kein freier Switch gefunden."}
            />
          )}
          <p className="small">
            Die Nummer ist die, die am Switch eingestellt ist. Wechselt der Stack seinen Master von
            selbst, merkt die Werkbank das nicht.
          </p>
        </div>
      )}
      {confirmDialog}
    </EditDialog>
  );
}

const memberCount = ({ members }: Stack) =>
  members.length === 1 ? "1 Mitglied" : `${members.length} Mitglieder`;
