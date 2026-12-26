import { useEffect, useState } from "react";
import { ComboField } from "../../components/ComboField";
import { Field } from "../../components/Field";
import { Link } from "../../components/Link";
import { devicePath, fetchDevice, searchDevices, type PortGroup } from "../racks/api";
import type { ChoiceItem, DeviceRef } from "./subnetsApi";

export interface DeviceLink {
  device: ChoiceItem | null;
  port: string;
}

export const linkOf = (device: DeviceRef | null): DeviceLink => ({
  device: device ? { id: device.id, label: device.name, detail: "" } : null,
  port: device?.port_id ? String(device.port_id) : "",
});

/** Für den Server; ohne Recht „Racks & Kabel“ lässt er die Zuordnung, wie sie ist */
export const linkInput = ({ device, port }: DeviceLink, before: DeviceRef | null) => ({
  rack_device_id: device?.id ?? null,
  rack_port_id: device && port ? Number(port) : null,
  rack_device_before: before?.id ?? null,
});

/** Anschlüsse, an denen eine Adresse liegen kann: alle außer Strom. */
export function PortSelect({
  ports,
  value,
  onChange,
}: {
  ports: PortGroup[];
  value: string;
  onChange: (value: string) => void;
}) {
  const groups = ports.filter((group) => group.kind !== "strom");
  if (groups.length === 0) {
    return null;
  }
  return (
    <Field label="Anschluss (freiwillig)">
      {(control) => (
        <select {...control} value={value} onChange={(event) => onChange(event.target.value)}>
          <option value="">kein bestimmter</option>
          {groups.map((group) => (
            <optgroup
              key={group.id}
              label={`${group.kind_text}${group.prefix ? ` (${group.prefix})` : ""}`}
            >
              {group.ports.map((port) => (
                <option key={port.id} value={port.id}>
                  {port.label ? `${port.name}: ${port.label}` : port.name}
                </option>
              ))}
            </optgroup>
          ))}
        </select>
      )}
    </Field>
  );
}

/** Rack-Gerät, dem eine Adresse gehört, und auf Wunsch der Anschluss. */
export function DeviceLinkField({
  value,
  canPick,
  hidden,
  onChange,
}: {
  value: DeviceLink;
  canPick: boolean;
  /** Es gibt eins, das die Person nicht sehen darf */
  hidden: boolean;
  onChange: (value: DeviceLink) => void;
}) {
  const [loaded, setLoaded] = useState<{ id: number; ports: PortGroup[] } | null>(null);
  const id = value.device?.id ?? null;
  useEffect(() => {
    if (id === null || !canPick) {
      return;
    }
    let active = true;
    fetchDevice(id)
      .then((detail) => active && setLoaded({ id, ports: detail.ports }))
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [id, canPick]);
  if (!canPick) {
    return hidden ? (
      <p className="small field-wide">
        Gehört zu einem Rack-Gerät. Ändern kann das nur, wer „Racks &amp; Kabel“ lesen darf.
      </p>
    ) : null;
  }
  return (
    <>
      <div className="field-wide">
        <ComboField<ChoiceItem>
          label="Rack-Gerät (freiwillig)"
          value={value.device}
          onChange={(device) => onChange({ device, port: "" })}
          search={searchDevices}
          placeholder="Name des Geräts …"
          hint="Die Adresse steht dann auch am Gerät."
          nothingFound={() => "Kein Gerät gefunden."}
        />
      </div>
      {loaded && loaded.id === id && (
        <PortSelect
          ports={loaded.ports}
          value={value.port}
          onChange={(port) => onChange({ ...value, port })}
        />
      )}
    </>
  );
}

/** Zeile „Rack-Gerät“ in den Einzelheiten einer Adresse (Inhalt einer `dl.facts`). */
export function DeviceFact({ device, hidden }: { device: DeviceRef | null; hidden: boolean }) {
  if (!device && !hidden) {
    return null;
  }
  return (
    <div>
      <dt>Rack-Gerät</dt>
      <dd>
        {device ? (
          <>
            <Link to={devicePath(device.id, device.port_id ?? undefined)}>{device.name}</Link>
            {device.port && `, Anschluss ${device.port}`}
            {device.management && ", Verwaltungsadresse"}
          </>
        ) : (
          "zugeordnet, sichtbar mit Leserecht für „Racks & Kabel“"
        )}
      </dd>
    </div>
  );
}
