import { useState } from "react";
import { ChoiceCards, problemFor } from "../../components/Field";
import { Link } from "../../components/Link";
import { SearchField } from "../../components/SearchField";
import { useDirty } from "../../components/useDirty";
import { NETZ_VLANS_PATH } from "../../navigation";
import { saveRadiusVlans, type RadiusChoices } from "./accessPoints";
import { EditDialog, useSave } from "./DeviceForms";

/** Ab so vielen VLANs hilft eine Suche über den Kästchen */
const SEARCH_FROM = 12;

type Kind = "einzeln" | "keine" | "offen";
const KINDS: { value: Kind; label: string; hint: string }[] = [
  { value: "einzeln", label: "diese VLANs", hint: "du wählst sie aus" },
  { value: "keine", label: "keine", hint: "es gilt immer das VLAN der SSID" },
  { value: "offen", label: "noch offen", hint: "der Abgleich bleibt teilweise nicht prüfbar" },
];

/** Von Hand hinterlegen, welche VLANs RADIUS an einer SSID vergibt; am Server ändert das nichts. */
export function RadiusVlansForm({
  ssidId,
  data,
  stored,
  onSaved,
  onCancel,
}: {
  ssidId: number;
  data: RadiusChoices;
  /** Es ist schon etwas hinterlegt */
  stored: boolean;
  onSaved: (text: string) => void;
  onCancel: () => void;
}) {
  const [kind, setKind] = useState<Kind>(stored && data.picked.length === 0 ? "keine" : "einzeln");
  const [picked, setPicked] = useState<readonly number[]>(data.picked);
  const [search, setSearch] = useState("");
  const state = useSave(() =>
    onSaved(
      kind === "offen"
        ? `Für ${data.ssid} ist wieder offen, welche VLANs RADIUS vergibt.`
        : `Die RADIUS-VLANs für ${data.ssid} sind gespeichert.`,
    ),
  );
  const dirty = useDirty([kind, picked.join(",")]);
  const needle = search.trim().toLocaleLowerCase("de");
  const shown = data.choices.filter((vlan) => vlan.text.toLocaleLowerCase("de").includes(needle));
  const submit = () =>
    state.save(
      kind === "einzeln" && picked.length === 0
        ? [{ id: "radius-vlans", label: "VLANs", text: "Wähl mindestens ein VLAN." }]
        : [],
      () => saveRadiusVlans(ssidId, kind === "offen" ? null : kind === "keine" ? [] : [...picked]),
    );
  return (
    <EditDialog
      title={`RADIUS-VLANs für ${data.ssid}`}
      narrow
      dirty={dirty}
      state={state}
      action="Speichern"
      onSubmit={submit}
      onCancel={onCancel}
    >
      <p className="field-wide">
        Gilt für alle Access Points an {data.firewall}. Die Werkbank prüft diese VLANs dann an jedem
        ihrer Anschlüsse mit. Am RADIUS-Server ändert sich nichts.
      </p>
      <ChoiceCards<Kind>
        legend="Welche VLANs vergibt RADIUS?"
        id="radius-vlans"
        value={kind}
        options={KINDS}
        onChange={setKind}
        error={problemFor(state.problems, "radius-vlans")}
      />
      {kind === "einzeln" && (
        <fieldset className="field-wide vlan-picks">
          <legend className="field-label">Diese VLANs ({picked.length} gewählt)</legend>
          {data.choices.length > SEARCH_FROM && (
            <SearchField value={search} onChange={setSearch} placeholder="Nummer, Name …" noPanel />
          )}
          <div className="vlan-picks-list">
            {shown.map((vlan) => (
              <label key={vlan.number} className="check-label">
                <input
                  type="checkbox"
                  className="check"
                  checked={picked.includes(vlan.number)}
                  onChange={(event) =>
                    setPicked(
                      event.target.checked
                        ? [...picked, vlan.number]
                        : picked.filter((number) => number !== vlan.number),
                    )
                  }
                />
                <span className="dns-wrap">
                  {vlan.text}
                  {vlan.hint && <span className="ap-sub">{vlan.hint}</span>}
                </span>
              </label>
            ))}
            {shown.length === 0 && <p className="small">Kein VLAN gefunden.</p>}
          </div>
          <p className="small">
            Fehlt eins? Leg es zuerst unter <Link to={NETZ_VLANS_PATH}>VLANs</Link> an.
          </p>
        </fieldset>
      )}
    </EditDialog>
  );
}
