import { useEffect, useState, type FormEvent } from "react";
import { errorText } from "../../api";
import { ChoiceCards, ErrorSummary, Field, RequiredNote, problemFor } from "../../components/Field";
import type { Problem } from "../../components/Field";
import { FormDialog } from "../../components/FormDialog";
import { useDirty } from "../../components/useDirty";
import { setLeaveGuard } from "../../router";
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
import { DepartmentField, departmentProblems, firstDepartment } from "./Responsible";
import type { DepartmentRef } from "./subnetsApi";

const ZONE_RE = /^[a-z0-9_]([a-z0-9_-]{0,62})(\.[a-z0-9_-]{1,63})*$/;

/** Zone anlegen oder ändern (im Fenster). */
export function ZoneForm({
  zone,
  departments,
  canPickContract,
  onSaved,
  onCancel,
  onDelete,
}: {
  zone: Zone | null;
  departments: readonly DepartmentRef[];
  canPickContract: boolean;
  onSaved: (zone: Zone, text: string) => void;
  onCancel: () => void;
  /** Nur bei einer vorhandenen Zone */
  onDelete?: () => void;
}) {
  const [name, setName] = useState(zone?.name ?? "");
  const [kind, setKind] = useState<ZoneKind>(zone?.kind ?? "oeffentlich");
  const [check, setCheck] = useState<ZoneCheck>(zone?.check ?? "oeffentlich");
  const [department, setDepartment] = useState(() =>
    firstDepartment(zone?.department, departments),
  );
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
  const dirty = useDirty([name, kind, check, department, provider, contract, ttl, note]);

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
    found.push(...departmentProblems(department, departments, "zone-abteilung"));
    setProblems(found);
    if (found.length > 0) {
      return;
    }
    const input: ZoneInput = {
      name: clean,
      kind,
      check,
      provider: provider.trim(),
      department_id: department ? Number(department) : null,
      // Ohne Recht im IT-Budget lässt der Server den Vertrag, wie er ist
      contract_id: canPickContract && contract ? Number(contract) : null,
      default_ttl: ttlNumber,
      note,
    };
    setBusy(true);
    setFailure(null);
    (zone ? updateZone(zone.id, input) : createZone(input))
      .then((saved) => {
        setLeaveGuard(null);
        onSaved(saved, zone ? "Die Zone ist gespeichert." : "Die Zone ist angelegt.");
      })
      .catch((problem: unknown) => {
        setFailure(errorText(problem, "Die Zone ließ sich nicht speichern."));
        setBusy(false);
      });
  };

  return (
    <FormDialog
      title={zone ? `Zone ${zone.name} bearbeiten` : "Zone anlegen"}
      narrow
      dirty={dirty}
      busy={busy}
      error={failure}
      onClose={onCancel}
      onSubmit={submit}
      actions={
        <>
          <button type="submit" className="button button-primary" disabled={busy}>
            {zone ? "Änderungen speichern" : "Zone anlegen"}
          </button>
          {onDelete && (
            <button
              type="button"
              className="button button-secondary button-danger"
              disabled={busy}
              onClick={onDelete}
            >
              Zone löschen
            </button>
          )}
        </>
      }
    >
      <RequiredNote />
      <ErrorSummary problems={problems} />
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
      <DepartmentField
        id="zone-abteilung"
        value={department}
        departments={departments}
        error={problemFor(problems, "zone-abteilung")}
        onChange={setDepartment}
      />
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
      {zone && (
        <p className="form-effect">
          <strong>Wirkt auf:</strong> den Abgleich dieser Zone und die TTL der Einträge ohne eigene
          TTL. Im DNS selbst ändert sich nichts.
        </p>
      )}
    </FormDialog>
  );
}
