import { useEffect, useState } from "react";
import { errorText, formatDateTime } from "../../api";
import { Field, problemFor, type Problem } from "../../components/Field";
import { ListChoice } from "../../components/ListChoice";
import { Loading } from "../../components/Loading";
import { useDirty } from "../../components/useDirty";
import {
  placementOf,
  placeOf,
  placeProblems,
  PlaceFields,
  type PlaceOptions,
  type PlaceState,
} from "../network/PlaceFields";
import { vlans as vlanCount } from "../network/VlanForms";
import { fetchVlans, placeOptions } from "../network/vlansApi";
import { EditDialog, useSave } from "./DeviceForms";
import { portCount, portsDative, spanOfNames } from "./portVlans";
import {
  fetchReadings,
  fetchVlanOffer,
  KIND_NAMES,
  sourceText,
  takeVlanOffer,
  type OfferGroup,
  type Reading,
  type SwitchVlansDetail,
  type VlanOffer,
} from "./vlanCheckApi";
import { Side } from "./VlanDeviation";

/** Kasten über dem Kopf des Switches: Es gibt Gelesenes, das noch niemand übernommen hat. */
export function VlanHint({ read, onOpen }: { read: SwitchVlansDetail; onOpen: () => void }) {
  const { hint, source, suggestion, stack } = read;
  if (!hint) {
    return null;
  }
  const where = hint.devices > 1 ? ` an ${hint.devices} Geräten` : "";
  return (
    <div className="hint-box vlan-hint">
      {source || !suggestion ? (
        <p>
          <strong>
            An {portsDative(hint.ports)}
            {where && ` (${hint.devices} Geräte im Stack)`} sind VLANs gelesen, aber noch nicht
            eingetragen.
          </strong>{" "}
          Auf den Anschlüssen stehen sie gestrichelt. Übernommen wird nur in die Werkbank, am Switch
          ändert sich nichts.
        </p>
      ) : (
        <p>
          <strong>
            Für {stack && hint.devices > 1 ? `den Stack „${stack.name}“` : "diesen Switch"} gibt es
            gelesene VLANs.
          </strong>{" "}
          Passen könnte {sourceText(suggestion)}, {suggestion.reason}: {portCount(hint.ports)}
          {where}.
        </p>
      )}
      <button type="button" className="button button-primary" onClick={onOpen}>
        Ansehen und übernehmen
      </button>
    </div>
  );
}

/** Der Switch meldet mehrere Mitglieder, ist hier aber ein einzelnes Gerät. */
export function StackHint({ read, onOpen }: { read: SwitchVlansDetail; onOpen: () => void }) {
  const members = read.stack_members;
  if (members.length === 0) {
    return null;
  }
  return (
    <div className="hint-box vlan-hint">
      <p>
        <strong>
          Sieht nach einem Stack aus, gemeldet sind die Mitglieder{" "}
          {new Intl.ListFormat("de").format(members.map(String))}.
        </strong>{" "}
        In der Werkbank ist jedes Mitglied ein eigenes Gerät. Leg die fehlenden an und verbinde sie
        zu einem Stack, dann kann sie die gelesenen Anschlüsse zuordnen. Hat der Switch nur
        Einschübe, ordne sie unter „Geräteinfos“ von Hand zu.
      </p>
      <button type="button" className="button button-secondary" onClick={onOpen}>
        Stack zuordnen
      </button>
    </div>
  );
}

const total = (group: OfferGroup, devices: ReadonlySet<number>) =>
  group.ports.reduce((sum, row) => sum + (devices.has(row.device_id) ? row.count : 0), 0);

/** Andere Quelle wählen, solange noch keine verknüpft ist */
function SourceChoice({
  device,
  value,
  onChoose,
}: {
  device: number;
  value: number;
  onChoose: (reading: number) => void;
}) {
  const [readings, setReadings] = useState<Reading[] | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  useEffect(() => {
    let active = true;
    fetchReadings(device).then(
      (rows) => active && setReadings(rows),
      (problem: unknown) =>
        active && setFailed(errorText(problem, "Die Quellen konnten nicht geladen werden.")),
    );
    return () => {
      active = false;
    };
  }, [device]);
  if (!readings) {
    return failed ? <p role="alert">{failed}</p> : <Loading />;
  }
  return (
    <ListChoice
      id="vlan-angebot-quelle"
      label="Quelle"
      unit="Quellen"
      required
      placeholder="Name oder Seriennummer"
      options={readings.map((row) => ({
        id: row.id,
        label: sourceText(row),
        detail: [row.reason, portCount(row.ports)].filter(Boolean).join(" · "),
      }))}
      value={String(value)}
      onChange={(next) => next && onChoose(Number(next))}
    />
  );
}

/** Fehlende VLANs, die gleich mit entstehen: Namen, und wozu sie gehören */
function NewVlans({
  offer,
  names,
  skipped,
  place,
  options,
  problems,
  onName,
  onSkip,
  onPlace,
}: {
  offer: VlanOffer["missing"];
  names: Record<number, string>;
  skipped: readonly number[];
  place: PlaceState;
  options: PlaceOptions;
  problems: Problem[];
  onName: (number: number, name: string) => void;
  onSkip: (number: number) => void;
  onPlace: (place: PlaceState) => void;
}) {
  const [changing, setChanging] = useState(false);
  const open = changing || problems.some(({ id }) => !id.startsWith("vlan-neu-"));
  const nameOf = (list: { id: number; name: string }[], id: string) =>
    list.find((entry) => String(entry.id) === id)?.name;
  const facts = [
    place.area && `Bereich ${nameOf(options.ownAreas, place.area) ?? ""}`,
    nameOf(options.sites, place.site) ?? "überall gültig",
    place.department && `Abteilung ${nameOf(options.departments, place.department) ?? ""}`,
  ].filter(Boolean);
  return (
    <section className="field-wide" aria-labelledby="vlan-neu">
      <h3 id="vlan-neu">Diese VLANs werden mit angelegt</h3>
      <ul className="net-fw-list">
        {offer.map(({ number, name }) => (
          <li key={number}>
            <label className="check-label">
              <input
                type="checkbox"
                className="check"
                checked={!skipped.includes(number)}
                onChange={() => onSkip(number)}
              />
              <span>VLAN {number}</span>
            </label>
            {!skipped.includes(number) && (
              <Field
                label={`Name von VLAN ${number}`}
                id={`vlan-neu-${number}`}
                required
                wide
                error={problemFor(problems, `vlan-neu-${number}`)}
              >
                {(control) => (
                  <input
                    {...control}
                    type="text"
                    maxLength={120}
                    value={names[number] ?? name}
                    onChange={(event) => onName(number, event.target.value)}
                  />
                )}
              </Field>
            )}
          </li>
        ))}
      </ul>
      {open ? (
        <div className="form-grid">
          <PlaceFields
            kind="vlan"
            place={place}
            options={options}
            problems={problems}
            onChange={onPlace}
          />
        </div>
      ) : (
        <p className="small">
          {facts.join(", ")}.{" "}
          <button
            type="button"
            className="button button-ghost button-dense"
            onClick={() => setChanging(true)}
          >
            Ändern
          </button>
        </p>
      )}
    </section>
  );
}

function OfferTable({
  offer,
  devices,
  skipped,
}: {
  offer: VlanOffer;
  devices: ReadonlySet<number>;
  skipped: readonly number[];
}) {
  const nameOf = (id: number) => offer.devices.find((row) => row.id === id)?.name ?? "";
  const rows = offer.groups.filter((group) => total(group, devices) > 0);
  return (
    <div className="table-wrap card-wrap field-wide">
      <table className="table-cards">
        <caption className="visually-hidden">Was eingetragen wird</caption>
        <thead>
          <tr>
            <th scope="col">Anschlüsse</th>
            <th scope="col">VLANs</th>
            <th scope="col">Stand</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((group, index) => {
            const left = group.missing.filter(
              (number) => !offer.can_create || skipped.includes(number),
            );
            return (
              <tr key={index}>
                <th scope="row">
                  {group.ports
                    .filter((row) => devices.has(row.device_id))
                    .map((row) => (
                      <div key={row.device_id} className="dns-wrap">
                        {offer.devices.length > 1 && (
                          <span className="budget-muted">{nameOf(row.device_id)}: </span>
                        )}
                        {spanOfNames(row.names)}
                      </div>
                    ))}
                </th>
                <td data-label="VLANs">
                  <Side side={group.found} />
                </td>
                <td data-label="Stand">
                  {group.problem ? (
                    <span className="small">{group.problem}, bleibt offen.</span>
                  ) : left.length > 0 ? (
                    <span className="small">VLAN {left.join(", ")} fehlt noch, bleibt offen.</span>
                  ) : group.missing.length > 0 ? (
                    <span className="pill pill-todo">VLAN wird angelegt</span>
                  ) : (
                    <span className="pill pill-ok">bereit</span>
                  )}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

const doneText = (count: number, vlans: number, left: number) =>
  [
    `${portCount(count)} ${count === 1 ? "hat" : "haben"} jetzt ${count === 1 ? "seine" : "ihre"} VLANs`,
    vlans > 0 && `${vlanCount(vlans)} ${vlans === 1 ? "ist" : "sind"} angelegt`,
    left > 0 && `${portCount(left)} ${left === 1 ? "bleibt" : "bleiben"} offen`,
  ]
    .filter(Boolean)
    .join(", ") + ".";

/** Der Inhalt, sobald das Angebot geladen ist; eine andere Quelle beginnt von vorn */
function OfferForm({
  device,
  offer,
  options,
  onSource,
  onSaved,
  onCancel,
}: {
  device: number;
  offer: VlanOffer;
  /** null: VLANs darf hier niemand anlegen, oder es fehlt keins */
  options: PlaceOptions | null;
  onSource: (reading: number) => void;
  onSaved: (text: string) => void;
  onCancel: () => void;
}) {
  const usable = offer.devices.filter((row) => row.ports > 0 && row.can_edit);
  const [picked, setPicked] = useState<readonly number[]>(() => usable.map((row) => row.id));
  const [names, setNames] = useState<Record<number, string>>({});
  const [skipped, setSkipped] = useState<readonly number[]>([]);
  const [place, setPlace] = useState<PlaceState | null>(
    () =>
      options && {
        ...placeOf(null, options),
        ...(offer.site && { site: String(offer.site.id) }),
      },
  );
  const [choosing, setChoosing] = useState(false);
  const dirty = useDirty([picked, names, skipped, JSON.stringify(place)]);
  const state = useSave(() => undefined);

  const devices = new Set(picked);
  const shown = offer.groups.filter((group) => !group.problem && total(group, devices) > 0);
  const needed = new Set(shown.flatMap((group) => group.missing));
  const fresh = options ? offer.missing.filter(({ number }) => needed.has(number)) : [];
  const created = fresh.filter(({ number }) => !skipped.includes(number));
  const makes = new Set(created.map(({ number }) => number));
  const count = shown
    .filter((group) => group.missing.every((number) => makes.has(number)))
    .reduce((sum, group) => sum + total(group, devices), 0);
  const nameOf = (vlan: { number: number; name: string }) =>
    (names[vlan.number] ?? vlan.name).trim();

  const submit = () => {
    const problems: Problem[] = [
      ...created
        .filter((vlan) => nameOf(vlan) === "")
        .map((vlan) => ({
          id: `vlan-neu-${vlan.number}`,
          label: `VLAN ${vlan.number}`,
          text: "Der Name fehlt.",
        })),
      ...(created.length > 0 && place && options ? placeProblems(place, options, "vlan") : []),
    ];
    void state.save(problems, async () => {
      const done = await takeVlanOffer(device, {
        reading_id: offer.reading_id,
        devices: usable
          .filter((row) => devices.has(row.id))
          .map(({ id, value }) => ({ id, value })),
        vlans:
          created.length > 0 && place
            ? {
                items: created.map((vlan) => ({ number: vlan.number, name: nameOf(vlan) })),
                ...placementOf(place),
              }
            : null,
      });
      onSaved(doneText(done.count, done.vlans, done.left));
    });
  };
  const source = offer.name
    ? `„${offer.name}“ aus ${KIND_NAMES[offer.kind]}`
    : KIND_NAMES[offer.kind];
  return (
    <EditDialog
      title="Gelesene VLANs übernehmen"
      dirty={dirty}
      state={state}
      onSubmit={submit}
      onCancel={onCancel}
      action={count > 0 ? `${portCount(count)} übernehmen` : null}
    >
      <p className="small field-wide">
        Eingetragen wird nur in der Werkbank, am Switch ändert sich nichts. Was schon eingetragen
        ist, bleibt.
      </p>
      <div className="field-wide">
        <p>
          Gelesen aus {source}
          {offer.stack && `, für den ganzen Stack „${offer.stack}“`}
          {offer.read_at && `, ${formatDateTime(offer.read_at)}`}.{" "}
          {!offer.linked && !choosing && (
            <button
              type="button"
              className="button button-ghost button-dense"
              onClick={() => setChoosing(true)}
            >
              Andere wählen
            </button>
          )}
        </p>
        {!offer.linked && (
          <p className="small">
            Beim Übernehmen wird die Quelle fest verknüpft.
            {offer.replaces.length > 0 &&
              ` Sie ersetzt die eigene Quelle von ${offer.replaces.join(", ")}.`}
          </p>
        )}
      </div>
      {choosing && <SourceChoice device={device} value={offer.reading_id} onChoose={onSource} />}
      {offer.devices.length > 1 && (
        <fieldset className="field-wide vlan-offer-devices">
          <legend className="field-label">Für diese Geräte</legend>
          {offer.devices.map((row) => (
            <label key={row.id} className="check-label">
              <input
                type="checkbox"
                className="check"
                disabled={!row.can_edit || row.ports === 0}
                checked={devices.has(row.id)}
                onChange={() =>
                  setPicked((current) =>
                    current.includes(row.id)
                      ? current.filter((id) => id !== row.id)
                      : [...current, row.id],
                  )
                }
              />
              <span>
                {row.name}
                <span className="small budget-muted">
                  {" "}
                  {[
                    row.place && `Rack ${row.place}`,
                    row.ports > 0 ? portCount(row.ports) : "nichts zu übernehmen",
                    !row.can_edit && "pflegt ein anderer Bereich",
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                </span>
              </span>
            </label>
          ))}
        </fieldset>
      )}
      {offer.groups.length === 0 && (
        <p className="hint-box field-wide">
          {offer.state === "aktuell"
            ? "Hier gibt es nichts zu übernehmen."
            : "Zu dieser Quelle gibt es keinen vollständigen Stand von heute."}
        </p>
      )}
      {offer.groups.some((group) => total(group, devices) > 0) && (
        <OfferTable offer={offer} devices={devices} skipped={skipped} />
      )}
      {fresh.length > 0 && place && options && (
        <NewVlans
          offer={fresh}
          names={names}
          skipped={skipped}
          place={place}
          options={options}
          problems={state.problems}
          onName={(number, name) => setNames((current) => ({ ...current, [number]: name }))}
          onSkip={(number) =>
            setSkipped((current) =>
              current.includes(number)
                ? current.filter((entry) => entry !== number)
                : [...current, number],
            )
          }
          onPlace={setPlace}
        />
      )}
      {!offer.can_create && offer.missing.length > 0 && (
        <p className="small field-wide">Fehlende VLANs kann anlegen, wer VLANs pflegt.</p>
      )}
    </EditDialog>
  );
}

/**
 * „Gelesene VLANs übernehmen“: Quelle, alle Geräte des Stacks, gleiche Anschlüsse zusammen und
 * fehlende VLANs in einem Fenster. Gespeichert wird alles auf einmal.
 */
export function VlanOfferDialog({
  device,
  reading,
  onSaved,
  onCancel,
  onError,
}: {
  device: number;
  /** Vorgeschlagene Quelle; null: Es ist schon eine verknüpft */
  reading: number | null;
  onSaved: (text: string) => void;
  onCancel: () => void;
  onError: (text: string) => void;
}) {
  const [wanted, setWanted] = useState(reading);
  const [data, setData] = useState<{ offer: VlanOffer; options: PlaceOptions | null } | null>(null);
  const [fail] = useState(() => onError);
  useEffect(() => {
    let active = true;
    const load = async () => {
      const offer = await fetchVlanOffer(device, wanted);
      const create = offer.can_create && offer.missing.length > 0;
      return { offer, options: create ? placeOptions(await fetchVlans()) : null };
    };
    load().then(
      (result) => active && setData(result),
      (problem: unknown) =>
        active && fail(errorText(problem, "Die gelesenen VLANs konnten nicht geladen werden.")),
    );
    return () => {
      active = false;
    };
  }, [device, wanted, fail]);
  if (!data) {
    return <Loading />;
  }
  return (
    <OfferForm
      key={data.offer.reading_id}
      device={device}
      offer={data.offer}
      options={data.options}
      onSource={setWanted}
      onSaved={onSaved}
      onCancel={onCancel}
    />
  );
}
