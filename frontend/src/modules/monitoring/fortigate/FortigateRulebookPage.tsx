import { useEffect, useState, type FormEvent } from "react";
import { errorText } from "../../../api";
import { useConfirm } from "../../../components/ConfirmDialog";
import { Feedback, type FeedbackMessage } from "../../../components/Feedback";
import { CheckChips, Field } from "../../../components/Field";
import { FileDrop } from "../../../components/FileDrop";
import { FormDialog } from "../../../components/FormDialog";
import { IconButton } from "../../../components/IconButton";
import { InfoTip } from "../../../components/InfoTip";
import { useLeaveGuard } from "../../../components/LeaveGuard";
import { Loading } from "../../../components/Loading";
import { useDirty } from "../../../components/useDirty";
import { setLeaveGuard } from "../../../router";
import {
  fetchRulebook,
  previewRulebook,
  saveRulebook,
  type DeviceTemplates,
  type GroupKind,
  type Rulebook,
  type RulebookSettings,
  type RuleGroup,
  type RulePrefixes,
  type RuleTemplate,
} from "./rulesApi";

/* Verwaltung › FortiGate-Regelwerk: eigene Vorgaben für Policies. Alles steht in einem Entwurf
   auf der Seite; gespeichert wird erst unten, nach der Vorschau des Servers. */

const KIND_LABELS: Record<GroupKind, string> = {
  verbot: "Verbot",
  fein: "Feinregel",
  durchleitung: "Durchleitung",
  gemischt: "gemischt",
};
const PREFIX_LABELS: {
  key: keyof Omit<RulePrefixes, "builtin_services_allowed">;
  label: string;
}[] = [
  { key: "host", label: "Einzelne Adresse" },
  { key: "network", label: "Netz" },
  { key: "range", label: "Bereich" },
  { key: "fqdn", label: "Name (FQDN)" },
  { key: "address_group", label: "Adressgruppe" },
  { key: "service", label: "Dienst" },
  { key: "service_group", label: "Dienstgruppe" },
];
const FILE_LIMIT = 1024 * 1024;
const EMPTY_GROUP: RuleGroup = {
  name: "",
  kind: "fein",
  any_allowed: false,
  loopback_allowed: false,
  nat_allowed: true,
  closing: false,
  profiles: [],
};

/** Worte aus einem Textfeld: durch Komma, Leerzeichen oder Zeilen getrennt, ohne Doppelte. */
export function words(text: string): string[] {
  return [...new Set(text.split(/[\s,;]+/).filter(Boolean))];
}

/** „Quelle > Ziel“ je Zeile; `null`, wenn eine Zeile nicht passt. */
export function forbiddenPaths(text: string): RuleTemplate["forbidden"] | null {
  const out: RuleTemplate["forbidden"] = [];
  for (const line of text.split("\n").filter((entry) => entry.trim())) {
    const parts = line.split(">").map((part) => part.trim());
    const [source, target] = parts;
    if (parts.length !== 2 || !source || !target) {
      return null;
    }
    out.push({ source, target });
  }
  return out;
}

function groupCount(book: Rulebook): number {
  return book.templates.reduce((sum, template) => sum + template.groups.length, 0);
}

export function FortigateRulebookPage() {
  const [data, setData] = useState<RulebookSettings | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<FeedbackMessage | null>(null);
  const [round, setRound] = useState(0);
  useEffect(() => {
    let active = true;
    fetchRulebook().then(
      (value) => active && setData(value),
      (caught: unknown) =>
        active && setError(errorText(caught, "Die Vorgaben konnten nicht geladen werden.")),
    );
    return () => {
      active = false;
    };
  }, []);
  return (
    <div className="page page-wide">
      <header className="page-head">
        <div>
          <p className="module-label">Verwaltung</p>
          <h1>FortiGate-Regelwerk</h1>
          <p className="page-sub">
            Eure eigenen Vorgaben für Policies. Die Werkbank prüft sie nach jedem Abruf und zeigt
            Abweichungen unter IT-Monitoring › FortiGate › Regelwerk.
          </p>
        </div>
      </header>
      {error && (
        <p role="alert" className="hint-box hint-bad">
          {error}
        </p>
      )}
      {!data && !error && <Loading page />}
      {data && (
        <RulebookForm
          key={round}
          data={data}
          onMessage={setMessage}
          onSaved={(next) => {
            setData(next);
            setRound((value) => value + 1);
          }}
        />
      )}
      <Feedback message={message} onClose={() => setMessage(null)} />
    </div>
  );
}

function RulebookForm({
  data,
  onSaved,
  onMessage,
}: {
  data: RulebookSettings;
  onSaved: (data: RulebookSettings) => void;
  onMessage: (message: FeedbackMessage) => void;
}) {
  const [book, setBook] = useState(data.book);
  const [devices, setDevices] = useState<DeviceTemplates>(() =>
    Object.fromEntries(data.devices.map((device) => [String(device.id), device.template])),
  );
  const [busy, setBusy] = useState(false);
  const [ask, confirmDialog] = useConfirm();
  const dirty = useDirty([book, devices]);
  const leaveDialog = useLeaveGuard(dirty);
  const patch = (values: Partial<Rulebook>) => setBook((current) => ({ ...current, ...values }));
  const names = book.templates.map((template) => template.name);
  // Zuordnungen zu gelöschten Vorlagen fallen weg
  const mapping = Object.fromEntries(
    Object.entries(devices).filter(([, name]) => names.includes(name)),
  );

  const save = () =>
    saveRulebook(book, mapping, data.version).then(
      (next) => {
        setLeaveGuard(null);
        onSaved(next);
        onMessage({ kind: "status", text: "Die Vorgaben sind gespeichert." });
      },
      (caught: unknown) =>
        onMessage({
          kind: "alert",
          text: errorText(caught, "Die Vorgaben konnten nicht gespeichert werden."),
        }),
    );
  /** Erst prüfen und das Ergebnis nennen, dann speichern */
  const check = (event: FormEvent) => {
    event.preventDefault();
    setBusy(true);
    previewRulebook(book, mapping)
      .then(
        (result) =>
          ask(
            {
              title: "Vorgaben speichern?",
              text:
                result.policies === 0
                  ? "Es wird noch keine Policy geprüft: Ordne den Geräten eine Vorlage zu, oder warte auf den ersten Abruf."
                  : `Danach haben ${result.open} von ${result.policies} Policies offene Punkte. An den Firewalls ändert sich nichts.`,
              action: "Speichern",
            },
            save,
          ),
        (caught: unknown) =>
          onMessage({
            kind: "alert",
            text: errorText(caught, "Die Vorgaben konnten nicht geprüft werden."),
          }),
      )
      .finally(() => setBusy(false));
  };

  return (
    <form className="settings-form fg-rulebook" onSubmit={check}>
      <ImportSection
        book={data.book}
        saved={data.saved}
        mapping={mapping}
        onRead={(next) => setBook(next)}
      />
      <section className="panel" aria-labelledby="fg-rw-geraete">
        <div className="panel-head">
          <h2 id="fg-rw-geraete">Geräte</h2>
        </div>
        <div className="fg-rule-box">
          <p className="small">
            Jedes Gerät wird gegen eine Vorlage geprüft. Ein erstmals zugeordnetes Gerät startet mit
            allen Policies als Altbestand.
          </p>
          {data.devices.length === 0 && <p>Es ist noch kein Gerät eingerichtet.</p>}
          <div className="form-grid">
            {data.devices.map((device) => (
              <Field
                key={device.id}
                label={device.name}
                hint={device.enabled ? undefined : "Der Abruf ist ausgeschaltet."}
              >
                {(control) => (
                  <select
                    {...control}
                    value={mapping[String(device.id)] ?? ""}
                    onChange={(event) =>
                      setDevices((current) => ({
                        ...current,
                        [String(device.id)]: event.target.value,
                      }))
                    }
                  >
                    <option value="">nicht prüfen</option>
                    {names.map((name) => (
                      <option key={name} value={name}>
                        {name}
                      </option>
                    ))}
                  </select>
                )}
              </Field>
            ))}
          </div>
        </div>
      </section>
      <section className="panel" aria-labelledby="fg-rw-regeln">
        <div className="panel-head">
          <h2 id="fg-rw-regeln">Was geprüft wird</h2>
        </div>
        <div className="fg-rule-box">
          <span className="fg-rule-check">
            <label className="check-label">
              <input
                type="checkbox"
                className="check"
                checked={book.separate_legacy}
                onChange={(event) => patch({ separate_legacy: event.target.checked })}
              />
              <span>
                Altbestand getrennt führen
                <span className="fg-sub">
                  Policies, die seit dem Start weder neu noch geändert sind, stehen für sich und
                  lösen keine Glocke aus.
                </span>
              </span>
            </label>
            <InfoTip term="fortigate.altbestand" />
          </span>
          <fieldset className="fg-fieldset">
            <legend>Vorgaben</legend>
            {data.rules.map((rule) => (
              <label key={rule.code} className="check-label">
                <input
                  type="checkbox"
                  className="check"
                  checked={!book.disabled.includes(rule.code)}
                  onChange={(event) =>
                    patch({
                      disabled: event.target.checked
                        ? book.disabled.filter((code) => code !== rule.code)
                        : [...book.disabled, rule.code],
                    })
                  }
                />
                <span>
                  {rule.title}
                  <span className="fg-sub">{rule.description}</span>
                </span>
              </label>
            ))}
          </fieldset>
        </div>
      </section>
      <NamesSection book={book} patch={patch} />
      <TemplatesSection
        templates={book.templates}
        profiles={data.profiles}
        onChange={(templates, renamed) => {
          patch({ templates });
          if (renamed) {
            setDevices((current) =>
              Object.fromEntries(
                Object.entries(current).map(([id, name]) => [
                  id,
                  name === renamed.from ? renamed.to : name,
                ]),
              ),
            );
          }
        }}
      />
      <div className="actions">
        <button type="submit" className="button button-primary" disabled={busy || !dirty}>
          Vorgaben speichern
        </button>
        {dirty && <p className="small">Es gibt ungespeicherte Änderungen.</p>}
      </div>
      {confirmDialog}
      {leaveDialog}
    </form>
  );
}

/** Vorgaben als Datei einlesen (nur in den Entwurf) und die gespeicherten als Datei sichern. */
function ImportSection({
  book,
  saved,
  mapping,
  onRead,
}: {
  book: Rulebook;
  saved: boolean;
  mapping: DeviceTemplates;
  onRead: (book: Rulebook) => void;
}) {
  const [file, setFile] = useState<{ name: string; size: number } | null>(null);
  const [detail, setDetail] = useState("");
  const [error, setError] = useState<string | null>(null);

  const read = async (chosen: File) => {
    setError(null);
    setFile(null);
    if (!chosen.name.toLowerCase().endsWith(".json") || chosen.size > FILE_LIMIT) {
      setError("Bitte wähle eine Datei mit der Endung .json, höchstens 1 MB groß.");
      return;
    }
    let content: unknown;
    try {
      content = JSON.parse(await chosen.text());
    } catch {
      setError("Die Datei ist kein gültiges JSON.");
      return;
    }
    if (typeof content !== "object" || content === null || Array.isArray(content)) {
      setError("In der Datei stehen keine Vorgaben für das Regelwerk.");
      return;
    }
    try {
      const wanted = (content as Partial<Rulebook>).templates;
      const names = Array.isArray(wanted) ? wanted.map((template) => template?.name) : [];
      // Die Zuordnung bleibt, soweit es die Vorlage in der Datei auch gibt
      const kept = Object.fromEntries(
        Object.entries(mapping).filter(([, name]) => names.includes(name)),
      );
      const result = await previewRulebook(content, kept);
      const templates = result.book.templates.length;
      setFile({ name: chosen.name, size: chosen.size });
      setDetail(
        `${templates === 1 ? "1 Vorlage" : `${templates} Vorlagen`} mit ${groupCount(result.book)} Gruppen gelesen, noch nicht gespeichert`,
      );
      onRead(result.book);
    } catch (caught) {
      setError(errorText(caught, "Die Datei konnte nicht gelesen werden."));
    }
  };
  const download = () => {
    const link = document.createElement("a");
    link.href = URL.createObjectURL(
      new Blob([JSON.stringify(book, null, 2)], { type: "application/json" }),
    );
    link.download = "fortigate-regelwerk.json";
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(link.href);
  };
  return (
    <section className="panel" aria-labelledby="fg-rw-datei">
      <div className="panel-head">
        <h2 id="fg-rw-datei">Als Datei</h2>
      </div>
      <div className="fg-rule-box">
        <p className="small">
          Eine eingelesene Datei füllt die Felder auf dieser Seite und ersetzt dabei alle Vorgaben.
          Gespeichert wird erst unten.
        </p>
        <FileDrop
          label="Vorgaben einlesen (.json, bis 1 MB)"
          accept=".json,application/json"
          file={file}
          detail={detail}
          error={error}
          onFile={(chosen) => void read(chosen)}
        />
        {saved && (
          <div className="actions">
            <button type="button" className="button button-secondary" onClick={download}>
              Gespeicherte Vorgaben als Datei sichern
            </button>
          </div>
        )}
      </div>
    </section>
  );
}

/** Textfeld für mehrere Worte: Der Text bleibt beim Tippen, wie er ist. */
function WordsField({
  label,
  hint,
  value,
  onChange,
}: {
  label: string;
  hint: string;
  value: string[];
  onChange: (value: string[]) => void;
}) {
  const [text, setText] = useState(value.join(", "));
  // Von außen geändert (Datei eingelesen): übernehmen
  const shown = JSON.stringify(words(text)) === JSON.stringify(value) ? text : value.join(", ");
  return (
    <Field label={label} hint={hint} wide>
      {(control) => (
        <textarea
          {...control}
          rows={2}
          spellCheck={false}
          value={shown}
          onChange={(event) => {
            setText(event.target.value);
            onChange(words(event.target.value));
          }}
        />
      )}
    </Field>
  );
}

function TextField({
  label,
  hint,
  value,
  maxLength,
  onChange,
}: {
  label: string;
  hint?: string;
  value: string;
  maxLength: number;
  onChange: (value: string) => void;
}) {
  return (
    <Field label={label} hint={hint}>
      {(control) => (
        <input
          {...control}
          type="text"
          spellCheck={false}
          maxLength={maxLength}
          value={value}
          onChange={(event) => onChange(event.target.value.trim())}
        />
      )}
    </Field>
  );
}

function NamesSection({
  book,
  patch,
}: {
  book: Rulebook;
  patch: (values: Partial<Rulebook>) => void;
}) {
  const { naming, prefixes, description } = book;
  const name = (values: Partial<Rulebook["naming"]>) => patch({ naming: { ...naming, ...values } });
  const text = (values: Partial<Rulebook["description"]>) =>
    patch({ description: { ...description, ...values } });
  return (
    <section className="panel" aria-labelledby="fg-rw-namen">
      <div className="panel-head">
        <h2 id="fg-rw-namen">Namen und Beschreibung</h2>
      </div>
      <div className="fg-rule-box">
        <fieldset className="fg-fieldset">
          <legend>Name der Policy</legend>
          <p className="small">
            Aufbau: Nummer der Gruppe, Quelle-Ziel, Dienst und ein Zusatz, zum Beispiel
            30_CLT-SRV_HTTPS.
          </p>
          <div className="form-grid">
            <WordsField
              label="Kürzel für die Quelle"
              hint="Durch Komma getrennt. Leer: Die Quelle wird nicht geprüft."
              value={naming.sources}
              onChange={(sources) => name({ sources })}
            />
            <WordsField
              label="Weitere erlaubte Zusätze"
              hint="Ohne Unterstrich, durch Komma getrennt."
              value={naming.suffixes}
              onChange={(suffixes) => name({ suffixes })}
            />
            <TextField
              label="Zusatz für Verbote"
              value={naming.deny_suffix}
              maxLength={20}
              onChange={(deny_suffix) => name({ deny_suffix })}
            />
            <TextField
              label="Zusatz für Durchleitungen"
              value={naming.transit_suffix}
              maxLength={20}
              onChange={(transit_suffix) => name({ transit_suffix })}
            />
            <TextField
              label="Beginn temporärer Policies"
              hint="Steht vor der Nummer, mit Unterstrich am Ende."
              value={naming.temporary_prefix}
              maxLength={11}
              onChange={(temporary_prefix) => name({ temporary_prefix })}
            />
            <Field label="Höchstlänge" hint="FortiOS erlaubt höchstens 35 Zeichen.">
              {(control) => (
                <input
                  {...control}
                  type="number"
                  min={10}
                  max={35}
                  value={naming.max_length}
                  onChange={(event) => name({ max_length: Number(event.target.value) })}
                />
              )}
            </Field>
          </div>
        </fieldset>
        <fieldset className="fg-fieldset">
          <legend>Beginn der Objektnamen</legend>
          <p className="small">Mit Unterstrich am Ende. Leer: Diese Art wird nicht geprüft.</p>
          <div className="form-grid">
            {PREFIX_LABELS.map(({ key, label }) => (
              <TextField
                key={key}
                label={label}
                value={prefixes[key]}
                maxLength={11}
                onChange={(value) => patch({ prefixes: { ...prefixes, [key]: value } })}
              />
            ))}
          </div>
          <label className="check-label">
            <input
              type="checkbox"
              className="check"
              checked={prefixes.builtin_services_allowed}
              onChange={(event) =>
                patch({
                  prefixes: { ...prefixes, builtin_services_allowed: event.target.checked },
                })
              }
            />
            Mitgelieferte Dienste (z. B. HTTPS, DNS) brauchen keinen eigenen Namen
          </label>
        </fieldset>
        <fieldset className="fg-fieldset">
          <legend>Felder im Kommentar</legend>
          <p className="small">Im Kommentar der Policy steht je Zeile „Feld: Wert“.</p>
          <div className="form-grid">
            <WordsField
              label="Pflichtfelder"
              hint="Durch Komma getrennt."
              value={description.required}
              onChange={(required) => text({ required })}
            />
            <TextField
              label="Feld mit dem Review-Datum"
              value={description.review_field}
              maxLength={30}
              onChange={(review_field) => text({ review_field })}
            />
            <TextField
              label="Feld mit dem Ablaufdatum"
              value={description.expiry_field}
              maxLength={30}
              onChange={(expiry_field) => text({ expiry_field })}
            />
            <TextField
              label="Wert für „läuft nicht ab“"
              value={description.permanent}
              maxLength={20}
              onChange={(permanent) => text({ permanent })}
            />
            <TextField
              label="Feld mit dem Grund für fehlende Profile"
              value={description.profile_reason_field}
              maxLength={30}
              onChange={(profile_reason_field) => text({ profile_reason_field })}
            />
            <TextField
              label="Feld mit der Feinregel bei Durchleitungen"
              value={description.transit_field}
              maxLength={30}
              onChange={(transit_field) => text({ transit_field })}
            />
          </div>
        </fieldset>
      </div>
    </section>
  );
}

// --- Vorlagen -----------------------------------------------------------------------------

type Editing =
  | { kind: "template"; index: number | null }
  | { kind: "group"; template: number; index: number | null }
  | null;

function TemplatesSection({
  templates,
  profiles,
  onChange,
}: {
  templates: RuleTemplate[];
  profiles: Record<string, string>;
  onChange: (templates: RuleTemplate[], renamed?: { from: string; to: string }) => void;
}) {
  const [editing, setEditing] = useState<Editing>(null);
  const [ask, confirmDialog] = useConfirm();
  const setGroups = (index: number, groups: RuleGroup[]) =>
    onChange(templates.map((entry, at) => (at === index ? { ...entry, groups } : entry)));
  const move = (index: number, at: number, by: -1 | 1) => {
    const groups = [...(templates[index]?.groups ?? [])];
    const [group] = groups.splice(at, 1);
    if (group) {
      groups.splice(at + by, 0, group);
      setGroups(index, groups);
    }
  };
  const editedTemplate =
    editing?.kind === "template" && editing.index !== null ? templates[editing.index] : undefined;
  const groupTemplate = editing?.kind === "group" ? templates[editing.template] : undefined;
  return (
    <>
      {templates.map((template, index) => (
        <section key={template.name} className="panel" aria-labelledby={`fg-rw-vorlage-${index}`}>
          <div className="panel-head">
            <h2 id={`fg-rw-vorlage-${index}`}>Vorlage „{template.name}“</h2>
            <div className="actions">
              <button
                type="button"
                className="button button-secondary"
                onClick={() => setEditing({ kind: "group", template: index, index: null })}
              >
                Gruppe eintragen
              </button>
              <button
                type="button"
                className="button button-secondary"
                aria-label={`Vorlage „${template.name}“ bearbeiten`}
                onClick={() => setEditing({ kind: "template", index })}
              >
                Bearbeiten
              </button>
              <button
                type="button"
                className="button button-secondary button-danger"
                aria-label={`Vorlage „${template.name}“ löschen`}
                onClick={() =>
                  ask(
                    {
                      title: `Vorlage „${template.name}“ löschen?`,
                      text: "Geräte mit dieser Vorlage werden danach nicht mehr geprüft. Gelöscht wird erst, wenn du die Vorgaben speicherst.",
                      action: "Löschen",
                    },
                    () => onChange(templates.filter((_, at) => at !== index)),
                  )
                }
              >
                Löschen
              </button>
            </div>
          </div>
          <div
            className="table-wrap card-wrap"
            role="region"
            aria-label={`Gruppen der Vorlage „${template.name}“`}
            tabIndex={0}
          >
            <table className="table-cards fg-table">
              <thead>
                <tr>
                  <th scope="col">Gruppe</th>
                  <th scope="col">
                    Regelart <InfoTip term="fortigate.regelart" />
                  </th>
                  <th scope="col">Verlangte Profile</th>
                  <th scope="col">Besonderheiten</th>
                  <th scope="col">Aktionen</th>
                </tr>
              </thead>
              <tbody>
                {template.groups.map((group, at) => (
                  <tr key={group.name}>
                    <th scope="row">{group.name}</th>
                    <td data-label="Regelart">{KIND_LABELS[group.kind]}</td>
                    <td data-label="Verlangte Profile">
                      {group.profiles.map((code) => profiles[code] ?? code).join(", ") || "keine"}
                    </td>
                    <td data-label="Besonderheiten">
                      {[
                        group.any_allowed && "„all“ erlaubt",
                        group.loopback_allowed && "Loopback erlaubt",
                        !group.nat_allowed && "kein NAT",
                        group.closing && "Abschlussregel",
                      ]
                        .filter(Boolean)
                        .join(", ") || "–"}
                    </td>
                    <td data-label="Aktionen">
                      <div className="row-actions">
                        <IconButton
                          icon="pfeil-hoch"
                          label={`${group.name} nach oben`}
                          disabled={at === 0}
                          onClick={() => move(index, at, -1)}
                        />
                        <IconButton
                          icon="pfeil-runter"
                          label={`${group.name} nach unten`}
                          disabled={at === template.groups.length - 1}
                          onClick={() => move(index, at, 1)}
                        />
                        <IconButton
                          icon="bearbeiten"
                          label={`${group.name} bearbeiten`}
                          onClick={() => setEditing({ kind: "group", template: index, index: at })}
                        />
                        <IconButton
                          icon="loeschen"
                          label={`${group.name} löschen`}
                          disabled={template.groups.length === 1}
                          onClick={() =>
                            ask(
                              {
                                title: `Gruppe „${group.name}“ löschen?`,
                                text: "Policies in dieser Gruppe gelten danach als „unbekannte Gruppe“. Gelöscht wird erst, wenn du die Vorgaben speicherst.",
                                action: "Löschen",
                              },
                              () =>
                                setGroups(
                                  index,
                                  template.groups.filter((_, other) => other !== at),
                                ),
                            )
                          }
                        />
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {template.forbidden.length > 0 && (
            <div className="fg-rule-box">
              <p className="small">
                Verbotene Wege:{" "}
                {template.forbidden.map((path) => `${path.source} nach ${path.target}`).join(", ")}
              </p>
            </div>
          )}
        </section>
      ))}
      <div className="actions">
        <button
          type="button"
          className="button button-secondary"
          onClick={() => setEditing({ kind: "template", index: null })}
        >
          Vorlage eintragen
        </button>
      </div>
      {editing?.kind === "template" && (
        <TemplateDialog
          template={editedTemplate}
          taken={templates.filter((entry) => entry !== editedTemplate).map((entry) => entry.name)}
          onClose={() => setEditing(null)}
          onSave={(next) => {
            onChange(
              editedTemplate
                ? templates.map((entry) => (entry === editedTemplate ? next : entry))
                : [...templates, next],
              editedTemplate && { from: editedTemplate.name, to: next.name },
            );
            setEditing(null);
          }}
        />
      )}
      {editing?.kind === "group" && groupTemplate && (
        <GroupDialog
          group={editing.index === null ? undefined : groupTemplate.groups[editing.index]}
          taken={groupTemplate.groups
            .filter((_, at) => at !== editing.index)
            .map((entry) => entry.name)}
          template={groupTemplate.name}
          profiles={profiles}
          onClose={() => setEditing(null)}
          onSave={(next) => {
            const groups = [...groupTemplate.groups];
            groups.splice(editing.index ?? groups.length, editing.index === null ? 0 : 1, next);
            setGroups(editing.template, groups);
            setEditing(null);
          }}
        />
      )}
      {confirmDialog}
    </>
  );
}

function nameProblem(name: string, taken: string[]): string | null {
  if (!name.trim()) {
    return "Bitte trag einen Namen ein.";
  }
  return taken.some((entry) => entry.toLowerCase() === name.trim().toLowerCase())
    ? "Diesen Namen gibt es schon."
    : null;
}

function TemplateDialog({
  template,
  taken,
  onSave,
  onClose,
}: {
  template?: RuleTemplate;
  taken: string[];
  onSave: (template: RuleTemplate) => void;
  onClose: () => void;
}) {
  const [name, setName] = useState(template?.name ?? "");
  const [first, setFirst] = useState("");
  const [paths, setPaths] = useState(
    (template?.forbidden ?? []).map((path) => `${path.source} > ${path.target}`).join("\n"),
  );
  const [tried, setTried] = useState(false);
  const dirty = useDirty([name, first, paths]);
  const forbidden = forbiddenPaths(paths);
  const problem = nameProblem(name, taken);
  const firstProblem = template || first.trim() ? null : "Eine Vorlage braucht eine erste Gruppe.";
  return (
    <FormDialog
      narrow
      title={template ? "Vorlage bearbeiten" : "Vorlage eintragen"}
      dirty={dirty}
      onClose={onClose}
      onSubmit={(event) => {
        event.preventDefault();
        event.stopPropagation();
        setTried(true);
        if (problem || firstProblem || !forbidden) {
          return;
        }
        setLeaveGuard(null);
        onSave({
          name: name.trim(),
          groups: template?.groups ?? [{ ...EMPTY_GROUP, name: first.trim() }],
          forbidden,
        });
      }}
      actions={
        <button type="submit" className="button button-primary">
          Übernehmen
        </button>
      }
    >
      <Field label="Name" required error={tried ? problem : null}>
        {(control) => (
          <input
            {...control}
            type="text"
            maxLength={79}
            value={name}
            onChange={(event) => setName(event.target.value)}
          />
        )}
      </Field>
      {!template && (
        <Field
          label="Erste Gruppe"
          required
          hint="Wie in FortiOS, zum Beispiel 10_SPERREN. Weitere trägst du danach ein."
          error={tried ? firstProblem : null}
        >
          {(control) => (
            <input
              {...control}
              type="text"
              maxLength={79}
              value={first}
              onChange={(event) => setFirst(event.target.value)}
            />
          )}
        </Field>
      )}
      <Field
        label="Verbotene Wege"
        hint="Je Zeile Zone > Zone, zum Beispiel GAST > SERVER. Keine Policy darf diesen Weg erlauben."
        error={tried && !forbidden ? "Bitte schreib je Zeile Quelle > Ziel." : null}
      >
        {(control) => (
          <textarea
            {...control}
            rows={4}
            spellCheck={false}
            value={paths}
            onChange={(event) => setPaths(event.target.value)}
          />
        )}
      </Field>
    </FormDialog>
  );
}

function GroupDialog({
  group,
  taken,
  template,
  profiles,
  onSave,
  onClose,
}: {
  group?: RuleGroup;
  taken: string[];
  template: string;
  profiles: Record<string, string>;
  onSave: (group: RuleGroup) => void;
  onClose: () => void;
}) {
  const [draft, setDraft] = useState<RuleGroup>(group ?? EMPTY_GROUP);
  const [tried, setTried] = useState(false);
  const dirty = useDirty(draft);
  const problem = nameProblem(draft.name, taken);
  const patch = (values: Partial<RuleGroup>) => setDraft((current) => ({ ...current, ...values }));
  const flag = (
    key: "any_allowed" | "loopback_allowed" | "nat_allowed" | "closing",
    label: string,
  ) => (
    <label className="check-label">
      <input
        type="checkbox"
        className="check"
        checked={draft[key]}
        onChange={(event) => patch({ [key]: event.target.checked })}
      />
      {label}
    </label>
  );
  return (
    <FormDialog
      narrow
      title={group ? "Gruppe bearbeiten" : "Gruppe eintragen"}
      sub={`Vorlage „${template}“`}
      dirty={dirty}
      onClose={onClose}
      onSubmit={(event) => {
        event.preventDefault();
        event.stopPropagation();
        setTried(true);
        if (problem) {
          return;
        }
        setLeaveGuard(null);
        onSave({ ...draft, name: draft.name.trim() });
      }}
      actions={
        <button type="submit" className="button button-primary">
          Übernehmen
        </button>
      }
    >
      <Field
        label="Name"
        required
        hint="Genau wie die Sequence Group in FortiOS, mit der Nummer vorn."
        error={tried ? problem : null}
      >
        {(control) => (
          <input
            {...control}
            type="text"
            maxLength={79}
            value={draft.name}
            onChange={(event) => patch({ name: event.target.value })}
          />
        )}
      </Field>
      <Field label="Regelart">
        {(control) => (
          <select
            {...control}
            value={draft.kind}
            onChange={(event) => patch({ kind: event.target.value as GroupKind })}
          >
            {Object.entries(KIND_LABELS).map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </select>
        )}
      </Field>
      <CheckChips<string>
        legend="Verlangte Profile"
        value={draft.profiles}
        options={Object.entries(profiles).map(([value, label]) => ({ value, label }))}
        onChange={(value) => patch({ profiles: value })}
      />
      <fieldset className="fg-fieldset">
        <legend>Besonderheiten</legend>
        {flag("any_allowed", "„all“ als Quelle, Ziel oder Dienst ist erlaubt")}
        {flag("loopback_allowed", "Loopback-Interfaces sind ohne Zone erlaubt")}
        {flag("nat_allowed", "NAT ist erlaubt")}
        {flag("closing", "Hier steht die Abschlussregel")}
      </fieldset>
    </FormDialog>
  );
}
