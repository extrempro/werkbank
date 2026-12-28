import { useEffect, useState } from "react";
import { errorText } from "../../api";
import { ChoiceCards, Field, problemFor, type Problem } from "../../components/Field";
import { InfoTip } from "../../components/InfoTip";
import { Link } from "../../components/Link";
import { SearchField } from "../../components/SearchField";
import { useDirty } from "../../components/useDirty";
import { NETZ_VLANS_PATH } from "../../navigation";
import { vlanPath, vlanText } from "../network/vlansApi";
import { fetchPortVlans, savePortVlans, type Port, type PortVlan } from "./api";
import { EditDialog, useSave } from "./DeviceForms";
import {
  carries,
  hasVlans,
  portCount,
  portSpan,
  sameVlans,
  vlanPorts,
  vlanUses,
} from "./portVlans";
import type { DeviceDetail } from "./api";

/** Ab so vielen VLANs hilft eine Suche über den Kästchen */
const SEARCH_FROM = 12;

function VlanLinks({ ids, vlans }: { ids: readonly number[]; vlans: readonly PortVlan[] }) {
  const found = vlans.filter((vlan) => ids.includes(vlan.id));
  if (found.length === 0) {
    return <span className="budget-muted">–</span>;
  }
  return (
    <ul className="vlan-list">
      {found.map((vlan) => (
        <li key={vlan.id}>
          <Link to={vlanPath(vlan.id)} className="dns-wrap">
            {vlanText(vlan)}
          </Link>
        </li>
      ))}
    </ul>
  );
}

/** Auswahl „VLAN hervorheben“ über den Anschlüssen; darunter, wo es ankommt. */
export function VlanHighlight({
  detail,
  value,
  onChange,
}: {
  detail: DeviceDetail;
  value: number | null;
  onChange: (vlan: number | null) => void;
}) {
  const ports = vlanPorts(detail.ports).filter((port) => value !== null && carries(port, value));
  return (
    <div className="vlan-highlight">
      <Field label="VLAN hervorheben">
        {(control) => (
          <select
            {...control}
            value={value ?? ""}
            onChange={(event) => onChange(Number(event.target.value) || null)}
          >
            <option value="">keins</option>
            {detail.vlans.map((vlan) => (
              <option key={vlan.id} value={vlan.id}>
                {vlanText(vlan)}
              </option>
            ))}
          </select>
        )}
      </Field>
      <p className="small" role="status">
        {value !== null &&
          (ports.length > 0 ? `An Anschluss ${portSpan(ports)}` : "An keinem Anschluss")}
      </p>
    </div>
  );
}

/** VLANs an diesem Switch: gleich eingetragene Anschlüsse in einer Zeile. */
export function PortVlanTable({
  detail,
  onEdit,
}: {
  detail: DeviceDetail;
  onEdit: (ports: Port[]) => void;
}) {
  const uses = vlanUses(vlanPorts(detail.ports));
  const canEdit = detail.device.can_edit;
  const elsewhere = detail.vlans.filter((vlan) => vlan.elsewhere);
  if (uses.length === 0) {
    return null;
  }
  return (
    <section aria-labelledby="geraet-vlans">
      <h2 id="geraet-vlans">
        VLANs an diesem Switch <InfoTip term="racks.port-vlan" />
      </h2>
      {elsewhere.length > 0 && (
        <p className="hint-box hint-warn">
          {elsewhere.map(vlanText).join(", ")}: {elsewhere.length === 1 ? "gilt" : "gelten"} am
          Standort des Switches nicht. Trag dort die passenden VLANs ein.
        </p>
      )}
      <div className="table-wrap card-wrap table-adapt">
        <table className="table-cards vlan-ports">
          <caption className="visually-hidden">VLANs je Anschluss</caption>
          <thead>
            <tr>
              <th scope="col">Anschlüsse</th>
              <th scope="col">Untagged</th>
              <th scope="col">Tagged</th>
              {canEdit && <th scope="col">Aktionen</th>}
            </tr>
          </thead>
          <tbody>
            {uses.map(({ key, ports }) => {
              const [first] = ports;
              const span = portSpan(ports);
              return (
                first && (
                  <tr key={key}>
                    <th scope="row">{span}</th>
                    <td data-label="Untagged">
                      <VlanLinks
                        ids={first.vlan === null ? [] : [first.vlan]}
                        vlans={detail.vlans}
                      />
                    </td>
                    <td data-label="Tagged">
                      {first.vlan_all ? (
                        "alle"
                      ) : (
                        <VlanLinks ids={first.tagged} vlans={detail.vlans} />
                      )}
                    </td>
                    {canEdit && (
                      <td data-label="Aktionen">
                        <div className="row-actions">
                          <button
                            type="button"
                            className="button button-secondary button-dense"
                            aria-label={`Ändern, Anschluss ${span}`}
                            onClick={() => onEdit(ports)}
                          >
                            Ändern
                          </button>
                        </div>
                      </td>
                    )}
                  </tr>
                )
              );
            })}
          </tbody>
        </table>
      </div>
    </section>
  );
}

type Tagged = "keine" | "einzeln" | "alle";
const TAGGED: { value: Tagged; label: string; hint: string }[] = [
  { value: "keine", label: "keine", hint: "üblich für Computer, Drucker und Telefone" },
  { value: "einzeln", label: "diese VLANs", hint: "du wählst sie aus" },
  { value: "alle", label: "alle", hint: "für Verbindungen zwischen Switches" },
];

/** Dieselben VLANs an einem oder mehreren Anschlüssen eintragen. */
export function PortVlansForm({
  detail,
  ports,
  onSaved,
  onCancel,
}: {
  detail: DeviceDetail;
  ports: readonly Port[];
  onSaved: (text: string) => void;
  onCancel: () => void;
}) {
  // Sind sie verschieden, gilt der erste Eintrag als Vorschlag
  const first = ports.find(hasVlans) ?? ports[0];
  const [choices, setChoices] = useState<PortVlan[] | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [untagged, setUntagged] = useState(String(first?.vlan ?? ""));
  const [kind, setKind] = useState<Tagged>(
    first?.vlan_all ? "alle" : first && first.tagged.length > 0 ? "einzeln" : "keine",
  );
  const [picked, setPicked] = useState<readonly number[]>(first?.tagged ?? []);
  const [search, setSearch] = useState("");
  const span = portSpan(ports);
  const done =
    ports.length === 1
      ? `Die VLANs an Anschluss ${span} sind gespeichert.`
      : `Die VLANs an ${portCount(ports.length)}n sind gespeichert.`;
  const state = useSave(() => onSaved(done));
  const dirty = useDirty([untagged, kind, picked.join(",")]);
  const deviceId = detail.device.id;
  useEffect(() => {
    let active = true;
    fetchPortVlans(deviceId).then(
      (result) => active && setChoices(result),
      (problem: unknown) =>
        active && setFailed(errorText(problem, "Die VLANs konnten nicht geladen werden.")),
    );
    return () => {
      active = false;
    };
  }, [deviceId]);

  // Was hier nicht mehr gilt, bleibt wählbar, solange es eingetragen ist: So lässt es sich ablösen
  const vlans = [
    ...(choices ?? []),
    ...detail.vlans.filter(
      (vlan) =>
        choices !== null &&
        !choices.some((entry) => entry.id === vlan.id) &&
        (String(vlan.id) === untagged || picked.includes(vlan.id)),
    ),
  ];
  const others = vlans.filter((vlan) => String(vlan.id) !== untagged);
  const tagged = others.filter((vlan) => picked.includes(vlan.id)).map((vlan) => vlan.id);
  const needle = search.trim().toLocaleLowerCase("de");
  const shown = others.filter((vlan) =>
    `${vlan.number} ${vlan.name}`.toLocaleLowerCase("de").includes(needle),
  );
  const submit = () => {
    const problems: Problem[] =
      kind === "einzeln" && tagged.length === 0
        ? [
            {
              id: "vlan-tagged",
              label: "Tagged",
              text: "Wähl mindestens ein VLAN, das nicht schon untagged ist.",
            },
          ]
        : [];
    state.save(problems, () =>
      savePortVlans(deviceId, {
        port_ids: ports.map((port) => port.id),
        untagged: untagged ? Number(untagged) : null,
        tagged: kind === "einzeln" ? tagged : [],
        everything: kind === "alle",
      }),
    );
  };
  const nothing = choices !== null && vlans.length === 0;
  return (
    <EditDialog
      title={
        ports.length === 1 ? `VLANs an Anschluss ${span}` : `VLANs an ${ports.length} Anschlüssen`
      }
      narrow
      dirty={dirty}
      state={state}
      action={choices && !nothing ? "Speichern" : null}
      onSubmit={submit}
      onCancel={onCancel}
    >
      <p className="small field-wide">
        {detail.device.name}, Anschluss {span}
      </p>
      {failed && (
        <p role="alert" className="field-wide">
          {failed}
        </p>
      )}
      {!choices && !failed && (
        <p role="status" className="field-wide">
          VLANs werden geladen …
        </p>
      )}
      {nothing && (
        <p className="field-wide">
          Hier gibt es noch kein VLAN zur Auswahl. Leg es zuerst unter{" "}
          <Link to={NETZ_VLANS_PATH}>VLANs</Link> an.
        </p>
      )}
      {choices && !nothing && (
        <>
          {!sameVlans(ports) && (
            <p className="hint-box field-wide">
              Die gewählten Anschlüsse sind heute unterschiedlich eingetragen. Nach dem Speichern
              sind sie gleich.
            </p>
          )}
          <Field
            label="Untagged"
            wide
            hint="Das Netz, in dem ein Gerät ohne eigene VLAN-Einstellung landet. Höchstens eins."
          >
            {(control) => (
              <select
                {...control}
                value={untagged}
                onChange={(event) => setUntagged(event.target.value)}
              >
                <option value="">keins</option>
                {vlans.map((vlan) => (
                  <option key={vlan.id} value={vlan.id}>
                    {vlanText(vlan)}
                  </option>
                ))}
              </select>
            )}
          </Field>
          <ChoiceCards<Tagged>
            legend="Tagged"
            id="vlan-tagged"
            value={kind}
            options={TAGGED}
            onChange={setKind}
            hint="VLANs, die der Anschluss mit ihrer Nummer gekennzeichnet weitergibt."
            error={problemFor(state.problems, "vlan-tagged")}
          />
          {kind === "einzeln" && (
            <fieldset className="field-wide vlan-picks">
              <legend className="field-label">Diese VLANs ({tagged.length} gewählt)</legend>
              {others.length > SEARCH_FROM && (
                <SearchField
                  value={search}
                  onChange={setSearch}
                  placeholder="Nummer, Name …"
                  noPanel
                />
              )}
              <div className="vlan-picks-list">
                {shown.map((vlan) => (
                  <label key={vlan.id} className="check-label">
                    <input
                      type="checkbox"
                      className="check"
                      checked={picked.includes(vlan.id)}
                      onChange={(event) =>
                        setPicked(
                          event.target.checked
                            ? [...picked, vlan.id]
                            : picked.filter((id) => id !== vlan.id),
                        )
                      }
                    />
                    <span className="dns-wrap">{vlanText(vlan)}</span>
                  </label>
                ))}
                {shown.length === 0 && <p className="small">Kein VLAN gefunden.</p>}
              </div>
            </fieldset>
          )}
        </>
      )}
    </EditDialog>
  );
}
