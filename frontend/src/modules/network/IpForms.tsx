import { useEffect, useState, type FormEvent, type ReactNode } from "react";
import { errorText } from "../../api";
import { ErrorSummary, Field, RequiredNote, problemFor } from "../../components/Field";
import type { Problem } from "../../components/Field";
import { CreateActions, CreatedNote } from "../../components/CreateActions";
import { FormDialog } from "../../components/FormDialog";
import { useDirty } from "../../components/useDirty";
import { setLeaveGuard } from "../../router";
import { ListChoice } from "../../components/ListChoice";
import type { SiteOption } from "../../components/SiteTag";
import { fetchContractChoices, type ContractChoice } from "./api";
import { DepartmentField, departmentProblems, firstDepartment } from "./Responsible";
import type { DepartmentRef } from "./subnetsApi";
import { DeviceLinkField, linkInput, linkOf } from "./DeviceLinkField";
import {
  createAddress,
  createBlock,
  fetchSoftwareChoices,
  PURPOSES,
  updateAddress,
  updateBlock,
  type IpAddress,
  type IpBlock,
  type Purpose,
} from "./ipsApi";

const CIDR_RE = /^[0-9a-fA-F:.]+\/\d{1,3}$/;
const ADDRESS_RE = /^[0-9a-fA-F:.]+$/;

/** Block anlegen oder ändern (im Fenster). */
export function BlockForm({
  block,
  sites,
  departments,
  canPickContract,
  onSaved,
  onCancel,
  onDelete,
}: {
  block: IpBlock | null;
  sites: readonly SiteOption[];
  departments: readonly DepartmentRef[];
  canPickContract: boolean;
  onSaved: (text: string) => void;
  onCancel: () => void;
  /** Nur bei einem vorhandenen Block */
  onDelete?: () => void;
}) {
  const [cidr, setCidr] = useState(block?.cidr ?? "");
  const [label, setLabel] = useState(block?.label ?? "");
  const [provider, setProvider] = useState(block?.provider ?? "");
  const [contract, setContract] = useState(block?.contract ? String(block.contract.id) : "");
  const [note, setNote] = useState(block?.note ?? "");
  const [contracts, setContracts] = useState<ContractChoice[]>([]);
  const [problems, setProblems] = useState<Problem[]>([]);
  const [failure, setFailure] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [site, setSite] = useState(block?.site ? String(block.site.id) : "");
  const [department, setDepartment] = useState(() =>
    firstDepartment(block?.department, departments),
  );
  const dirty = useDirty([cidr, label, provider, contract, note, site, department]);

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
    const clean = cidr.trim();
    const found: Problem[] = [];
    if (!CIDR_RE.test(clean)) {
      found.push({
        id: "block-cidr",
        label: "Netz",
        text: "Trag das Netz mit Präfix ein, z. B. 203.0.113.8/29.",
      });
    }
    found.push(...departmentProblems(department, departments, "block-abteilung"));
    setProblems(found);
    if (found.length > 0) {
      return;
    }
    const input = {
      cidr: clean,
      label: label.trim(),
      provider: provider.trim(),
      // Ohne Recht im IT-Budget lässt der Server den Vertrag, wie er ist
      contract_id: canPickContract && contract ? Number(contract) : null,
      site_id: site ? Number(site) : null,
      department_id: department ? Number(department) : null,
      note,
    };
    setBusy(true);
    setFailure(null);
    (block ? updateBlock(block.id, input) : createBlock(input))
      .then(() => {
        setLeaveGuard(null);
        onSaved(block ? "Der Block ist gespeichert." : "Der Block ist angelegt.");
      })
      .catch((problem: unknown) => {
        setFailure(errorText(problem, "Der Block ließ sich nicht speichern."));
        setBusy(false);
      });
  };

  return (
    <FormDialog
      title={block ? `Block ${block.cidr} bearbeiten` : "Block anlegen"}
      narrow
      dirty={dirty}
      busy={busy}
      error={failure}
      onClose={onCancel}
      onSubmit={submit}
      actions={
        <>
          <button type="submit" className="button button-primary" disabled={busy}>
            {block ? "Änderungen speichern" : "Block anlegen"}
          </button>
          {onDelete && (
            <button
              type="button"
              className="button button-secondary button-danger"
              disabled={busy}
              onClick={onDelete}
            >
              Block löschen
            </button>
          )}
        </>
      }
    >
      <RequiredNote />
      <ErrorSummary problems={problems} />
      <Field
        label="Netz"
        id="block-cidr"
        required
        wide
        hint="Adresse und Präfix, z. B. 203.0.113.8/29 oder 2001:db8:100::/48"
        error={problemFor(problems, "block-cidr")}
      >
        {(control) => (
          <input
            {...control}
            className={`${control.className} mono`}
            type="text"
            value={cidr}
            maxLength={50}
            autoComplete="off"
            spellCheck={false}
            onChange={(event) => setCidr(event.target.value)}
          />
        )}
      </Field>
      {(sites.length > 0 || site !== "") && (
        <ListChoice
          label="Standort (freiwillig)"
          unit="Standorte"
          options={sites.map((entry) => ({ id: entry.id, label: entry.name }))}
          value={site}
          onChange={setSite}
        />
      )}
      <DepartmentField
        id="block-abteilung"
        value={department}
        departments={departments}
        error={problemFor(problems, "block-abteilung")}
        onChange={setDepartment}
      />
      <Field label="Bezeichnung (freiwillig)" hint="z. B. die Leitung, zu der der Block gehört.">
        {(control) => (
          <input
            {...control}
            type="text"
            value={label}
            maxLength={120}
            onChange={(event) => setLabel(event.target.value)}
          />
        )}
      </Field>
      <Field label="Provider (freiwillig)">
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
        block?.contract && (
          <p className="small field-wide">
            Verknüpft mit einem Vertrag. Ändern kann ihn nur, wer im IT-Budget lesen darf.
          </p>
        )
      )}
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
    </FormDialog>
  );
}

/** Adresse eintragen oder ändern (im Fenster). */
export function AddressForm({
  item,
  address: preset,
  purposes,
  canPickDevice,
  notice = null,
  context,
  history,
  onSaved,
  onCancel,
}: {
  item: IpAddress | null;
  /** vorbelegt, z. B. aus einer freien Kachel */
  address: string;
  purposes: Record<Purpose, string>;
  canPickDevice: boolean;
  /** Rückmeldung zur eben eingetragenen Adresse */
  notice?: string | null;
  /** Was über die Adresse schon bekannt ist (DNS, Firewall), über den Feldern */
  context?: ReactNode;
  /** Verlauf der Adresse, unter den Feldern */
  history?: ReactNode;
  /** next: Die Maske bleibt für die nächste Adresse offen. */
  onSaved: (address: string, next: boolean) => void;
  onCancel: () => void;
}) {
  const [address, setAddress] = useState(item?.address ?? preset);
  const [purpose, setPurpose] = useState<Purpose>(item?.purpose ?? "nat");
  const [service, setService] = useState(item?.service ?? "");
  const [target, setTarget] = useState(item?.target ?? "");
  const [software, setSoftware] = useState(item?.software ? String(item.software.id) : "");
  const [link, setLink] = useState(() => linkOf(item?.device ?? null));
  const [softwares, setSoftwares] = useState<{ id: number; name: string }[]>([]);
  const [note, setNote] = useState(item?.note ?? "");
  const [problems, setProblems] = useState<Problem[]>([]);
  const [failure, setFailure] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let active = true;
    fetchSoftwareChoices()
      .then((list) => active && setSoftwares(list))
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, []);

  const dirty = useDirty([
    address,
    purpose,
    service,
    target,
    software,
    link.device?.id ?? "",
    link.port,
    note,
  ]);

  const save = (next: boolean) => {
    const clean = address.trim();
    const found: Problem[] = [];
    if (!ADDRESS_RE.test(clean)) {
      found.push({
        id: "ip-address",
        label: "Adresse",
        text: "Trag eine IP-Adresse ein, z. B. 203.0.113.10.",
      });
    }
    setProblems(found);
    if (found.length > 0) {
      return;
    }
    const input = {
      address: clean,
      purpose,
      service: service.trim(),
      target: target.trim(),
      software_id: software ? Number(software) : null,
      ...linkInput(link, item?.device ?? null),
      note,
    };
    setBusy(true);
    setFailure(null);
    (item ? updateAddress(item.id, input) : createAddress(input))
      .then(() => {
        setLeaveGuard(null);
        onSaved(clean, next);
      })
      .catch((problem: unknown) => {
        setFailure(errorText(problem, "Die Adresse ließ sich nicht speichern."));
        setBusy(false);
      });
  };

  return (
    <FormDialog
      title={
        item
          ? `Adresse ${item.address} bearbeiten`
          : preset
            ? `Adresse ${preset} eintragen`
            : "Adresse eintragen"
      }
      sub={item?.block}
      narrow
      dirty={dirty}
      busy={busy}
      error={failure}
      onClose={onCancel}
      onSubmit={(event) => {
        event.preventDefault();
        save(false);
      }}
      actions={
        item || preset ? (
          <button type="submit" className="button button-primary" disabled={busy}>
            {item ? "Änderungen speichern" : "Adresse eintragen"}
          </button>
        ) : (
          <CreateActions
            label="Adresse eintragen"
            nextLabel="Eintragen und nächste erfassen"
            busy={busy}
            onNext={() => save(true)}
          />
        )
      }
    >
      <CreatedNote text={notice} />
      {context}
      <RequiredNote />
      <ErrorSummary problems={problems} />
      <Field
        label="Adresse"
        id="ip-address"
        required
        error={problemFor(problems, "ip-address")}
        hint="Muss in einem eingetragenen Block liegen."
      >
        {(control) => (
          <input
            {...control}
            className={`${control.className} mono`}
            type="text"
            value={address}
            maxLength={45}
            autoComplete="off"
            spellCheck={false}
            onChange={(event) => setAddress(event.target.value)}
          />
        )}
      </Field>
      <Field label="Zweck" required>
        {(control) => (
          <select
            {...control}
            value={purpose}
            onChange={(event) => setPurpose(event.target.value as Purpose)}
          >
            {PURPOSES.map((key) => (
              <option key={key} value={key}>
                {purposes[key]}
              </option>
            ))}
          </select>
        )}
      </Field>
      <Field label="Dienst (freiwillig)" hint="z. B. „Webauftritt“ oder der Name der Software.">
        {(control) => (
          <input
            {...control}
            type="text"
            value={service}
            maxLength={120}
            onChange={(event) => setService(event.target.value)}
          />
        )}
      </Field>
      <Field label="Ziel intern (freiwillig)" hint="Wohin die Adresse führt, z. B. ein Server.">
        {(control) => (
          <input
            {...control}
            type="text"
            value={target}
            maxLength={200}
            onChange={(event) => setTarget(event.target.value)}
          />
        )}
      </Field>
      <ListChoice
        compact
        label="Software (freiwillig)"
        none="Keine Software"
        unit="Software"
        placeholder="Name der Software …"
        hint="Wer zuständig ist, kommt aus den Zuständigkeiten der Software."
        options={softwares.map((entry) => ({ id: entry.id, label: entry.name }))}
        value={software}
        onChange={setSoftware}
      />
      <DeviceLinkField
        value={link}
        canPick={canPickDevice}
        hidden={item?.device_hidden ?? false}
        onChange={setLink}
      />
      <Field label="Notiz (freiwillig)" wide>
        {(control) => (
          <textarea
            {...control}
            rows={3}
            value={note}
            maxLength={1000}
            onChange={(event) => setNote(event.target.value)}
          />
        )}
      </Field>
      {history}
    </FormDialog>
  );
}
