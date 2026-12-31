import { useEffect, useState } from "react";
import { errorText } from "../../api";
import { useConfirm } from "../../components/ConfirmDialog";
import { ErrorSummary, RequiredNote, type Problem } from "../../components/Field";
import { FormDialog } from "../../components/FormDialog";
import { InfoTip } from "../../components/InfoTip";
import { Loading } from "../../components/Loading";
import { useDirty } from "../../components/useDirty";
import { setLeaveGuard } from "../../router";
import {
  mergeModels,
  previewMerge,
  splitModel,
  type Catalog,
  type FormerModel,
  type MergeDevice,
  type RackModel,
} from "./api";
import { heText } from "./layout";
import { geraete, TextField } from "./parts";

/** So viele Modelle nimmt der Server auf einmal */
export const MERGE_MAX = 100;
const DEVICES_SHOWN = 200;
const APART_KEY = "werkbank-rack-modelle-getrennt";

const depthText = (model: RackModel) => (model.half_depth ? "halbe Tiefe" : "ganze Tiefe");
const hasPhoto = (model: RackModel) => Boolean(model.photos.vorn ?? model.photos.hinten);
const groupKey = (models: readonly RackModel[]) =>
  models
    .map((model) => model.id)
    .sort((left, right) => left - right)
    .join("-");

/**
 * Modelle gleicher Art, Höhe und Anschlüsse. Nur passive Arten wie Patchfelder: Zwei Switches mit
 * 48 Anschlüssen sind deshalb noch lange nicht dasselbe Modell.
 */
export function alikeModels({ models, kinds }: Pick<Catalog, "models" | "kinds">): RackModel[][] {
  const plain = new Set(kinds.filter((kind) => kind.rule === "passiv").map((kind) => kind.key));
  const groups = new Map<string, RackModel[]>();
  for (const model of models) {
    if (plain.has(model.kind) && model.build !== "") {
      const key = [model.kind, model.units, model.build].join("|");
      groups.set(key, [...(groups.get(key) ?? []), model]);
    }
  }
  return [...groups.values()].filter((group) => group.length > 1);
}

function readApart(): string[] {
  try {
    const value: unknown = JSON.parse(window.localStorage.getItem(APART_KEY) ?? "[]");
    return Array.isArray(value) ? value.filter((entry) => typeof entry === "string") : [];
  } catch {
    return [];
  }
}

/** Hinweis über der Liste; „Getrennt lassen“ merkt sich der Browser, bis ein Modell dazukommt */
export function AlikeHint({
  catalog,
  onCompare,
}: {
  catalog: Catalog;
  onCompare: (ids: number[]) => void;
}) {
  const [apart, setApart] = useState(readApart);
  const groups = alikeModels(catalog).filter((group) => !apart.includes(groupKey(group)));
  if (groups.length === 0) {
    return null;
  }
  const leave = (group: RackModel[]) => {
    const next = [...apart, groupKey(group)];
    setApart(next);
    try {
      window.localStorage.setItem(APART_KEY, JSON.stringify(next));
    } catch {
      // Ohne Speicher gilt es bis zum Verlassen der Seite
    }
  };
  return (
    <section className="hint-box merge-hint" aria-label="Gleich gebaute Modelle">
      <p>
        <strong>Diese Modelle haben gleiche Höhe und Anschlüsse.</strong> Sind es dieselben, leg sie
        zusammen.
      </p>
      <ul>
        {groups.map((group) => {
          const [first] = group;
          const text = `${group.length}-mal ${first?.kind_text}, ${heText(first?.units ?? 1)} HE, ${first?.ports_text}`;
          return (
            <li key={groupKey(group)}>
              <div>
                <strong>{text}</strong>
                <div className="small">
                  {group
                    .slice(0, 3)
                    .map((model) => model.name)
                    .join(", ")}
                  {group.length > 3 && ` + ${group.length - 3} weitere`}
                </div>
              </div>
              <div className="actions">
                <button
                  type="button"
                  className="button button-secondary button-dense"
                  aria-label={`Vergleichen: ${text}`}
                  onClick={() => onCompare(group.map((model) => model.id))}
                >
                  Vergleichen
                </button>
                <button
                  type="button"
                  className="button button-ghost button-dense"
                  aria-label={`Getrennt lassen: ${text}`}
                  onClick={() => leave(group)}
                >
                  Getrennt lassen
                </button>
              </div>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

const Value = ({ text, differs }: { text: string; differs: boolean }) => (
  <>
    {text}
    {differs && (
      <>
        {" "}
        <span className="pill pill-todo">weicht ab</span>
      </>
    )}
  </>
);

/** Warum ein Modell nicht mit dem bleibenden zusammenpasst; leer: passt */
function misfit(model: RackModel, keep: RackModel): string {
  if (model.kind !== keep.kind || model.passive !== keep.passive) {
    return `andere Art (${model.kind_text}${model.passive ? ", passiv" : ""})`;
  }
  return model.units === keep.units ? "" : "andere Höhe";
}

function ModelTable({
  models,
  keep,
  chosen,
  onKeep,
  onToggle,
}: {
  models: RackModel[];
  keep: RackModel;
  chosen: RackModel[];
  onKeep: (model: RackModel) => void;
  onToggle: (model: RackModel, on: boolean) => void;
}) {
  return (
    <fieldset className="field-wide merge-models" id="merge-dabei" tabIndex={-1}>
      <legend>Welche gehören zusammen, und welches bleibt?</legend>
      <table>
        <thead>
          <tr>
            <th scope="col">Dabei</th>
            <th scope="col">Bleibt</th>
            <th scope="col">Modell</th>
            <th scope="col">Größe</th>
            <th scope="col">Anschlüsse</th>
            <th scope="col">Foto</th>
            <th scope="col">Geräte</th>
          </tr>
        </thead>
        <tbody>
          {models.map((model) => {
            const reason = misfit(model, keep);
            const on = chosen.includes(model);
            const stays = model.id === keep.id;
            const photo = model.photos.vorn ?? model.photos.hinten;
            return (
              <tr key={model.id} data-bleibt={stays || undefined} data-aus={!on || undefined}>
                <td>
                  <label className="merge-target">
                    <input
                      type="checkbox"
                      className="check"
                      aria-label={`${model.name} mit zusammenlegen`}
                      checked={on}
                      disabled={stays || reason !== ""}
                      onChange={(event) => onToggle(model, event.target.checked)}
                    />
                    <span aria-hidden="true">Dabei</span>
                  </label>
                </td>
                <td>
                  <label className="merge-target">
                    <input
                      type="radio"
                      name="merge-bleibt"
                      aria-label={`${model.name} bleibt`}
                      checked={stays}
                      onChange={() => onKeep(model)}
                    />
                    <span aria-hidden="true">Bleibt</span>
                  </label>
                </td>
                <th scope="row">
                  {model.name}
                  {reason && <div className="small">Geht nicht: {reason}</div>}
                </th>
                <td data-label="Größe">
                  <Value
                    text={`${heText(model.units)} HE, ${depthText(model)}`}
                    differs={model.units !== keep.units || model.half_depth !== keep.half_depth}
                  />
                </td>
                <td data-label="Anschlüsse">
                  <Value text={model.ports_text || "keine"} differs={model.build !== keep.build} />
                </td>
                <td data-label="Foto">
                  {photo ? (
                    <img
                      className="merge-photo"
                      src={photo.url}
                      alt={`${model.photos.vorn ? "Vorderseite" : "Rückseite"} von ${model.name}`}
                    />
                  ) : (
                    "keins"
                  )}
                </td>
                <td data-label="Geräte">{model.devices}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </fieldset>
  );
}

/** Andere Bezeichnungen: Dort findet das Foto die Anschlüsse nicht wieder */
const prefixes = (model: RackModel) =>
  model.ports
    .map((group) => `${group.side}/${group.prefix.toLowerCase()}/${group.count}`)
    .sort()
    .join("|");

function Consequences({
  keep,
  chosen,
  photo,
  name,
  devices,
  failed,
}: {
  keep: RackModel;
  chosen: RackModel[];
  photo: RackModel | undefined;
  name: string;
  /** Je Modell seine Geräte; null, solange sie laden */
  devices: Record<string, MergeDevice[]> | null;
  failed: boolean;
}) {
  const count = chosen.reduce((sum, model) => sum + model.devices, 0);
  const affected = devices && chosen.flatMap((model) => devices[model.id] ?? []);
  const areas = [...new Set(affected?.map((device) => device.area))].filter(Boolean).sort();
  const others = affected?.filter((device) => device.build !== keep.build) ?? [];
  const portTexts = [...new Set(others.map((device) => device.ports_text || "keine"))];
  const marked =
    photo && [photo.photos.vorn, photo.photos.hinten].some((side) => side?.layout.length);
  return (
    <section className="field-wide merge-info" aria-label="Was sich ändert">
      <h3>Was sich ändert</h3>
      <ul>
        <li>
          <strong>{geraete(count)}</strong> {count === 1 ? "hat" : "haben"} danach das Modell „
          {name.trim() || "…"}“
          {areas.length > 1 && `, auch in anderen Bereichen (${areas.join(", ")})`}. Name, Platz im
          Rack, Größe, Anschlüsse und Kabel der Geräte bleiben, wie sie sind.
        </li>
        {photo && photo.id !== keep.id && (
          <li>
            Das Foto kommt von „{photo.name}“.
            {hasPhoto(keep) &&
              ` Die bisherigen Fotos von „${keep.name}“ werden gelöscht und kommen beim Trennen nicht zurück.`}
          </li>
        )}
        {marked && chosen.some((model) => prefixes(model) !== prefixes(photo)) && (
          <li>
            Die Anschlüsse sind verschieden bezeichnet. Auf dem Foto anklicken kannst du sie nur bei
            Geräten, deren Bezeichnungen zu „{photo.name}“ passen.
          </li>
        )}
        <li>
          Neue Geräte bekommen {heText(keep.units)} HE, {depthText(keep)} und{" "}
          {keep.ports_text || "keine Anschlüsse"}.
        </li>
        <li>
          Die alten Namen merkt sich die Werkbank. „Aus NetBox holen“ legt sie nicht wieder an.
        </li>
      </ul>
      {others.length > 0 && (
        <p className="hint-box hint-warn">
          {geraete(others.length)} {others.length === 1 ? "hat" : "haben"} andere Anschlüsse als das
          Modell ({portTexts.slice(0, 3).join("; ")}
          {portTexts.length > 3 && ` + ${portTexts.length - 3} weitere`}) und{" "}
          {others.length === 1 ? "behält" : "behalten"} sie. Leg sie nur zusammen, wenn es wirklich
          dasselbe Modell ist.
        </p>
      )}
      {failed && <p role="alert">Die betroffenen Geräte konnten nicht geladen werden.</p>}
      {!failed && !devices && <Loading text="Geräte werden geladen …" />}
      {affected && affected.length > 0 && (
        <details>
          <summary>{geraete(affected.length)} ansehen</summary>
          <ul className="merge-devices">
            {affected.slice(0, DEVICES_SHOWN).map((device) => (
              <li key={device.id}>
                <strong>{device.name}</strong>
                <div className="small">
                  {device.place} · {device.ports_text || "keine Anschlüsse"} ·{" "}
                  {device.cables === 1 ? "1 Kabel" : `${device.cables} Kabel`}
                </div>
              </li>
            ))}
          </ul>
          {affected.length > DEVICES_SHOWN && <p>+ {affected.length - DEVICES_SHOWN} weitere</p>}
        </details>
      )}
    </section>
  );
}

/** Fenster zum Vergleichen und Zusammenlegen; die Folgen stehen vor dem Speichern da. */
export function MergeDialog({
  ids,
  catalog,
  onClose,
  onDone,
}: {
  ids: readonly number[];
  catalog: Catalog;
  onClose: () => void;
  onDone: (text: string) => void;
}) {
  // Stand beim Öffnen: Lädt die Liste dahinter neu, ändert sich der Vergleich nicht
  const [models] = useState(() => catalog.models.filter((model) => ids.includes(model.id)));
  const [keep, setKeep] = useState(() =>
    models.reduce((best, model) => (model.devices > best.devices ? model : best)),
  );
  const unlike = (target: RackModel) =>
    models.filter((model) => model.build !== target.build).map((model) => model.id);
  const [left, setLeft] = useState<number[]>(() => unlike(keep));
  const [ownName, setOwnName] = useState<string | null>(null);
  const [photoId, setPhotoId] = useState<number | null>(null);
  const [devices, setDevices] = useState<Record<string, MergeDevice[]> | null>(null);
  const [failed, setFailed] = useState(false);
  const [problems, setProblems] = useState<Problem[]>([]);
  const [failure, setFailure] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [ask, confirmDialog] = useConfirm();
  const dirty = useDirty([keep.id, left.join(), ownName, photoId]);

  useEffect(() => {
    let active = true;
    previewMerge(models.map((model) => model.id)).then(
      (result) => active && setDevices(result.devices),
      () => active && setFailed(true),
    );
    return () => {
      active = false;
    };
  }, [models]);

  const chosen = models.filter(
    (model) => model.id === keep.id || (misfit(model, keep) === "" && !left.includes(model.id)),
  );
  const name = ownName ?? keep.name;
  const clean = name.trim();
  const pictured = chosen.filter(hasPhoto);
  const photo =
    pictured.find((model) => model.id === photoId) ??
    pictured.find((model) => model.id === keep.id) ??
    pictured[0];

  const check = (): Problem[] => {
    const taken = catalog.models.some(
      (model) =>
        model.name.toLowerCase() === clean.toLowerCase() &&
        !chosen.some((entry) => entry.id === model.id),
    );
    return [
      ...(chosen.length < 2
        ? [
            {
              id: "merge-dabei",
              label: "Modelle",
              text: "Wähl mindestens zwei Modelle, die zusammengehören.",
            },
          ]
        : []),
      ...(clean === ""
        ? [{ id: "merge-name", label: "Name", text: "Gib dem Modell einen Namen." }]
        : taken
          ? [{ id: "merge-name", label: "Name", text: "Ein anderes Modell heißt schon so." }]
          : []),
    ];
  };
  const send = () => {
    setBusy(true);
    setFailure(null);
    return mergeModels({
      keep: keep.id,
      ids: chosen.map((model) => model.id),
      name: clean,
      photos_from: photo?.id ?? null,
    }).then(
      () => {
        setLeaveGuard(null);
        onDone(
          `${chosen.length} Modelle sind jetzt „${clean}“. Trennen kannst du sie am Modell wieder.`,
        );
      },
      (problem: unknown) => {
        setFailure(errorText(problem, "Das ließ sich nicht speichern."));
        setBusy(false);
      },
    );
  };

  return (
    <FormDialog
      title="Modelle zusammenlegen"
      wide
      dirty={dirty}
      busy={busy}
      error={failure}
      onClose={onClose}
      onSubmit={(event) => {
        event.preventDefault();
        const found = check();
        setProblems(found);
        if (found.length > 0) {
          return;
        }
        if (photo && photo.id !== keep.id && hasPhoto(keep)) {
          ask(
            {
              title: "Fotos ersetzen?",
              text: `Die Fotos von „${keep.name}“ werden gelöscht und durch die von „${photo.name}“ ersetzt. Beim Trennen kommen sie nicht zurück.`,
              action: "Zusammenlegen",
              danger: true,
            },
            send,
          );
          return;
        }
        void send();
      }}
      actions={
        <button type="submit" className="button button-primary" disabled={busy}>
          {chosen.length < 2 ? "Zusammenlegen" : `${chosen.length} Modelle zusammenlegen`}
        </button>
      }
    >
      <RequiredNote />
      <ErrorSummary problems={problems} />
      <ModelTable
        models={models}
        keep={keep}
        chosen={chosen}
        onKeep={(model) => {
          setKeep(model);
          setLeft(unlike(model));
        }}
        onToggle={(model, on) =>
          setLeft(on ? left.filter((id) => id !== model.id) : [...left, model.id])
        }
      />
      <TextField
        label="Name danach"
        id="merge-name"
        required
        wide
        max={80}
        value={name}
        onChange={setOwnName}
        problems={problems}
        hint="Vorgeschlagen ist der Name des Modells, das bleibt. Du kannst auch einen neuen eintragen."
      />
      {pictured.length > 1 && (
        <label className="field field-wide">
          <span className="field-label">Fotos von</span>
          <select value={photo?.id} onChange={(event) => setPhotoId(Number(event.target.value))}>
            {pictured.map((model) => (
              <option key={model.id} value={model.id}>
                {model.name}
              </option>
            ))}
          </select>
        </label>
      )}
      <Consequences
        keep={keep}
        chosen={chosen}
        photo={photo}
        name={name}
        devices={devices}
        failed={failed}
      />
      {confirmDialog}
    </FormDialog>
  );
}

/** Im Fenster des Modells: woraus es entstanden ist, einzeln wieder zu trennen */
export function MergedFrom({
  model,
  dirty,
  onDone,
}: {
  model: RackModel;
  /** Eingaben im Fenster gingen beim Trennen verloren: erst speichern */
  dirty: boolean;
  onDone: (text: string) => void;
}) {
  const [ask, confirmDialog] = useConfirm();
  const [failure, setFailure] = useState<string | null>(null);
  if (model.former.length === 0) {
    return null;
  }
  const split = (former: FormerModel) =>
    ask(
      {
        title: `„${former.name}“ wieder trennen?`,
        text: `„${former.name}“ ist danach wieder ein eigenes Modell. Seine früheren Geräte bekommen den alten Namen zurück, außer sie haben inzwischen ein anderes Modell. „${model.name}“ behält seine jetzigen Fotos.`,
        action: "Trennen",
      },
      () =>
        splitModel(model.id, former.id).then(
          ({ devices }) => {
            setLeaveGuard(null);
            onDone(
              `„${former.name}“ ist wieder ein eigenes Modell${devices > 0 ? `, mit ${devices === 1 ? "1 Gerät" : `${devices} Geräten`}` : ""}.`,
            );
          },
          (problem: unknown) => setFailure(errorText(problem, "Trennen hat nicht geklappt.")),
        ),
    );
  return (
    <section className="field-wide merge-info" aria-labelledby="merge-former">
      <h3 id="merge-former">
        Zusammengelegt aus <InfoTip term="racks.zusammengelegt" />
      </h3>
      {dirty && <p className="small">Zum Trennen speichere oder verwirf erst deine Änderungen.</p>}
      {failure && (
        <p role="alert" className="hint-box hint-bad">
          {failure}
        </p>
      )}
      <ul className="merge-former">
        {model.former.map((former) => (
          <li key={former.id}>
            <div>
              <strong>{former.name}</strong>
              <div className="small">
                {former.ports_text || "keine Anschlüsse"} · {geraete(former.devices)}
              </div>
            </div>
            <button
              type="button"
              className="button button-secondary button-dense"
              aria-label={`${former.name} wieder trennen`}
              disabled={dirty}
              onClick={() => split(former)}
            >
              Wieder trennen
            </button>
          </li>
        ))}
      </ul>
      {confirmDialog}
    </section>
  );
}
