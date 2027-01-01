import type { SheetPaging } from "../../components/DetailSheet";
import { EntrySheet } from "../../components/EntrySheet";
import { Icon } from "../../components/Icon";
import { Link } from "../../components/Link";
import { RACK_DEVICES_PATH } from "../../navigation";
import { PORT_KINDS, type RackModel } from "./api";
import { cableIcon, deviceIcon } from "./kindIcons";
import { heText } from "./layout";
import { geraete } from "./parts";
import { poeText } from "./poe";

/** Mehr Buchsen je Gruppe wären nur noch ein Muster; die Zahl steht daneben */
const SOCKETS_MAX = 48;

type PortGroup = RackModel["ports"][number];

function groupText({ prefix, rows, poe }: PortGroup): string {
  const power = poe && poeText({ poe: poe.role, poe_standard: poe.standard });
  return [prefix, Number(rows) > 1 && `${rows} Reihen`, power].filter(Boolean).join(" · ");
}

/** Anschlüsse einer Seite: je Gruppe Zahl, Art und gezeichnete Buchsen */
function PortGroups({ groups }: { groups: readonly PortGroup[] }) {
  return (
    <ul className="model-ports">
      {groups.map((group, index) => (
        <li key={group.id ?? index}>
          <Icon name={cableIcon(group.kind)} />
          <span>
            <strong>
              {group.count}-mal {PORT_KINDS[group.kind] ?? group.kind}
            </strong>
            <span className="small budget-muted">{groupText(group)}</span>
          </span>
          <span className="model-sockets" aria-hidden="true" data-rows={group.rows}>
            {Array.from({ length: Math.min(Number(group.count), SOCKETS_MAX) }, (_, port) => (
              <i key={port} data-art={group.kind} />
            ))}
          </span>
        </li>
      ))}
    </ul>
  );
}

/** Ein Rack-Modell ansehen; Ändern öffnet das Fenster */
export function ModelSheet({
  model,
  photos,
  paging,
  onClose,
  onEdit,
  onDelete,
}: {
  model: RackModel;
  /** Welche Fotos es gibt, in Worten; leer ohne */
  photos: string;
  paging: SheetPaging;
  onClose: () => void;
  /** Nur mit dem Recht „Verwalten“ */
  onEdit?: () => void;
  onDelete: () => void;
}) {
  const sides = [
    { title: "Vorderseite", groups: model.ports.filter((group) => group.side === "vorn") },
    { title: "Rückseite", groups: model.ports.filter((group) => group.side === "hinten") },
  ].filter(({ groups }) => groups.length > 0);
  return (
    <EntrySheet
      id={model.id}
      label={`Modell ${model.name}`}
      onClose={onClose}
      paging={paging}
      icon={deviceIcon(model.kind)}
      title={model.name}
      sub={`${model.kind_text}${model.passive ? " · passiv" : ""}`}
      figures={[
        { label: "Höhe", value: `${heText(model.units)} HE` },
        { label: "Tiefe", value: model.half_depth ? "halb" : "ganz" },
        {
          label: "Anschlüsse",
          value: model.ports.reduce((sum, group) => sum + Number(group.count), 0) || "keine",
        },
        {
          label: "Im Einsatz",
          value:
            model.devices > 0 ? (
              <Link to={`${RACK_DEVICES_PATH}?q=${encodeURIComponent(model.name)}`}>
                {geraete(model.devices)}
              </Link>
            ) : (
              "nirgends"
            ),
        },
      ]}
      facts={{
        facts: [
          model.inventory_model
            ? { label: "Im IT-Bestand", value: model.inventory_model.name }
            : null,
          model.former.length > 0 && {
            label: "Zusammengelegt aus",
            value: `${model.former.length + 1} Modellen`,
          },
          { label: "Fotos", value: photos || "keine" },
        ],
      }}
      foot={
        onEdit && (
          <>
            <button type="button" className="button button-primary" onClick={onEdit}>
              Bearbeiten
            </button>
            <span className="detail-sheet-foot-end">
              <button
                type="button"
                className="button button-secondary button-danger"
                onClick={onDelete}
              >
                Modell löschen
              </button>
            </span>
          </>
        )
      }
    >
      {sides.map(({ title, groups }) => (
        <section key={title}>
          <h3>{title}</h3>
          <PortGroups groups={groups} />
        </section>
      ))}
      {sides.length === 0 && <p className="small budget-muted">Keine Anschlüsse eingetragen.</p>}
    </EntrySheet>
  );
}
