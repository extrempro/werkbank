import { useEffect, useState } from "react";
import { errorText, formatDateTime } from "../../api";
import { InfoTip } from "../../components/InfoTip";
import { Link } from "../../components/Link";
import { Loading } from "../../components/Loading";
import { PersonName } from "../../components/PersonName";
import { Facts } from "../inventory/AccessPointPanel";
import {
  fetchRadiusVlans,
  fetchWlan,
  type ListedPoint,
  type RadiusChoices,
  type Ssid,
  type VlanCheck,
  type VlanNeed,
  type Wlan,
} from "./accessPoints";
import { devicePath } from "./api";
import { RadiusVlansForm } from "./RadiusVlansForm";

/** Üblich für einen Access Point; darunter ist meist das Kabel schuld */
const USUAL_SPEED = 1000;
const texts = (vlans: readonly { text: string }[]) => vlans.map((vlan) => vlan.text).join(", ");

function network(ssid: Ssid): string {
  if (!ssid.bridge) {
    return "Tunnel zur FortiGate, braucht hier kein VLAN";
  }
  if (ssid.vlans.length === 0) {
    return "Bridge, ohne eigenes VLAN (untagged)";
  }
  return ssid.pool
    ? `Bridge, verteilt auf die VLANs ${texts(ssid.vlans)}`
    : `Bridge, VLAN ${texts(ssid.vlans)}`;
}

function radiusText(vlans: readonly { text: string }[] | null): string {
  if (!vlans) {
    return "Welche das sein können, weiß die Werkbank noch nicht.";
  }
  return vlans.length > 0 ? `Hinterlegt: ${texts(vlans)}.` : "Hinterlegt: keine weiteren.";
}

function SsidItem({ ssid, onRadius }: { ssid: Ssid; onRadius: (() => void) | null }) {
  const { radius } = ssid;
  return (
    <li>
      <strong>{ssid.ssid}</strong>
      <span className="small">
        {[ssid.bands.join(" und "), network(ssid)].filter(Boolean).join(" · ")}
      </span>
      {ssid.name && <span className="small">In der FortiGate: {ssid.name}</span>}
      {ssid.schedule && (
        <span className="small">
          Sendet nur nach Zeitplan „{ssid.schedule}“.
          {ssid.bridge && " Das VLAN muss trotzdem anliegen."}
        </span>
      )}
      {radius && (
        <>
          <span className="small">
            Bei der Anmeldung kann RADIUS ein anderes VLAN vergeben. {radiusText(radius.vlans)}{" "}
            <InfoTip term="racks.ap-radius" />
          </span>
          {radius.vlans && radius.by && (
            <span className="small">
              <PersonName oid={radius.by_oid} name={radius.by} />, {formatDateTime(radius.at)}
            </span>
          )}
          {onRadius && (
            <button
              type="button"
              className="button button-secondary button-dense"
              aria-haspopup="dialog"
              aria-label={`RADIUS-VLANs ${radius.vlans ? "ändern" : "hinterlegen"} für ${ssid.ssid}`}
              onClick={onRadius}
            >
              {radius.vlans ? "RADIUS-VLANs ändern" : "RADIUS-VLANs hinterlegen"}
            </button>
          )}
        </>
      )}
    </li>
  );
}

const nameOf = (need: VlanNeed) => need.text || "untagged";

/** Was fehlt und was das heißt; danach steht jedes VLAN einzeln */
function Summary({ check }: { check: VlanCheck }) {
  const gone = check.needs.filter((need) => need.present === "fehlt" && need.vlan > 0);
  const plain = check.needs.filter((need) => need.present === "nur_untagged");
  const count = check.needs.length;
  if (check.state !== "fehlt") {
    const fixed = check.state === "teilweise" ? "festen" : "nötigen";
    return (
      <p>
        {count === 1
          ? `Das ${fixed.slice(0, -1)} VLAN liegt an.`
          : `Alle ${count} ${fixed} VLANs liegen an.`}
      </p>
    );
  }
  return (
    <>
      {gone.length > 0 && (
        <p>
          <strong>
            VLAN {gone.map(nameOf).join(", ")} {gone.length > 1 ? "fehlen" : "fehlt"}.
          </strong>{" "}
          Wer darauf angewiesen ist, bekommt keine Verbindung ins Netz.
        </p>
      )}
      {check.needs.some((need) => need.vlan === 0 && need.present === "fehlt") && (
        <p>
          <strong>Untagged liegt kein VLAN an.</strong> Der Access Point erwartet dort eins.
        </p>
      )}
      {plain.length > 0 && (
        <p>
          <strong>
            VLAN {plain.map(nameOf).join(", ")} {plain.length > 1 ? "liegen" : "liegt"} nur untagged
            an.
          </strong>{" "}
          Der Access Point braucht es tagged.
        </p>
      )}
    </>
  );
}

const PRESENT = {
  liegt_an: ["pill pill-ok", "liegt an"],
  fehlt: ["pill pill-bad", "fehlt"],
  nur_untagged: ["pill pill-bad", "nur untagged"],
} as const;

function Need({ need }: { need: VlanNeed }) {
  const [look, word] = need.present ? PRESENT[need.present] : ["", ""];
  return (
    <li className="ap-need">
      <span>
        <strong>{nameOf(need)}</strong>
        <span className="ap-sub">
          {need.why.join(", ")} · {need.vlan === 0 ? "untagged" : "tagged"}
        </span>
      </span>
      {word && <span className={look}>{word}</span>}
    </li>
  );
}

function PortVlans({ check, portId }: { check: VlanCheck; portId: number | undefined }) {
  if (check.state === "nicht_pruefbar") {
    return (
      <>
        <p>
          <span className="pill pill-neutral">nicht prüfbar</span>
        </p>
        <p>{check.reason}</p>
        {check.needs.length > 0 && (
          <p className="small">Nötig wären: {check.needs.map(nameOf).join(", ")}.</p>
        )}
      </>
    );
  }
  const rest = check.more_count - check.more.length;
  return (
    <>
      <Summary check={check} />
      {check.unclear.length > 0 && (
        <>
          <p>
            <span className="pill pill-neutral">teilweise nicht prüfbar</span>
          </p>
          <p className="small">
            Für {check.unclear.length > 1 ? "die SSIDs" : "die SSID"} {check.unclear.join(", ")} ist
            nicht hinterlegt, welche VLANs RADIUS vergibt.
          </p>
        </>
      )}
      <ul className="ap-wlan">
        {check.needs.map((need) => (
          <Need key={need.vlan} need={need} />
        ))}
      </ul>
      {check.more.length > 0 && (
        <p className="small">
          Liegt zusätzlich an: {check.more.join(", ")}
          {rest > 0 && ` und ${rest} weitere`}.{" "}
          {check.unclear.length > 0
            ? "Vielleicht vergibt RADIUS sie."
            : "Keine SSID hier braucht sie, das muss kein Fehler sein."}
        </p>
      )}
      <p className="small">
        Gelesen an {check.port}, {formatDateTime(check.read_at)}. Geprüft wird nur dieser Anschluss,
        nicht der Weg dahinter.
      </p>
      {check.state === "fehlt" && check.device_id !== null && (
        <div className="actions">
          <Link to={devicePath(check.device_id, portId)} className="button button-secondary">
            VLANs am Switch ansehen
          </Link>
        </div>
      )}
    </>
  );
}

/** Ob der Access Point dort steckt, wo es eingetragen ist */
function neighbourHint({ run, check }: Wlan, point: ListedPoint): string {
  if (run.neighbour_state === "passt") {
    return "passt zum eingetragenen Weg";
  }
  if (run.neighbour_state === "weicht_ab") {
    return `weicht ab, eingetragen ist ${check?.port ?? "ein anderer Anschluss"}`;
  }
  if (point.floor_id === null) {
    return "hilft beim Einzeichnen";
  }
  return point.uplink ? "" : "im Weg noch nicht eingetragen";
}

function Run({ wlan, point }: { wlan: Wlan; point: ListedPoint }) {
  const { run, online } = wlan;
  const slow = run.speed !== null && run.speed < USUAL_SPEED;
  const hint = neighbourHint(wlan, point);
  return (
    <Facts
      rows={[
        ["Angemeldet seit", online && run.joined ? formatDateTime(run.joined) : ""],
        ["Letzter Neustart", run.restarted ? formatDateTime(run.restarted) : ""],
        ["Letzte Unterbrechung", run.failure],
        [
          "Leitung",
          online && run.speed ? (
            <>
              {run.speed} Mbit/s
              {slow && <span className="ap-sub">üblich sind {USUAL_SPEED} Mbit/s</span>}
            </>
          ) : null,
        ],
        [
          "Meldet sich an",
          online && run.neighbour ? (
            <>
              {run.neighbour}
              {hint && <span className="ap-sub">{hint}</span>}
            </>
          ) : null,
        ],
        [
          "Funk",
          online && run.radios.length > 0
            ? run.radios.map((radio) => (
                <span className="ap-line" key={`${radio.band}-${radio.channel}`}>
                  {radio.band}: Kanal {radio.channel}, zu {radio.load} % belegt
                </span>
              ))
            : null,
        ],
      ]}
    />
  );
}

/** Was der Access Point ausstrahlt, ob dafür am Switch die VLANs anliegen, und sein Betrieb. */
export function AccessPointWlan({
  point,
  round,
  onSaved,
  onFailed,
}: {
  point: ListedPoint;
  round: number;
  onSaved: (message: string) => void;
  onFailed: (message: string) => void;
}) {
  // undefined: wird geladen; null: Die FortiGate hat noch nichts gemeldet
  const [wlan, setWlan] = useState<Wlan | null | undefined>(undefined);
  const [failed, setFailed] = useState("");
  const [asking, setAsking] = useState<{ id: number; data: RadiusChoices; stored: boolean } | null>(
    null,
  );
  useEffect(() => {
    let active = true;
    fetchWlan(point.id).then(
      (found) => {
        if (active) {
          setWlan(found);
          setFailed("");
        }
      },
      (problem: unknown) =>
        active && setFailed(errorText(problem, "Die SSIDs konnten nicht geladen werden.")),
    );
    return () => {
      active = false;
    };
  }, [point.id, round]);

  if (failed) {
    return <p role="alert">{failed}</p>;
  }
  if (wlan === undefined) {
    return <Loading text="SSIDs werden geladen …" />;
  }
  if (wlan === null) {
    return <p className="small">Zu den SSIDs hat die FortiGate bisher nichts gemeldet.</p>;
  }
  const ask = (ssid: Ssid) =>
    void fetchRadiusVlans(ssid.id).then(
      (data) => setAsking({ id: ssid.id, data, stored: (ssid.radius?.vlans ?? null) !== null }),
      (problem: unknown) =>
        onFailed(errorText(problem, "Das Fenster konnte nicht geöffnet werden.")),
    );
  return (
    <>
      <section aria-labelledby="ap-blatt-ssids">
        <h3 id="ap-blatt-ssids">
          WLANs (SSIDs) <InfoTip term="racks.ap-ssid" />
        </h3>
        {wlan.ssids === null && <p>Die SSIDs ließen sich nicht aus der FortiGate lesen.</p>}
        {wlan.ssids?.length === 0 && <p>Diesem Access Point ist keine SSID zugewiesen.</p>}
        {wlan.ssids && wlan.ssids.length > 0 && (
          <>
            <p className="small">
              {wlan.online ? "Laut FortiGate strahlt er aus:" : "Vorgesehen, er ist nicht online:"}
            </p>
            <ul className="ap-wlan">
              {wlan.ssids.map((ssid) => (
                <SsidItem
                  key={ssid.id}
                  ssid={ssid}
                  onRadius={wlan.can_edit ? () => ask(ssid) : null}
                />
              ))}
            </ul>
          </>
        )}
      </section>
      {wlan.check && wlan.check.state !== "" && (
        <section aria-labelledby="ap-blatt-vlans">
          <h3 id="ap-blatt-vlans">
            VLANs am Anschluss <InfoTip term="racks.ap-vlans" />
          </h3>
          <PortVlans check={wlan.check} portId={point.uplink?.id} />
        </section>
      )}
      <section aria-labelledby="ap-blatt-betrieb">
        <h3 id="ap-blatt-betrieb">Betrieb</h3>
        <Run wlan={wlan} point={point} />
      </section>
      {asking && (
        <RadiusVlansForm
          ssidId={asking.id}
          data={asking.data}
          stored={asking.stored}
          onSaved={(text) => {
            setAsking(null);
            onSaved(text);
          }}
          onCancel={() => setAsking(null)}
        />
      )}
    </>
  );
}
