import { useEffect, useState, type FormEvent } from "react";
import { errorText } from "../../api";
import { ChoiceCards, ErrorSummary, Field, RequiredNote, problemFor } from "../../components/Field";
import type { Problem } from "../../components/Field";
import { InfoTip } from "../../components/InfoTip";
import {
  createZone,
  fetchContractChoices,
  updateZone,
  type ContractChoice,
  type Zone,
  type ZoneCheck,
  type ZoneInput,
  type ZoneKind,
} from "./api";

const ZONE_RE = /^[a-z0-9_]([a-z0-9_-]{0,62})(\.[a-z0-9_-]{1,63})*$/;

/** Zone anlegen oder ändern (im Blatt von rechts). */
export function ZoneForm({
  zone,
  canPickContract,
  onSaved,
  onCancel,
}: {
  zone: Zone | null;
  canPickContract: boolean;
  onSaved: (zone: Zone, text: string) => void;
  onCancel: () => void;
}) {
  const [name, setName] = useState(zone?.name ?? "");
  const [kind, setKind] = useState<ZoneKind>(zone?.kind ?? "oeffentlich");
  const [check, setCheck] = useState<ZoneCheck>(zone?.check ?? "oeffentlich");
  const [provider, setProvider] = useState(zone?.provider ?? "");
  const [contract, setContract] = useState(zone?.contract ? String(zone.contract.id) : "");
  const [ttl, setTtl] = useState(
    zone?.default_ttl === null || !zone ? "" : String(zone.default_ttl),
  );
  const [note, setNote] = useState(zone?.note ?? "");
  const [contracts, setContracts] = useState<ContractChoice[]>([]);
  const [problems, setProblems] = useState<Problem[]>([]);
  const [failure, setFailure] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!canPickContract) {
      return;
    }
    let active = true;
    fetchContractChoices()
      .then((list) => active && setContracts(list))
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [canPickContract]);

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const clean = name.trim().toLowerCase().replace(/\.$/, "");
    const found: Problem[] = [];
    if (!ZONE_RE.test(clean)) {
      found.push({
        id: "zone-name",
        label: "Name der Zone",
        text: "Trag den Namen der Zone ein, z. B. example.com.",
      });
    }
    const ttlNumber = ttl.trim() === "" ? null : Number(ttl);
    if (ttlNumber !== null && (!Number.isInteger(ttlNumber) || ttlNumber < 0)) {
      found.push({
        id: "zone-ttl",
        label: "TTL",
        text: "Die TTL ist eine ganze Zahl in Sekunden.",
      });
    }
    setProblems(found);
    if (found.length > 0) {
      return;
    }
    const input: ZoneInput = {
      name: clean,
      kind,
      check,
      provider: provider.trim(),
      // Ohne Recht im IT-Budget lässt der Server den Vertrag, wie er ist
      contract_id: canPickContract && contract ? Number(contract) : null,
      default_ttl: ttlNumber,
      note,
    };
    setBusy(true);
    setFailure(null);
    (zone ? updateZone(zone.id, input) : createZone(input))
      .then((saved) =>
        onSaved(saved, zone ? "Die Zone ist gespeichert." : "Die Zone ist angelegt."),
      )
      .catch((problem: unknown) =>
        setFailure(errorText(problem, "Die Zone ließ sich nicht speichern.")),
      )
      .finally(() => setBusy(false));
  };

  return (
    <form className="form-grid" onSubmit={submit} noValidate>
      <RequiredNote />
      <ErrorSummary problems={problems} />
      {failure && (
        <p role="alert" className="hint-box hint-bad field-wide">
          {failure}
        </p>
      )}
      <Field
        label="Name der Zone"
        id="zone-name"
        required
        wide
        hint="z. B. example.com oder 113.0.203.in-addr.arpa"
        error={problemFor(problems, "zone-name")}
      >
        {(control) => (
          <input
            {...control}
            className={`${control.className} mono`}
            type="text"
            value={name}
            maxLength={253}
            autoComplete="off"
            onChange={(event) => setName(event.target.value)}
          />
        )}
      </Field>
      <ChoiceCards<ZoneKind>
        legend="Art"
        value={kind}
        onChange={(next) => {
          setKind(next);
          if (check !== "keine") {
            setCheck(next === "intern" ? "intern" : "oeffentlich");
          }
        }}
        options={[
          { value: "oeffentlich", label: "öffentlich", hint: "Im Internet sichtbar" },
          { value: "intern", label: "intern", hint: "Nur im eigenen Netz" },
        ]}
      />
      <ChoiceCards<ZoneCheck>
        legend={
          <>
            Prüfung <InfoTip term="netz.pruefung" />
          </>
        }
        value={check}
        onChange={setCheck}
        options={
          kind === "intern"
            ? [
                {
                  value: "intern",
                  label: "interne DNS-Server",
                  hint: "Der Abgleich fragt die DNS-Server aus der Verwaltung.",
                },
                { value: "keine", label: "ohne Prüfung", hint: "Nur dokumentiert." },
              ]
            : [
                {
                  value: "oeffentlich",
                  label: "öffentlicher Resolver",
                  hint: "Der Abgleich fragt das öffentliche DNS.",
                },
                { value: "keine", label: "ohne Prüfung", hint: "Nur dokumentiert." },
              ]
        }
      />
      <Field label="Anbieter (freiwillig)" hint="Wo die Zone gepflegt wird.">
        {(control) => (
          <input
            {...control}
            type="text"
            value={provider}
            maxLength={120}
            onChange={(event) => setProvider(event.target.value)}
          />
        )}
      </Field>
      {canPickContract ? (
        <Field label="Vertrag (freiwillig)" hint="Aus dem IT-Budget.">
          {(control) => (
            <select
              {...control}
              value={contract}
              onChange={(event) => setContract(event.target.value)}
            >
              <option value="">kein Vertrag</option>
              {contracts.map((choice) => (
                <option key={choice.id} value={choice.id}>
                  {choice.title}
                </option>
              ))}
            </select>
          )}
        </Field>
      ) : (
        zone?.contract && (
          <p className="small field-wide">
            Verknüpft mit einem Vertrag. Ändern kann ihn nur, wer im IT-Budget lesen darf.
          </p>
        )
      )}
      <Field
        label="TTL der Zone (freiwillig)"
        id="zone-ttl"
        className="narrow"
        hint="In Sekunden; gilt für Einträge ohne eigene TTL."
        error={problemFor(problems, "zone-ttl")}
      >
        {(control) => (
          <input
            {...control}
            type="number"
            inputMode="numeric"
            min={0}
            value={ttl}
            onChange={(event) => setTtl(event.target.value)}
          />
        )}
      </Field>
      <Field label="Notiz (freiwillig)" wide>
        {(control) => (
          <textarea
            {...control}
            rows={3}
            value={note}
            maxLength={2000}
            onChange={(event) => setNote(event.target.value)}
          />
        )}
      </Field>
      <div className="actions field-wide">
        <button type="button" className="button button-secondary" onClick={onCancel}>
          Abbrechen
        </button>
        <button type="submit" className="button button-primary" disabled={busy}>
          {zone ? "Speichern" : "Zone anlegen"}
        </button>
      </div>
    </form>
  );
}
