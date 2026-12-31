import { useEffect, useState } from "react";
import { InfoTip } from "../../components/InfoTip";
import { Link } from "../../components/Link";
import { devicePath, fetchPower, type DeviceDetail, type Power } from "./api";
import { Loading } from "../../components/Loading";

const names = new Intl.ListFormat("de", { type: "conjunction" });

type Load = Power["loads"][number];

/** Ohne diese USV ist das Gerät aus; eine USV dahinter läuft erst einmal auf Batterie. */
const goesDark = (load: Load) => load.safety === "nur" && !load.is_ups;
/** Die Kabel sagen nicht sicher, ob es ohne diese USV weiterläuft */
const isOpen = (load: Load) => load.safety === "offen" || load.safety === "geteilt";
const rank = (load: Load) => (goesDark(load) ? 0 : isOpen(load) ? 1 : 2);

/** Woran ein Gerät hängt, aus Sicht der USV (`ups`) oder einer Leiste davor */
function LoadState({ load, ups }: { load: Load; ups: string | null }) {
  if (ups === null) {
    return (
      <span className="dns-wrap">
        {load.ups.length > 0 ? `an ${names.format(load.ups)}` : "keine USV eingetragen"}
      </span>
    );
  }
  const others = names.format(load.ups.filter((name) => name !== ups));
  if (load.safety === "nur") {
    return load.is_ups ? (
      <span>eigene Batterie, sonst nur an dieser USV</span>
    ) : (
      <span>
        <span className="pill pill-todo">nur an dieser USV</span>
      </span>
    );
  }
  return (
    <span className="dns-wrap">
      {load.safety === "sicher" && `auch an ${others}`}
      {load.safety === "geteilt" && `unklar: an dieser USV oder an ${others}`}
      {load.safety === "offen" && "unklar: ein weiterer Weg endet vor einer USV"}
    </span>
  );
}

/** Was an der USV oder Leiste hängt; was ohne sie aus wäre, steht oben */
function Loads({ loads, ups, name }: { loads: readonly Load[]; ups: string | null; name: string }) {
  const sorted = ups === null ? loads : [...loads].sort((a, b) => rank(a) - rank(b));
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

const devices = (count: number) => (count === 1 ? "1 Gerät" : `${count} Geräte`);

/** „An dieser USV hängen 5 Geräte. Ist sie aus, sind 2 davon ohne Strom.“ */
function loadsText(loads: readonly Load[], isUps: boolean, unclear: boolean): string {
  const what = isUps ? "dieser USV" : "dieser Leiste";
  if (loads.length === 0) {
    return unclear
      ? `Was an ${what} hängt, lässt sich noch nicht sagen.`
      : `An ${what} hängt laut den eingetragenen Kabeln kein Gerät.`;
  }
  const count = `An ${what} ${loads.length === 1 ? "hängt" : "hängen"} ${devices(loads.length)}.`;
  const dark = loads.filter(goesDark).length;
  const open = loads.filter(isOpen).length;
  if (!isUps) {
    return count;
  }
  return [
    count,
    dark > 0 && `Ist sie aus, ${dark === 1 ? "ist" : "sind"} ${dark} davon ohne Strom.`,
    open > 0 && `Bei ${open} ${dark > 0 ? "weiteren " : ""}ist das unklar.`,
  ]
    .filter(Boolean)
    .join(" ");
}

/** Hinweis am Verbraucher, wenn er den Ausfall einer USV vielleicht nicht übersteht */
function safetyText(power: Power, name: string): string {
  if (power.safety === "nur") {
    return `${name} hängt nur an einer USV. Ist ${power.ups[0]} aus, etwa beim Tausch der Batterie, hat das Gerät keinen Strom.`;
  }
  if (power.safety === "geteilt") {
    return `${name} steckt an einer Leiste mit mehreren Eingängen. Welche Dose an welchem Eingang hängt, weiß die Werkbank nicht. Ist eine der USVs aus, kann das Gerät ohne Strom sein.`;
  }
  return `Nicht jeder Weg von ${name} ist bis zu einer USV eingetragen. Ob das Gerät weiterläuft, wenn ${names.format(power.ups)} aus ist, lässt sich nicht sagen.`;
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
        {power.unclear.length > 0
          ? "Woher der Strom kommt, lässt sich noch nicht sagen."
          : "Der Weg führt laut den eingetragenen Kabeln zu keiner USV."}
        {free}
      </p>
    );
  }
  return (
    <p>
      Strom von {names.format(power.ups)}.{free}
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
  const has =
    detail.ports.some((group) => group.kind === "strom") &&
    (device.place ?? device.standing) !== null;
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
      {power === null && <Loading />}
      {power === "fehler" && <p role="alert">Die Stromversorgung konnte nicht geladen werden.</p>}
      {power !== null && power !== "fehler" && (
        <>
          <Fed power={power} name={device.name} isUps={isUps} />
          {consumer && power.safety !== "" && power.safety !== "sicher" && (
            <p className="hint-box hint-warn">{safetyText(power, device.name)}</p>
          )}
          {(!consumer || power.loads.length > 0) && (
            <>
              <p>
                {consumer
                  ? "Daran hängen weitere Geräte:"
                  : loadsText(power.loads, isUps, power.unclear.length > 0)}
              </p>
              {power.loads.length > 0 && (
                <Loads loads={power.loads} ups={isUps ? device.name : null} name={device.name} />
              )}
            </>
          )}
          {power.unclear.length > 0 && (
            <div className="hint-box hint-warn way-open">
              <span>
                Hier fehlt die Stromrichtung oder sie passt nicht:{" "}
                {power.unclear.map((entry, index) => (
                  <span key={entry.id}>
                    {index > 0 && ", "}
                    {entry.id === device.id ? (
                      entry.name
                    ) : (
                      <Link to={devicePath(entry.id)}>{entry.name}</Link>
                    )}
                  </span>
                ))}
                . Bis dahin kann in dieser Übersicht etwas fehlen.
              </span>
              {device.can_edit && power.unclear.some(({ id }) => id === device.id) && (
                <button type="button" className="button button-secondary" onClick={onPorts}>
                  Stromrichtung eintragen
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
