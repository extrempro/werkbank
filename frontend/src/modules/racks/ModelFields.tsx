import { type Problem, problemFor } from "../../components/Field";
import { InfoTip } from "../../components/InfoTip";
import { FixedChoice, ListChoice } from "../../components/ListChoice";
import type { Ref } from "../network/subnetsApi";
import { UNITS_MAX, type Catalog, type ModelInput, type RackModel, type RackRole } from "./api";
import { hasNetwork } from "./activity";
import { KindField } from "./KindField";
import { heText } from "./layout";
import { heOf, TextField } from "./parts";
import { FRAME } from "./cassettes";
import { portInput, portProblems, PortRows, portRows, type PortRow } from "./PortRows";

export interface ModelDraft {
  name: string;
  kind: string;
  /** Wahl bei „Sonstiges“ */
  passive: boolean;
  units: string;
  half: boolean;
  ports: PortRow[];
  inventory: string;
}

export const HEIGHT_ERROR = `Trag die Höhe von 0,5 bis ${UNITS_MAX} ein, in halben Schritten.`;

/** `kind`: Art eines neuen Modells, wo sie naheliegt; sonst wählt die Person sie selbst */
export const modelDraft = (model: RackModel | null, kind = ""): ModelDraft => ({
  name: model?.name ?? "",
  kind: model?.kind ?? kind,
  passive: model?.passive ?? false,
  units: heText(model?.units ?? 1),
  half: model?.half_depth ?? false,
  ports: portRows(model?.ports ?? []),
  inventory: String(model?.inventory_model?.id ?? ""),
});

export function modelProblems(draft: ModelDraft): Problem[] {
  const found: Problem[] = [];
  if (draft.name.trim() === "") {
    found.push({ id: "modell-name", label: "Modell", text: "Gib dem Modell einen Namen." });
  }
  if (draft.kind === "") {
    found.push({ id: "modell-art", label: "Art", text: "Wähl die Art." });
  }
  if (heOf(draft.units, 0.5) === undefined) {
    found.push({
      id: "modell-hoehe",
      label: "Höhe",
      text: HEIGHT_ERROR,
    });
  }
  return [...found, ...portProblems(draft.ports, draft.kind)];
}

export const modelInput = (draft: ModelDraft): ModelInput => ({
  name: draft.name.trim(),
  kind: draft.kind,
  passive: draft.passive,
  units: heOf(draft.units, 0.5) ?? 0,
  half_depth: draft.half,
  ports: portInput(draft.ports, draft.kind).map((group) => ({ ...group, id: null })),
  inventory_model_id: draft.inventory ? Number(draft.inventory) : null,
});

/** Höhe und Tiefe, für Modelle und Geräte gleich */
export function SizeFields({
  units,
  half,
  problems,
  onUnits,
  onHalf,
}: {
  units: string;
  half: boolean;
  problems: Problem[];
  onUnits: (value: string) => void;
  onHalf: (value: boolean) => void;
}) {
  return (
    <>
      <TextField
        label="Höhe in Höheneinheiten"
        id="modell-hoehe"
        required
        decimal
        max={4}
        info={<InfoTip term="racks.he" />}
        value={units}
        onChange={onUnits}
        problems={problems}
      />
      <FixedChoice<"ganz" | "halb">
        label="Tiefe"
        value={half ? "halb" : "ganz"}
        hint={
          half
            ? "Auf der anderen Seite des Racks passt noch ein Gerät halber Tiefe."
            : "Das Gerät belegt Vorder- und Rückseite."
        }
        options={[
          { value: "ganz", label: "ganze Tiefe" },
          { value: "halb", label: "halbe Tiefe" },
        ]}
        onChange={(value) => onHalf(value === "halb")}
      />
    </>
  );
}

export interface RoleDraft {
  /** gewählte Rolle, leer: keine */
  id: string;
  /** Name einer neuen Rolle; null: eine vorhandene wählen */
  fresh: string | null;
}

/** Ohne vorhandene Rollen steht gleich das Feld für eine neue da. */
export const roleDraft = (role: Ref | null, roles: readonly RackRole[]): RoleDraft => ({
  id: String(role?.id ?? ""),
  fresh: roles.length === 0 ? "" : null,
});

export function roleProblems(draft: RoleDraft, roles: readonly RackRole[]): Problem[] {
  const name = draft.fresh?.trim();
  const problem = (text: string) => [{ id: "neue-rolle", label: "Neue Rolle", text }];
  if (name === undefined || (name === "" && roles.length === 0)) {
    return [];
  }
  if (name === "") {
    return problem("Gib der Rolle einen Namen oder wähl eine vorhandene.");
  }
  return sameRole(name, roles) ? problem("Diese Rolle gibt es schon.") : [];
}

export const roleInput = (draft: RoleDraft) => ({
  role_id: draft.fresh === null && draft.id ? Number(draft.id) : null,
  new_role: draft.fresh?.trim() || null,
});

const letters = (name: string) =>
  name
    .toLocaleLowerCase("de")
    .replaceAll("ß", "ss")
    .replace(/[^\p{L}\p{N}]/gu, "");
/** Dieselbe Rolle; so vergleicht auch der Server */
const sameRole = (name: string, roles: readonly RackRole[]) => {
  const key = name.trim().toLocaleLowerCase("de").replaceAll("ß", "ss");
  return roles.find((role) => role.name.toLocaleLowerCase("de").replaceAll("ß", "ss") === key);
};
/** Gleich bis auf Leerzeichen, Striche und Groß- und Kleinschreibung */
const similarRole = (name: string, roles: readonly RackRole[]) =>
  letters(name) ? roles.find((role) => letters(role.name) === letters(name)) : undefined;

/** Name einer neuen Rolle, mit Hinweis auf eine, die schon fast so heißt */
export function RoleNameField({
  label,
  value,
  roles,
  problems,
  required = false,
  hint,
  onChange,
  onTake,
}: {
  label: string;
  value: string;
  roles: readonly RackRole[];
  problems: Problem[];
  required?: boolean;
  hint?: string;
  onChange: (value: string) => void;
  /** die vorhandene Rolle nehmen */
  onTake?: (role: RackRole) => void;
}) {
  const similar = similarRole(value, roles);
  return (
    <>
      <TextField
        label={label}
        id="neue-rolle"
        required={required}
        wide
        max={80}
        hint={hint}
        value={value}
        onChange={onChange}
        problems={problems}
      />
      {similar && (
        <div className="hint-box hint-warn field-wide" role="status">
          <p>Es gibt schon die Rolle „{similar.name}“.</p>
          {onTake && (
            <button
              type="button"
              className="button button-secondary button-dense"
              onClick={() => onTake(similar)}
            >
              „{similar.name}“ nehmen
            </button>
          )}
        </div>
      )}
    </>
  );
}

/** Rolle wählen oder gleich mit dem Gerät anlegen */
export function RoleField({
  value,
  catalog,
  problems,
  onChange,
}: {
  value: RoleDraft;
  catalog: Catalog;
  problems: Problem[];
  onChange: (value: RoleDraft) => void;
}) {
  const { roles, can_create_roles: canCreate } = catalog;
  if (roles.length === 0 && !canCreate) {
    return null;
  }
  const some = roles.length > 0;
  return (
    <>
      {some && canCreate && (
        <FixedChoice<"wahl" | "neu">
          label="Rolle"
          wide
          hint="Welche Aufgabe das Gerät hat, z. B. Core-Switch. Alle Bereiche nutzen dieselbe Liste."
          value={value.fresh === null ? "wahl" : "neu"}
          options={[
            { value: "wahl", label: "vorhandene Rolle" },
            { value: "neu", label: "neue Rolle" },
          ]}
          onChange={(next) => onChange({ ...value, fresh: next === "neu" ? "" : null })}
        />
      )}
      {value.fresh === null ? (
        <ListChoice
          label={canCreate ? "Welche Rolle? (freiwillig)" : "Rolle (freiwillig)"}
          none="keine Rolle"
          unit="Rollen"
          placeholder="Name der Rolle …"
          options={roles.map((role) => ({ id: role.id, label: role.name }))}
          value={value.id}
          onChange={(id) => onChange({ id, fresh: null })}
        />
      ) : (
        <RoleNameField
          label={some ? "Neue Rolle" : "Rolle (freiwillig)"}
          required={some}
          hint={
            some
              ? undefined
              : "Welche Aufgabe das Gerät hat, z. B. Core-Switch. Alle Bereiche nutzen dieselbe Liste."
          }
          value={value.fresh}
          roles={roles}
          problems={problems}
          onChange={(fresh) => onChange({ ...value, fresh })}
          onTake={(role) => onChange({ id: String(role.id), fresh: null })}
        />
      )}
    </>
  );
}

/** Felder eines Modells: im Fenster „Modell“ und beim Anlegen eines Geräts mit neuem Modell. */
export function ModelFields({
  draft,
  catalog,
  problems,
  onChange,
}: {
  draft: ModelDraft;
  catalog: Catalog;
  problems: Problem[];
  onChange: (draft: ModelDraft) => void;
}) {
  const set = (values: Partial<ModelDraft>) => onChange({ ...draft, ...values });
  return (
    <>
      <div className="form-grid">
        <TextField
          label="Name des Modells"
          id="modell-name"
          required
          hint="Hersteller und Typ oder eine eigene Bezeichnung."
          max={80}
          value={draft.name}
          onChange={(name) => set({ name })}
          problems={problems}
        />
        <KindField
          id="modell-art"
          error={problemFor(problems, "modell-art")}
          empty={draft.kind === ""}
          value={draft}
          kinds={catalog.kinds}
          network={hasNetwork(draft.ports)}
          onChange={set}
        />
        <SizeFields
          units={draft.units}
          half={draft.half}
          problems={problems}
          onUnits={(units) => set({ units })}
          onHalf={(half) => set({ half })}
        />
      </div>
      {draft.kind === FRAME ? (
        <p className="hint-box">
          Ein Kassettenrahmen hat keine Anschlüsse. Kassetten setzt du später am Gerät ein.
        </p>
      ) : (
        <PortRows
          deviceKind={draft.kind}
          rows={draft.ports}
          problems={problems}
          onChange={(ports) => set({ ports })}
        />
      )}
      {catalog.inventory_models.length > 0 && (
        <ListChoice
          label="Modell im IT-Bestand (freiwillig)"
          hint="Wird ein Gerät dieses Modells eingetragen, schlägt die Werkbank die Vorlage vor."
          none="keins"
          unit="Modelle"
          placeholder="Hersteller oder Modell …"
          options={catalog.inventory_models.map((entry) => ({ id: entry.id, label: entry.name }))}
          value={draft.inventory}
          onChange={(inventory) => set({ inventory })}
        />
      )}
    </>
  );
}
