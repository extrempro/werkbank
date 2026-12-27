import { useEffect, useState } from "react";
import { InfoTip } from "../../components/InfoTip";
import { Link } from "../../components/Link";
import { devicePath, fetchPower, type DeviceDetail, type Power } from "./api";

const names = new Intl.ListFormat("de", { type: "conjunction" });

type Load = Power["loads"][number];

/** Hat ein Gerät laut den Kabeln nur diese eine USV? */
const onlyOne = (load: Pick<Load, "ups" | "other">) => load.ups.length === 1 && !load.other;

/** Woran ein Gerät hängt, aus Sicht der USV (`ups`) oder einer Leiste davor */
function LoadState({ load, ups }: { load: Load; ups: string | null }) {
  const others = load.ups.filter((name) => name !== ups);
  if (ups !== null && onlyOne(load)) {
    return (
      <span>
        <span className="pill pill-todo">nur an dieser USV</span>
      </span>
    );
  }
  const parts = [
    others.length > 0 && `${ups === null ? "" : "auch "}an ${names.format(others)}`,
    load.other && (load.ups.length > 0 ? "ein Weg endet ohne USV" : "ohne USV"),
  ].filter(Boolean);
  return <span className="dns-wrap">{parts.join(", ")}</span>;
}

/** Was an der USV oder Leiste hängt; was nur diese eine USV hat, steht oben */
function Loads({ loads, ups, name }: { loads: readonly Load[]; ups: string | null; name: string }) {
  const sorted =
    ups === null ? loads : [...loads].sort((a, b) => Number(onlyOne(b)) - Number(onlyOne(a)));
  return (
    <ul className="stack-list power-list" aria-label={`Geräte an ${name}`}>
      {sorted.map((load) => (
        <li key={load.id}>
          <span className="dns-wrap">
            <Link to={devicePath(load.id)}>{load.name}</Link>
          </span>
          <span className="small dns-wrap">
            {[
              load.kind_text,
              load.place,
              load.via.length > 0 && `über ${names.format(load.via)}`,
              load.free_inputs > 0 && freeText(load.free_inputs),
            ]
              .filter(Boolean)
              .join(", ")}
          </span>
          <LoadState load={load} ups={ups} />
        </li>
      ))}
    </ul>
  );
}

const freeText = (count: number) =>
  count === 1 ? "ein Stromeingang ohne Kabel" : `${count} Stromeingänge ohne Kabel`;

/** „An dieser USV hängen 5 Geräte, 2 davon nur an ihr.“ */
function loadsText(loads: readonly Load[], isUps: boolean): string {
  const what = isUps ? "dieser USV" : "dieser Leiste";
  if (loads.length === 0) {
    return `An ${what} hängt laut den eingetragenen Kabeln kein Gerät.`;
  }
  const count = loads.length === 1 ? "hängt 1 Gerät" : `hängen ${loads.length} Geräte`;
  const only = loads.filter(onlyOne).length;
  if (!isUps || only === 0) {
    return `An ${what} ${count}.`;
  }
  const part = loads.length === 1 ? "und zwar nur an ihr" : `${only} davon nur an ihr`;
  const dark = only === 1 ? "ist dieses Gerät" : `sind diese ${only} Geräte`;
  return `An ${what} ${count}, ${part}. Schaltest du die USV ab, ${dark} ohne Strom.`;
}

/** Woher das Gerät selbst seinen Strom hat */
function Fed({ power, name, isUps }: { power: Power; name: string; isUps: boolean }) {
  if (!power.fed) {
    // Woran eine USV hängt, steht meist in keinem Rack
    return isUps ? null : <p>Woher {name} Strom bekommt, ist noch nicht eingetragen.</p>;
  }
  const free = power.free_inputs > 0 && ` Dazu ${freeText(power.free_inputs)}.`;
  if (power.ups.length === 0) {
    return (
      <p>
        Der Strom kommt laut den eingetragenen Kabeln von keiner USV.
        {free}
      </p>
    );
  }
  return (
    <p>
      Strom von {names.format(power.ups)}
      {power.other ? ", ein Weg endet ohne USV" : ""}.{free}
    </p>
  );
}

/** Gerät › Stromversorgung: an welchen USVs es hängt und was an ihm hängt, aus den Kabeln. */
export function DevicePower({
  detail,
  round,
  onPorts,
}: {
  detail: DeviceDetail;
  round: number;
  /** öffnet „Anschlüsse ändern“ */
  onPorts: () => void;
}) {
  const { device } = detail;
  const has = detail.ports.some((group) => group.kind === "strom") && device.place !== null;
  const [power, setPower] = useState<Power | "fehler" | null>(null);
  useEffect(() => {
    if (!has) {
      return;
    }
    let active = true;
    fetchPower(device.id).then(
      (result) => active && setPower(result),
      () => active && setPower("fehler"),
    );
    return () => {
      active = false;
    };
  }, [has, device.id, round]);
  if (!has) {
    return null;
  }
  const isUps = device.kind === "usv";
  const consumer = !isUps && device.kind !== "leiste";
  return (
    <section className="panel rack-section" aria-labelledby="geraet-strom">
      <div className="rack-head">
        <h2 id="geraet-strom">
          Stromversorgung <InfoTip term="racks.stromweg" />
        </h2>
      </div>
      {power === null && <p role="status">Wird geladen …</p>}
      {power === "fehler" && <p role="alert">Die Stromversorgung konnte nicht geladen werden.</p>}
      {power !== null && power !== "fehler" && (
        <>
          <Fed power={power} name={device.name} isUps={isUps} />
          {consumer && onlyOne(power) && (
            <p className="hint-box hint-warn">
              {device.name} hängt nur an einer USV. Ist {power.ups[0]} aus, etwa beim Tausch der
              Batterie, hat das Gerät keinen Strom.
            </p>
          )}
          {(!consumer || power.loads.length > 0) && (
            <>
              <p>{consumer ? "Daran hängen weitere Geräte:" : loadsText(power.loads, isUps)}</p>
              {power.loads.length > 0 && (
                <Loads loads={power.loads} ups={isUps ? device.name : null} name={device.name} />
              )}
            </>
          )}
          {power.unclear && (
            <div className="hint-box hint-warn way-open">
              <span>
                Bei mindestens einem Stromkabel fehlt, was Eingang und was Ausgang ist. Bis dahin
                fehlen hier Geräte.
              </span>
              {device.can_edit && (
                <button type="button" className="button button-secondary" onClick={onPorts}>
                  Eingang eintragen
                </button>
              )}
            </div>
          )}
          <p className="small power-note">
            Gezeigt ist nur, was als Kabel eingetragen ist. Fehlt ein Kabel, fehlt hier auch das
            Gerät.
          </p>
        </>
      )}
    </section>
  );
}
