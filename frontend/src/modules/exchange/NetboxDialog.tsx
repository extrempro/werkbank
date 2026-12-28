import { useState, type FormEvent } from "react";
import { errorText } from "../../api";
import { ComboField } from "../../components/ComboField";
import { ChoiceCards } from "../../components/Field";
import { FormDialog } from "../../components/FormDialog";
import { IconButton } from "../../components/IconButton";
import {
  fetchFromNetbox,
  searchNetbox,
  type NetboxChoice,
  type NetboxFetched,
  type NetboxItem,
} from "./api";

const RACK_CHOICES: readonly { value: NetboxChoice; label: string; hint: string }[] = [
  { value: "geraete", label: "Einzelne Geräte", hint: "Mit dem Rack, in dem sie stecken." },
  { value: "racks", label: "Racks", hint: "Mit allen Geräten darin." },
  { value: "standorte", label: "Standorte", hint: "Alle Racks und Geräte dort." },
  { value: "alles", label: "Alle Racks und Geräte", hint: "Alles aus allen Standorten." },
];
const NET_CHOICES: typeof RACK_CHOICES = [
  { value: "netze", label: "Einzelne Netze", hint: "Mit ihrem VLAN und allen IP-Adressen darin." },
  {
    value: "alle_netze",
    label: "Alle Netze und IP-Adressen",
    hint: "Auch VLANs ohne Netz und Adressen, die zu keinem Gerät gehören.",
  },
];
const WORDS = {
  geraete: { label: "Gerät hinzufügen", unit: "Geräte", list: "Gewählte Geräte" },
  racks: { label: "Rack hinzufügen", unit: "Racks", list: "Gewählte Racks" },
  standorte: { label: "Standort hinzufügen", unit: "Standorte", list: "Gewählte Standorte" },
  netze: { label: "Netz hinzufügen", unit: "Netze", list: "Gewählte Netze" },
};
/** Worauf der Tenant wirkt, je nach Auswahl */
const TENANT_HINTS: Record<NetboxChoice, string> = {
  geraete: "Grenzt die Suche ein. Gewählte Geräte kommen immer, mit allen ihren IP-Adressen.",
  racks: "Gilt für die Geräte in den Racks.",
  standorte:
    "Gilt für die Geräte in den Standorten. Racks bleiben nur, wenn sie selbst oder Geräte darin passen.",
  alles: "Gilt für die Geräte. Racks bleiben nur, wenn sie selbst oder Geräte darin passen.",
  netze: "Gewählte Netze kommen immer. Der Tenant gilt für die IP-Adressen darin.",
  alle_netze:
    "Hat eine IP-Adresse keinen eigenen Tenant, zählt der ihres Geräts, sonst der ihres Netzes.",
};
/** Wie der Server */
const MAX = 50;

/** Stacks, von denen nur ein Teil gewählt ist, und wie viele Geräte dazu fehlen */
function openStacks(chosen: readonly NetboxItem[]): { names: string[]; missing: number } {
  const found = new Map<number, { name: string; missing: number }>();
  for (const { stack } of chosen) {
    if (stack) {
      const missing = found.get(stack.id)?.missing ?? stack.count;
      found.set(stack.id, { name: stack.name, missing: missing - 1 });
    }
  }
  const open = [...found.values()].filter((stack) => stack.missing > 0);
  return {
    names: open.map((stack) => stack.name),
    missing: open.reduce((sum, stack) => sum + stack.missing, 0),
  };
}

/** Warum nichts kam */
function emptyText(choice: NetboxChoice, skip: boolean, filtered: boolean): string {
  if (skip) {
    return "Hier gibt es in NetBox nichts Neues.";
  }
  const things =
    choice === "netze" || choice === "alle_netze" ? "Netze und IP-Adressen" : "Racks und Geräte";
  return filtered
    ? `Zu diesen Tenants gibt es in NetBox keine ${things}.`
    : `Hier gibt es in NetBox keine ${things}.`;
}

/** Was gewählt ist, je Eintrag eine Karte zum Entfernen */
function PickedList({
  label,
  items,
  disabled,
  onRemove,
}: {
  label: string;
  items: readonly NetboxItem[];
  disabled: boolean;
  onRemove: (item: NetboxItem) => void;
}) {
  return (
    items.length > 0 && (
      <ul className="plain ticket-upload-list" aria-label={label}>
        {items.map((item) => (
          <li key={item.id} className="file-drop-card">
            <span className="file-drop-name">
              <strong>{item.label}</strong>
              {item.detail && <span className="small">{item.detail}</span>}
            </span>
            <IconButton
              icon="schliessen"
              label={`${item.label} entfernen`}
              disabled={disabled}
              onClick={() => onRemove(item)}
            />
          </li>
        ))}
      </ul>
    )
  );
}

/** Freiwillig: nur, was zu bestimmten Tenants gehört */
function TenantFilter({
  hint,
  picked,
  none,
  disabled,
  onPicked,
  onNone,
}: {
  hint: string;
  picked: readonly NetboxItem[];
  none: boolean;
  disabled: boolean;
  onPicked: (items: NetboxItem[]) => void;
  onNone: (none: boolean) => void;
}) {
  return (
    <div className="field-wide exchange-netbox-pick">
      {picked.length < MAX && (
        <ComboField<NetboxItem>
          label="Nur bestimmte Tenants (freiwillig)"
          value={null}
          onChange={(item) => {
            if (item) {
              onPicked([...picked, item]);
            }
          }}
          search={(query) => searchNetbox("tenants", query)}
          exclude={picked.map((item) => item.id)}
          unit="Tenants"
          placeholder="Name …"
          hint={hint}
          nothingFound={() => "In NetBox nichts gefunden."}
        />
      )}
      <PickedList
        label="Gewählte Tenants"
        items={picked}
        disabled={disabled}
        onRemove={(item) => onPicked(picked.filter((one) => one !== item))}
      />
      <label className="check-label">
        <input
          type="checkbox"
          className="check"
          checked={none}
          disabled={disabled}
          onChange={(event) => onNone(event.target.checked)}
        />
        {picked.length > 0 ? "Dazu alles ohne Tenant" : "Nur, was keinen Tenant hat"}
      </label>
    </div>
  );
}

/** „Aus NetBox holen“: auswählen, was kommen soll. Danach folgt dieselbe Vorschau wie bei Dateien. */
export function NetboxDialog({
  racks,
  nets,
  onFetched,
  onClose,
}: {
  /** Was die Person pflegt: Racks und Geräte bzw. Netze und IP-Adressen */
  racks: boolean;
  nets: boolean;
  onFetched: (fetched: NetboxFetched) => void;
  onClose: () => void;
}) {
  const [choice, setChoice] = useState<NetboxChoice>(racks ? "geraete" : "netze");
  const [chosen, setChosen] = useState<NetboxItem[]>([]);
  const [picked, setPicked] = useState<NetboxItem[]>([]);
  const [noTenant, setNoTenant] = useState(false);
  const [onlyNew, setOnlyNew] = useState(false);
  const [wholeStacks, setWholeStacks] = useState(true);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const [missing, setMissing] = useState(false);
  const stacks = openStacks(chosen);
  const words = choice === "alles" || choice === "alle_netze" ? null : WORDS[choice];
  const tenants = { ids: picked.map((item) => Number(item.id)), none: noTenant };

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (words && chosen.length === 0) {
      setMissing(true);
      return;
    }
    setBusy(true);
    setFailure(null);
    // Einzelne Geräte sind ausdrücklich gewählt, da fällt nichts weg
    const skip = onlyNew && choice !== "geraete";
    fetchFromNetbox(choice, words ? chosen.map((item) => Number(item.id)) : [], {
      onlyNew: skip,
      wholeStacks: wholeStacks && stacks.missing > 0,
      tenants,
    })
      .then((fetched) => {
        if (fetched.files.length > 0) {
          onFetched(fetched);
          return;
        }
        setFailure(
          [emptyText(choice, skip, noTenant || picked.length > 0), ...fetched.notes].join(" "),
        );
        setBusy(false);
      })
      .catch((problem: unknown) => {
        setFailure(errorText(problem, "Aus NetBox ließ sich nichts holen."));
        setBusy(false);
      });
  };

  return (
    <FormDialog
      title="Aus NetBox holen"
      sub="Was dazugehört, kommt mit. Danach siehst du die Vorschau, geändert wird noch nichts."
      // Die Auswahl ist schnell wiederholt, dafür lohnt keine Rückfrage
      dirty={false}
      busy={busy}
      error={failure}
      onClose={onClose}
      onSubmit={submit}
      actions={
        <button type="submit" className="button button-primary" disabled={busy}>
          Holen
        </button>
      }
      summary={
        busy ? (
          <p role="status">NetBox wird gelesen. Das kann bis zu einer Minute dauern …</p>
        ) : undefined
      }
    >
      <ChoiceCards
        legend="Was soll kommen?"
        value={choice}
        options={[...(racks ? RACK_CHOICES : []), ...(nets ? NET_CHOICES : [])]}
        onChange={(value) => {
          setChoice(value);
          setChosen([]);
          setMissing(false);
          setFailure(null);
        }}
      />
      {words && (
        <div className="field-wide exchange-netbox-pick">
          {chosen.length < MAX && (
            <ComboField<NetboxItem>
              // Mit anderem Filter neu suchen statt alte Treffer zu zeigen
              key={`${choice} ${tenants.ids.join()} ${noTenant}`}
              label={words.label}
              value={null}
              onChange={(item) => {
                if (item) {
                  setChosen((current) => [...current, item]);
                  setMissing(false);
                }
              }}
              search={(query) => searchNetbox(choice, query, tenants)}
              exclude={chosen.map((item) => item.id)}
              unit={words.unit}
              placeholder="Name …"
              required
              hint={`Höchstens ${MAX} auf einmal.`}
              error={missing ? "Wähl mindestens einen Eintrag aus NetBox." : null}
              nothingFound={() => "In NetBox nichts gefunden."}
            />
          )}
          <PickedList
            label={words.list}
            items={chosen}
            disabled={busy}
            onRemove={(item) => setChosen((current) => current.filter((one) => one !== item))}
          />
          {stacks.missing > 0 && (
            <div className="hint-box">
              <p>
                {stacks.names.length === 1
                  ? `Vom Stack „${stacks.names[0]}“ ist nur ein Teil gewählt.`
                  : `Von diesen Stacks ist nur ein Teil gewählt: ${stacks.names.join(", ")}.`}
              </p>
              <label className="check-label">
                <input
                  type="checkbox"
                  className="check"
                  checked={wholeStacks}
                  disabled={busy}
                  onChange={(event) => setWholeStacks(event.target.checked)}
                />
                {stacks.names.length === 1 ? "Ganzen Stack holen" : "Ganze Stacks holen"},{" "}
                {stacks.missing === 1 ? "1 weiteres Gerät" : `${stacks.missing} weitere Geräte`}
              </label>
            </div>
          )}
        </div>
      )}
      <TenantFilter
        hint={TENANT_HINTS[choice]}
        picked={picked}
        none={noTenant}
        disabled={busy}
        onPicked={setPicked}
        onNone={setNoTenant}
      />
      {choice !== "geraete" && (
        <label className="check-label field-wide">
          <input
            type="checkbox"
            className="check"
            checked={onlyNew}
            disabled={busy}
            onChange={(event) => setOnlyNew(event.target.checked)}
          />
          Nur, was noch nicht übernommen ist
        </label>
      )}
    </FormDialog>
  );
}
