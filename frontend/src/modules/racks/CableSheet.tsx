import { useEffect, useState } from "react";
import { errorText } from "../../api";
import type { SheetPaging } from "../../components/DetailSheet";
import { EntrySheet } from "../../components/EntrySheet";
import { InfoTip } from "../../components/InfoTip";
import { Link } from "../../components/Link";
import { Loading } from "../../components/Loading";
import { PersonName } from "../../components/PersonName";
import { devicePath, fetchWay, type Cable, type Way, type WayStop } from "./api";
import { CableForm } from "./CableForms";
import { seatName } from "./cassettes";
import { fiberHint, fiberText } from "./fiber";
import { cableIcon } from "./kindIcons";
import { portTitle } from "./parts";
import { POE_WAY_OUT } from "./poe";
import { SupplyWays } from "./SupplyWays";
import { Stations } from "./WayStations";

const stopPath = (stop: WayStop) => devicePath(stop.device_id, stop.port_id);
const day = (at: string) => new Date(at).toLocaleDateString("de-DE");

/** Ein Patchkabel als Blatt neben der Liste: beide Enden und der ganze Weg. */
export function CableSheet({
  cable,
  room,
  round,
  paging,
  onChanged,
  onClose,
}: {
  cable: Cable;
  room: string;
  /** zählt hoch, wenn sich etwas geändert hat */
  round: number;
  paging: SheetPaging;
  onChanged: (message: string) => void;
  onClose: () => void;
}) {
  const [loaded, setLoaded] = useState<Way | null>(null);
  const [failure, setFailure] = useState<{ port: number; text: string } | null>(null);
  const [labelling, setLabelling] = useState(false);
  const { a, b } = cable;
  const port = a.port_id;
  useEffect(() => {
    let active = true;
    fetchWay(port).then(
      (way) => {
        if (active) {
          setLoaded(way);
          setFailure(null);
        }
      },
      (problem: unknown) =>
        active &&
        setFailure({ port, text: errorText(problem, "Der Weg konnte nicht geladen werden.") }),
    );
    return () => {
      active = false;
    };
  }, [port, round]);

  // Beim Blättern gilt das alte Ergebnis nicht mehr
  const way = loaded?.port_id === port ? loaded : null;
  const mixed = fiberHint(way?.stops.map(({ via }) => via?.fiber ?? "") ?? []);
  const failed = failure?.port === port ? failure.text : null;
  const routes = way?.supply?.routes ?? [];
  const ends = `${portTitle(a.device, a.port)} nach ${portTitle(b.device, b.port)}`;

  return (
    <>
      <EntrySheet
        id={cable.id}
        label={`Patchkabel ${cable.label || ends}`}
        onClose={onClose}
        paging={paging}
        foot={
          <>
            <Link to={devicePath(a.device_id, port)} className="button button-primary">
              Am Gerät öffnen
            </Link>
            {cable.can_rename && (
              <button
                type="button"
                className="button button-secondary"
                aria-haspopup="dialog"
                onClick={() => setLabelling(true)}
              >
                Kabel bearbeiten
              </button>
            )}
          </>
        }
        icon={cableIcon(cable.kind)}
        title={cable.label || "Ohne Bezeichnung"}
        sub={ends}
        facts={{
          facts: [
            {
              label: "Patchkabel",
              value: [cable.kind_text, fiberText(cable.fiber)].filter(Boolean).join(" "),
            },
            { label: "Raum", value: room },
            cable.cassette && {
              label: "Aus",
              value: (
                <Link
                  to={`${devicePath(cable.cassette.device_id)}?kassette=${cable.cassette.slot}`}
                >
                  {seatName(cable.cassette)}
                </Link>
              ),
            },
            {
              label: "Eingetragen",
              value: (
                <>
                  {cable.created_by && (
                    <PersonName name={cable.created_by} oid={cable.created_by_oid} />
                  )}
                  <span className="budget-muted">{day(cable.created_at)}</span>
                </>
              ),
            },
          ],
        }}
      >
        <section aria-labelledby="kabel-weg">
          <h3 id="kabel-weg">
            Ganzer Weg <InfoTip term="racks.weg" />
          </h3>
          {failed && <p role="alert">{failed}</p>}
          {!failed && !way && <Loading />}
          {way &&
            (routes.length > 0 ? (
              <SupplyWays routes={routes} current={port} stopPath={stopPath} />
            ) : (
              <Stations stops={way.stops} current={port} stopPath={stopPath} />
            ))}
          {way?.poe_hint && (
            <p className="hint-box hint-warn way-hint">
              {way.poe_hint} {POE_WAY_OUT}
            </p>
          )}
          {mixed && <p className="hint-box hint-warn way-hint">{mixed}</p>}
          {(way?.cut || way?.supply?.cut) && (
            <p className="small">Der Weg ist noch länger, gezeigt ist nur ein Teil.</p>
          )}
        </section>
        <p className="small">
          Trennen und umstecken geht am Gerät, dort siehst du alle Anschlüsse.
        </p>
      </EntrySheet>
      {labelling && (
        <CableForm
          cable={cable}
          kind={cable.kind}
          onCancel={() => setLabelling(false)}
          onSaved={() => {
            setLabelling(false);
            onChanged("Das Kabel ist gespeichert.");
          }}
        />
      )}
    </>
  );
}
