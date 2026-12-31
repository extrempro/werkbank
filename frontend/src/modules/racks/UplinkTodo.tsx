import { useState } from "react";
import { errorText } from "../../api";
import { InfoTip } from "../../components/InfoTip";
import { fetchWay, type DeviceDetail, type WayStop } from "./api";
import { ConnectForm } from "./CableForms";

/**
 * Oben am Gerät ohne Rack, das laut Werkbank noch nicht am Netz hängt: Der Uplink fehlt, oder die
 * Leitung endet am Patchfeld und vorn steckt noch nichts.
 */
export function UplinkTodo({
  detail,
  onPlace,
  onChanged,
  onError,
}: {
  detail: DeviceDetail;
  /** Öffnet „Platz ändern“, dort steht der Uplink */
  onPlace: () => void;
  onChanged: (text: string) => void;
  onError: (text: string) => void;
}) {
  const { device } = detail;
  const [end, setEnd] = useState<WayStop | null>(null);
  const [busy, setBusy] = useState(false);
  if (device.uplink === "") {
    return null;
  }
  const atPanel = device.uplink === "patchfeld";
  const lined = detail.ports.flatMap((group) => group.ports).filter((port) => port.lined);
  /** Das erste Patchfeld, an dem vorn noch nichts steckt */
  const patch = async () => {
    setBusy(true);
    try {
      for (const port of lined) {
        const way = await fetchWay(port.id);
        const open = way.stops.find((stop) => way.open_ends.includes(stop.port_id));
        if (open) {
          setEnd(open);
          return;
        }
      }
      // Inzwischen steckt dort etwas
      onChanged("Am Patchfeld steckt inzwischen ein Kabel.");
    } catch (problem) {
      onError(errorText(problem, "Der Weg konnte nicht geladen werden."));
    } finally {
      setBusy(false);
    }
  };
  const vlans = device.kind === "switch" && " Erst dann ist klar, wohin VLAN 1 führt.";
  return (
    <div className="hint-box hint-warn vlan-hint">
      <p>
        {atPanel ? (
          <>
            <strong>Uplink endet am Patchfeld.</strong> Die Leitung liegt an{" "}
            {lined.map((port) => port.connected).join(" und ")}, vorn steckt noch kein Kabel zum
            Switch.{vlans}
          </>
        ) : (
          <>
            <strong>Uplink fehlt.</strong> {device.name} steht im Netzplan ohne Verbindung. Sag der
            Werkbank, woran der Switch hängt.{vlans}
          </>
        )}{" "}
        <InfoTip term="racks.ohneRack" />
      </p>
      {device.can_edit && (
        <button
          type="button"
          className="button button-secondary"
          disabled={busy}
          onClick={atPanel ? () => void patch() : onPlace}
        >
          {atPanel ? "Patchkabel eintragen" : "Uplink eintragen"}
        </button>
      )}
      {end && (
        <ConnectForm
          port={end}
          single
          onCancel={() => setEnd(null)}
          onSaved={(text) => {
            setEnd(null);
            onChanged(text);
          }}
        />
      )}
    </div>
  );
}
