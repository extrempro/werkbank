import { useEffect, useState } from "react";
import { errorText, formatDateTime } from "../../api";
import { ChoiceCards, Field, problemFor, type Problem } from "../../components/Field";
import { InfoTip } from "../../components/InfoTip";
import { Link } from "../../components/Link";
import { ListChoice } from "../../components/ListChoice";
import { useDirty } from "../../components/useDirty";
import { NETZ_VLANS_CHECK_PATH } from "../../navigation";
import type { DeviceDetail } from "./api";
import { EditDialog, useSave } from "./DeviceForms";
import { portCount, vlanPorts } from "./portVlans";
import {
  fetchReadings,
  fetchSwitchVlans,
  KIND_NAMES,
  savePortLink,
  saveVlanSource,
  sourceText,
  type Reading,
  type SourceChoice,
  type SwitchVlans,
} from "./vlanCheckApi";

const CHOICES: readonly { value: SourceChoice; label: string; hint: string }[] = [
  {
    value: "automatisch",
    label: "Automatisch",
    hint: "Sobald eine Quelle dieselbe Seriennummer meldet.",
  },
  { value: "quelle", label: "Diese Quelle", hint: "Du wählst Zabbix-Host oder FortiSwitch." },
  { value: "keine", label: "Nichts lesen", hint: "Für diesen Switch gibt es keinen Abgleich." },
];

function startChoice(entry: SwitchVlans): SourceChoice {
  if (entry.declined) {
    return "keine";
  }
  return entry.source?.auto ? "automatisch" : "quelle";
}

/** „VLANs lesen aus“: Quelle eines Switches oder seines Stacks wählen. */
export function SourceForm({
  entry,
  onSaved,
  onCancel,
}: {
  entry: SwitchVlans;
  onSaved: (text: string) => void;
  onCancel: () => void;
}) {
  const [readings, setReadings] = useState<Reading[] | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [choice, setChoice] = useState(() => startChoice(entry));
  const current = entry.source;
  const [reading, setReading] = useState(String(current?.id ?? entry.suggestion?.reading_id ?? ""));
  const dirty = useDirty([choice, reading]);
  const state = useSave(() =>
    onSaved(
      choice === "keine"
        ? `Für ${entry.name} wird nichts mehr gelesen.`
        : `„VLANs lesen aus“ ist für ${entry.name} gespeichert.`,
    ),
  );

  useEffect(() => {
    let active = true;
    fetchReadings(entry.id).then(
      (rows) => active && setReadings(rows),
      (problem: unknown) =>
        active && setFailed(errorText(problem, "Die Quellen konnten nicht geladen werden.")),
    );
    return () => {
      active = false;
    };
  }, [entry.id]);

  const options = [
    ...(current ? [{ id: current.id, label: sourceText(current), detail: "zurzeit gewählt" }] : []),
    ...(readings ?? []).map((row) => ({
      id: row.id,
      label: sourceText(row),
      detail: [row.reason, portCount(row.ports), row.serial && `Seriennummer ${row.serial}`]
        .filter(Boolean)
        .join(" · "),
    })),
  ];
  const submit = () => {
    if (!dirty && (current || entry.declined)) {
      // Unverändert neu zu speichern, würde von Hand zugeordnete Anschlüsse lösen
      onCancel();
      return;
    }
    const picked = choice === "quelle";
    state.save(
      picked && reading === ""
        ? [{ id: "vlan-quelle", label: "Quelle", text: "Wähl eine Quelle." }]
        : [],
      () => saveVlanSource(entry.id, choice, picked ? Number(reading) : null),
    );
  };
  return (
    <EditDialog
      title={`VLANs lesen aus: ${entry.name}`}
      narrow
      dirty={dirty}
      state={state}
      onSubmit={submit}
      onCancel={onCancel}
      action="Speichern"
    >
      {entry.stack && (
        <p className="small field-wide">
          Meldet die Quelle den ganzen Stack „{entry.stack.name}“, gilt sie für alle seine Switches.
        </p>
      )}
      <ChoiceCards<SourceChoice>
        legend="Woher?"
        value={choice}
        options={CHOICES}
        onChange={setChoice}
      />
      {failed && (
        <p role="alert" className="hint-box hint-bad field-wide">
          {failed}
        </p>
      )}
      {choice === "quelle" && !readings && !failed && <p role="status">Wird geladen …</p>}
      {choice === "quelle" && readings && options.length === 0 && (
        <p className="small field-wide">Zurzeit ist keine Quelle frei.</p>
      )}
      {choice === "quelle" && readings && options.length > 0 && (
        <ListChoice
          id="vlan-quelle"
          label="Quelle"
          unit="Quellen"
          required
          placeholder="Name oder Seriennummer"
          options={options}
          value={reading}
          onChange={setReading}
          error={problemFor(state.problems, "vlan-quelle")}
        />
      )}
      {current && Object.keys(entry.by_hand).length > 0 && dirty && (
        <p className="hint-box hint-warn field-wide">
          Anschlüsse, die du von Hand zugeordnet hast, gelten nur für die jetzige Quelle.
        </p>
      )}
    </EditDialog>
  );
}

/** Gelesene Anschlüsse, die die Werkbank nicht wiedererkennt, einmal von Hand zuordnen. */
function PortLinkForm({
  detail,
  entry,
  onSaved,
  onCancel,
}: {
  detail: DeviceDetail;
  entry: SwitchVlans;
  onSaved: (text: string) => void;
  onCancel: () => void;
}) {
  const ports = vlanPorts(detail.ports);
  const own = new Set(ports.map((port) => port.id));
  const before = new Map(Object.entries(entry.by_hand).filter(([, port]) => own.has(port)));
  const rows = [
    ...[...before.keys()].map((name) => ({ name, text: "von Hand zugeordnet" })),
    ...entry.loose.filter((port) => port.usable && !before.has(port.name)),
  ];
  const [picked, setPicked] = useState<Record<string, string>>(() =>
    Object.fromEntries([...before].map(([name, port]) => [name, String(port)])),
  );
  const state = useSave(() => onSaved("Die Zuordnung ist gespeichert."));
  const dirty = useDirty(picked);
  const submit = () => {
    const changed = rows.filter(
      ({ name }) => (picked[name] ?? "") !== String(before.get(name) ?? ""),
    );
    const chosen = Object.values(picked).filter(Boolean);
    const twice = rows.filter(
      ({ name }) => picked[name] && chosen.filter((port) => port === picked[name]).length > 1,
    );
    const problems: Problem[] = twice.map(({ name }) => ({
      id: `vlan-port-${rows.findIndex((row) => row.name === name)}`,
      label: name,
      text: "Diesen Anschluss hast du zweimal gewählt.",
    }));
    state.save(problems, async () => {
      // Erst lösen, dann zuordnen: Ein Anschluss darf dabei den Partner wechseln
      const order = [...changed].sort(
        (left, right) => Number(Boolean(picked[left.name])) - Number(Boolean(picked[right.name])),
      );
      for (const { name } of order) {
        await savePortLink(detail.device.id, name, Number(picked[name]) || null);
      }
    });
  };
  return (
    <EditDialog
      title="Gelesene Anschlüsse zuordnen"
      dirty={dirty}
      state={state}
      onSubmit={submit}
      onCancel={onCancel}
      action="Speichern"
    >
      <p className="small field-wide">
        Links steht, wie der Switch den Anschluss nennt, darunter wählst du den Anschluss in der
        Werkbank. Was du nicht zuordnest, bleibt außen vor.
      </p>
      {rows.map(({ name, text }, index) => (
        <Field
          key={name}
          id={`vlan-port-${index}`}
          label={name}
          hint={text}
          error={problemFor(state.problems, `vlan-port-${index}`)}
        >
          {(control) => (
            <select
              {...control}
              value={picked[name] ?? ""}
              onChange={(event) =>
                setPicked((current) => ({ ...current, [name]: event.target.value }))
              }
            >
              <option value="">nicht zugeordnet</option>
              {ports.map((port) => (
                <option key={port.id} value={port.id}>
                  {port.label ? `${port.name} (${port.label})` : port.name}
                </option>
              ))}
            </select>
          )}
        </Field>
      ))}
    </EditDialog>
  );
}

/** Stand der Quelle in einem Satz */
export function SourceStatus({ entry }: { entry: SwitchVlans }) {
  const { source } = entry;
  if (!source) {
    return <>{entry.declined ? "Hier wird bewusst nichts gelesen." : "Noch nicht verknüpft."}</>;
  }
  return (
    <>
      {sourceText(source)}
      <div className="cell-sub">
        {[
          source.auto ? "über die Seriennummer" : "von Hand gewählt",
          source.stack && "gilt für den ganzen Stack",
          source.read_at && `gelesen ${formatDateTime(source.read_at)}`,
        ]
          .filter(Boolean)
          .join(" · ")}
      </div>
    </>
  );
}

/** Auf der Seite des Switches: woher die VLANs gelesen werden. Ohne Quellen nichts zu sehen. */
export function DeviceVlanSource({
  detail,
  round,
  selected,
  onOpen,
  onClose,
  onSaved,
}: {
  detail: DeviceDetail;
  /** Zählt hoch, wenn sich am Gerät etwas geändert hat */
  round: number;
  selected: string;
  onOpen: (key: string) => void;
  onClose: () => void;
  onSaved: (text: string) => void;
}) {
  const [entry, setEntry] = useState<SwitchVlans | null>(null);
  const id = detail.device.id;
  useEffect(() => {
    let active = true;
    // Nur eine Zugabe: Klappt es nicht, bleibt der Rest der Seite, wie er ist
    fetchSwitchVlans(id).then(
      (result) => active && setEntry(result),
      () => active && setEntry(null),
    );
    return () => {
      active = false;
    };
  }, [id, round]);

  if (!entry || !(entry.source || entry.declined || entry.suggestion || entry.can_link)) {
    return null;
  }
  const { source, loose } = entry;
  const links = entry.can_edit && (loose.some((port) => port.usable) || hasOwn(detail, entry));
  return (
    <section className="panel rack-section" aria-labelledby="geraet-vlan-quelle">
      <div className="rack-head">
        <h2 id="geraet-vlan-quelle">
          VLANs lesen aus <InfoTip term="racks.vlan-quelle" />
        </h2>
        <div className="actions">
          {links && (
            <button
              type="button"
              className="button button-secondary"
              onClick={() => onOpen("vlan-zuordnung")}
            >
              Anschlüsse zuordnen
            </button>
          )}
          {entry.can_link && (
            <button
              type="button"
              className="button button-secondary"
              onClick={() => onOpen("vlan-quelle")}
            >
              {source || entry.declined ? "Quelle ändern" : "Quelle wählen"}
            </button>
          )}
        </div>
      </div>
      <div>
        <SourceStatus entry={entry} />
      </div>
      {source && source.state !== "aktuell" && (
        <p className="hint-box hint-warn">
          {source.note ||
            (source.state === "unvollstaendig"
              ? "Zuletzt wurde nur ein Teil gelesen. Solange gibt es hier keine Abweichungen."
              : `${KIND_NAMES[source.kind]} hat für diesen Switch keine aktuellen Daten.`)}
        </p>
      )}
      {!source && entry.suggestion && (
        <p className="small">
          Könnte passen: {sourceText(entry.suggestion)}, {entry.suggestion.reason}.
        </p>
      )}
      {loose.length > 0 && (
        <p className="small dns-wrap">
          Nicht zugeordnet:{" "}
          {loose
            .slice(0, 6)
            .map((port) => port.name)
            .join(", ")}
          {loose.length > 6 && ` + ${loose.length - 6} weitere`}
        </p>
      )}
      {(entry.open > 0 || entry.offer > 0) && (
        <p>
          <Link to={`${NETZ_VLANS_CHECK_PATH}?suche=${encodeURIComponent(entry.name)}`}>
            {entry.open > 0
              ? `${entry.open} ${entry.open === 1 ? "Abweichung" : "Abweichungen"} im Abgleich ansehen`
              : `Gelesene VLANs von ${portCount(entry.offer)} im Abgleich übernehmen`}
          </Link>
        </p>
      )}
      {selected === "vlan-quelle" && entry.can_link && (
        <SourceForm entry={entry} onSaved={onSaved} onCancel={onClose} />
      )}
      {selected === "vlan-zuordnung" && links && (
        <PortLinkForm detail={detail} entry={entry} onSaved={onSaved} onCancel={onClose} />
      )}
    </section>
  );
}

/** Ist hier schon etwas von Hand zugeordnet? */
function hasOwn(detail: DeviceDetail, entry: SwitchVlans): boolean {
  const own = new Set(vlanPorts(detail.ports).map((port) => port.id));
  return Object.values(entry.by_hand).some((port) => own.has(port));
}
