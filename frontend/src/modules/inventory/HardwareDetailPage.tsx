import { BackLink } from "../../components/BackLink";
import { useConfirm } from "../../components/ConfirmDialog";
import { Loading } from "../../components/Loading";
import { PersonName } from "../../components/PersonName";
import { DokuBacklinks } from "../doku/DokuBacklinks";
import { InfoTip } from "../../components/InfoTip";
import { useEffect, useState, type FormEvent } from "react";
import { errorText } from "../../api";
import { FormDialog } from "../../components/FormDialog";
import { useDirty } from "../../components/useDirty";
import { navigate, setLeaveGuard } from "../../router";
import { CopyButton } from "../../components/CopyButton";
import { DayHistory } from "../../components/DayHistory";
import { Icon } from "../../components/Icon";
import { MenuButton, type MenuAction } from "../../components/MenuButton";
import { ShowMore, useShowMore } from "../../components/ShowMore";
import { SiteTag } from "../../components/SiteTag";
import { TodoPanel, type TodoItem } from "../../components/TodoPanel";
import { AllOf, DEVICE_REASONS, KindSign, UsePill } from "./devices";
import { HolderDialog } from "./HolderDialog";
import { listPath } from "./paged";
import { Link } from "../../components/Link";
import { INVENTORY_HARDWARE_PATH, RACK_ROLES } from "../../navigation";
import { devicePath, fetchRackOfHardware } from "../racks/api";
import {
  casePath,
  fetchHardware,
  fetchMasterData,
  formatDate,
  formatDay,
  HARDWARE_TABS,
  hardwarePath,
  INVENTORY_EDITOR_ROLE,
  loanPath,
  locationPath,
  deviceSub,
  modelLabel,
  ninjaFactRows,
  positionPath,
  psrefHighlights,
  PSREF_STATUS_LABELS,
  refreshPsref,
  reactivateHardware,
  retireHardware,
  setInventoryNo,
  SOURCE_LABELS,
  updateHardware,
  WHEREABOUTS_LABELS,
  workplacePath,
  type Hardware,
  type HardwareTab,
  type MasterData,
  locationItem,
} from "./api";
import { deviceInput, DeviceFormFields, deviceProblems, type DeviceFields } from "./HardwarePage";
import { ErrorSummary, Field, RequiredNote } from "../../components/Field";
import {
  emptyRetire,
  retireConfirm,
  RetireFields,
  retireInput,
  retireProblems,
  type RetireDraft,
} from "./RetireFields";
import { LocationPanel } from "./PlaceInfo";
import { WarrantyPanel, WarrantyPill, warrantyState } from "./Warranty";
import { Feedback, type FeedbackMessage } from "../../components/Feedback";

/** Offenes Fenster, leer = keins */
type Mode = "" | "zuordnen" | "bearbeiten" | "inventur" | "ausmustern";

function ErrorBox({ text }: { text: string | null }) {
  return text ? (
    <p role="alert" className="hint-box hint-bad">
      {text}
    </p>
  ) : null;
}

function EditForm({
  device,
  master,
  onDone,
}: {
  device: Hardware;
  master: MasterData;
  onDone: (next: Hardware | null) => void;
}) {
  const [fields, setFields] = useState<DeviceFields>({
    kindId: String(device.kind_id),
    modelId: device.model_id === null ? "" : String(device.model_id),
    name: device.name,
    serial: device.serial,
    hostname: device.hostname,
    note: device.note,
    purchasedOn: device.purchased_on ?? "",
    room: device.location ? locationItem(device.location) : null,
    holderKind: device.holder_ref?.kind ?? "",
    holder: device.holder_ref
      ? { id: device.holder_ref.id, label: device.holder_ref.label, detail: "" }
      : null,
  });
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [tried, setTried] = useState(false);
  const problems = tried ? deviceProblems(fields) : [];
  const dirty = useDirty(fields);

  const onSubmit = (event: FormEvent) => {
    event.preventDefault();
    setTried(true);
    if (deviceProblems(fields).length > 0) {
      return;
    }
    setBusy(true);
    setError(null);
    updateHardware(device.id, deviceInput(fields)).then(
      (next) => {
        setLeaveGuard(null);
        onDone(next);
      },
      (problem: unknown) => {
        setError(errorText(problem, "Die Änderung konnte nicht gespeichert werden."));
        setBusy(false);
      },
    );
  };

  return (
    <FormDialog
      title={`${device.label} bearbeiten`}
      dirty={dirty}
      busy={busy}
      error={error}
      onClose={() => onDone(null)}
      onSubmit={onSubmit}
      actions={
        <button type="submit" className="button button-primary" disabled={busy}>
          Änderungen speichern
        </button>
      }
    >
      <RequiredNote />
      <ErrorSummary problems={problems} />
      <DeviceFormFields
        master={master}
        fromNinja={device.ninja?.ninja_id != null}
        value={fields}
        onChange={setFields}
        problems={problems}
      />
    </FormDialog>
  );
}

/** Inventurnummer setzen, ändern oder entfernen – immer mit Rückfrage. */
function InventoryNoForm({
  device,
  onDone,
}: {
  device: Hardware;
  onDone: (next: Hardware | null) => void;
}) {
  const [value, setValue] = useState(device.inventory_no ?? "");
  const [ask, dialog] = useConfirm();
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const next = value.trim();

  const save = () => {
    setBusy(true);
    return setInventoryNo(device.id, next || null).then(
      (saved) => {
        setLeaveGuard(null);
        onDone(saved);
      },
      (problem: unknown) => {
        setError(errorText(problem, "Die Inventurnummer konnte nicht gespeichert werden."));
        setBusy(false);
      },
    );
  };

  const onSubmit = (event: FormEvent) => {
    event.preventDefault();
    if (next === (device.inventory_no ?? "")) {
      onDone(null);
      return;
    }
    setError(null);
    ask(
      {
        title: question,
        text: "Bitte vergleiche sie mit dem Aufkleber am Gerät. Die Änderung steht danach im Verlauf.",
        action: next ? "Übernehmen" : "Entfernen",
      },
      save,
    );
  };

  let question: string;
  if (!next) {
    question = `Inventurnummer ${device.inventory_no ?? ""} entfernen?`;
  } else if (device.inventory_no) {
    question = `Inventurnummer von ${device.inventory_no} auf ${next} ändern?`;
  } else {
    question = `Inventurnummer ${next} für dieses Gerät eintragen?`;
  }

  return (
    <FormDialog
      title="Inventurnummer ändern"
      sub={device.label}
      narrow
      dirty={next !== (device.inventory_no ?? "")}
      busy={busy}
      error={error}
      onClose={() => onDone(null)}
      onSubmit={onSubmit}
      actions={
        <button type="submit" className="button button-primary" disabled={busy}>
          {next ? "Inventurnummer übernehmen" : "Inventurnummer entfernen"}
        </button>
      }
    >
      <Field label="Inventurnummer" hint="Leer lassen, um die Inventurnummer zu entfernen.">
        {(control) => (
          <input
            {...control}
            type="text"
            value={value}
            maxLength={40}
            autoComplete="off"
            spellCheck={false}
            disabled={busy}
            onChange={(event) => setValue(event.target.value)}
          />
        )}
      </Field>
      {dialog}
    </FormDialog>
  );
}

function RetireForm({
  device,
  master,
  onDone,
}: {
  device: Hardware;
  master: MasterData;
  onDone: (next: Hardware | null) => void;
}) {
  const [draft, setDraft] = useState<RetireDraft>(emptyRetire);
  const [ask, dialog] = useConfirm();
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [tried, setTried] = useState(false);
  const dirty = useDirty(draft);
  const problems = tried ? retireProblems(draft, device.has_storage) : [];

  const onSubmit = (event: FormEvent) => {
    event.preventDefault();
    setTried(true);
    const body = retireInput(draft, device.has_storage);
    if (!body) {
      return;
    }
    setError(null);
    ask({ ...retireConfirm(device.label), action: "Ausmustern" }, () => {
      setBusy(true);
      return retireHardware(device.id, body).then(
        (saved) => {
          setLeaveGuard(null);
          onDone(saved);
        },
        (problem: unknown) => {
          setError(errorText(problem, "Das Gerät konnte nicht ausgemustert werden."));
          setBusy(false);
        },
      );
    });
  };

  return (
    <FormDialog
      title={`${device.label} ausmustern`}
      sub="Das Gerät bleibt mit seinem Verlauf unter „Ausgemustert“."
      dirty={dirty}
      busy={busy}
      error={error}
      onClose={() => onDone(null)}
      onSubmit={onSubmit}
      actions={
        <button type="submit" className="button button-primary" disabled={busy}>
          Gerät ausmustern
        </button>
      }
    >
      <RequiredNote />
      <ErrorSummary problems={problems} />
      <RetireFields
        draft={draft}
        onChange={setDraft}
        reasons={master.reasons}
        hasStorage={device.has_storage}
        problems={problems}
        disabled={busy}
      />
      {dialog}
    </FormDialog>
  );
}

/** Gerät › Arbeitsplatz › Stelle › Person: so hängt es zusammen */
function HolderChain({ device }: { device: Hardware }) {
  const { loan, holder_ref: holder, holder_positions: positions } = device;
  const people = device.owner
    ? [{ name: device.owner, oid: device.owner_oid ?? null }]
    : device.people;
  if (!holder && !loan) {
    return (
      <p className="empty">
        {device.where
          ? `Niemandem zugeordnet, steht in ${device.where}.`
          : "Weder einem Raum noch jemandem zugeordnet."}
      </p>
    );
  }
  return (
    <ol className="asset-chain">
      {holder?.kind === "arbeitsplatz" && (
        <li>
          <Icon name="arbeitsplatz" />
          <div>
            <span className="asset-chain-name">Arbeitsplatz</span>
            <Link to={workplacePath(holder.id)}>{holder.label}</Link>
          </div>
        </li>
      )}
      {positions.length > 0 && (
        <li>
          <Icon name="stellen" />
          <div>
            <span className="asset-chain-name">{positions.length > 1 ? "Stellen" : "Stelle"}</span>
            <AllOf
              items={positions.map((position) => (
                <Link key={position.id} to={positionPath(position.id)}>
                  {position.number} {position.name}
                </Link>
              ))}
            />
          </div>
        </li>
      )}
      {loan ? (
        <li>
          <Icon name="verleih" />
          <div>
            <span className="asset-chain-name">
              {device.lent?.starts_on
                ? `Reserviert ab ${formatDay(device.lent.starts_on)}`
                : `Verliehen bis ${formatDay(loan.due_on)}`}{" "}
              · <Link to={loanPath(loan.id)}>Verleih {loan.number}</Link>
            </span>
            <PersonName oid={loan.person_oid} name={loan.person_name} />
          </div>
        </li>
      ) : (
        <li>
          <Icon name="benutzer" />
          <div>
            <span className="asset-chain-name">
              {device.owner ? "Ausgegeben an" : people.length > 1 ? "Personen" : "Person"}
            </span>
            {people.length > 0 ? (
              <AllOf
                items={people.map((person) => (
                  <PersonName key={person.oid ?? person.name} oid={person.oid} name={person.name} />
                ))}
              />
            ) : (
              "unbesetzt"
            )}
          </div>
        </li>
      )}
    </ol>
  );
}

/** Ausgemustert: wann, warum und wohin, mit dem Weg zurück */
function RetiredPanel({
  device,
  canEdit,
  onChange,
}: {
  device: Hardware;
  canEdit: boolean;
  onChange: (next: Hardware, text: string) => void;
}) {
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const retire = device.retire;
  if (!retire) {
    return null;
  }
  const reactivate = () => {
    setBusy(true);
    setError(null);
    reactivateHardware(device.id)
      .then(
        (next) => onChange(next, "Das Gerät ist wieder im Bestand."),
        (problem: unknown) =>
          setError(errorText(problem, "Das Gerät konnte nicht wieder in Betrieb genommen werden.")),
      )
      .finally(() => setBusy(false));
  };
  return (
    <section className="panel" aria-labelledby="ausgemustert-titel">
      <div className="panel-head">
        <h2 id="ausgemustert-titel">Ausgemustert</h2>
        {canEdit && (
          <button
            type="button"
            className="button button-secondary"
            disabled={busy}
            onClick={reactivate}
          >
            Wieder in Betrieb nehmen
          </button>
        )}
      </div>
      <dl className="facts">
        <div>
          <dt>Datum</dt>
          <dd>{formatDay(retire.retired_on)}</dd>
        </div>
        <div>
          <dt>Grund</dt>
          <dd>{retire.reason}</dd>
        </div>
        <div>
          <dt>Verbleib</dt>
          <dd>{retire.whereabouts ? WHEREABOUTS_LABELS[retire.whereabouts] : "–"}</dd>
        </div>
        {retire.wiped !== null && (
          <div>
            <dt>
              Datenträger <InfoTip term="bestand.datentraeger" />
            </dt>
            <dd>{retire.wiped ? "gelöscht oder vernichtet" : "nicht bestätigt"}</dd>
          </div>
        )}
        {retire.note && (
          <div>
            <dt>Notiz</dt>
            <dd>{retire.note}</dd>
          </div>
        )}
      </dl>
      <ErrorBox text={error} />
    </section>
  );
}

/** Angeschlossene Geräte laut NinjaOne: der Rechner bzw. seine Monitore */
function LinkedPanel({ device }: { device: Hardware }) {
  const linked = device.connected_to ? [device.connected_to] : device.monitors;
  const paging = useShowMore(10, "");
  if (linked.length === 0) {
    return null;
  }
  return (
    <section className="panel" aria-labelledby="geraet-angeschlossen">
      <div className="panel-head">
        <h2 id="geraet-angeschlossen">
          {device.connected_to ? "Angeschlossen an" : `Angeschlossene Monitore (${linked.length})`}
        </h2>
        <span className="small">laut NinjaOne</span>
      </div>
      <ul className="asset-rows">
        {linked.slice(0, paging.limit).map((entry) => (
          <li key={entry.id}>
            <KindSign kind={device.connected_to ? "Rechner" : "Monitor"} />
            <Link to={hardwarePath(entry.id)}>{entry.label}</Link>
            {entry.serial && <span className="small mono">SN {entry.serial}</span>}
          </li>
        ))}
      </ul>
      <ShowMore
        shown={Math.min(paging.limit, linked.length)}
        total={linked.length}
        onMore={paging.more}
        onAll={paging.all}
      />
    </section>
  );
}

/** Garantie als Balken zwischen Kauf und Ende; Einzelheiten stehen unter „Technik“ */
function WarrantyBrief({ device }: { device: Hardware }) {
  const [now] = useState(() => Date.now());
  const end = device.warranty?.ends_on;
  const from = device.purchased_on ?? device.warranty?.purchased_on ?? device.warranty?.shipped_on;
  if (!end) {
    return null;
  }
  const spent = from
    ? ((now - Date.parse(from)) / (Date.parse(end) - Date.parse(from))) * 100
    : null;
  return (
    <section className="panel" aria-labelledby="geraet-garantie-kurz">
      <div className="panel-head">
        <h2 id="geraet-garantie-kurz">
          Garantie <InfoTip term="bestand.garantie" />
        </h2>
        <div className="panel-head-actions">
          <WarrantyPill end={end} status={device.warranty?.status} />
          <span>
            bis <strong>{formatDay(end)}</strong>
          </span>
        </div>
      </div>
      {from && spent !== null && Number.isFinite(spent) && (
        <div className="detail-body warranty-bar" data-ton={warrantyState(end, "ok")?.tone}>
          <span aria-hidden="true">
            <span style={{ width: `${Math.min(100, Math.max(2, spent))}%` }} />
          </span>
          <p className="small">
            {device.purchased_on ? "Angeschafft" : "Beginn laut Lenovo"} am {formatDay(from)}
          </p>
        </div>
      )}
    </section>
  );
}

/** Angaben zum Gerät; die ausführlichen technischen Daten stehen unter „Technik“ */
function DevicePanel({ device }: { device: Hardware }) {
  const tech = device.ninja
    ? ninjaFactRows(device.ninja.facts, { onDevice: true }).slice(0, 4)
    : [];
  return (
    <section className="panel" aria-labelledby="geraet-daten">
      <div className="panel-head">
        <h2 id="geraet-daten">Gerät</h2>
      </div>
      <dl className="facts">
        <div>
          <dt>Art</dt>
          <dd>{device.kind}</dd>
        </div>
        <div>
          <dt>Hersteller und Modell</dt>
          <dd>{modelLabel(device)}</dd>
        </div>
        {device.label !== device.name && device.name !== modelLabel(device) && (
          <div>
            <dt>Bezeichnung</dt>
            <dd>{device.name}</dd>
          </div>
        )}
        {tech.map((row) => (
          <div key={row.label}>
            <dt>{row.label}</dt>
            <dd className={row.mono ? "mono" : undefined}>{row.value}</dd>
          </div>
        ))}
        <div>
          <dt>Angeschafft am</dt>
          <dd>{device.purchased_on ? formatDay(device.purchased_on) : "unbekannt"}</dd>
        </div>
        <div>
          <dt>
            Herkunft <InfoTip term="bestand.herkunft" />
          </dt>
          <dd>
            {SOURCE_LABELS[device.source] ?? device.source}, erfasst am{" "}
            {formatDate(device.created_at)}
          </dd>
        </div>
        {device.note && (
          <div>
            <dt>Notiz</dt>
            <dd>{device.note}</dd>
          </div>
        )}
      </dl>
    </section>
  );
}

/** Reiter „Überblick“: bei wem, was dranhängt, Angaben, Garantie und Standort auf einer Seite */
function Overview({
  device,
  canEdit,
  onAssign,
  onChange,
}: {
  device: Hardware;
  canEdit: boolean;
  onAssign: () => void;
  onChange: (next: Hardware, text: string) => void;
}) {
  const retired = device.status === "ausgemustert";
  // Bei Verleih und Reservierung lehnt der Server eine neue Zuordnung ab
  const assignable = canEdit && !device.loan && device.use !== "reserviert";
  return (
    <div className="asset-columns">
      <div>
        {retired ? (
          <RetiredPanel device={device} canEdit={canEdit} onChange={onChange} />
        ) : (
          <section className="panel" aria-labelledby="geraet-bei-wem">
            <div className="panel-head">
              <h2 id="geraet-bei-wem">Bei wem</h2>
              {assignable && (
                <button type="button" className="button button-primary" onClick={onAssign}>
                  {device.holder_ref ? "Zuordnung ändern" : "Zuordnen"}
                </button>
              )}
            </div>
            <HolderChain device={device} />
          </section>
        )}
        <LinkedPanel device={device} />
        <DevicePanel device={device} />
      </div>
      <div>
        <WarrantyBrief device={device} />
        {!retired && (
          <LocationPanel
            key={`${device.location?.room_id}-${device.workplace_id}-${device.position_id}`}
            id="standort-titel"
            kind="geraet"
            objectId={device.id}
            emptyText="Diesem Gerät ist kein Raum zugeordnet, auch nicht über einen Arbeitsplatz oder eine Stelle."
          />
        )}
        <DokuBacklinks kind="hardware" id={device.id} />
      </div>
    </div>
  );
}

/** Das Wichtigste auf einen Blick, auf jedem Reiter */
function DeviceFacts({ device }: { device: Hardware }) {
  const numbers: [string, string, string][] = [
    ["Seriennummer", device.serial, "Seriennummer kopieren"],
    ["Hostname", device.hostname, "Hostname kopieren"],
  ];
  const where = device.room ? `${device.room}, ${device.floor}` : device.where;
  return (
    <dl className="asset-facts">
      <div>
        <dt>
          Stand <InfoTip term="bestand.geraet-stand" />
        </dt>
        <dd>
          <UsePill use={device.use} />
        </dd>
      </div>
      <div>
        <dt>
          Inventurnummer <InfoTip term="bestand.inventurnummer" />
        </dt>
        <dd className="mono">
          {device.inventory_no ?? "keine"}
          {device.inventory_no && (
            <CopyButton value={device.inventory_no} label="Inventurnummer kopieren" />
          )}
        </dd>
      </div>
      {numbers
        .filter(([, value]) => value)
        .map(([name, value, label]) => (
          <div key={name}>
            <dt>{name}</dt>
            <dd className="mono">
              {value}
              <CopyButton value={value} label={label} />
            </dd>
          </div>
        ))}
      {device.where && (
        <div>
          <dt>Standort</dt>
          <dd>
            {device.location ? (
              <Link to={locationPath(device.location.floor_id, device.location.room_id)}>
                {where}
              </Link>
            ) : (
              where
            )}
            {device.site_ref && <SiteTag site={device.site_ref} small />}
          </dd>
        </div>
      )}
    </dl>
  );
}

function todoItems(device: Hardware): TodoItem[] {
  return device.todo.map((entry) => {
    const { loan_id: loan, case_id: found } = entry;
    return {
      key: `${entry.reason}-${loan ?? found}`,
      what: DEVICE_REASONS[entry.reason].label,
      text: DEVICE_REASONS[entry.reason].since(entry.since),
      action: loan !== null ? "Verleih öffnen" : "Vorgang öffnen",
      run: () => navigate(loan !== null ? loanPath(loan) : casePath(found ?? 0)),
    };
  });
}

/** Technische Daten des Modells aus Lenovo PSREF, mit Link und Abruf auf Zuruf. */
function PsrefSection({
  device,
  canEdit,
  onChange,
}: {
  device: Hardware;
  canEdit: boolean;
  onChange: (device: Hardware) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ kind: "status" | "alert"; text: string } | null>(null);
  const psref = device.psref;
  const lenovo = (device.maker ?? "").trim().toLowerCase() === "lenovo";
  if (!psref && !(canEdit && lenovo)) {
    return null;
  }

  async function refresh() {
    setBusy(true);
    setMessage(null);
    try {
      const next = await refreshPsref(device.id);
      onChange(next);
      setMessage({
        kind: next.psref?.status === "fehler" ? "alert" : "status",
        text:
          next.psref?.status === "ok"
            ? "Die Daten aus PSREF sind aktuell."
            : next.psref?.status === "nicht_gefunden"
              ? "PSREF kennt dieses Modell nicht."
              : "Der Abruf aus PSREF ist fehlgeschlagen.",
      });
    } catch (error) {
      setMessage({
        kind: "alert",
        text: errorText(error, "Die Daten konnten nicht aus PSREF geholt werden."),
      });
    } finally {
      setBusy(false);
    }
  }

  const highlights = psref ? psrefHighlights(psref) : [];
  const link = psref && psref.url.startsWith("https://psref.lenovo.com/") ? psref.url : null;
  return (
    <div className="tech-part" role="group" aria-labelledby="geraet-psref">
      <div className="tech-part-head">
        <h3 id="geraet-psref" className="sub-head">
          Lenovo PSREF
          {psref?.name && (
            <>
              {" "}
              <span className="tech-part-name">· {psref.name}</span>
            </>
          )}
        </h3>
        <div className="panel-head-actions">
          {psref && psref.status !== "ok" && (
            <span className="pill pill-neutral">{PSREF_STATUS_LABELS[psref.status]}</span>
          )}
          {link && (
            <a href={link} target="_blank" rel="noopener noreferrer">
              Bei PSREF öffnen
              <span className="visually-hidden"> (öffnet in neuem Tab)</span>
            </a>
          )}
          {canEdit && lenovo && (
            <button
              type="button"
              className="button button-secondary"
              onClick={() => void refresh()}
              disabled={busy}
            >
              {busy ? "Wird abgerufen …" : "Bei PSREF abrufen"}
            </button>
          )}
        </div>
      </div>
      {!psref && (
        <p className="small">
          Für dieses Modell wurden noch keine Daten aus PSREF geholt. Abgefragt werden
          Lenovo-Geräte, deren Modell ein Maschinentyp ist, z. B. 10T700BTGE. Bei Monitoren liefert
          Lenovo den Maschinentyp zur Seriennummer, wenn der Abruf der Garantie eingeschaltet ist.
        </p>
      )}
      {psref?.status === "fehler" && psref.error && (
        <p className="field-error">Grund: {psref.error}</p>
      )}
      {highlights.length > 0 && (
        <dl className="facts facts-dense">
          {highlights.map((row) => (
            <div key={row.label}>
              <dt>{row.label}</dt>
              <dd>{row.value}</dd>
            </div>
          ))}
        </dl>
      )}
      {psref && psref.specs.length > 0 && (
        <details className="inline-details">
          <summary>Alle Merkmale ({psref.specs.length})</summary>
          <dl className="facts facts-dense">
            {psref.specs.map((row, index) => (
              <div key={`${row.name}-${index}`}>
                <dt>{row.name}</dt>
                <dd>{row.value}</dd>
              </div>
            ))}
          </dl>
        </details>
      )}
      <Feedback message={message} onClose={() => setMessage(null)} />
    </div>
  );
}

function TechTab({
  device,
  canEdit,
  onChange,
}: {
  device: Hardware;
  canEdit: boolean;
  onChange: (device: Hardware) => void;
}) {
  const ninja = device.ninja;
  const source = ninja
    ? [
        "nur lesend",
        ninja.ninja_id !== null ? `NinjaOne-ID ${ninja.ninja_id}` : "",
        ninja.seen_at ? `Abgleich ${formatDate(ninja.seen_at)}` : "",
      ]
        .filter(Boolean)
        .join(" · ")
    : "nur lesend";
  const rows = ninja ? ninjaFactRows(ninja.facts, { onDevice: true }) : [];
  return (
    <section className="panel" aria-labelledby="geraet-technik">
      <div className="panel-head">
        <h2 id="geraet-technik">Technik</h2>
        <span className="small">{source}</span>
      </div>
      <div className="detail-body">
        {!ninja ? (
          <p className="empty">
            Für dieses Gerät gibt es keine technischen Daten: Es ist nicht mit NinjaOne verknüpft.
          </p>
        ) : (
          <>
            {ninja.missing_since && (
              <p className="hint-box hint-warn">
                Seit {formatDate(ninja.missing_since)} nicht mehr in NinjaOne.
              </p>
            )}
            {rows.length > 0 && (
              <dl className="facts facts-dense">
                {rows.map((row) => (
                  <div key={row.label}>
                    <dt>{row.label}</dt>
                    <dd className={row.mono ? "mono" : undefined}>{row.value}</dd>
                  </div>
                ))}
              </dl>
            )}
          </>
        )}
        <PsrefSection device={device} canEdit={canEdit} onChange={onChange} />
      </div>
    </section>
  );
}

/** Steht das Gerät in einem Rack, führt ein Link dorthin. */
function RackLink({ hardwareId }: { hardwareId: number }) {
  const [found, setFound] = useState<Awaited<ReturnType<typeof fetchRackOfHardware>>>(null);
  useEffect(() => {
    let active = true;
    fetchRackOfHardware(hardwareId).then(
      (result) => active && setFound(result),
      () => undefined,
    );
    return () => {
      active = false;
    };
  }, [hardwareId]);
  return (
    found && (
      <p className="small">
        Unter „Racks“: <Link to={devicePath(found.device_id)}>{found.name}</Link>, {found.place}
        {found.hints.map((hint) => (
          <span key={hint} className="pill pill-todo">
            {hint}
          </span>
        ))}
      </p>
    )
  );
}

/** IT-Bestand › Hardware › Gerät: Überblick mit Zuordnung, Technik und Verlauf. */
export function HardwareDetailPage({
  hardwareId,
  tab,
  roles,
}: {
  hardwareId: number;
  tab: HardwareTab;
  roles: readonly string[];
}) {
  const canEdit = roles.includes(INVENTORY_EDITOR_ROLE);
  const [device, setDevice] = useState<Hardware | null>(null);
  const [master, setMaster] = useState<MasterData | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [mode, setMode] = useState<Mode>("");
  const [message, setMessage] = useState<FeedbackMessage | null>(null);

  useEffect(() => {
    let active = true;
    fetchHardware(hardwareId).then(
      (result) => active && setDevice(result),
      (error: unknown) =>
        active && setFailed(errorText(error, "Das Gerät konnte nicht geladen werden.")),
    );
    if (canEdit) {
      fetchMasterData().then(
        (result) => active && setMaster(result),
        () => undefined,
      );
    }
    return () => {
      active = false;
    };
  }, [hardwareId, canEdit]);

  const changed = (next: Hardware, text: string) => {
    setDevice(next);
    setMessage({ kind: "status", text });
  };
  // Ein Fenster schließt: ohne Stand abgebrochen, sonst mit Rückmeldung
  const done = (text: string) => (next: Hardware | null) => {
    setMode("");
    if (next) {
      changed(next, text);
    }
  };

  return (
    <div className="page page-wide">
      <BackLink toOrigin to={listPath(INVENTORY_HARDWARE_PATH)}>
        Alle Geräte
      </BackLink>
      {failed && (
        <p role="alert" className="hint-box hint-bad">
          {failed}
        </p>
      )}
      {!failed && !device && <Loading page />}
      {device && (
        <>
          <header className="page-head asset-head">
            <KindSign kind={device.kind} large />
            <div className="asset-title">
              <p className="module-label">IT-Bestand · {device.kind}</p>
              <h1>{device.label}</h1>
              <p className="page-sub">{deviceSub(device) || "Ohne Modell"}</p>
              {RACK_ROLES.some((role) => roles.includes(role)) && (
                <RackLink hardwareId={device.id} />
              )}
            </div>
            {canEdit && master && <DeviceActions device={device} onMode={setMode} />}
          </header>
          <Feedback message={message} onClose={() => setMessage(null)} />
          <DeviceFacts device={device} />
          <TodoPanel items={todoItems(device)} />
          <nav className="project-tabs" aria-label="Bereiche des Geräts">
            {HARDWARE_TABS.map((entry) => (
              <Link
                key={entry.id}
                to={hardwarePath(device.id, entry.id)}
                className={entry.id === tab ? "project-tab project-tab-on" : "project-tab"}
                aria-current={entry.id === tab ? "page" : undefined}
              >
                {entry.label}
              </Link>
            ))}
          </nav>
          {tab === "uebersicht" && (
            <Overview
              device={device}
              canEdit={canEdit}
              onAssign={() => setMode("zuordnen")}
              onChange={changed}
            />
          )}
          {tab === "technik" && (
            <>
              <WarrantyPanel device={device} canEdit={canEdit} onChange={setDevice} />
              <TechTab device={device} canEdit={canEdit} onChange={setDevice} />
            </>
          )}
          {tab === "verlauf" && <DayHistory events={device.events} />}
          {mode === "zuordnen" && (
            <HolderDialog
              device={device}
              onClose={() => setMode("")}
              onDone={done("Die Zuordnung ist geändert.")}
            />
          )}
          {mode === "bearbeiten" && master && (
            <EditForm
              device={device}
              master={master}
              onDone={done("Die Änderungen sind gespeichert.")}
            />
          )}
          {mode === "inventur" && (
            <InventoryNoForm device={device} onDone={done("Die Inventurnummer ist geändert.")} />
          )}
          {mode === "ausmustern" && master && (
            <RetireForm
              device={device}
              master={master}
              onDone={done("Das Gerät ist ausgemustert.")}
            />
          )}
        </>
      )}
    </div>
  );
}

/** Bearbeiten als Knopf, Selteneres hinter „mehr“ */
function DeviceActions({ device, onMode }: { device: Hardware; onMode: (mode: Mode) => void }) {
  const actions: MenuAction[] = [
    { label: "Inventurnummer ändern", icon: "bearbeiten", run: () => onMode("inventur") },
  ];
  if (device.use === "frei") {
    actions.push({
      label: "Verleihen",
      icon: "verleih",
      run: () => navigate(`${loanPath("neu")}?geraet=${device.id}`),
    });
  }
  if (device.status !== "ausgemustert") {
    actions.push({ label: "Ausmustern", icon: "loeschen", run: () => onMode("ausmustern") });
  }
  return (
    <div className="project-actions">
      <button
        type="button"
        className="button button-secondary"
        onClick={() => onMode("bearbeiten")}
      >
        Bearbeiten
      </button>
      <MenuButton actions={actions} />
    </div>
  );
}
