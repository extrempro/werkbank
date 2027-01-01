import { sheetPaging } from "../../components/EntrySheet";
import { ListHead } from "../../components/ListHead";
import { KindTile } from "./kindIcons";
import { ModelSheet } from "./ModelSheet";
import { useEffect, useRef, useState } from "react";
import { ApiError, errorText } from "../../api";
import { SelectionBar } from "../../components/Bulk";
import { useConfirm } from "../../components/ConfirmDialog";
import { Feedback, type FeedbackMessage } from "../../components/Feedback";
import {
  CheckChips,
  ErrorSummary,
  problemFor,
  RequiredNote,
  type Problem,
} from "../../components/Field";
import { FormDialog } from "../../components/FormDialog";
import { InfoTip } from "../../components/InfoTip";
import { FixedChoice, ListChoice } from "../../components/ListChoice";
import { ColorChoice } from "../../components/ColorChoice";
import { Loading } from "../../components/Loading";
import { useDirty } from "../../components/useDirty";
import { ModelDevicesDialog } from "./ModelDevices";
import { freeColor, PALETTE_OPTIONS, paletteColor, type PaletteColor } from "../../palette";
import { setLeaveGuard, useSearchParam } from "../../router";
import { replaceParams } from "../monitoring/fortigate/params";
import {
  createField,
  createModel,
  createRole,
  deleteField,
  deleteModel,
  deleteRole,
  fetchCatalog,
  updateField,
  updateModel,
  updateRole,
  type Catalog,
  type RackField,
  type RackModel,
  type RackRole,
  type Side,
} from "./api";
import { CableNumbersSection } from "./CableNumbers";
import { GroupedList, type GroupDef, type SortDef } from "./GroupedList";
import { AlikeHint, MERGE_MAX, MergeDialog, MergedFrom } from "./MergeModels";
import {
  ModelFields,
  modelDraft,
  modelInput,
  modelProblems,
  RoleNameField,
  roleProblems,
} from "./ModelFields";
import { ModelPhotos, sendPhotos, SIDES, type PhotoDraft } from "./ModelPhotos";
import { geraete, heOf, TextField } from "./parts";
import { savedLayouts, type Layouts } from "./photo/layout";
import { RoleTag } from "./RoleTag";
import { heText } from "./layout";
import { renameNote } from "./roleNote";

type Sort = "name" | "hoehe" | "geraete";
type Group = "art" | "keine";

const SORTS: SortDef<RackModel, Sort>[] = [
  {
    key: "name",
    label: "Name",
    up: "A bis Z",
    down: "Z bis A",
    compare: (left, right) => left.name.localeCompare(right.name, "de", { numeric: true }),
  },
  {
    key: "hoehe",
    label: "Höhe",
    up: "kleinste zuerst",
    down: "größte zuerst",
    compare: (left, right) => left.units - right.units,
  },
  {
    key: "geraete",
    label: "Geräte",
    up: "wenigste zuerst",
    down: "meiste zuerst",
    compare: (left, right) => left.devices - right.devices,
  },
];
const photoText = (model: RackModel) => {
  const sides = SIDES.filter((side) => model.photos[side]);
  return sides.length > 0 ? `mit Foto von ${sides.join(" und ")}` : "";
};
const GROUPS: GroupDef<RackModel, Group>[] = [
  { key: "art", label: "nach Art", of: (model) => model.kind_text },
  { key: "keine", label: "nicht gruppieren" },
];

interface FormProps {
  onSaved: (text: string) => void;
  onCancel: () => void;
  onDelete?: () => void;
}

/** Fenster für Modell und eigenes Feld: gleiche Knöpfe, gleiches Speichern */
function CatalogDialog({
  title,
  narrow = false,
  dirty,
  waiting = false,
  isNew,
  noun,
  check,
  send,
  done,
  onSaved,
  onCancel,
  onDelete,
  children,
}: FormProps & {
  title: string;
  narrow?: boolean;
  dirty: boolean;
  /** Noch nicht bereit zum Speichern, z. B. wird ein Bild verkleinert */
  waiting?: boolean;
  isNew: boolean;
  /** „Modell“, „Feld“ oder „Rolle“ */
  noun: string;
  check: () => Problem[];
  send: () => Promise<unknown>;
  done: string;
  children: (problems: Problem[]) => React.ReactNode;
}) {
  const [problems, setProblems] = useState<Problem[]>([]);
  const [failure, setFailure] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  return (
    <FormDialog
      title={title}
      narrow={narrow}
      dirty={dirty}
      busy={busy}
      error={failure}
      onClose={onCancel}
      onSubmit={(event) => {
        event.preventDefault();
        const found = check();
        setProblems(found);
        if (found.length > 0) {
          return;
        }
        setBusy(true);
        setFailure(null);
        send().then(
          () => {
            setLeaveGuard(null);
            onSaved(done);
          },
          (problem: unknown) => {
            setFailure(errorText(problem, "Das ließ sich nicht speichern."));
            setBusy(false);
          },
        );
      }}
      actions={
        <>
          <button type="submit" className="button button-primary" disabled={busy || waiting}>
            {isNew ? `${noun} anlegen` : "Änderungen speichern"}
          </button>
          {onDelete && (
            <button
              type="button"
              className="button button-secondary button-danger"
              disabled={busy}
              onClick={onDelete}
            >
              {noun} löschen
            </button>
          )}
        </>
      }
    >
      <RequiredNote />
      <ErrorSummary problems={problems} />
      {children(problems)}
    </FormDialog>
  );
}

function ModelForm({
  model,
  catalog,
  onPartly,
  onOutdated,
  ...rest
}: FormProps & {
  model: RackModel | null;
  catalog: Catalog;
  /** Das Modell steht, ein Foto fehlt noch: Liste neu laden, Fenster bleibt offen */
  onPartly: () => void;
  /** Gespeichert, aber Geräte haben noch die alten Anschlüsse */
  onOutdated?: (id: number, text: string) => void;
}) {
  const [draft, setDraft] = useState(() => modelDraft(model));
  const [photos, setPhotos] = useState<PhotoDraft>({});
  const [layouts, setLayouts] = useState<Layouts>(() =>
    savedLayouts(model?.photos ?? null, draft.ports),
  );
  const [resizing, setResizing] = useState<Partial<Record<Side, boolean>>>({});
  // Nach einem Fehler beim Foto gibt es das neue Modell schon; ab dann wird es bearbeitet
  const [created, setCreated] = useState<number | null>(null);
  const id = model?.id ?? created;
  const stored = model ?? catalog.models.find((entry) => entry.id === created) ?? null;
  const hasPhotos = SIDES.some((side) => stored?.photos[side]);
  const dirty = useDirty([
    JSON.stringify(draft),
    JSON.stringify(layouts),
    ...SIDES.map((side) => photos[side]),
  ]);
  const setPhoto = (side: Side, value: PhotoDraft[Side]) =>
    setPhotos((current) => ({ ...current, [side]: value }));
  const outdated = useRef<number | null>(null);
  const send = async () => {
    const input = modelInput(draft);
    const saved: { id: number; outdated?: number } = await (id === null
      ? createModel(input)
      : updateModel(id, input));
    if (saved.outdated) {
      outdated.current = saved.id;
    }
    if (id === null) {
      setCreated(saved.id);
    }
    try {
      await sendPhotos(
        saved.id,
        { draft: photos, saved: stored?.photos ?? null, layouts, rows: draft.ports },
        (side) => setPhoto(side, undefined),
      );
    } catch (problem) {
      onPartly();
      const text = errorText(problem, "Versuch es noch einmal.");
      throw new ApiError(
        problem instanceof ApiError ? problem.status : 0,
        false,
        `Das Modell ist gespeichert, ein Foto aber nicht: ${text}`,
      );
    }
  };
  return (
    <CatalogDialog
      {...rest}
      onSaved={(text) =>
        outdated.current !== null && onOutdated
          ? onOutdated(outdated.current, text)
          : rest.onSaved(text)
      }
      title={stored ? `${stored.name} bearbeiten` : "Modell anlegen"}
      isNew={id === null}
      waiting={Boolean(resizing.vorn || resizing.hinten)}
      noun="Modell"
      dirty={dirty}
      check={() => modelProblems(draft)}
      send={send}
      done={`„${draft.name.trim()}“ ist ${model ? "gespeichert" : "angelegt"}.`}
    >
      {(problems) => (
        <>
          {model && (
            <p className="small field-wide">
              {draft.name.trim().toLocaleLowerCase("de") === model.name.toLocaleLowerCase("de")
                ? "Gilt für neue Geräte. Vorhandene behalten ihre Größe; ob sie neue Anschlüsse übernehmen, wählst du nach dem Speichern."
                : "Mit neuem Namen gehören vorhandene Geräte nicht mehr zu diesem Modell. Sie behalten ihren Modellnamen, ihre Größe und ihre Anschlüsse."}
              {hasPhotos &&
                " Änderst du den Namen, zeigen Geräte mit dem bisherigen Namen keine Fotos mehr."}
            </p>
          )}
          {model && <MergedFrom model={model} dirty={dirty} onDone={rest.onSaved} />}
          <ModelFields draft={draft} catalog={catalog} problems={problems} onChange={setDraft} />
          {catalog.can_manage && (
            <ModelPhotos
              units={heOf(draft.units, 0.5) ?? 1}
              name={draft.name.trim()}
              deviceKind={draft.kind}
              rows={draft.ports}
              onRows={(ports) => setDraft((current) => ({ ...current, ports }))}
              layouts={layouts}
              onLayout={(side, groups) =>
                setLayouts((current) => ({
                  ...current,
                  [side]: groups ?? savedLayouts(stored?.photos ?? null, draft.ports)[side],
                }))
              }
              saved={stored?.photos ?? null}
              draft={photos}
              onChange={setPhoto}
              onBusy={(side, busy) => setResizing((current) => ({ ...current, [side]: busy }))}
            />
          )}
        </>
      )}
    </CatalogDialog>
  );
}

function FieldForm({
  field,
  catalog,
  ...rest
}: FormProps & { field: RackField | null; catalog: Catalog }) {
  const [name, setName] = useState(field?.name ?? "");
  const [type, setType] = useState<RackField["type"]>(field?.type ?? "text");
  const [kinds, setKinds] = useState<string[]>(
    field?.kinds ??
      catalog.kinds
        .filter((kind) => kind.rule === "aktiv" || kind.rule === "wahl")
        .map((kind) => kind.key),
  );
  const dirty = useDirty([name, type, kinds]);
  const input = { name: name.trim(), type, kinds };
  return (
    <CatalogDialog
      {...rest}
      title={field ? `Feld „${field.name}“ bearbeiten` : "Eigenes Feld anlegen"}
      narrow
      isNew={field === null}
      noun="Feld"
      dirty={dirty}
      check={() => [
        ...(name.trim() === ""
          ? [{ id: "feld-name", label: "Name", text: "Gib dem Feld einen Namen." }]
          : []),
        ...(kinds.length === 0
          ? [{ id: "feld-arten", label: "Geräte", text: "Wähl mindestens eine Art." }]
          : []),
      ]}
      send={() => (field ? updateField(field.id, input) : createField(input))}
      done={`Das Feld „${input.name}“ ist ${field ? "gespeichert" : "angelegt"}.`}
    >
      {(problems) => (
        <>
          <TextField
            label="Name"
            id="feld-name"
            required
            wide
            hint="z. B. „Support-Nummer“. Zugangsdaten gehören in den Passwort-Tresor."
            max={60}
            value={name}
            onChange={setName}
            problems={problems}
          />
          <FixedChoice<RackField["type"]>
            label="Inhalt"
            wide
            hint={field && field.used > 0 ? "Fest, solange etwas eingetragen ist." : undefined}
            disabled={field !== null && field.used > 0}
            value={type}
            options={[
              { value: "text", label: "Text" },
              { value: "datum", label: "Datum" },
            ]}
            onChange={setType}
          />
          <CheckChips<string>
            legend="Bei welchen Geräten?"
            value={kinds}
            options={catalog.kinds.map((kind) => ({ value: kind.key, label: kind.name }))}
            onChange={setKinds}
          />
        </>
      )}
    </CatalogDialog>
  );
}

function RoleForm({
  role,
  catalog,
  ...rest
}: FormProps & { role: RackRole | null; catalog: Catalog }) {
  const areas = catalog.role_areas;
  const [name, setName] = useState(role?.name ?? "");
  const [color, setColor] = useState<PaletteColor>(() =>
    role ? paletteColor(role.color) : freeColor(catalog.roles),
  );
  const [area, setArea] = useState(areas.length === 1 ? String(areas[0]?.id) : "");
  const dirty = useDirty([name, color, area]);
  const others = catalog.roles.filter((entry) => entry.id !== role?.id);
  const clean = name.trim();
  const canRename = role === null || role.can_rename;
  return (
    <CatalogDialog
      {...rest}
      title={role ? `Rolle „${role.name}“ bearbeiten` : "Rolle anlegen"}
      narrow
      isNew={role === null}
      noun="Rolle"
      dirty={dirty}
      check={() => [
        ...(canRename && clean === ""
          ? [{ id: "neue-rolle", label: "Name", text: "Gib der Rolle einen Namen." }]
          : roleProblems({ id: "", fresh: name }, others)),
        ...(!role && areas.length > 1 && !area
          ? [{ id: "rolle-bereich", label: "Bereich", text: "Wähl einen Bereich." }]
          : []),
      ]}
      send={() =>
        role
          ? updateRole(role.id, { color, ...(canRename ? { name: clean } : {}) })
          : createRole({ name: clean, color, area_id: area ? Number(area) : null })
      }
      done={`Die Rolle „${clean}“ ist ${role ? "gespeichert" : "angelegt"}.`}
    >
      {(problems) => (
        <>
          {role && canRename && clean !== role.name && (
            <p className="hint-box hint-warn field-wide" role="status">
              {renameNote(role.used)}
            </p>
          )}
          {canRename && (
            <RoleNameField
              label="Name"
              required
              hint="z. B. „Core-Switch“ oder „Backup-Server“. Alle Bereiche nutzen dieselbe Liste."
              value={name}
              roles={others}
              problems={problems}
              onChange={setName}
            />
          )}
          <ColorChoice
            legend="Farbe"
            value={color}
            options={PALETTE_OPTIONS}
            onChange={setColor}
            hint={
              role
                ? "Gilt für alle Geräte mit dieser Rolle, in allen Bereichen."
                : "Vorgeschlagen ist die Farbe, die am wenigsten genutzt wird."
            }
          />
          <p className="role-preview field-wide">
            So sieht sie aus: <RoleTag role={{ name: clean || "Neue Rolle", color }} />
          </p>
          {!role && areas.length > 1 && (
            <ListChoice
              id="rolle-bereich"
              label="Bereich"
              required
              error={problemFor(problems, "rolle-bereich")}
              hint="Er darf die Rolle wieder löschen, solange kein Gerät sie hat."
              unit="Bereiche"
              placeholder="Name des Bereichs …"
              options={areas.map((entry) => ({ id: entry.id, label: entry.name }))}
              value={area}
              onChange={setArea}
            />
          )}
        </>
      )}
    </CatalogDialog>
  );
}

/** Rollen der Geräte: anlegen und umfärben je Bereich, umbenennen nur mit weiterem Recht. */
function RoleSection({
  catalog,
  onNew,
  onEdit,
  onDelete,
}: {
  catalog: Catalog;
  onNew: () => void;
  onEdit: (role: RackRole) => void;
  onDelete: (role: RackRole) => void;
}) {
  return (
    <section className="panel rack-section" aria-labelledby="rack-rollen">
      <div className="rack-head">
        <h2 id="rack-rollen">
          Rollen <InfoTip term="racks.rolle" />
        </h2>
        {catalog.can_create_roles && (
          <button type="button" className="button button-secondary" onClick={onNew}>
            Rolle anlegen
          </button>
        )}
      </div>
      {catalog.roles.length === 0 ? (
        <p>Noch keine. Eine Rolle sagt, welche Aufgabe ein Gerät hat, z. B. Core-Switch.</p>
      ) : (
        <ul className="rack-fields">
          {catalog.roles.map((role) => (
            <li key={role.id}>
              <div>
                <RoleTag role={role} />
                <div className="small">
                  {role.used === 0
                    ? "nicht verwendet"
                    : `bei ${role.used === 1 ? "1 Gerät" : `${role.used} Geräten`}`}
                  {role.area && ` · angelegt von ${role.area.name}`}
                </div>
              </div>
              {role.can_edit && (
                <div className="row-actions">
                  <button
                    type="button"
                    className="button button-secondary button-dense"
                    aria-label={`Rolle ${role.name} bearbeiten`}
                    onClick={() => onEdit(role)}
                  >
                    Bearbeiten
                  </button>
                  <button
                    type="button"
                    className="button button-secondary button-danger button-dense"
                    aria-label={`Rolle ${role.name} löschen`}
                    disabled={role.used > 0}
                    title={role.used > 0 ? "Wird noch verwendet" : undefined}
                    onClick={() => onDelete(role)}
                  >
                    Löschen
                  </button>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

/** IT-Bestand › Verwaltung › Rack-Modelle: Vorlagen mit Anschlüssen, Rollen und eigene Felder. */
export function ModelsPage() {
  const [data, setData] = useState<Catalog | null>(null);
  const [failed, setFailed] = useState(false);
  const [round, setRound] = useState(0);
  const [message, setMessage] = useState<FeedbackMessage | null>(null);
  const [ask, confirmDialog] = useConfirm();
  const selected = useSearchParam("auswahl");
  const [editing, setEditing] = useState(false);
  // Modelle im Fenster zum Zusammenlegen; `clear` hebt danach die Auswahl in der Liste auf
  // Modell, dessen Geräte noch die alten Anschlüsse haben, samt Rückmeldung
  const [outdated, setOutdated] = useState<{ id: number; text: string } | null>(null);
  const [merge, setMerge] = useState<{ ids: number[]; clear?: () => void } | null>(null);

  useEffect(() => {
    let active = true;
    fetchCatalog().then(
      (result) => active && setData(result),
      () => active && setFailed(true),
    );
    return () => {
      active = false;
    };
  }, [round]);

  const open = (value: string) => replaceParams({ auswahl: value });
  const close = () => {
    setEditing(false);
    replaceParams({ auswahl: "" });
  };
  const reload = () => setRound((current) => current + 1);
  const saved = (text: string) => {
    close();
    setMessage({ kind: "status", text });
    reload();
  };
  const remove = (name: string, text: string, send: () => Promise<unknown>) =>
    ask({ title: `„${name}“ löschen?`, text, action: "Löschen", danger: true }, () =>
      send().then(
        () => {
          setLeaveGuard(null);
          saved(`„${name}“ ist gelöscht.`);
        },
        (problem: unknown) =>
          setMessage({ kind: "alert", text: errorText(problem, "Löschen hat nicht geklappt.") }),
      ),
    );
  const removeModel = (entry: RackModel) =>
    remove(
      entry.name,
      `${
        photoText(entry)
          ? "Die Fotos werden gelöscht, vorhandene Geräte zeigen dann keine mehr. Sonst bleiben sie, wie sie sind. Neue lassen sich mit dem Modell nicht mehr anlegen."
          : "Vorhandene Geräte bleiben, wie sie sind. Neue lassen sich damit nicht mehr anlegen."
      }${
        entry.former.length > 0
          ? " Die darin zusammengelegten Modelle gehen mit verloren und lassen sich nicht mehr trennen."
          : ""
      }`,
      () => deleteModel(entry.id),
    );
  const model = data?.models.find((entry) => `modell-${entry.id}` === selected);
  const field = data?.fields.find((entry) => `feld-${entry.id}` === selected);
  const role = data?.roles.find((entry) => `rolle-${entry.id}` === selected);
  const manage = data?.can_manage ?? false;
  const kindName = new Map(data?.kinds.map((kind) => [kind.key, kind.name]));
  const formProps = { onSaved: saved, onCancel: close };

  return (
    <div className="page page-wide">
      <ListHead
        module="IT-Bestand · Verwaltung"
        title="Rack-Modelle"
        sub={`Vorlagen mit Größe und Anschlüssen, dazu Rollen und eigene Felder.${data && !manage ? " Ändern und löschen kann sie, wer „Verwalten“ hat." : ""}`}
      >
        {data?.can_create && (
          <button
            type="button"
            className="button button-primary"
            onClick={() => open("modell-neu")}
          >
            Modell anlegen
          </button>
        )}
      </ListHead>
      {failed && (
        <p role="alert" className="panel panel-empty">
          Die Modelle konnten nicht geladen werden.
        </p>
      )}
      {!failed && !data && <Loading page />}
      {data && data.models.length === 0 && (
        <p className="panel panel-empty">Es gibt noch kein Modell.</p>
      )}
      {data && manage && <AlikeHint catalog={data} onCompare={(ids) => setMerge({ ids })} />}
      {data && data.models.length > 0 && (
        <GroupedList<RackModel, Sort, Group>
          rows={data.models}
          noun={["Modell", "Modelle"]}
          storageKey="werkbank-rack-modelle-ansicht"
          placeholder="Modell, Art oder Anschluss …"
          searchIn={(entry) => [
            entry.name,
            entry.kind_text,
            entry.ports_text,
            entry.inventory_model?.name,
            ...entry.former.map((former) => former.name),
          ]}
          filters={[{ value: "alle", label: "Alle", test: () => true }]}
          sorts={SORTS}
          groups={GROUPS}
          start={{ sort: { key: "name", up: true }, group: "art" }}
          title={{ label: "Modell", sort: "name" }}
          canPick={() => manage}
          selectionBar={(selection, total) => (
            <SelectionBar selection={selection} total={total} noun={["Modell", "Modelle"]}>
              <button
                type="button"
                className="button button-primary"
                disabled={selection.count < 2 || selection.count > MERGE_MAX}
                onClick={() => setMerge({ ids: selection.ids, clear: selection.clear })}
              >
                Zusammenlegen
              </button>
              {(selection.count < 2 || selection.count > MERGE_MAX) && (
                <span className="small">
                  {selection.count < 2
                    ? "Wähl mindestens zwei."
                    : `Höchstens ${MERGE_MAX} auf einmal.`}
                </span>
              )}
            </SelectionBar>
          )}
          sub={(entry, _inStack, group) => (
            <>
              {(group !== "art" || entry.passive) && (
                <div className="cell-sub">
                  {[group !== "art" && entry.kind_text, entry.passive && "passiv"]
                    .filter(Boolean)
                    .join(" · ")}
                </div>
              )}
              {entry.inventory_model && (
                <div className="cell-sub">im IT-Bestand: {entry.inventory_model.name}</div>
              )}
              {entry.former.length > 0 && (
                <div className="cell-sub">
                  zusammengelegt aus {entry.former.length + 1} Modellen
                </div>
              )}
              {photoText(entry) && <div className="cell-sub">{photoText(entry)}</div>}
            </>
          )}
          target={(entry) => ({ open: () => open(`modell-${entry.id}`) })}
          lead={(entry) => <KindTile kind={entry.kind} passive={entry.passive} />}
          sheet={(rows) =>
            model &&
            !editing && (
              <ModelSheet
                model={model}
                onClose={close}
                paging={sheetPaging(
                  rows,
                  (row) => row.id === model.id,
                  (row) => open(`modell-${row.id}`),
                )}
                photos={photoText(model)}
                onEdit={manage ? () => setEditing(true) : undefined}
                onDelete={() => removeModel(model)}
              />
            )
          }
          columns={[
            {
              label: "Größe",
              sort: "hoehe",
              cell: (entry) =>
                `${heText(entry.units)} HE, ${entry.half_depth ? "halbe" : "ganze"} Tiefe`,
            },
            {
              label: "Anschlüsse",
              cell: (entry) => entry.ports_text || <span className="budget-muted">keine</span>,
            },
            { label: "Geräte", sort: "geraete", cell: (entry) => entry.devices },
          ]}
        />
      )}
      {data && (data.can_create_roles || data.roles.length > 0) && (
        <RoleSection
          catalog={data}
          onNew={() => open("rolle-neu")}
          onEdit={(entry) => open(`rolle-${entry.id}`)}
          onDelete={(entry) =>
            remove(entry.name, "Die Rolle verschwindet aus der Liste aller Bereiche.", () =>
              deleteRole(entry.id),
            )
          }
        />
      )}
      {data && (manage || data.fields.length > 0) && (
        <section className="panel rack-section" aria-labelledby="eigene-felder">
          <div className="rack-head">
            <h2 id="eigene-felder">
              Eigene Felder <InfoTip term="racks.eigene-felder" />
            </h2>
            {manage && (
              <button
                type="button"
                className="button button-secondary"
                onClick={() => open("feld-neu")}
              >
                Feld anlegen
              </button>
            )}
          </div>
          {data.fields.length === 0 ? (
            <p>Noch keins. Damit bekommen Geräte zusätzliche Angaben, z. B. eine Support-Nummer.</p>
          ) : (
            <ul className="rack-fields">
              {data.fields.map((entry) => (
                <li key={entry.id}>
                  <div>
                    <strong>{entry.name}</strong>
                    <div className="small">
                      {entry.type === "datum" ? "Datum" : "Text"},{" "}
                      {entry.kinds.map((key) => kindName.get(key) ?? key).join(", ")}
                      {entry.used > 0 && ` · bei ${geraete(entry.used)} eingetragen`}
                    </div>
                  </div>
                  {manage && (
                    <button
                      type="button"
                      className="button button-secondary button-dense"
                      aria-label={`Feld ${entry.name} bearbeiten`}
                      onClick={() => open(`feld-${entry.id}`)}
                    >
                      Bearbeiten
                    </button>
                  )}
                </li>
              ))}
            </ul>
          )}
        </section>
      )}
      {data && (
        <CableNumbersSection
          editing={selected === "kabelnummern"}
          onEdit={() => open("kabelnummern")}
          onClose={close}
          onSaved={saved}
        />
      )}
      {data?.can_create && selected === "modell-neu" && (
        <ModelForm {...formProps} onPartly={reload} model={null} catalog={data} />
      )}
      {data && manage && model && editing && (
        <ModelForm
          key={model.id}
          {...formProps}
          onCancel={() => setEditing(false)}
          onPartly={reload}
          onOutdated={(id, text) => {
            close();
            reload();
            setOutdated({ id, text });
          }}
          model={model}
          catalog={data}
          onDelete={() => removeModel(model)}
        />
      )}
      {outdated && (
        <ModelDevicesDialog
          model={outdated.id}
          notice={outdated.text}
          onClose={() => {
            setOutdated(null);
            setMessage({ kind: "status", text: outdated.text });
          }}
          onDone={(text) => {
            setOutdated(null);
            saved(text);
          }}
        />
      )}
      {data && manage && merge && (
        <MergeDialog
          ids={merge.ids}
          catalog={data}
          onClose={() => setMerge(null)}
          onDone={(text) => {
            merge.clear?.();
            setMerge(null);
            saved(text);
          }}
        />
      )}
      {data?.can_create_roles && selected === "rolle-neu" && (
        <RoleForm {...formProps} role={null} catalog={data} />
      )}
      {data && role?.can_edit && (
        <RoleForm key={role.id} {...formProps} role={role} catalog={data} />
      )}
      {data && manage && selected === "feld-neu" && (
        <FieldForm {...formProps} field={null} catalog={data} />
      )}
      {data && manage && field && (
        <FieldForm
          key={field.id}
          {...formProps}
          field={field}
          catalog={data}
          onDelete={() =>
            remove(
              field.name,
              field.used > 0
                ? `Was bei ${geraete(field.used)} eingetragen ist, geht verloren.`
                : "Es ist nirgends etwas eingetragen.",
              () => deleteField(field.id),
            )
          }
        />
      )}
      {confirmDialog}
      <Feedback message={message} onClose={() => setMessage(null)} />
    </div>
  );
}
