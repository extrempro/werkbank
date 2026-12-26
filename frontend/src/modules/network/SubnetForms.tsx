import { useEffect, useEffectEvent, useState, type FormEvent, type ReactNode } from "react";
import { errorText } from "../../api";
import { ComboField } from "../../components/ComboField";
import { CreateActions, CreatedNote } from "../../components/CreateActions";
import {
  ErrorSummary,
  Field,
  problemFor,
  RequiredNote,
  type Problem,
} from "../../components/Field";
import { FormDialog } from "../../components/FormDialog";
import { InfoTip } from "../../components/InfoTip";
import { FixedChoice, ListChoice } from "../../components/ListChoice";
import { useDirty } from "../../components/useDirty";
import { setLeaveGuard } from "../../router";
import { DeviceLinkField, linkInput, linkOf } from "./DeviceLinkField";
import { PurposeField } from "./PurposeField";
import { DepartmentField } from "./Responsible";
import {
  applyFirewallNets,
  createHost,
  createSubnet,
  fetchFirewallNets,
  HOST_KINDS,
  searchHardware,
  updateHost,
  updateSubnet,
  type ChoiceItem,
  type FirewallNet,
  type Host,
  type HostKind,
  type ListPreview,
  type Placement,
  type Ref,
  type Subnet,
  type SubnetResponsible,
  type SubnetDetail,
} from "./subnetsApi";

const CIDR_RE = /^[0-9a-fA-F:.]+\/\d{1,3}$/;
const ADDRESS_RE = /^[0-9a-fA-F:.]+$/;
const VLAN_MAX = 4094;
/** So lange wartet die Prüfung einer Liste nach der letzten Eingabe. */
const CHECK_DELAY = 400;
const ROWS_SHOWN = 20;

export const netze = (count: number) => (count === 1 ? "1 Netz" : `${count} Netze`);
export const adressen = (count: number) => (count === 1 ? "1 Adresse" : `${count} Adressen`);

/** VLAN aus dem Feld; undefined, wenn es keine Zahl von 1 bis 4094 ist. */
export function vlanOf(text: string): number | null | undefined {
  const clean = text.trim();
  if (clean === "") {
    return null;
  }
  const value = Number(clean);
  return /^\d{1,4}$/.test(clean) && value >= 1 && value <= VLAN_MAX ? value : undefined;
}

// --- Wozu ein Netz gehört -------------------------------------------------------------------

export interface PlaceOptions {
  ownAreas: Ref[];
  /** Netz ohne Bereich erlaubt */
  withoutArea: boolean;
  sites: Ref[];
  departments: Ref[];
}

export interface PlaceState {
  area: string;
  site: string;
  department: string;
  /** Bisher Zuständige (ältere Einträge: eine Stelle) */
  former: SubnetResponsible | null;
}

export function placeOf(subnet: Subnet | null, options: PlaceOptions): PlaceState {
  const only = options.withoutArea ? undefined : options.ownAreas[0];
  return {
    area: subnet
      ? String(subnet.area?.id ?? "")
      : only && options.ownAreas.length === 1
        ? String(only.id)
        : "",
    site: subnet?.site ? String(subnet.site.id) : "",
    department: String(subnet?.responsible?.department?.id ?? ""),
    former: subnet?.responsible ?? null,
  };
}

export function placementOf(place: PlaceState): Placement {
  return {
    area_id: place.area ? Number(place.area) : null,
    site_id: place.site ? Number(place.site) : null,
    department_id: place.department ? Number(place.department) : null,
  };
}

/** Fehlt der Bereich, obwohl er nötig ist? */
export function placeProblems(place: PlaceState, options: PlaceOptions): Problem[] {
  return !place.area && !options.withoutArea
    ? [{ id: "netz-bereich", label: "Bereich", text: "Wähl einen deiner Bereiche." }]
    : [];
}

/** Bereich, Standort und Zuständige; bei einer Liste gelten sie für alle Zeilen. */
export function PlaceFields({
  place,
  options,
  problems,
  onChange,
}: {
  place: PlaceState;
  options: PlaceOptions;
  problems: Problem[];
  onChange: (place: PlaceState) => void;
}) {
  return (
    <>
      {options.ownAreas.length > 0 && (
        <ListChoice
          id="netz-bereich"
          label={options.withoutArea ? "Bereich (freiwillig)" : "Bereich"}
          required={!options.withoutArea}
          none={options.withoutArea ? "ohne Bereich" : undefined}
          error={problemFor(problems, "netz-bereich")}
          hint="Bestimmt, wer das Netz pflegen darf. Lesen dürfen es alle mit dem Recht „Netz“."
          unit="Bereiche"
          placeholder="Name des Bereichs …"
          options={options.ownAreas.map((area) => ({ id: area.id, label: area.name }))}
          value={place.area}
          onChange={(area) => onChange({ ...place, area })}
        />
      )}
      {options.sites.length > 0 && (
        <ListChoice
          label="Standort (freiwillig)"
          hint="Aus dem IT-Bestand."
          none="ohne Standort"
          unit="Standorte"
          placeholder="Name des Standorts …"
          options={options.sites.map((site) => ({ id: site.id, label: site.name }))}
          value={place.site}
          onChange={(site) => onChange({ ...place, site })}
        />
      )}
      <DepartmentField
        value={place.department}
        departments={options.departments}
        former={place.former}
        onChange={(department) => onChange({ ...place, department })}
      />
    </>
  );
}

// --- Ein Netz -------------------------------------------------------------------------------

/** Netz anlegen oder ändern (im Fenster). */
export function SubnetForm({
  subnet,
  options,
  notice = null,
  onSaved,
  onCancel,
  onDelete,
}: {
  subnet: Subnet | null;
  options: PlaceOptions;
  /** Rückmeldung zum eben angelegten Netz */
  notice?: string | null;
  /** next: Die Maske bleibt für das nächste Netz offen. */
  onSaved: (id: number, cidr: string, next: boolean) => void;
  onCancel: () => void;
  onDelete?: () => void;
}) {
  const [cidr, setCidr] = useState(subnet?.cidr ?? "");
  const [name, setName] = useState(subnet?.name ?? "");
  const [vlan, setVlan] = useState(subnet?.vlan ? String(subnet.vlan) : "");
  const [dhcpFrom, setDhcpFrom] = useState(subnet?.dhcp_from ?? "");
  const [dhcpTo, setDhcpTo] = useState(subnet?.dhcp_to ?? "");
  const [note, setNote] = useState(subnet?.note ?? "");
  const [place, setPlace] = useState(() => placeOf(subnet, options));
  const [problems, setProblems] = useState<Problem[]>([]);
  const [failure, setFailure] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const dirty = useDirty([cidr, name, vlan, dhcpFrom, dhcpTo, note, JSON.stringify(place)]);

  const save = (next: boolean) => {
    const clean = cidr.trim();
    const number = vlanOf(vlan);
    const found: Problem[] = [];
    if (!CIDR_RE.test(clean)) {
      found.push({
        id: "netz-cidr",
        label: "Netz",
        text: "Trag das Netz mit Präfix ein, z. B. 10.0.0.0/24.",
      });
    }
    if (name.trim() === "") {
      found.push({ id: "netz-name", label: "Name", text: "Gib dem Netz einen Namen." });
    }
    if (number === undefined) {
      found.push({ id: "netz-vlan", label: "VLAN", text: "Trag eine Zahl von 1 bis 4094 ein." });
    }
    if ((dhcpFrom.trim() === "") !== (dhcpTo.trim() === "")) {
      found.push({
        id: dhcpFrom.trim() === "" ? "netz-dhcp-von" : "netz-dhcp-bis",
        label: "DHCP-Bereich",
        text: "Trag die erste und die letzte Adresse ein oder lass beide leer.",
      });
    }
    found.push(...placeProblems(place, options));
    setProblems(found);
    if (found.length > 0) {
      return;
    }
    const input = {
      cidr: clean,
      name: name.trim(),
      vlan: number ?? null,
      dhcp_from: dhcpFrom.trim(),
      dhcp_to: dhcpTo.trim(),
      note,
      ...placementOf(place),
    };
    setBusy(true);
    setFailure(null);
    (subnet ? updateSubnet(subnet.id, input) : createSubnet(input))
      .then(({ id }) => {
        setLeaveGuard(null);
        onSaved(id, clean, next);
      })
      .catch((problem: unknown) => {
        setFailure(errorText(problem, "Das Netz ließ sich nicht speichern."));
        setBusy(false);
      });
  };

  return (
    <FormDialog
      title={subnet ? `Netz ${subnet.cidr} bearbeiten` : "Netz anlegen"}
      dirty={dirty}
      busy={busy}
      error={failure}
      onClose={onCancel}
      onSubmit={(event) => {
        event.preventDefault();
        save(false);
      }}
      actions={
        subnet ? (
          <>
            <button type="submit" className="button button-primary" disabled={busy}>
              Änderungen speichern
            </button>
            {onDelete && (
              <button
                type="button"
                className="button button-secondary button-danger"
                disabled={busy}
                onClick={onDelete}
              >
                Netz löschen
              </button>
            )}
          </>
        ) : (
          <CreateActions
            label="Netz anlegen"
            nextLabel="Anlegen und nächstes eintragen"
            busy={busy}
            onNext={() => save(true)}
          />
        )
      }
    >
      <CreatedNote text={notice} />
      <RequiredNote />
      <ErrorSummary problems={problems} />
      <div className="form-grid">
        {" "}
        <Field
          label="Netz"
          id="netz-cidr"
          required
          hint="Adresse und Präfix, z. B. 10.0.0.0/24."
          error={problemFor(problems, "netz-cidr")}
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
        <Field
          label="Name"
          id="netz-name"
          required
          hint="Wofür das Netz da ist, z. B. „Clients Etage 1“."
          error={problemFor(problems, "netz-name")}
        >
          {(control) => (
            <input
              {...control}
              type="text"
              value={name}
              maxLength={120}
              autoComplete="off"
              onChange={(event) => setName(event.target.value)}
            />
          )}
        </Field>
        <Field label="VLAN (freiwillig)" id="netz-vlan" error={problemFor(problems, "netz-vlan")}>
          {(control) => (
            <input
              {...control}
              type="text"
              inputMode="numeric"
              value={vlan}
              maxLength={4}
              autoComplete="off"
              onChange={(event) => setVlan(event.target.value)}
            />
          )}
        </Field>
        <Field
          label="DHCP-Bereich von (freiwillig)"
          id="netz-dhcp-von"
          info={<InfoTip term="netz.dhcp" />}
          error={problemFor(problems, "netz-dhcp-von")}
        >
          {(control) => (
            <input
              {...control}
              className={`${control.className} mono`}
              type="text"
              value={dhcpFrom}
              maxLength={45}
              autoComplete="off"
              spellCheck={false}
              onChange={(event) => setDhcpFrom(event.target.value)}
            />
          )}
        </Field>
        <Field
          label="bis (freiwillig)"
          id="netz-dhcp-bis"
          error={problemFor(problems, "netz-dhcp-bis")}
        >
          {(control) => (
            <input
              {...control}
              className={`${control.className} mono`}
              type="text"
              value={dhcpTo}
              maxLength={45}
              autoComplete="off"
              spellCheck={false}
              onChange={(event) => setDhcpTo(event.target.value)}
            />
          )}
        </Field>
      </div>{" "}
      <PlaceFields place={place} options={options} problems={problems} onChange={setPlace} />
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

// --- Eine Adresse ---------------------------------------------------------------------------

const KIND_HINT: Record<HostKind, string> = {
  vergeben: "Ein Gerät oder Dienst nutzt sie.",
  gateway: "Der Weg aus dem Netz heraus.",
  reserviert: "Freihalten, noch nicht in Gebrauch.",
};

/** Vorschlag für den DNS-Namen aus dem Namen der Adresse („Drucker 01“ → „drucker-01“). */
export function dnsName(name: string): string {
  return name
    .trim()
    .toLowerCase()
    .replaceAll("ä", "ae")
    .replaceAll("ö", "oe")
    .replaceAll("ü", "ue")
    .replaceAll("ß", "ss")
    .replace(/[^a-z0-9-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 63);
}

/** Adresse vergeben oder ändern (im Fenster). */
export function HostForm({
  detail,
  host,
  address: preset,
  notice = null,
  context,
  onSaved,
  onCancel,
}: {
  detail: SubnetDetail;
  host: Host | null;
  /** vorbelegt: angetippte Kachel oder nächste freie Adresse */
  address: string;
  notice?: string | null;
  /** Was über die Adresse schon bekannt ist */
  context?: ReactNode;
  onSaved: (address: string, next: boolean) => void;
  onCancel: () => void;
}) {
  const [address, setAddress] = useState(host?.address ?? preset);
  const [name, setName] = useState(host?.name ?? "");
  const [kind, setKind] = useState<HostKind>(host?.kind ?? "vergeben");
  const [hardware, setHardware] = useState<ChoiceItem | null>(
    host?.hardware ? { id: host.hardware.id, label: host.hardware.label, detail: "" } : null,
  );
  const [purpose, setPurpose] = useState(host?.purpose ?? "");
  const [link, setLink] = useState(() => linkOf(host?.device ?? null));
  const [note, setNote] = useState(host?.note ?? "");
  const [zone, setZone] = useState("");
  // null: folgt dem Namen, bis jemand das Feld selbst ändert
  const [record, setRecord] = useState<string | null>(null);
  const [problems, setProblems] = useState<Problem[]>([]);
  const [failure, setFailure] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const dirty = useDirty([
    address,
    name,
    kind,
    hardware?.id ?? "",
    purpose,
    link.device?.id ?? "",
    link.port,
    note,
    zone,
    record ?? "",
  ]);
  const recordName = record ?? dnsName(name);
  const zoneName = detail.dns_zones.find((entry) => String(entry.id) === zone)?.name;

  const save = (next: boolean) => {
    const clean = address.trim();
    const found: Problem[] = [];
    if (!ADDRESS_RE.test(clean)) {
      found.push({
        id: "adresse-ip",
        label: "Adresse",
        text: "Trag eine IP-Adresse aus diesem Netz ein.",
      });
    }
    if (name.trim() === "") {
      found.push({
        id: "adresse-name",
        label: "Name",
        text: "Trag ein, wer oder was die Adresse nutzt.",
      });
    }
    if (zone && recordName.trim() === "") {
      found.push({ id: "adresse-dns", label: "Name im DNS", text: "Trag den Namen ein." });
    }
    setProblems(found);
    if (found.length > 0) {
      return;
    }
    const input = {
      address: clean,
      name: name.trim(),
      kind,
      // Ohne Recht im IT-Bestand lässt der Server das Gerät, wie es ist
      hardware_id: detail.can_pick_hardware ? (hardware?.id ?? null) : null,
      ...linkInput(link, host?.device ?? null),
      purpose: purpose.trim(),
      note,
      dns: !host && zone ? { zone_id: Number(zone), name: recordName.trim() } : null,
    };
    setBusy(true);
    setFailure(null);
    (host ? updateHost(host.id, input) : createHost(detail.subnet.id, input))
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
      title={host ? `Adresse ${host.address} bearbeiten` : "Adresse vergeben"}
      sub={`${detail.subnet.cidr} ${detail.subnet.name}`}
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
        host ? (
          <button type="submit" className="button button-primary" disabled={busy}>
            Änderungen speichern
          </button>
        ) : (
          <CreateActions
            label="Adresse vergeben"
            nextLabel="Vergeben und nächste eintragen"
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
        id="adresse-ip"
        required
        hint={
          !host && preset && preset === detail.next_free
            ? "Vorgeschlagen ist die nächste freie Adresse."
            : undefined
        }
        error={problemFor(problems, "adresse-ip")}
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
      <Field
        label="Name"
        id="adresse-name"
        required
        hint="Wer oder was die Adresse nutzt, z. B. „drucker-01“."
        error={problemFor(problems, "adresse-name")}
      >
        {(control) => (
          <input
            {...control}
            type="text"
            value={name}
            maxLength={120}
            autoComplete="off"
            onChange={(event) => setName(event.target.value)}
          />
        )}
      </Field>
      <FixedChoice<HostKind>
        label="Art"
        value={kind}
        wide
        hint={KIND_HINT[kind]}
        options={HOST_KINDS.map((key) => ({ value: key, label: detail.kinds[key] }))}
        onChange={setKind}
      />
      <PurposeField value={purpose} onChange={setPurpose} />
      <DeviceLinkField
        value={link}
        canPick={detail.can_pick_device}
        hidden={host?.device_hidden ?? false}
        onChange={setLink}
      />
      {detail.can_pick_hardware ? (
        <div className="field-wide">
          <ComboField<ChoiceItem>
            label="Gerät im IT-Bestand (freiwillig)"
            value={hardware}
            onChange={setHardware}
            search={searchHardware}
            placeholder="Name, Inventar- oder Seriennummer …"
            hint="Für Geräte ohne Platz im Rack, z. B. Drucker."
            nothingFound={() => "Kein Gerät gefunden."}
          />
        </div>
      ) : (
        host?.hardware_hidden && (
          <p className="small field-wide">
            Mit einem Gerät im IT-Bestand verknüpft. Ändern kann das nur, wer im IT-Bestand lesen
            darf.
          </p>
        )
      )}
      {!host && detail.dns_zones.length > 0 && (
        <>
          <ListChoice
            label="DNS-Eintrag anlegen (freiwillig)"
            hint="Interne Zone in der Werkbank. Auf deinem DNS-Server ändert sich dadurch nichts."
            none="kein DNS-Eintrag"
            unit="interne Zonen"
            placeholder="Zone wählen …"
            options={detail.dns_zones.map((entry) => ({ id: entry.id, label: entry.name }))}
            value={zone}
            onChange={setZone}
          />
          {zone && (
            <Field
              label="Name im DNS"
              id="adresse-dns"
              required
              wide
              hint={`Ergibt ${recordName || "…"}.${zoneName ?? ""}`}
              error={problemFor(problems, "adresse-dns")}
            >
              {(control) => (
                <input
                  {...control}
                  className={`${control.className} mono`}
                  type="text"
                  value={recordName}
                  maxLength={253}
                  autoComplete="off"
                  spellCheck={false}
                  onChange={(event) => setRecord(event.target.value)}
                />
              )}
            </Field>
          )}
        </>
      )}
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
    </FormDialog>
  );
}

// --- Liste einfügen -------------------------------------------------------------------------

/**
 * Liste aus Excel einfügen: Der Server prüft beim Tippen jede Zeile; übernommen wird alles oder
 * nichts, damit nie eine halbe Liste stehen bleibt.
 */
export function ListImport({
  title,
  sub,
  columns,
  example,
  noun,
  dirty = false,
  check,
  apply,
  checkKey = "",
  blocked = false,
  children,
  onDone,
  onCancel,
}: {
  title: string;
  sub?: string;
  /** Spalten der Reihe nach, z. B. „Netz, Name, VLAN, Notiz“ */
  columns: string;
  example: string;
  noun: (count: number) => string;
  /** Auch die Felder in `children` sind geändert */
  dirty?: boolean;
  check: (text: string) => Promise<ListPreview>;
  apply: (text: string) => Promise<{ count: number }>;
  /** Ändert sich mit den Feldern in `children`, damit neu geprüft wird */
  checkKey?: string;
  /** Vor der Liste fehlt noch etwas (z. B. der Bereich) */
  blocked?: boolean;
  /** Felder über der Liste, die für alle Zeilen gelten */
  children?: ReactNode;
  onDone: (count: number) => void;
  onCancel: () => void;
}) {
  const [text, setText] = useState("");
  const [loaded, setLoaded] = useState<{
    key: string;
    preview: ListPreview | null;
    error: string | null;
  } | null>(null);
  const [failure, setFailure] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const key = text.trim() === "" || blocked ? "" : `${checkKey}\n${text}`;
  const load = useEffectEvent(() => check(text));
  useEffect(() => {
    if (!key) {
      return;
    }
    let active = true;
    const timer = window.setTimeout(
      () =>
        load().then(
          (preview) => active && setLoaded({ key, preview, error: null }),
          (problem: unknown) =>
            active &&
            setLoaded({
              key,
              preview: null,
              error: errorText(problem, "Die Liste ließ sich nicht prüfen."),
            }),
        ),
      CHECK_DELAY,
    );
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [key]);
  const current = key !== "" && loaded?.key === key ? loaded : null;
  const preview = current?.preview ?? null;
  const good = preview !== null && preview.problems === 0 ? preview.rows.length : 0;
  // Zeilen mit Fehler zuerst: Sie halten die Liste auf
  const rows = preview
    ? [...preview.rows.filter((row) => row.problem), ...preview.rows.filter((row) => !row.problem)]
    : [];

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (good === 0 || busy) {
      return;
    }
    setBusy(true);
    setFailure(null);
    apply(text).then(
      ({ count }) => {
        setLeaveGuard(null);
        onDone(count);
      },
      (problem: unknown) => {
        setFailure(errorText(problem, "Die Liste ließ sich nicht übernehmen."));
        setBusy(false);
      },
    );
  };

  return (
    <FormDialog
      title={title}
      sub={sub}
      dirty={dirty || text.trim() !== ""}
      busy={busy}
      error={failure ?? current?.error ?? null}
      onClose={onCancel}
      onSubmit={submit}
      actions={
        <button type="submit" className="button button-primary" disabled={good === 0 || busy}>
          {good > 0 ? `${noun(good)} übernehmen` : "Übernehmen"}
        </button>
      }
    >
      {children}
      <Field
        label="Liste"
        required
        wide
        hint={`Spalten: ${columns}. Kopier sie aus Excel oder trenn sie mit Semikolon, eine Zeile je Eintrag. Eine Kopfzeile darf dabei sein.`}
      >
        {(control) => (
          <textarea
            {...control}
            className={`${control.className} mono`}
            rows={8}
            value={text}
            placeholder={example}
            spellCheck={false}
            onChange={(event) => setText(event.target.value)}
          />
        )}
      </Field>
      <section className="bulk-preview field-wide" aria-label="Vorschau">
        <p role="status" className="small">
          {blocked && text.trim() !== ""
            ? "Wähl zuerst den Bereich."
            : key === ""
              ? "Sobald etwas in der Liste steht, siehst du hier, was übernommen wird."
              : !current
                ? "Liste wird geprüft …"
                : !preview
                  ? ""
                  : preview.problems > 0
                    ? `${preview.problems} von ${preview.rows.length} Zeilen stimmen noch nicht. Übernommen wird erst, wenn alle passen.`
                    : `${noun(preview.rows.length)}, alle Zeilen passen.`}
        </p>
        {rows.length > 0 && (
          <ul className="net-list-check" aria-label="Zeilen der Liste">
            {rows.slice(0, ROWS_SHOWN).map((row) => (
              <li key={row.line} data-state={row.problem ? "fehler" : "gut"}>
                <span className="small budget-muted">Zeile {row.line}</span>
                <span className="mono dns-wrap">{row.value}</span>
                <span className="dns-wrap">
                  {row.name}
                  {row.vlan !== null && ` · VLAN ${row.vlan}`}
                  {row.note && ` · ${row.note}`}
                </span>
                {row.problem && <strong className="net-list-problem">{row.problem}</strong>}
              </li>
            ))}
            {rows.length > ROWS_SHOWN && (
              <li className="small budget-muted">+ {rows.length - ROWS_SHOWN} weitere</li>
            )}
          </ul>
        )}
      </section>
    </FormDialog>
  );
}

// --- Aus der Firewall -----------------------------------------------------------------------

interface Pick {
  on: boolean;
  name: string;
  vlan: string;
}

/** Netze aus dem FortiGate-Abruf übernehmen: wählen, Name und VLAN prüfen, zuordnen. */
export function FirewallImport({
  options,
  onDone,
  onCancel,
}: {
  options: PlaceOptions;
  onDone: (count: number) => void;
  onCancel: () => void;
}) {
  const [nets, setNets] = useState<FirewallNet[] | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [picks, setPicks] = useState<Record<string, Pick>>({});
  const [place, setPlace] = useState(() => placeOf(null, options));
  const [problems, setProblems] = useState<Problem[]>([]);
  const [failure, setFailure] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let active = true;
    fetchFirewallNets().then(
      (rows) => active && setNets(rows),
      (problem: unknown) =>
        active &&
        setFailed(errorText(problem, "Die Netze der Firewall konnten nicht geladen werden.")),
    );
    return () => {
      active = false;
    };
  }, []);

  const pickOf = (net: FirewallNet): Pick =>
    picks[net.cidr] ?? { on: false, name: net.name, vlan: net.vlan ? String(net.vlan) : "" };
  const change = (net: FirewallNet, patch: Partial<Pick>) =>
    setPicks((current) => ({ ...current, [net.cidr]: { ...pickOf(net), ...patch } }));
  const open = (nets ?? []).filter((net) => !net.problem);
  const closed = (nets ?? []).filter((net) => net.problem);
  const chosen = open.filter((net) => pickOf(net).on);

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const found = placeProblems(place, options);
    for (const net of chosen) {
      const pick = pickOf(net);
      if (pick.name.trim() === "") {
        found.push({ id: `fw-name-${net.cidr}`, label: net.cidr, text: "Der Name fehlt." });
      }
      if (vlanOf(pick.vlan) === undefined) {
        found.push({
          id: `fw-vlan-${net.cidr}`,
          label: net.cidr,
          text: "Das VLAN ist keine Zahl von 1 bis 4094.",
        });
      }
    }
    setProblems(found);
    if (found.length > 0 || chosen.length === 0) {
      return;
    }
    setBusy(true);
    setFailure(null);
    applyFirewallNets(
      chosen.map((net) => ({
        cidr: net.cidr,
        name: pickOf(net).name.trim(),
        vlan: vlanOf(pickOf(net).vlan) ?? null,
      })),
      placementOf(place),
    ).then(
      ({ count }) => {
        setLeaveGuard(null);
        onDone(count);
      },
      (problem: unknown) => {
        setFailure(errorText(problem, "Die Netze ließen sich nicht übernehmen."));
        setBusy(false);
      },
    );
  };

  return (
    <FormDialog
      title="Netze aus der Firewall übernehmen"
      sub="Aus dem letzten FortiGate-Abruf. Die Adresse der Firewall wird als Gateway eingetragen."
      wide
      dirty={chosen.length > 0}
      busy={busy}
      error={failure ?? failed}
      onClose={onCancel}
      onSubmit={submit}
      actions={
        <button
          type="submit"
          className="button button-primary"
          disabled={chosen.length === 0 || busy}
        >
          {chosen.length > 0 ? `${netze(chosen.length)} übernehmen` : "Übernehmen"}
        </button>
      }
    >
      <ErrorSummary problems={problems} />
      <section className="field-wide" aria-labelledby="fw-netze">
        <h3 id="fw-netze">Netze</h3>
        {!nets && !failed && <p role="status">Wird geladen …</p>}
        {nets && open.length === 0 && (
          <p className="small">
            {nets.length === 0
              ? "Der letzte Abruf enthält kein internes Netz."
              : "Alle Netze der Firewall sind schon eingetragen oder überschneiden sich."}
          </p>
        )}
        {open.length > 0 && (
          <>
            <p>
              <button
                type="button"
                className="button button-ghost"
                onClick={() =>
                  setPicks(
                    Object.fromEntries(
                      open.map((net) => [
                        net.cidr,
                        { ...pickOf(net), on: chosen.length < open.length },
                      ]),
                    ),
                  )
                }
              >
                {chosen.length < open.length ? `Alle ${open.length} wählen` : "Auswahl aufheben"}
              </button>
            </p>
            <ul className="net-fw-list">
              {open.map((net) => {
                const pick = pickOf(net);
                return (
                  <li key={net.cidr}>
                    <label className="check-label">
                      <input
                        type="checkbox"
                        className="check"
                        checked={pick.on}
                        onChange={(event) => change(net, { on: event.target.checked })}
                      />
                      <span>
                        <span className="mono">{net.cidr}</span>
                        <span className="small budget-muted net-fw-source">
                          {net.device}, {net.interface}
                        </span>
                      </span>
                    </label>
                    {pick.on && (
                      <div className="form-grid">
                        <Field
                          label="Name"
                          id={`fw-name-${net.cidr}`}
                          required
                          error={problemFor(problems, `fw-name-${net.cidr}`)}
                        >
                          {(control) => (
                            <input
                              {...control}
                              type="text"
                              value={pick.name}
                              maxLength={120}
                              onChange={(event) => change(net, { name: event.target.value })}
                            />
                          )}
                        </Field>
                        <Field
                          label="VLAN (freiwillig)"
                          id={`fw-vlan-${net.cidr}`}
                          error={problemFor(problems, `fw-vlan-${net.cidr}`)}
                        >
                          {(control) => (
                            <input
                              {...control}
                              type="text"
                              inputMode="numeric"
                              value={pick.vlan}
                              maxLength={4}
                              onChange={(event) => change(net, { vlan: event.target.value })}
                            />
                          )}
                        </Field>
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
          </>
        )}
        {closed.length > 0 && (
          <details>
            <summary>
              {closed.length === 1 ? "1 Netz geht nicht" : `${closed.length} Netze gehen nicht`}
            </summary>
            <ul className="plain small">
              {closed.map((net) => (
                <li key={net.cidr}>
                  <span className="mono">{net.cidr}</span> {net.problem}
                </li>
              ))}
            </ul>
          </details>
        )}
      </section>
      {open.length > 0 && (
        <PlaceFields place={place} options={options} problems={problems} onChange={setPlace} />
      )}
    </FormDialog>
  );
}
