/** Eigene Szenarien auf dem Server: Liste, Speichern unter, Verlauf. */

import { useEffect, useState, type FormEvent } from "react";
import { deleteJson, errorText, formatDateTime, getJson, postJson, putJson } from "../../api";
import { useConfirm } from "../../components/ConfirmDialog";
import { DetailSheet } from "../../components/DetailSheet";
import { Field } from "../../components/Field";
import { InfoTip } from "../../components/InfoTip";
import { PLATFORM_LABELS, validateScenario, type Platform, type Scenario } from "./engine";

const BASE = "/api/tools/acl/scenarios";

export interface SavedRef {
  id: number;
  revision: number;
}

export interface ScenarioSummary {
  id: number;
  name: string;
  platform: Platform;
  revision: number;
  updated_at: string;
}

interface ScenarioOut extends ScenarioSummary {
  content: unknown;
}

interface VersionOut {
  id: number;
  revision: number;
  name: string;
  created_at: string;
}

export interface Loaded {
  scenario: Scenario;
  ref: SavedRef;
}

function loaded(out: ScenarioOut): Loaded {
  const { scenario, errors } = validateScenario(out.content);
  if (!scenario || errors.length) throw new Error("Das gespeicherte Szenario ist nicht lesbar.");
  return { scenario, ref: { id: out.id, revision: out.revision } };
}

export async function saveScenario(scenario: Scenario, ref: SavedRef | null): Promise<Loaded> {
  const out = ref
    ? await putJson<ScenarioOut>(
        `${BASE}/${ref.id}`,
        { content: scenario, revision: ref.revision },
        { quiet: true },
      )
    : await postJson<ScenarioOut>(BASE, { content: scenario }, { quiet: true });
  return loaded(out);
}

export const PRIVACY_NOTE =
  "Gespeicherte Szenarien siehst nur du. Nimm erfundene Namen statt echter Personen, Server und Pfade. Wird dein Konto gelöscht, verschwinden sie sofort, ist es 30 Tage deaktiviert, ebenfalls.";

export function ScenariosSheet({
  current,
  onOpen,
  onExample,
  onDeleted,
  onClose,
}: {
  current: number | null;
  onOpen: (loaded: Loaded) => void;
  onExample: () => void;
  onDeleted: (id: number, name: string) => void;
  onClose: () => void;
}) {
  const [list, setList] = useState<ScenarioSummary[] | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [ask, dialog] = useConfirm();
  const reload = () =>
    getJson<ScenarioSummary[]>(BASE)
      .then(setList)
      .catch((error: unknown) =>
        setProblem(errorText(error, "Die Liste konnte nicht geladen werden.")),
      );
  useEffect(() => {
    void reload();
  }, []);
  const open = async (id: number) => {
    try {
      onOpen(loaded(await getJson<ScenarioOut>(`${BASE}/${id}`)));
    } catch (error) {
      setProblem(
        errorText(error, error instanceof Error ? error.message : "Konnte nicht geöffnet werden."),
      );
    }
  };
  const remove = (entry: ScenarioSummary) =>
    ask(
      {
        title: "Szenario löschen?",
        text: `„${entry.name}“ wird mit allen früheren Ständen gelöscht.`,
        action: "Löschen",
        danger: true,
      },
      async () => {
        try {
          await deleteJson(`${BASE}/${entry.id}`, { quiet: true });
          onDeleted(entry.id, entry.name);
          await reload();
        } catch (error) {
          setProblem(errorText(error, "Das Szenario konnte nicht gelöscht werden."));
        }
      },
    );
  return (
    <DetailSheet label="Szenarien" onClose={onClose}>
      <div className="detail-body settings-form">
        <h2>
          Szenarien <InfoTip term="acl.szenarien" />
        </h2>
        <section aria-labelledby="acl-mine-title">
          <h3 id="acl-mine-title">Meine Szenarien</h3>
          {problem && (
            <p className="field-error" role="alert">
              {problem}
            </p>
          )}
          {list === null && !problem && <p className="small">Wird geladen …</p>}
          {list?.length === 0 && <p className="small">Du hast noch keine Szenarien gespeichert.</p>}
          {list && list.length > 0 && (
            <ul className="acl-stored">
              {list.map((entry) => (
                <li key={entry.id}>
                  <div>
                    <strong>{entry.name}</strong>
                    {entry.id === current && <span className="pill pill-info">geöffnet</span>}
                    <span className="acl-sub">
                      {PLATFORM_LABELS[entry.platform]} · Stand {entry.revision} ·{" "}
                      {formatDateTime(entry.updated_at)}
                    </span>
                  </div>
                  <div className="actions">
                    <button
                      type="button"
                      className="button button-secondary"
                      aria-label={`${entry.name} öffnen`}
                      onClick={() => void open(entry.id)}
                    >
                      Öffnen
                    </button>
                    <button
                      type="button"
                      className="button button-danger"
                      aria-label={`${entry.name} löschen`}
                      onClick={() => remove(entry)}
                    >
                      Löschen
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          )}
          <p className="small">{PRIVACY_NOTE}</p>
        </section>
        <section aria-labelledby="acl-examples-title">
          <h3 id="acl-examples-title">Beispiele</h3>
          <ul className="acl-stored">
            <li>
              <div>
                <strong>Ablage mit Schreibschutz</strong>
                <span className="acl-sub">
                  Verweigern, explizites Erlauben, Vererbung aus, Maske
                </span>
              </div>
              <div className="actions">
                <button type="button" className="button button-secondary" onClick={onExample}>
                  Laden
                </button>
              </div>
            </li>
          </ul>
        </section>
      </div>
      {dialog}
    </DetailSheet>
  );
}

export function SaveAsSheet({
  scenario,
  onSaved,
  onClose,
}: {
  scenario: Scenario;
  onSaved: (loaded: Loaded) => void;
  onClose: () => void;
}) {
  const [name, setName] = useState(scenario.name);
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const trimmed = name.trim();
    if (!trimmed) return setProblem("Bitte gib einen Namen ein.");
    setBusy(true);
    try {
      onSaved(await saveScenario({ ...scenario, name: trimmed }, null));
    } catch (error) {
      setProblem(errorText(error, "Das Szenario konnte nicht gespeichert werden."));
      setBusy(false);
    }
  };
  return (
    <DetailSheet label="Speichern unter" onClose={onClose}>
      <form
        className="detail-body settings-form"
        onSubmit={(event) => void submit(event)}
        noValidate
      >
        <h2>Speichern unter</h2>
        <Field label="Name" error={problem} required>
          {(control) => (
            <input
              {...control}
              type="text"
              value={name}
              maxLength={120}
              onChange={(event) => setName(event.target.value)}
            />
          )}
        </Field>
        <p className="small">{PRIVACY_NOTE}</p>
        <div className="actions acl-actions">
          <button type="submit" className="button button-primary" disabled={busy}>
            Speichern
          </button>
          <button type="button" className="button button-secondary" onClick={onClose}>
            Abbrechen
          </button>
        </div>
      </form>
    </DetailSheet>
  );
}

export function VersionsSheet({
  current,
  onRestored,
  onClose,
}: {
  current: SavedRef;
  onRestored: (loaded: Loaded) => void;
  onClose: () => void;
}) {
  const [list, setList] = useState<VersionOut[] | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [ask, dialog] = useConfirm();
  useEffect(() => {
    getJson<VersionOut[]>(`${BASE}/${current.id}/versions`)
      .then(setList)
      .catch((error: unknown) =>
        setProblem(errorText(error, "Der Verlauf konnte nicht geladen werden.")),
      );
  }, [current.id, current.revision]);
  const restore = (version: VersionOut) =>
    ask(
      {
        title: `Stand ${version.revision} zurückholen?`,
        text: "Der Stand wird als neuer Stand gespeichert und geöffnet. Frühere Stände bleiben im Verlauf.",
        action: "Zurückholen",
      },
      async () => {
        try {
          const out = await postJson<ScenarioOut>(
            `${BASE}/${current.id}/versions/${version.id}/restore`,
            {},
            { quiet: true },
          );
          onRestored(loaded(out));
        } catch (error) {
          setProblem(errorText(error, "Der Stand konnte nicht zurückgeholt werden."));
        }
      },
    );
  return (
    <DetailSheet label="Verlauf" onClose={onClose}>
      <div className="detail-body settings-form">
        <h2>
          Verlauf <InfoTip term="acl.verlauf" />
        </h2>
        {problem && (
          <p className="field-error" role="alert">
            {problem}
          </p>
        )}
        {list === null && !problem && <p className="small">Wird geladen …</p>}
        {list && (
          <ul className="acl-stored">
            {list.map((version) => (
              <li key={version.id}>
                <div>
                  <strong>Stand {version.revision}</strong>
                  {version.revision === current.revision && (
                    <span className="pill pill-info">aktuell</span>
                  )}
                  <span className="acl-sub">
                    {version.name} · {formatDateTime(version.created_at)}
                  </span>
                </div>
                {version.revision !== current.revision && (
                  <div className="actions">
                    <button
                      type="button"
                      className="button button-secondary"
                      aria-label={`Stand ${version.revision} zurückholen`}
                      onClick={() => restore(version)}
                    >
                      Zurückholen
                    </button>
                  </div>
                )}
              </li>
            ))}
          </ul>
        )}
        <p className="small">Die letzten 20 Stände bleiben erhalten.</p>
      </div>
      {dialog}
    </DetailSheet>
  );
}
