import { useEffect, useRef, useState } from "react";
import { ApiError, errorText } from "../../api";
import { CreatedNote } from "../../components/CreateActions";
import {
  ErrorSummary,
  Field,
  problemFor,
  RequiredNote,
  type Problem,
} from "../../components/Field";
import { FormDialog } from "../../components/FormDialog";
import { Icon } from "../../components/Icon";
import { FixedChoice, ListChoice } from "../../components/ListChoice";
import { Loading } from "../../components/Loading";
import { useDirty } from "../../components/useDirty";
import { setLeaveGuard } from "../../router";
import type { Ref } from "../network/subnetsApi";
import {
  createDevice,
  fetchCatalog,
  fetchDevices,
  fetchInventoryKinds,
  fetchRacks,
  moveDevice,
  type Catalog,
  type Device,
  type PlaceInput,
  type RackModel,
  type RackRole,
  type RacksData,
  type Side,
} from "./api";
import { canShare, isShared } from "./sharing";
import { SharedField } from "./Shared";
import type { Preset } from "./DeviceCreateForm";
import { closest, heText, startAt, type Size } from "./layout";
import {
  ModelFields,
  modelDraft,
  modelInput,
  modelProblems,
  roleDraft,
  RoleField,
  roleInput,
  roleProblems,
  type ModelDraft,
  type RoleDraft,
} from "./ModelFields";
import {
  freeIn,
  MountFields,
  mountFor,
  mountInput,
  mountProblems,
  SightNote,
  useRackView,
  type Mount,
} from "./MountFields";
import { nextName } from "./naming";
import {
  heOf,
  deviceOwnerInput,
  deviceOwnerProblems,
  OwnerFields,
  ownerIn,
  ownerOf,
  TextField,
  type Owner,
} from "./parts";
import { finePointer, PlaceSearch, sizeText, wayOf, type Choice } from "./PlaceSearch";
import { RackPick } from "./RackPick";

interface Lists {
  racks: RacksData;
  devices: Device[];
  catalog: Catalog;
  kinds: Ref[];
}

/** Angaben, die unter „Weitere Angaben“ stehen */
interface Extras {
  serial: string;
  /** Hardware-Art, unter der das Gerät auch im IT-Bestand entsteht; leer: nur hier */
  stock: string;
  role: RoleDraft;
  owner: Owner;
}

/** Was von einem Gerät zum nächsten bleibt */
interface Round {
  notice: string | null;
  unit: number | undefined;
  side: Side;
  /** „noch eins davon“: dasselbe Modell mit denselben weiteren Angaben */
  again: { model: number; extras: Extras } | null;
}

const load = (): Promise<Lists> =>
  Promise.all([fetchRacks(), fetchDevices(), fetchCatalog(), fetchInventoryKinds()]).then(
    ([racks, { devices }, catalog, kinds]) => ({ racks, devices, catalog, kinds }),
  );

/**
 * Freier Platz in der Rackansicht: Ein Suchfeld findet vorhandene Geräte und Modelle; danach
 * sind Name und Platz schon ausgefüllt. Das Rack steht durch den Klick fest.
 */
export function PlaceForm({
  preset,
  onChanged,
  onDone,
  onCancel,
}: {
  /** Der angetippte Platz */
  preset: Preset;
  /** Ein Gerät sitzt, das Fenster bleibt für das nächste offen. */
  onChanged: () => void;
  onDone: (id: number, text: string) => void;
  onCancel: () => void;
}) {
  const [state, setState] = useState<{ lists: Lists; round: Round; number: number } | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [first] = useState<Round>({
    notice: null,
    unit: preset.unit,
    side: preset.side,
    again: null,
  });
  useEffect(() => {
    let active = true;
    load().then(
      (lists) => active && setState({ lists, round: first, number: 0 }),
      (problem: unknown) =>
        active && setFailed(errorText(problem, "Geräte und Modelle konnten nicht geladen werden.")),
    );
    return () => {
      active = false;
    };
  }, [first]);
  if (!state) {
    return (
      <FormDialog
        title="Gerät einbauen"
        dirty={false}
        error={failed}
        onClose={onCancel}
        onSubmit={(event) => event.preventDefault()}
        actions={null}
      >
        {!failed && <Loading />}
      </FormDialog>
    );
  }
  return (
    <PlaceMask
      key={state.number}
      lists={state.lists}
      rackId={preset.rack}
      round={state.round}
      onCancel={onCancel}
      onStale={() =>
        // Klappt es nicht, bleibt der bisherige Stand; die Meldung des Servers steht schon da
        load().then(
          (lists) =>
            setState((now) =>
              // Sitzt inzwischen schon das nächste, sind diese Listen älter als seine
              now?.number === state.number ? { ...now, lists } : now,
            ),
          () => undefined,
        )
      }
      onSaved={(id, text, next) => {
        if (!next) {
          onDone(id, text);
          return;
        }
        onChanged();
        // Bis die Listen neu da sind, bleibt die Maske stehen; das Gerät sitzt in jedem Fall
        load().then(
          (lists) => setState({ lists, round: next, number: state.number + 1 }),
          () => onDone(id, text),
        );
      }}
    />
  );
}

/** Eine eben neu angelegte Rolle steht beim nächsten Gerät schon in der Liste */
const roleAgain = ({ id, fresh }: RoleDraft, roles: readonly RackRole[]): RoleDraft => {
  const name = fresh?.trim().toLocaleLowerCase("de");
  const known = name && roles.find((role) => role.name.toLocaleLowerCase("de") === name);
  return known ? { id: String(known.id), fresh: null } : { id, fresh };
};

/** Am PC gleich ins nächste Feld, sonst auf die Karte mit der Wahl; nie ins Leere */
function useFocusOnChoice(choice: Choice | null) {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!choice) {
      return;
    }
    // Nach dem Fenster, das beim Öffnen seine Überschrift anwählt
    const timer = window.setTimeout(() => {
      const field = box.current?.querySelector<HTMLInputElement>(
        choice.kind === "geraet" ? "#platz-he" : "#geraet-name",
      );
      if (field && finePointer()) {
        field.focus();
        field.select();
      } else {
        box.current?.querySelector<HTMLElement>(".place-chosen")?.focus();
      }
    });
    return () => window.clearTimeout(timer);
  }, [choice]);
  return box;
}

interface MaskProps {
  lists: Lists;
  rackId: number;
  round: Round;
  /** next: Das Fenster bleibt für das nächste Gerät offen. */
  onSaved: (id: number, text: string, next: Round | null) => void;
  /** Jemand war schneller: Listen neu laden, die Eingaben bleiben. */
  onStale: () => void;
  onCancel: () => void;
}

// Bleibt zusammen: Alle Werte hängen an der Wahl, dem Platz und dem Rack zugleich
function PlaceMask({ lists, rackId, round, onSaved, onStale, onCancel }: MaskProps) {
  const { racks, devices, catalog, kinds } = lists;
  const found = racks.racks.find((entry) => entry.id === rackId);
  const rack = { id: rackId, name: found?.name ?? "" };
  const [choice, setChoice] = useState<Choice | null>(() => {
    const model = catalog.models.find((entry) => entry.id === round.again?.model);
    return model ? { kind: "modell", model } : null;
  });
  // Modell zu einem Gerät aus dem IT-Bestand; sonst steht es mit der Wahl fest
  const [stockModel, setStockModel] = useState<{ id: string; fresh: boolean }>({
    id: "",
    fresh: false,
  });
  const [draft, setDraft] = useState(() => modelDraft(null));
  // null: Es gilt der Vorschlag
  const [typed, setTyped] = useState<string | null>(null);
  const [extras, setExtras] = useState<Extras>(() =>
    round.again
      ? {
          ...round.again.extras,
          serial: "",
          role: roleAgain(round.again.extras.role, catalog.roles),
        }
      : {
          serial: "",
          stock: "",
          role: roleDraft(null, catalog.roles),
          owner: ownerFor(found?.area?.id, racks),
        },
  );
  const [clicked, setClicked] = useState(round.unit);
  const [search, setSearch] = useState("");
  const [stand, setStand] = useState(0);
  const [wanted, setWanted] = useState<Mount>({
    rack: String(rackId),
    unit: null,
    side: round.side,
    edge: "",
  });
  const [problems, setProblems] = useState<Problem[]>([]);
  const [failure, setFailure] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const dirty = useDirty([choice, stockModel, draft, typed, extras, wanted]);
  const box = useFocusOnChoice(choice);

  const fresh = choice?.kind === "neu" || (choice?.kind === "bestand" && stockModel.fresh);
  const model =
    choice?.kind === "modell"
      ? choice.model
      : choice?.kind === "bestand" && !fresh
        ? (catalog.models.find((entry) => String(entry.id) === stockModel.id) ?? null)
        : null;
  const { size, kind } = shapeOf(choice, model, fresh ? draft : null);
  const own = mountFor(wanted, kind);
  const sight = useRackView(own, racks.racks, stand);
  const free = freeIn(sight, own, size);
  // Bis jemand den Platz ändert: der angetippte, sonst der nächste passende
  const near =
    clicked === undefined
      ? null
      : free && size
        ? (startAt(free, clicked, size.units) ?? closest(free, clicked))
        : clicked;
  const mount = { ...own, unit: own.unit ?? (near === null ? null : heText(near)) };
  const name = typed ?? suggestedName(choice, devices, rack);
  const passive = fresh ? draft.passive : !!model?.passive;
  const shareable = canShare(kind, passive);
  const shared = isShared(extras.owner, kind, passive);
  const missing = deviceOwnerProblems(extras.owner, racks, kind, passive);

  const save = (more: boolean) => {
    if (!choice || busy) {
      return;
    }
    const device = choice.kind === "geraet" ? choice.device : null;
    const wrong = device
      ? mountProblems(mount, free, true)
      : [
          ...(fresh ? modelProblems(draft) : model ? [] : [NO_MODEL]),
          ...(name.trim() ? [] : [NO_NAME]),
          ...mountProblems(mount, free, true),
          ...roleProblems(extras.role, catalog.roles),
          ...missing,
        ];
    setProblems(wrong);
    const place = mountInput(mount, free);
    if (wrong.length > 0 || !place) {
      return;
    }
    setBusy(true);
    setFailure(null);
    const clean = device?.name ?? name.trim();
    const sent = device
      ? // null: Hat es inzwischen jemand anderes eingebaut, lehnt der Server ab
        moveDevice(device.id, place, null).then(() => device.id)
      : createDevice({
          name: clean,
          model_id: model?.id ?? null,
          new_model: fresh ? modelInput(draft) : null,
          place,
          ...extrasInput(extras, choice),
          ...deviceOwnerInput(extras.owner, kind, passive),
        }).then(({ id }) => id);
    sent.then(
      (id) => {
        setLeaveGuard(null);
        onSaved(
          id,
          `${clean} ist in Rack ${rack.name} eingebaut.`,
          more
            ? {
                notice: `${clean} ist eingebaut.`,
                unit: below(place) ?? clicked,
                side: place.side,
                again: choice.kind === "modell" ? { model: choice.model.id, extras } : null,
              }
            : null,
        );
      },
      (problem: unknown) => {
        setFailure(errorText(problem, "Das Gerät ließ sich nicht einbauen."));
        setBusy(false);
        if (problem instanceof ApiError && problem.status === 409) {
          setStand(stand + 1);
          onStale();
        }
      },
    );
  };
  const choose = (next: Choice) => {
    setChoice(next);
    if (next.kind === "neu") {
      setDraft({ ...draft, name: next.name || draft.name });
    } else if (next.kind === "bestand") {
      const known = catalog.models.some((entry) => entry.id === next.item.model_id);
      setStockModel({
        id: known ? String(next.item.model_id) : "",
        fresh: catalog.models.length === 0,
      });
    }
  };
  const back = () => {
    setChoice(null);
    setProblems([]);
    setFailure(null);
    // Ein selbst gewählter Platz gilt auch für das nächste
    setClicked(heOf(wanted.unit ?? "", 0.5) ?? clicked);
    setWanted({ ...wanted, unit: null });
  };

  return (
    <FormDialog
      title={`In Rack ${rack.name} einbauen`}
      dirty={dirty}
      busy={busy}
      error={failure}
      onClose={onCancel}
      onSubmit={(event) => {
        event.preventDefault();
        save(false);
      }}
      actions={
        choice && (
          <>
            <button type="submit" className="button button-primary" disabled={busy}>
              Einbauen
            </button>
            <button
              type="button"
              className="button button-secondary"
              disabled={busy}
              onClick={() => save(true)}
            >
              {choice.kind === "modell" ? "Einbauen, noch eins davon" : "Einbauen, dann nächstes"}
            </button>
          </>
        )
      }
    >
      <CreatedNote text={round.notice} />
      <ErrorSummary problems={problems} />
      {choice ? (
        <div className="field-wide" ref={box}>
          <MountFields
            fixed
            lead={
              <>
                <Chosen choice={choice} model={model} busy={busy} onBack={back} />
                <RequiredNote />
                {choice.kind === "bestand" && (
                  <StockModel
                    value={stockModel}
                    models={catalog.models}
                    problems={problems}
                    onChange={setStockModel}
                  />
                )}
                {choice.kind !== "geraet" && (
                  <TextField
                    label="Name des Geräts"
                    id="geraet-name"
                    required
                    wide
                    hint={
                      choice.kind === "modell" && typed === null && name
                        ? "Vorschlag: zählt die vorhandenen Namen weiter."
                        : "Meist der Hostname, z. B. „switch-01“."
                    }
                    max={80}
                    value={name}
                    onChange={setTyped}
                    problems={problems}
                  />
                )}
                {fresh && (
                  <ModelFields
                    draft={draft}
                    catalog={catalog}
                    problems={problems}
                    onChange={setDraft}
                  />
                )}
              </>
            }
            after={
              choice.kind !== "geraet" && (
                <>
                  {shareable && (
                    <SharedField
                      value={shared}
                      onChange={(next) =>
                        setExtras({ ...extras, owner: { ...extras.owner, shared: next } })
                      }
                    />
                  )}
                  <MoreFields
                    shared={shared}
                    extras={extras}
                    known={choice.kind === "bestand"}
                    needed={missing.length > 0}
                    catalog={catalog}
                    kinds={kinds}
                    racks={racks}
                    problems={problems}
                    onChange={setExtras}
                  />
                </>
              )
            }
            mount={mount}
            kind={kind}
            racks={racks.racks}
            free={free}
            sight={sight}
            size={size}
            name={(choice.kind === "geraet" ? choice.device.name : name.trim()) || "Neues Gerät"}
            problems={problems}
            onChange={(next) =>
              // Der Vorschlag gilt nicht als eingetragen: Mit der Seite ändert er sich
              setWanted(
                own.unit === null && next.unit === mount.unit ? { ...next, unit: null } : next,
              )
            }
          />
        </div>
      ) : (
        <div className="mount field-wide" data-rack="">
          <PlaceSearch
            devices={devices}
            catalog={catalog}
            view={sight.view}
            rack={rack.name}
            text={search}
            onText={setSearch}
            onChoose={choose}
          />
          {sight.view ? (
            <Spot sight={sight} mount={own} unit={clicked} onPick={setClicked} />
          ) : (
            <SightNote failed={sight.failed} />
          )}
        </div>
      )}
    </FormDialog>
  );
}

const NO_MODEL: Problem = { id: "geraet-modell", label: "Modell", text: "Wähl ein Modell." };
const NO_NAME: Problem = {
  id: "geraet-name",
  label: "Name des Geräts",
  text: "Gib dem Gerät einen Namen.",
};

/** Bereich des Racks, wenn man ihn selbst pflegt; die Abteilung geht mit */
function ownerFor(area: number | undefined, racks: RacksData): Owner {
  const owner = ownerOf(null, racks);
  return racks.own_areas.some((entry) => entry.id === area)
    ? ownerIn(owner, String(area), racks)
    : owner;
}

/** Größe und Art, sobald sie feststehen */
function shapeOf(
  choice: Choice | null,
  model: RackModel | null,
  draft: ModelDraft | null,
): { size: Size | null; kind: string } {
  if (choice?.kind === "geraet") {
    return { size: choice.device, kind: choice.device.kind };
  }
  if (draft) {
    const units = heOf(draft.units, 0.5);
    return { size: units ? { units, half_depth: draft.half } : null, kind: draft.kind };
  }
  return { size: model, kind: model?.kind ?? "" };
}

function suggestedName(
  choice: Choice | null,
  devices: Device[],
  rack: { id: number; name: string },
): string {
  if (choice?.kind === "modell") {
    return nextName(choice.model, devices, rack);
  }
  return choice?.kind === "bestand" ? choice.item.label.slice(0, 80) : "";
}

const extrasInput = ({ serial, stock, role }: Extras, choice: Choice) => {
  const hardware = choice.kind === "bestand" ? choice.item.id : null;
  return {
    hardware_id: hardware,
    // Was schon im IT-Bestand steht, hat dort Seriennummer und Art
    inventory: hardware === null && stock ? { kind_id: Number(stock) } : null,
    serial: hardware === null ? serial.trim() : "",
    ...roleInput(role),
  };
};

/** Darunter geht es mit dem nächsten Gerät weiter */
const below = ({ unit }: PlaceInput) => (unit !== null && unit > 1 ? unit - 1 : undefined);

const SPOT: Size = { units: 1, half_depth: true };

/** Vor der Wahl: die angetippte Stelle im Rack, ein Klick daneben verschiebt sie */
function Spot({
  sight,
  mount,
  unit,
  onPick,
}: {
  sight: ReturnType<typeof useRackView>;
  mount: Mount;
  unit: number | undefined;
  onPick: (unit: number) => void;
}) {
  const free = freeIn(sight, mount, SPOT);
  return (
    sight.view && (
      <RackPick
        view={sight.view}
        mount={mount}
        unit={unit === undefined || !free ? null : closest(free, unit)}
        free={free}
        size={SPOT}
        name="hier"
        hint="Grün ist frei. Ein Klick ändert die Stelle. Ob ein Gerät passt, siehst du nach der Wahl."
        onPick={onPick}
      />
    )
  );
}

/** Was gewählt ist, mit dem Weg zurück zur Suche */
function Chosen({
  choice,
  model,
  busy,
  onBack,
}: {
  choice: Choice;
  model: RackModel | null;
  busy: boolean;
  onBack: () => void;
}) {
  const way = wayOf(choice);
  const [title, parts] =
    choice.kind === "geraet"
      ? [choice.device.name, [sizeText(choice.device), choice.device.model]]
      : choice.kind === "bestand"
        ? [choice.item.label, ["aus dem IT-Bestand", model && sizeText(model)]]
        : choice.kind === "modell"
          ? [choice.model.name, [sizeText(choice.model)]]
          : ["Neues Modell", ["das Modell entsteht gleich mit"]];
  return (
    <div className="place-chosen" data-weg={way} tabIndex={-1}>
      <Icon name={way === "vorhanden" ? "rack" : "plus"} />
      <div>
        <strong>{title}</strong>
        <p className="small">
          {[way === "vorhanden" ? "Vorhandenes Gerät" : "Neues Gerät", ...parts]
            .filter(Boolean)
            .join(" · ")}
        </p>
      </div>
      <button type="button" className="button button-secondary" disabled={busy} onClick={onBack}>
        Andere Wahl
      </button>
    </div>
  );
}

/** Modell für ein Gerät aus dem IT-Bestand; vorgewählt, wenn eine Vorlage dazu gehört */
function StockModel({
  value,
  models,
  problems,
  onChange,
}: {
  value: { id: string; fresh: boolean };
  models: readonly RackModel[];
  problems: Problem[];
  onChange: (value: { id: string; fresh: boolean }) => void;
}) {
  return (
    <>
      {models.length > 0 && (
        <FixedChoice<"wahl" | "neu">
          label="Modell"
          wide
          hint="Von ihm kommen Größe und Anschlüsse."
          value={value.fresh ? "neu" : "wahl"}
          options={[
            { value: "wahl", label: "vorhandenes Modell" },
            { value: "neu", label: "neues Modell" },
          ]}
          onChange={(next) => onChange({ ...value, fresh: next === "neu" })}
        />
      )}
      {!value.fresh && (
        <ListChoice
          id="geraet-modell"
          label="Welches Modell?"
          required
          error={problemFor(problems, "geraet-modell")}
          unit="Modelle"
          placeholder="Modell oder Art …"
          options={models.map((entry) => ({
            id: entry.id,
            label: entry.name,
            detail: [sizeText(entry), entry.ports_text].filter(Boolean).join(" · "),
          }))}
          value={value.id}
          onChange={(id) => onChange({ ...value, id })}
        />
      )}
    </>
  );
}

/** Selten nötig und deshalb zugeklappt; was gerade gilt, steht trotzdem immer da. */
function MoreFields({
  shared,
  extras,
  known,
  needed,
  catalog,
  kinds,
  racks,
  problems,
  onChange,
}: {
  /** Gemeinsam genutzt: ohne Bereich und Abteilung */
  shared: boolean;
  extras: Extras;
  /** Steht schon im IT-Bestand */
  known: boolean;
  /** Eine Pflichtangabe fehlt: gleich offen */
  needed: boolean;
  catalog: Catalog;
  kinds: readonly Ref[];
  racks: RacksData;
  problems: Problem[];
  onChange: (extras: Extras) => void;
}) {
  const [open, setOpen] = useState(needed);
  const wrong = problems.some(({ id }) =>
    ["neue-rolle", "rack-bereich", "rack-abteilung"].includes(id),
  );
  const [seen, setSeen] = useState(problems);
  // Nach dem Prüfen aufklappen, damit der Fehler zu sehen ist; danach entscheidet wieder die Person
  if (seen !== problems) {
    setSeen(problems);
    if (wrong) {
      setOpen(true);
    }
  }
  const { serial, stock, role, owner } = extras;
  const set = (values: Partial<Extras>) => onChange({ ...extras, ...values });
  const area = racks.own_areas.find((entry) => String(entry.id) === owner.area)?.name;
  const department = racks.departments.find((entry) => String(entry.id) === owner.department)?.name;
  const summary = [
    (role.fresh?.trim() || catalog.roles.find((entry) => String(entry.id) === role.id)?.name) ??
      "keine Rolle",
    shared ? "gemeinsam genutzt" : area ? `Bereich ${area}` : "ohne Bereich",
    !shared && department && `zuständig ${department}`,
    !known && serial.trim() && `Seriennummer ${serial.trim()}`,
    !known && stock && "auch in der Hardware-Liste",
  ];
  return (
    <details
      className="place-more"
      open={open}
      onToggle={(event) => setOpen(event.currentTarget.open)}
    >
      <summary>
        <strong>Weitere Angaben</strong>
        <span className="small">{summary.filter(Boolean).join(" · ")}</span>
      </summary>
      <div className="mount-fields">
        {!known && (
          <TextField
            label="Seriennummer (freiwillig)"
            wide
            max={80}
            value={serial}
            onChange={(next) => set({ serial: next })}
          />
        )}
        {!known && kinds.length > 0 && (
          <Field
            label="Auch in der Hardware-Liste anlegen (freiwillig)"
            wide
            hint="Lohnt sich, wenn es dafür eine Garantie oder einen Vertrag gibt. Patchfelder brauchen es nicht."
          >
            {(control) => (
              <select
                {...control}
                value={stock}
                onChange={(event) => set({ stock: event.target.value })}
              >
                <option value="">nein, nur hier</option>
                {kinds.map((entry) => (
                  <option key={entry.id} value={entry.id}>
                    ja, als {entry.name}
                  </option>
                ))}
              </select>
            )}
          </Field>
        )}
        <RoleField
          value={role}
          catalog={catalog}
          problems={problems}
          onChange={(next) => set({ role: next })}
        />
        {!shared && (
          <OwnerFields
            owner={owner}
            rights={racks}
            problems={problems}
            onChange={(next) => set({ owner: next })}
          />
        )}
      </div>
    </details>
  );
}
