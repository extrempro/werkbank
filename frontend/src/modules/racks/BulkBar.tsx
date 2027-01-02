import { useState } from "react";
import { SelectionBar, useBulkRun, type useSelection } from "../../components/Bulk";
import { BulkDialog } from "../../components/BulkDialog";
import { useConfirm } from "../../components/ConfirmDialog";
import type { FeedbackMessage } from "../../components/Feedback";
import { Field } from "../../components/Field";
import { ListChoice } from "../../components/ListChoice";
import {
  applyDeviceBulk,
  applyRackBulk,
  previewDeviceBulk,
  previewRackBulk,
  type DeviceBulk,
  type Kind,
  type RackBulk,
  type Rights,
} from "./api";
import type { Ref } from "../network/subnetsApi";
import { KindField, type KindChoice } from "./KindField";
import { geraete, racks } from "./parts";
import { SharedNote } from "./Shared";

/** Entfernen ist eine eigene Möglichkeit, damit ein leeres Feld nie etwas löscht. */
type BulkField =
  | ""
  | "bereich"
  | "gemeinsam"
  | "abteilung"
  | "rolle"
  | "wartung"
  | "art"
  | "abteilung-leer"
  | "rolle-leer"
  | "wartung-leer";

const NO_KIND: KindChoice = { kind: "", passive: false };

const KINDS = {
  rack: {
    noun: racks,
    names: ["Rack", "Racks"] as [string, string],
    preview: (body: DeviceBulk) => previewRackBulk(body as RackBulk),
    apply: (body: DeviceBulk) => applyRackBulk(body as RackBulk),
    failText: "Die Racks ließen sich nicht ändern.",
  },
  geraet: {
    noun: geraete,
    names: ["Gerät", "Geräte"] as [string, string],
    preview: previewDeviceBulk,
    apply: applyDeviceBulk,
    failText: "Die Geräte ließen sich nicht ändern.",
  },
};

/** Aktionsleiste für gewählte Racks oder Geräte. */
export function BulkBar({
  kind,
  selection,
  total,
  rights,
  roles = [],
  kinds = [],
  onExport,
  onMessage,
  onDone,
}: {
  kind: keyof typeof KINDS;
  selection: ReturnType<typeof useSelection<number>>;
  total: number;
  rights: Rights;
  /** Rollen aus den Stammdaten, nur bei Geräten */
  roles?: readonly Ref[];
  /** Arten, nur bei Geräten */
  kinds?: readonly Kind[];
  onExport: (ids: number[]) => void;
  onMessage: (message: FeedbackMessage) => void;
  onDone: () => void;
}) {
  const { noun, names, preview, apply, failText } = KINDS[kind];
  const [open, setOpen] = useState(false);
  const [field, setField] = useState<BulkField>("");
  const [area, setArea] = useState("");
  const [department, setDepartment] = useState("");
  const [role, setRole] = useState("");
  const [until, setUntil] = useState("");
  const [art, setArt] = useState(NO_KIND);
  const [ask, confirmDialog] = useConfirm();
  const hasAreas = rights.areas.length > 0;
  const choose = (next: BulkField) => {
    setField(next);
    setArea("");
    setDepartment("");
    setRole("");
    setUntil("");
    setArt(NO_KIND);
  };
  const close = () => {
    setOpen(false);
    choose("");
  };
  const actions = {
    preview,
    apply,
    noun,
    onMessage,
    onDone: () => {
      selection.clear();
      close();
      onDone();
    },
    onExport: () => onExport(selection.ids),
    failText,
  };
  const bulk = useBulkRun<DeviceBulk>({ ...actions, ask });
  const { ids } = selection;
  const bodies: Record<BulkField, DeviceBulk | null> = {
    "": null,
    bereich: area ? { ids, action: "bereich", value: Number(area) } : null,
    gemeinsam: { ids, action: "gemeinsam" },
    abteilung: department ? { ids, action: "abteilung", value: Number(department) } : null,
    rolle: role ? { ids, action: "rolle", value: Number(role) } : null,
    wartung: until ? { ids, action: "wartung", until } : null,
    art: art.kind ? { ids, action: "art", ...art } : null,
    "abteilung-leer": { ids, action: "abteilung", value: null },
    "rolle-leer": { ids, action: "rolle", value: null },
    "wartung-leer": { ids, action: "wartung", until: null },
  };
  const count = noun(selection.count);

  return (
    <>
      <SelectionBar selection={selection} total={total} noun={names}>
        <button type="button" className="button button-secondary" onClick={() => setOpen(true)}>
          Bearbeiten
        </button>
        <button
          type="button"
          className="button button-secondary"
          onClick={() => onExport(selection.ids)}
        >
          Auswahl exportieren
        </button>
        {kind === "geraet" && (
          <button
            type="button"
            className="button button-secondary"
            disabled={bulk.busy}
            onClick={() =>
              bulk.run(
                { ids, action: "ausbauen" },
                { title: `${count} ausbauen?`, action: "{n} ausbauen", verb: "ausgebaut" },
              )
            }
          >
            Ausbauen
          </button>
        )}
        <button
          type="button"
          className="button button-secondary button-danger"
          disabled={bulk.busy}
          onClick={() =>
            bulk.run(
              { ids, action: "loeschen" },
              { title: `${count} löschen?`, action: "{n} löschen", verb: "gelöscht", danger: true },
            )
          }
        >
          Löschen
        </button>
      </SelectionBar>
      {open && selection.count > 0 && (
        <BulkDialog<DeviceBulk>
          {...actions}
          title={`${count} bearbeiten`}
          dirty={field !== ""}
          body={bodies[field]}
          action="{n} ändern"
          verb="geändert"
          onClose={close}
        >
          <Field label="Was ändern?" wide>
            {(control) => (
              <select
                {...control}
                value={field}
                onChange={(event) => choose(event.target.value as BulkField)}
              >
                <option value="">bitte wählen</option>
                {hasAreas && <option value="bereich">Bereich</option>}
                {kind === "geraet" && <option value="gemeinsam">Gemeinsam nutzen</option>}
                {rights.departments.length > 0 && (
                  <option value="abteilung">Zuständige Abteilung</option>
                )}
                {roles.length > 0 && <option value="rolle">Rolle</option>}
                {kinds.length > 0 && <option value="art">Art</option>}
                {kind === "geraet" && <option value="wartung">Wartung bis</option>}
                {/* Pflicht, sobald es Abteilungen gibt */}
                {rights.departments.length === 0 && (
                  <option value="abteilung-leer">Zuständige austragen</option>
                )}
                {roles.length > 0 && <option value="rolle-leer">Rolle entfernen</option>}
                {kind === "geraet" && <option value="wartung-leer">Wartung bis entfernen</option>}
              </select>
            )}
          </Field>
          {field === "gemeinsam" && <SharedNote manage={rights.can_manage} />}
          {field === "bereich" && (
            <ListChoice
              label="Neuer Bereich"
              unit="Bereiche"
              options={rights.own_areas.map((entry) => ({ id: entry.id, label: entry.name }))}
              value={area}
              onChange={setArea}
            />
          )}
          {field === "abteilung" && (
            <ListChoice
              label="Neue zuständige Abteilung"
              unit="Abteilungen"
              options={rights.departments.map((entry) => ({ id: entry.id, label: entry.name }))}
              value={department}
              onChange={setDepartment}
            />
          )}
          {field === "rolle" && (
            <ListChoice
              label="Neue Rolle"
              unit="Rollen"
              placeholder="Name der Rolle …"
              options={roles.map((entry) => ({ id: entry.id, label: entry.name }))}
              value={role}
              onChange={setRole}
            />
          )}
          {field === "art" && (
            <KindField
              label="Neue Art"
              empty
              wide
              value={art}
              kinds={kinds}
              network={null}
              onChange={setArt}
            />
          )}
          {field === "wartung" && (
            <Field label="Wartung bis" wide>
              {(control) => (
                <input
                  {...control}
                  type="date"
                  value={until}
                  onChange={(event) => setUntil(event.target.value)}
                />
              )}
            </Field>
          )}
        </BulkDialog>
      )}
      {confirmDialog}
    </>
  );
}
