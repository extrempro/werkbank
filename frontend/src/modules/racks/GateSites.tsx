import { useEffect, useState } from "react";
import { errorText, formatDateTime } from "../../api";
import { FormDialog } from "../../components/FormDialog";
import { Icon } from "../../components/Icon";
import { Loading } from "../../components/Loading";
import { PersonName } from "../../components/PersonName";
import { SearchField } from "../../components/SearchField";
import type { Ref } from "../network/subnetsApi";
import { fetchGateSites, saveGateSites, type GateSites } from "./accessPoints";
import { useSave } from "./DeviceForms";

/** Ab so vielen Einträgen hilft eine Suche */
const SEARCH_FROM = 12;
const lower = (value: string) => value.toLocaleLowerCase("de");
const same = (left: readonly number[], right: readonly number[]) =>
  left.length === right.length && left.every((id) => right.includes(id));

/** Eine Firewall: zu die Standorte als Text, offen als Kästchen */
function Gate({
  gate,
  sites,
  picked,
  open,
  onToggle,
  onPick,
}: {
  gate: GateSites;
  sites: readonly Ref[];
  picked: readonly number[];
  open: boolean;
  onToggle: () => void;
  onPick: (ids: number[]) => void;
}) {
  const [search, setSearch] = useState("");
  const namesOf = (ids: readonly number[]) =>
    sites
      .filter((site) => ids.includes(site.id))
      .map((site) => site.name)
      .join(", ");
  const found = namesOf(gate.detected);
  const text = picked.length > 0 ? namesOf(picked) : found && `von selbst erkannt: ${found}`;
  const shown = sites.filter((site) => lower(site.name).includes(lower(search.trim())));
  return (
    <div className="ap-draw-group">
      <button type="button" className="ap-draw-toggle" aria-expanded={open} onClick={onToggle}>
        <span>
          {gate.name} <span className="small">{text || "noch kein Standort"}</span>
        </span>
        {gate.open > 0 && <span className="small">{gate.open} ohne Platz</span>}
        <Icon name={open ? "pfeil-unten" : "pfeil-rechts"} small />
      </button>
      {open && (
        <fieldset className="vlan-picks ap-gate-sites">
          <legend className="visually-hidden">Standorte von {gate.name}</legend>
          <p className="small">
            {found
              ? `Ohne Auswahl gilt, was die Werkbank erkennt: ${found}.`
              : "Von selbst ließ sich kein Standort erkennen."}
            {gate.at && (
              <>
                {" Zuletzt gewählt: "}
                <PersonName oid={gate.by_oid} name={gate.by} />, {formatDateTime(gate.at)}
              </>
            )}
          </p>
          {sites.length > SEARCH_FROM && (
            <SearchField
              noPanel
              label={`Standort für ${gate.name} suchen`}
              placeholder="Standort …"
              value={search}
              onChange={setSearch}
            />
          )}
          <div className="vlan-picks-list">
            {shown.map((site) => (
              <label key={site.id} className="check-label">
                <input
                  type="checkbox"
                  className="check"
                  checked={picked.includes(site.id)}
                  onChange={(event) =>
                    onPick(
                      event.target.checked
                        ? [...picked, site.id]
                        : picked.filter((id) => id !== site.id),
                    )
                  }
                />
                <span className="dns-wrap">{site.name}</span>
              </label>
            ))}
            {shown.length === 0 && <p className="small">Kein Standort gefunden.</p>}
          </div>
        </fieldset>
      )}
    </div>
  );
}

/** Fenster: an welchen Standorten die Access Points einer Firewall hängen. An der FortiGate ändert
 *  sich nichts, die Angabe hilft nur beim Einzeichnen. */
export function GateSitesDialog({
  onSaved,
  onClose,
}: {
  onSaved: (message: string) => void;
  onClose: () => void;
}) {
  const [data, setData] = useState<{ gates: GateSites[]; sites: Ref[] } | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [draft, setDraft] = useState<Record<number, number[]>>({});
  const [toggled, setToggled] = useState<Record<number, boolean>>({});
  const [search, setSearch] = useState("");
  const state = useSave(() => onSaved("Die Standorte der Firewalls sind gespeichert."));
  useEffect(() => {
    let active = true;
    fetchGateSites().then(
      (found) => active && setData(found),
      (problem: unknown) =>
        active && setFailed(errorText(problem, "Die Firewalls konnten nicht geladen werden.")),
    );
    return () => {
      active = false;
    };
  }, []);

  const gates = data?.gates ?? [];
  const pickedOf = (gate: GateSites) => draft[gate.id] ?? gate.chosen;
  const changed = gates.filter((gate) => !same(pickedOf(gate), gate.chosen));
  const without = (gate: GateSites) => gate.chosen.length + gate.detected.length === 0;
  // Offene zuerst: Ihretwegen öffnet man das Fenster meist
  const shown = gates
    .filter((gate) => lower(gate.name).includes(lower(search.trim())))
    .sort((a, b) => Number(without(b)) - Number(without(a)));
  const first = shown.find(without)?.id;

  return (
    <FormDialog
      title="Standorte der Firewalls"
      sub="Wähl je Firewall, an welchen Standorten ihre Access Points hängen. Beim Einzeichnen siehst du dort dann zuerst nur diese."
      dirty={changed.length > 0}
      busy={state.busy}
      error={state.failure ?? failed}
      onClose={onClose}
      onSubmit={(event) => {
        event.preventDefault();
        if (changed.length > 0 && !state.busy) {
          state.save([], () =>
            saveGateSites(changed.map((gate) => ({ id: gate.id, site_ids: pickedOf(gate) }))),
          );
        }
      }}
      actions={
        <button
          type="submit"
          className="button button-primary"
          disabled={state.busy || changed.length === 0}
        >
          Speichern
        </button>
      }
    >
      {!data && !failed && <Loading />}
      {data && gates.length === 0 && <p>Noch keine Firewall meldet Access Points.</p>}
      {gates.length > SEARCH_FROM && (
        <SearchField
          noPanel
          label="Firewall suchen"
          placeholder="Name der Firewall …"
          value={search}
          onChange={setSearch}
        />
      )}
      {gates.length > 0 && shown.length === 0 && <p>Keine Firewall passt zur Suche.</p>}
      <div className="field-wide ap-gates">
        {shown.map((gate) => {
          const open = toggled[gate.id] ?? (gate.id === first || gates.length === 1);
          return (
            <Gate
              key={gate.id}
              gate={gate}
              sites={data?.sites ?? []}
              picked={pickedOf(gate)}
              open={open}
              onToggle={() => setToggled({ ...toggled, [gate.id]: !open })}
              onPick={(ids) => setDraft({ ...draft, [gate.id]: ids })}
            />
          );
        })}
      </div>
    </FormDialog>
  );
}
