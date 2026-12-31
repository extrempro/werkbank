import type { ReactNode } from "react";
import { InfoTip } from "../../components/InfoTip";
import { Link } from "../../components/Link";
import { PersonName } from "../../components/PersonName";
import { formatDay } from "../inventory/api";
import { Responsible } from "../network/Responsible";
import type { DeviceDetail } from "./api";
import { heText } from "./layout";
import { roomLabel, roomPlace } from "./parts";
import { RoleTag } from "./RoleTag";

function Fact({ label, info, children }: { label: string; info?: ReactNode; children: ReactNode }) {
  return children === null || children === "" ? null : (
    <div>
      <dt>
        {label} {info}
      </dt>
      <dd>{children}</dd>
    </div>
  );
}

const day = (value: string | null) => (value ? formatDay(value) : null);

/** Gerät › Geräteinfos: was zum Gerät eingetragen ist, samt den Angaben aus dem IT-Bestand. */
export function DeviceInfos({ detail, onEdit }: { detail: DeviceDetail; onEdit: () => void }) {
  const { device, hardware } = detail;
  const { place, standing } = device;
  const room = (place ?? standing)?.room;
  return (
    <section className="panel rack-section" aria-labelledby="geraet-infos">
      <div className="rack-head">
        <h2 id="geraet-infos">Geräteinfos</h2>
        {device.can_edit && (
          <button type="button" className="button button-secondary" onClick={onEdit}>
            Infos ändern
          </button>
        )}
      </div>
      <dl className="facts facts-dense">
        <Fact label="Raum">{room ? `${roomLabel(room)}, ${roomPlace(room)}` : "–"}</Fact>
        {standing?.spot && <Fact label="Wo im Raum">{standing.spot}</Fact>}
        <Fact label="Rolle" info={<InfoTip term="racks.rolle" />}>
          {device.role ? <RoleTag role={device.role} /> : "–"}
        </Fact>
        <Fact label="Größe" info={<InfoTip term="racks.he" />}>
          {place?.edge
            ? "senkrecht, ohne Höheneinheit"
            : `${heText(device.units)} HE, ${device.half_depth ? "halbe" : "ganze"} Tiefe`}
        </Fact>
        <Fact label="Zuständig">
          <Responsible value={device.responsible} links />
        </Fact>
        <Fact label="Bereich" info={<InfoTip term="racks.bereich" />}>
          {device.area?.name ?? "–"}
        </Fact>
        <Fact label="Seriennummer">{(hardware ? hardware.serial : detail.serial) || "–"}</Fact>
        {hardware && (
          <>
            <Fact label="Im IT-Bestand">
              {hardware.link ? <Link to={hardware.link}>{hardware.label}</Link> : hardware.label}
            </Fact>
            <Fact label="Hersteller und Modell">{hardware.maker_model}</Fact>
            <Fact label="Betriebssystem">{hardware.os}</Fact>
            <Fact label="Garantie bis">{day(hardware.warranty_until)}</Fact>
            <Fact label="Inventarnummer">{hardware.inventory_no}</Fact>
            <Fact label="Angeschafft am">{day(hardware.purchased_on)}</Fact>
            <Fact label="Notiz im IT-Bestand">{hardware.note}</Fact>
          </>
        )}
        {detail.active && (
          <>
            <Fact label="Firmware">
              {detail.firmware
                ? `${detail.firmware}${detail.firmware_on ? `, eingetragen am ${formatDay(detail.firmware_on)}` : ""}`
                : "–"}
            </Fact>
            <Fact label="Wartung bis">{day(device.maintenance_until) ?? "–"}</Fact>
          </>
        )}
        {detail.fields.map((field) => (
          <Fact key={field.id} label={field.name}>
            {(field.type === "datum" ? day(field.value || null) : field.value) || "–"}
          </Fact>
        ))}
        {detail.note && (
          <Fact label="Notiz">
            <span className="net-note">{detail.note}</span>
          </Fact>
        )}
        {device.updated_by && (
          <Fact label="Zuletzt geändert">
            <PersonName name={device.updated_by} oid={device.updated_by_oid} />
          </Fact>
        )}
      </dl>
    </section>
  );
}
