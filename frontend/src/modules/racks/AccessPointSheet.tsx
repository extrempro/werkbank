import { useEffect, useState } from "react";
import { ApiError, errorText } from "../../api";
import type { SheetPaging } from "../../components/DetailSheet";
import { EntrySheet } from "../../components/EntrySheet";
import { InfoTip } from "../../components/InfoTip";
import { Link } from "../../components/Link";
import { AccessPointForm, SwapForm } from "../inventory/AccessPointForms";
import { DeviceFacts, WayToSwitch } from "../inventory/AccessPointPanel";
import { fetchFloor, type Floor } from "../inventory/api";
import { PlanCutout } from "../inventory/PlanCutout";
import { HistoryList } from "../network/HistoryList";
import { AccessPointWlan } from "./AccessPointWlan";
import {
  fetchAccessPoint,
  fetchAccessPoints,
  missingText,
  planPath,
  roomText,
  type AccessPointDetail,
  type AccessPoints,
  type ListedPoint,
} from "./accessPoints";
import { fetchOpenFloor } from "./api";

interface Loaded {
  detail: AccessPointDetail;
  floor: Floor;
}
type Mask = Loaded & { data: AccessPoints; kind: "bearbeiten" | "anschluss" | "tauschen" };

/** Platz und Etage; die Etage mit allen Raumnamen nur, wer den Bestand lesen darf */
async function load(id: number): Promise<Loaded> {
  const detail = await fetchAccessPoint(id);
  // Die Notiz gibt es nur mit dem Recht „IT-Bestand“
  const floor = await (detail.note === null ? fetchOpenFloor : fetchFloor)(detail.floor_id);
  return { detail, floor };
}

/** Ein Access Point als Blatt neben der Liste: Ort, Gerät, Weg zum Switch und Verlauf. */
export function AccessPointSheet({
  point,
  round,
  paging,
  onPlace,
  onChanged,
  onFailed,
  onClose,
}: {
  point: ListedPoint;
  /** zählt hoch, wenn sich etwas geändert hat */
  round: number;
  paging: SheetPaging;
  /** „Platz wählen“ für ein Gerät, das noch keinen hat */
  onPlace: () => void;
  onChanged: (message: string) => void;
  onFailed: (message: string) => void;
  onClose: () => void;
}) {
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [failure, setFailure] = useState<{ id: number; text: string } | null>(null);
  const [mask, setMask] = useState<Mask | null>(null);

  const placed = point.floor_id !== null;
  useEffect(() => {
    if (!placed) {
      return;
    }
    let active = true;
    load(point.id).then(
      (found) => {
        if (active) {
          setLoaded(found);
          setFailure(null);
        }
      },
      (problem: unknown) =>
        active &&
        setFailure({
          id: point.id,
          text:
            problem instanceof ApiError && problem.status === 404
              ? "Diesen Access Point gibt es nicht mehr."
              : errorText(problem, "Der Access Point konnte nicht geladen werden."),
        }),
    );
    return () => {
      active = false;
    };
  }, [point.id, placed, round]);

  // Beim Blättern gilt das alte Ergebnis nicht mehr
  const shown = loaded?.detail.id === point.id ? loaded : null;
  const detail = shown?.detail ?? null;
  const canEdit = detail?.can_edit ?? false;
  const open = (kind: Mask["kind"]) => {
    if (shown) {
      fetchAccessPoints().then(
        (data) => setMask({ ...shown, data, kind }),
        (problem: unknown) =>
          onFailed(errorText(problem, "Das Fenster konnte nicht geöffnet werden.")),
      );
    }
  };
  const missing = missingText(point);
  const saved = (text: string) => {
    setMask(null);
    onChanged(text);
  };

  const foot = placed ? (
    <>
      <Link to={planPath(point)} className="button button-primary">
        Im Grundriss zeigen
      </Link>
      {canEdit && (
        <>
          <button
            type="button"
            className="button button-secondary"
            aria-haspopup="dialog"
            onClick={() => open("bearbeiten")}
          >
            Bearbeiten
          </button>
          <button
            type="button"
            className="button button-secondary"
            aria-haspopup="dialog"
            onClick={() => open("tauschen")}
          >
            {point.device ? "Gerät tauschen" : "Gerät einsetzen"}
          </button>
        </>
      )}
    </>
  ) : (
    point.can_place && (
      <button
        type="button"
        className="button button-primary"
        aria-haspopup="dialog"
        onClick={onPlace}
      >
        Platz wählen
      </button>
    )
  );

  return (
    <>
      <EntrySheet
        id={point.id}
        label={`Access Point ${point.name}`}
        onClose={onClose}
        paging={paging}
        foot={foot}
        icon="wlan"
        title={point.name}
        sub="Access Point"
        facts={{
          sites: point.sites,
          at: placed
            ? [point.section, point.floor, roomText(point)].filter(Boolean).join(", ")
            : "noch nicht eingezeichnet",
          area: point.area ?? undefined,
          changed: detail ?? undefined,
          note: detail?.note,
        }}
        hints={missing ? [{ key: "vlan", text: `${missing} am Switch-Anschluss.` }] : []}
      >
        {failure?.id === point.id && <p role="alert">{failure.text}</p>}

        <section aria-labelledby="ap-blatt-ort">
          <h3 id="ap-blatt-ort">Auf dem Grundriss</h3>
          {!placed && (
            <p>
              Noch nicht eingezeichnet.
              {!point.can_place && " Das kann, wer einen Bereich pflegt."}
            </p>
          )}
          {shown && <PlanCutout floor={shown.floor} point={shown.detail} to={planPath(point)} />}
        </section>

        <section aria-labelledby="ap-blatt-geraet">
          <h3 id="ap-blatt-geraet">
            Gerät <InfoTip term="racks.ap-geraet" />
          </h3>
          <DeviceFacts
            device={point.device}
            place={point.name}
            hardware={detail?.hardware ?? null}
          />
        </section>

        {placed && (
          <section aria-labelledby="ap-blatt-weg">
            <h3 id="ap-blatt-weg">
              Weg zum Switch <InfoTip term="racks.weg" />
            </h3>
            {point.port ? (
              <WayToSwitch key={point.port.id} portId={point.port.id} round={round} />
            ) : (
              <p className="small">Noch kein Anschluss am Patchfeld eingetragen.</p>
            )}
            {!point.port && canEdit && (
              <div className="actions">
                <button
                  type="button"
                  className="button button-secondary"
                  aria-haspopup="dialog"
                  onClick={() => open("anschluss")}
                >
                  Anschluss wählen
                </button>
              </div>
            )}
          </section>
        )}
        {/* Den Namen der Firewall gibt es nur mit dem Recht „FortiGate“ */}
        {point.device?.firewall && (
          <AccessPointWlan
            key={point.id}
            point={point}
            round={round}
            onSaved={onChanged}
            onFailed={onFailed}
          />
        )}
        {detail && !canEdit && (
          <p className="small">
            Nur zum Lesen
            {detail.area ? `: Ändern darf ihn, wer den Bereich ${detail.area.name} pflegt.` : "."}
          </p>
        )}
        {detail && (
          <HistoryList
            key={`${detail.id}-${detail.updated_at}-${detail.history.length}`}
            id="ap-verlauf"
            load={() => Promise.resolve(detail.history)}
          />
        )}
      </EntrySheet>
      {mask?.kind === "tauschen" && (
        <SwapForm
          place={mask.detail}
          data={mask.data}
          onSaved={saved}
          onCancel={() => setMask(null)}
        />
      )}
      {mask && mask.kind !== "tauschen" && (
        <AccessPointForm
          floor={mask.floor}
          data={mask.data}
          place={mask.detail}
          stock={mask.detail.note !== null}
          toPort={mask.kind === "anschluss"}
          onSaved={({ name }) => saved(`${name} ist gespeichert.`)}
          onCancel={() => setMask(null)}
        />
      )}
    </>
  );
}
