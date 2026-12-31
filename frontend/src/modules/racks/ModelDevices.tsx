import { useEffect, useState } from "react";
import { errorText } from "../../api";
import { Loading } from "../../components/Loading";
import { useDirty } from "../../components/useDirty";
import { adaptDevices, fetchModelDevices, type ModelDevice, type ModelDevices } from "./api";
import { EditDialog, useSave } from "./DeviceForms";

const devices = (count: number) => (count === 1 ? "1 Gerät" : `${count} Geräte`);
const cutsOf = ({ change }: ModelDevice) => [
  ...change.cuts.map((text) => `Kabel ${text}`),
  ...change.access_points.map((name) => `Access Point ${name}`),
];
/** Verlöre das Gerät dabei etwas, ist es nicht vorgewählt */
const isSafe = (row: ModelDevice) => !row.change.problem && row.change.gone.length === 0;

/**
 * Nach dem Ändern eines Modells: Welche Geräte bekommen dessen neue Anschlüsse? Zur Wahl stehen
 * nur solche, die vorher genau dem Modell entsprachen.
 */
export function ModelDevicesDialog({
  model,
  device = null,
  notice,
  onDone,
  onClose,
}: {
  model: number;
  /** Nur dieses Gerät, von seiner Seite aus */
  device?: number | null;
  /** Rückmeldung zum eben gespeicherten Modell */
  notice?: string;
  onDone: (text: string) => void;
  onClose: () => void;
}) {
  const [data, setData] = useState<ModelDevices | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [touched, setTouched] = useState<ReadonlyMap<number, boolean>>(new Map());
  const [round, setRound] = useState(0);
  const state = useSave(() => undefined);
  const dirty = useDirty([touched.size]);
  useEffect(() => {
    let active = true;
    fetchModelDevices(model, device).then(
      (result) => active && setData(result),
      (problem: unknown) =>
        active && setFailed(errorText(problem, "Die Geräte konnten nicht geladen werden.")),
    );
    return () => {
      active = false;
    };
  }, [model, device, round]);

  const single = device !== null;
  const isOn = (row: ModelDevice) =>
    !row.change.problem && (touched.get(row.id) ?? (single || isSafe(row)));
  const chosen = data?.devices.filter(isOn) ?? [];
  const title = single
    ? "Anschlüsse anpassen"
    : data
      ? `${devices(data.total)} ${data.total === 1 ? "hat" : "haben"} noch die alten Anschlüsse`
      : "Geräte anpassen";
  const submit = () =>
    state.save(
      [],
      () =>
        adaptDevices(
          model,
          chosen.map((row) => ({ id: row.id, preview: row.change.token })),
        ).catch((problem: unknown) => {
          // Die Liste ist überholt: gleich die neue zeigen, der Grund steht unten
          setRound((current) => current + 1);
          throw problem;
        }),
      () =>
        onDone(
          single
            ? "Die Anschlüsse sind angepasst."
            : `${devices(chosen.length)} ${chosen.length === 1 ? "ist" : "sind"} angepasst.`,
        ),
    );
  return (
    <EditDialog
      title={title}
      dirty={dirty}
      state={state}
      closeLabel={single ? undefined : "Später"}
      action={chosen.length > 0 ? `${devices(chosen.length)} anpassen` : null}
      onSubmit={submit}
      onCancel={onClose}
    >
      {notice && (
        <p role="status" className="hint-box hint-ok field-wide">
          {notice}
        </p>
      )}
      {failed && (
        <p role="alert" className="hint-box hint-bad field-wide">
          {failed}
        </p>
      )}
      {!data && !failed && <Loading />}
      {data && data.devices.length === 0 && (
        <p className="field-wide">Hier ist nichts mehr anzupassen.</p>
      )}
      {data && data.devices.length > 0 && (
        <>
          <p className="small field-wide">
            Die Geräte bekommen die Anschlüsse von „{data.model}“. Kabel, Beschriftungen und VLANs
            bleiben, solange es den Anschluss weiter gibt.
          </p>
          <ul className="field-wide model-devices">
            {data.devices.map((row) => {
              const cuts = cutsOf(row);
              const { change } = row;
              return (
                <li key={row.id}>
                  <label className="check-label">
                    {!single && (
                      <input
                        type="checkbox"
                        className="check"
                        checked={isOn(row)}
                        disabled={change.problem !== ""}
                        onChange={() => setTouched(new Map(touched).set(row.id, !isOn(row)))}
                      />
                    )}
                    <span className="dns-wrap">
                      <strong>{row.name}</strong> <span className="small">{row.place}</span>
                      <span className="small model-device-ports">
                        {change.ports_before || "Keine Anschlüsse"}, danach{" "}
                        {change.ports_after || "keine"}
                      </span>
                    </span>
                  </label>
                  {change.problem && <p className="hint-box hint-warn">{change.problem}</p>}
                  {!change.problem && change.gone.length > 0 && (
                    <div className="hint-box hint-warn">
                      <p>
                        {change.gone.length === 1
                          ? "Ein Anschluss fällt weg"
                          : `${change.gone.length} Anschlüsse fallen weg`}
                        , samt Beschriftung und VLANs.
                        {cuts.length > 0 && " Getrennt wird:"}
                      </p>
                      {cuts.length > 0 && (
                        <ul>
                          {cuts.map((text) => (
                            <li key={text}>{text}</li>
                          ))}
                        </ul>
                      )}
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
          {data.total > data.devices.length && (
            <p className="small field-wide">
              Hier stehen die ersten {data.devices.length}. Die übrigen findest du danach an den
              Geräten.
            </p>
          )}
          {data.foreign > 0 && (
            <p className="small field-wide">
              {data.foreign === 1
                ? "Ein weiteres Gerät pflegt jemand anderes."
                : `${data.foreign} weitere Geräte pflegt jemand anderes.`}{" "}
              Dort steht ein Hinweis.
            </p>
          )}
        </>
      )}
    </EditDialog>
  );
}
