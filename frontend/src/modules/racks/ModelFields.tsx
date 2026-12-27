import { type Problem } from "../../components/Field";
import { InfoTip } from "../../components/InfoTip";
import { FixedChoice, ListChoice } from "../../components/ListChoice";
import { Field } from "../../components/Field";
import { UNITS_MAX, type Catalog, type ModelInput, type RackModel } from "./api";
import { heText } from "./layout";
import { heOf, TextField } from "./parts";
import { portInput, portProblems, PortRows, portRows, type PortRow } from "./PortRows";

export interface ModelDraft {
  name: string;
  kind: string;
  units: string;
  half: boolean;
  ports: PortRow[];
  inventory: string;
}

export const HEIGHT_ERROR = `Trag die Höhe von 0,5 bis ${UNITS_MAX} ein, in halben Schritten.`;

export const modelDraft = (model: RackModel | null): ModelDraft => ({
  name: model?.name ?? "",
  kind: model?.kind ?? "server",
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

/** Rolle aus den Stammdaten wählen; ohne angelegte Rollen gibt es nichts zu wählen. */
export function RoleField({
  value,
  catalog,
  onChange,
}: {
  value: string;
  catalog: Catalog;
  onChange: (value: string) => void;
}) {
  if (catalog.roles.length === 0) {
    return null;
  }
  return (
    <ListChoice
      label="Rolle (freiwillig)"
      none="keine Rolle"
      hint="Welche Aufgabe das Gerät hat. Die Liste steht in den Stammdaten des IT-Bestands."
      unit="Rollen"
      placeholder="Name der Rolle …"
      options={catalog.roles.map((role) => ({ id: role.id, label: role.name }))}
      value={value}
      onChange={onChange}
    />
  );
}

export function KindField({
  value,
  catalog,
  onChange,
}: {
  value: string;
  catalog: Catalog;
  onChange: (value: string) => void;
}) {
  return (
    <Field label="Art">
      {(control) => (
        <select {...control} value={value} onChange={(event) => onChange(event.target.value)}>
          {catalog.kinds.map((kind) => (
            <option key={kind.key} value={kind.key}>
              {kind.name}
            </option>
          ))}
        </select>
      )}
    </Field>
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
        <KindField value={draft.kind} catalog={catalog} onChange={(kind) => set({ kind })} />
        <SizeFields
          units={draft.units}
          half={draft.half}
          problems={problems}
          onUnits={(units) => set({ units })}
          onHalf={(half) => set({ half })}
        />
      </div>
      <PortRows
        deviceKind={draft.kind}
        rows={draft.ports}
        problems={problems}
        onChange={(ports) => set({ ports })}
      />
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
