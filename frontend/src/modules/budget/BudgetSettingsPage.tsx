import { Field } from "../../components/Field";
import { InfoTip } from "../../components/InfoTip";
import { useEffect, useState, type FormEvent } from "react";
import { errorText } from "../../api";
import {
  createTag,
  deleteFrame,
  deleteTag,
  euroInput,
  fetchBudgetSettings,
  fetchFrames,
  fetchTags,
  fiscalYearName,
  frameFor,
  formatEuro,
  parseEuro,
  saveFrame,
  type Frame,
  MONTHS,
  renameTag,
  saveBudgetSettings,
  TAG_MAX_LENGTH,
  type BudgetSettings,
  type TagCount,
} from "./api";
import { InvoiceNumberSettings } from "./InvoiceNumberSettings";
import { BudgetHead, DeleteButton } from "./shared";
import { Feedback } from "../../components/Feedback";
import { Loading } from "../../components/Loading";
import { PersonName } from "../../components/PersonName";

function SettingsForm({ initial }: { initial: BudgetSettings }) {
  const [settings, setSettings] = useState(initial);
  const [startMonth, setStartMonth] = useState(initial.start_month);
  const [yearLabel, setYearLabel] = useState(initial.year_label);
  const [costCenter, setCostCenter] = useState(initial.cost_center);
  const [message, setMessage] = useState<{ kind: "status" | "alert"; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  const onSubmit = (event: FormEvent) => {
    event.preventDefault();
    if (!yearLabel.trim()) {
      setMessage({
        kind: "alert",
        text: "Bitte trag eine Bezeichnung für das Geschäftsjahr ein.",
      });
      return;
    }
    setBusy(true);
    setMessage(null);
    saveBudgetSettings({
      start_month: startMonth,
      year_label: yearLabel.trim(),
      cost_center: costCenter.trim(),
    })
      .then((result) => {
        setSettings(result);
        setMessage({ kind: "status", text: "Die Einstellungen sind gespeichert." });
      })
      .catch((error: unknown) => {
        setMessage({
          kind: "alert",
          text: errorText(error, "Die Einstellungen konnten nicht gespeichert werden."),
        });
      })
      .finally(() => setBusy(false));
  };

  const endMonth = MONTHS[(startMonth + 10) % 12] ?? "";
  return (
    <section className="panel" aria-labelledby="budget-jahr-titel">
      <div className="panel-head">
        <h2 id="budget-jahr-titel">Geschäftsjahr und Kostenstelle</h2>
        <span className="small">
          Laufend: {settings.year_label} {settings.current_year_name}
        </span>
      </div>
      <form className="detail-body settings-form" onSubmit={onSubmit} noValidate>
        <div className="tool-row">
          <Field label="Beginn des Geschäftsjahrs" className="narrow">
            {(control) => (
              <select
                {...control}
                value={startMonth}
                onChange={(event) => setStartMonth(Number(event.target.value))}
              >
                {MONTHS.map((month, index) => (
                  <option key={month} value={index + 1}>
                    1. {month}
                  </option>
                ))}
              </select>
            )}
          </Field>
          <Field label="Bezeichnung" className="narrow">
            {(control) => (
              <input
                {...control}
                type="text"
                value={yearLabel}
                maxLength={30}
                onChange={(event) => setYearLabel(event.target.value)}
              />
            )}
          </Field>
          <Field label="Kostenstelle (freiwillig)" className="narrow">
            {(control) => (
              <input
                {...control}
                type="text"
                value={costCenter}
                maxLength={40}
                onChange={(event) => setCostCenter(event.target.value)}
              />
            )}
          </Field>
        </div>
        <p className="small">
          Das Geschäftsjahr dauert zwölf Monate und endet am letzten Tag im {endMonth}. Die
          Bezeichnung erscheint überall, wo die Werkbank das Jahr nennt, z. B. „Geschäftsjahr“ oder
          „Wirtschaftsjahr“. Wer den Beginn ändert, ordnet auch Laufzeiten und Rechnungen den neuen
          Zeiträumen zu.
        </p>
        <div className="actions">
          <button type="submit" className="button button-primary" disabled={busy}>
            Einstellungen speichern
          </button>
        </div>
        <Feedback message={message} onClose={() => setMessage(null)} />
      </form>
    </section>
  );
}

/** Ein Geschäftsjahr mit seinem Rahmen: eintragen, ändern, entfernen. */
function FrameRow({
  year,
  name,
  frame,
  inherited,
  current,
  yearLabel,
  onChanged,
}: {
  year: number;
  name: string;
  frame: Frame | undefined;
  /** Ohne eigenen Eintrag: der Rahmen des letzten Jahrs davor, der hier weiter gilt */
  inherited: Frame | undefined;
  current: boolean;
  yearLabel: string;
  onChanged: (text: string) => void;
}) {
  const [editing, setEditing] = useState(false);
  const [amount, setAmount] = useState(
    euroInput(frame?.amount_cents ?? inherited?.amount_cents ?? null),
  );
  const [note, setNote] = useState(frame?.note ?? "");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const onSave = (event: FormEvent) => {
    event.preventDefault();
    const cents = parseEuro(amount);
    if (cents === null) {
      setError("Trag den Rahmen als Betrag ein, z. B. 480.000.");
      return;
    }
    setBusy(true);
    setError(null);
    saveFrame(year, cents, note.trim())
      .then((saved) => {
        setEditing(false);
        onChanged(
          `Der Rahmen für ${yearLabel} ${saved.name} ist ${formatEuro(saved.amount_cents)}.`,
        );
      })
      .catch((problem: unknown) => {
        setError(errorText(problem, "Der Rahmen konnte nicht gespeichert werden."));
      })
      .finally(() => setBusy(false));
  };

  const title = `${yearLabel} ${name}${current ? " (laufend)" : ""}`;
  return (
    <li>
      {editing ? (
        <form className="budget-merge settings-form" onSubmit={onSave} noValidate>
          <Field label={`Rahmen ${title}`} className="narrow" error={error}>
            {(control) => (
              <input
                {...control}
                type="text"
                inputMode="decimal"
                value={amount}
                onChange={(event) => setAmount(event.target.value)}
              />
            )}
          </Field>
          <Field label="Notiz (freiwillig)" className="narrow">
            {(control) => (
              <input
                {...control}
                type="text"
                value={note}
                maxLength={500}
                onChange={(event) => setNote(event.target.value)}
              />
            )}
          </Field>
          <button type="submit" className="button button-primary" disabled={busy}>
            Speichern
          </button>
          <button
            type="button"
            className="button button-secondary"
            onClick={() => {
              setEditing(false);
              setAmount(euroInput(frame?.amount_cents ?? null));
              setNote(frame?.note ?? "");
              setError(null);
            }}
          >
            Abbrechen
          </button>
        </form>
      ) : (
        <>
          <span>
            {title}
            <span className="budget-muted budget-line">
              {frame
                ? `${formatEuro(frame.amount_cents)}${frame.note ? ` · ${frame.note}` : ""}`
                : inherited
                  ? `${formatEuro(inherited.amount_cents)} · wie ${yearLabel} ${inherited.name}`
                  : "noch kein Rahmen"}
            </span>
            {frame?.previous_cents != null && (
              <span className="small budget-muted budget-line">
                geändert am {new Date(frame.updated_at).toLocaleDateString("de-DE")}
                {frame.updated_by_name && (
                  <>
                    {" "}
                    von{" "}
                    <PersonName oid={frame.updated_by_oid ?? null} name={frame.updated_by_name} />
                  </>
                )}
                , vorher {formatEuro(frame.previous_cents)}
              </span>
            )}
          </span>
          <span className="budget-row-actions">
            <button
              type="button"
              className="button button-secondary"
              aria-label={`Rahmen ${title} ${frame || inherited ? "ändern" : "eintragen"}`}
              onClick={() => setEditing(true)}
            >
              {frame || inherited ? "Ändern" : "Eintragen"}
            </button>
            {frame && (
              <DeleteButton
                what={`Rahmen ${yearLabel} ${name}`}
                detail={`Für ${yearLabel} ${name} gilt danach der Rahmen des Jahrs davor, falls es einen gibt.`}
                run={() => deleteFrame(year)}
                onDeleted={() => onChanged(`Der Rahmen für ${yearLabel} ${name} ist gelöscht.`)}
              />
            )}
          </span>
        </>
      )}
    </li>
  );
}

/** Rahmen je Geschäftsjahr: das Vorjahr, das laufende und die drei nächsten. */
function FramesSection({ settings }: { settings: BudgetSettings }) {
  const [frames, setFrames] = useState<Frame[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [round, setRound] = useState(0);
  const [message, setMessage] = useState<{ kind: "status" | "alert"; text: string } | null>(null);

  useEffect(() => {
    let active = true;
    fetchFrames()
      .then((result) => active && setFrames(result))
      .catch(() => active && setFailed(true));
    return () => {
      active = false;
    };
  }, [round]);

  const current = settings.current_year;
  const years = new Set<number>();
  for (let year = current - 1; year <= current + 3; year += 1) years.add(year);
  for (const frame of frames ?? []) years.add(frame.year);
  const shown = [...years].sort((left, right) => right - left);

  return (
    <section className="panel" aria-labelledby="budget-rahmen-titel">
      <div className="panel-head">
        <h2 id="budget-rahmen-titel">
          Rahmen je {settings.year_label} <InfoTip term="budget.rahmen" />
        </h2>
      </div>
      <div className="detail-body">
        <p className="small">
          Der Rahmen ist der feste Betrag, den das IT-Budget in einem {settings.year_label}
          ausgeben darf. Er gilt weiter, bis du für ein späteres Jahr einen anderen einträgst.
        </p>
        {failed && (
          <p role="alert" className="hint-box hint-bad">
            Die Rahmen konnten nicht geladen werden.
          </p>
        )}
        {frames !== null && (
          <ul className="budget-list" aria-label={`Rahmen je ${settings.year_label}`}>
            {shown.map((year) => {
              const frame = frames.find((entry) => entry.year === year);
              const found = frameFor(frames, year);
              return (
                <FrameRow
                  key={`${year}-${frame?.updated_at ?? "neu"}-${found?.frame.updated_at ?? ""}`}
                  year={year}
                  name={frame?.name ?? fiscalYearName(year, settings.start_month)}
                  frame={frame}
                  inherited={found?.inherited ? found.frame : undefined}
                  current={year === current}
                  yearLabel={settings.year_label}
                  onChanged={(text) => {
                    setMessage({ kind: "status", text });
                    setRound(round + 1);
                  }}
                />
              );
            })}
          </ul>
        )}
        <Feedback message={message} onClose={() => setMessage(null)} />
      </div>
    </section>
  );
}

/** Ein Tag der Liste: Name, Zahl der Posten, umbenennen und löschen. */
function TagRow({ tag, onChanged }: { tag: TagCount; onChanged: (text: string) => void }) {
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState(tag.tag);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const onRename = (event: FormEvent) => {
    event.preventDefault();
    if (!name.trim()) {
      setError("Bitte trag einen Namen ein.");
      return;
    }
    setBusy(true);
    setError(null);
    renameTag(tag.id, name.trim())
      .then((saved) => {
        setEditing(false);
        onChanged(`Der Tag heißt jetzt „${saved.tag}“.`);
      })
      .catch((problem: unknown) => {
        setError(errorText(problem, "Der Tag konnte nicht umbenannt werden."));
      })
      .finally(() => setBusy(false));
  };

  return (
    <li>
      {editing ? (
        <form className="budget-merge settings-form" onSubmit={onRename} noValidate>
          <Field label={`Neuer Name für ${tag.tag}`} className="narrow">
            {(control) => (
              <input
                {...control}
                type="text"
                value={name}
                maxLength={TAG_MAX_LENGTH}
                onChange={(event) => setName(event.target.value)}
              />
            )}
          </Field>
          <button key="speichern" type="submit" className="button button-primary" disabled={busy}>
            Umbenennen
          </button>
          <button
            key="abbrechen"
            type="button"
            className="button button-secondary"
            onClick={() => {
              setEditing(false);
              setName(tag.tag);
              setError(null);
            }}
          >
            Abbrechen
          </button>
        </form>
      ) : (
        <>
          <span>
            {tag.tag}
            <span className="budget-muted budget-line">
              {tag.items === 1 ? "1 Budgetposten" : `${tag.items} Budgetposten`}
            </span>
          </span>
          <span className="budget-row-actions">
            <button
              key="umbenennen"
              type="button"
              className="button button-secondary"
              aria-label={`Tag ${tag.tag} umbenennen`}
              onClick={() => setEditing(true)}
            >
              Umbenennen
            </button>
            <DeleteButton
              what={`Tag ${tag.tag}`}
              run={() => deleteTag(tag.id)}
              onDeleted={() => onChanged(`Der Tag „${tag.tag}“ ist gelöscht.`)}
            />
          </span>
        </>
      )}
      {error && (
        <p role="alert" className="hint-box hint-bad budget-delete-error">
          {error}
        </p>
      )}
    </li>
  );
}

/** Die Liste der Tags, aus der Budgetposten wählen. */
function TagsSection() {
  const [tags, setTags] = useState<TagCount[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [round, setRound] = useState(0);
  const [name, setName] = useState("");
  const [message, setMessage] = useState<{ kind: "status" | "alert"; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let active = true;
    fetchTags()
      .then((result) => {
        if (active) {
          setTags(result);
        }
      })
      .catch(() => {
        if (active) {
          setFailed(true);
        }
      });
    return () => {
      active = false;
    };
  }, [round]);

  const changed = (text: string) => {
    setMessage({ kind: "status", text });
    setRound(round + 1);
  };

  const onAdd = (event: FormEvent) => {
    event.preventDefault();
    if (!name.trim()) {
      setMessage({ kind: "alert", text: "Bitte trag einen Namen für den Tag ein." });
      return;
    }
    setBusy(true);
    setMessage(null);
    createTag(name.trim())
      .then((saved) => {
        setName("");
        changed(`Der Tag „${saved.tag}“ ist angelegt.`);
      })
      .catch((problem: unknown) => {
        setMessage({
          kind: "alert",
          text: errorText(problem, "Der Tag konnte nicht angelegt werden."),
        });
      })
      .finally(() => setBusy(false));
  };

  return (
    <section className="panel" aria-labelledby="budget-tags-titel">
      <div className="panel-head">
        <h2 id="budget-tags-titel">Tags</h2>
      </div>
      <div className="detail-body">
        <p className="small">
          Budgetposten wählen ihre Tags aus dieser Liste. Umbenennen ändert den Tag auch an allen
          Posten und gespeicherten Statistiken; Löschen entfernt ihn überall. Eine Statistik, der
          dabei kein Tag mehr bleibt, wird gelöscht.
        </p>
        <form className="budget-merge settings-form" onSubmit={onAdd} noValidate>
          <Field label="Neuer Tag" className="narrow">
            {(control) => (
              <input
                {...control}
                type="text"
                value={name}
                maxLength={TAG_MAX_LENGTH}
                onChange={(event) => setName(event.target.value)}
              />
            )}
          </Field>
          <button type="submit" className="button button-secondary" disabled={busy}>
            Tag anlegen
          </button>
        </form>
        {failed && (
          <p role="alert" className="hint-box hint-bad">
            Die Tags konnten nicht geladen werden.
          </p>
        )}
        {tags !== null && tags.length === 0 && (
          <p className="budget-muted">Es ist noch kein Tag angelegt.</p>
        )}
        {tags !== null && tags.length > 0 && (
          <ul className="budget-list" aria-label="Tags">
            {tags.map((tag) => (
              <TagRow key={`${tag.id}-${tag.tag}`} tag={tag} onChanged={changed} />
            ))}
          </ul>
        )}
        <Feedback message={message} onClose={() => setMessage(null)} />
      </div>
    </section>
  );
}

/** IT-Budget › Einstellungen: Geschäftsjahr, Kostenstelle, Rechnungsnummern, Rahmen, Tags. */
export function BudgetSettingsPage() {
  const [settings, setSettings] = useState<BudgetSettings | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let active = true;
    fetchBudgetSettings()
      .then((result) => {
        if (active) {
          setSettings(result);
        }
      })
      .catch(() => {
        if (active) {
          setFailed(true);
        }
      });
    return () => {
      active = false;
    };
  }, []);

  return (
    <div className="page budget-page">
      <BudgetHead
        title="Einstellungen"
        sub="Grundlagen des Budgets, das Schema der Rechnungsnummern, der Rahmen je Jahr und die Liste der Tags. Ändern darf sie der Budgetverwalter."
      />
      {failed && (
        <p role="alert" className="panel panel-empty">
          Die Einstellungen konnten nicht geladen werden.
        </p>
      )}
      {!failed && !settings && <Loading page />}
      {settings && <SettingsForm initial={settings} />}
      {settings && <InvoiceNumberSettings initial={settings.invoice_number ?? null} />}
      {settings && <FramesSection settings={settings} />}
      {settings && <TagsSection />}
    </div>
  );
}
