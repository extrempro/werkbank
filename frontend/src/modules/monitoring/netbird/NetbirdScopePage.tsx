import { useEffect, useState } from "react";
import { errorText } from "../../../api";
import { BackLink } from "../../../components/BackLink";
import { ComboField, type ComboItem } from "../../../components/ComboField";
import { useConfirm } from "../../../components/ConfirmDialog";
import { Feedback, type FeedbackMessage } from "../../../components/Feedback";
import { Field } from "../../../components/Field";
import { IconButton } from "../../../components/IconButton";
import { InfoTip } from "../../../components/InfoTip";
import { MONITORING_NETBIRD_PATH } from "../../../navigation";
import { PrefixEditor } from "../AreasAdminPage";
import type { AreaChoices } from "../AreaPicker";
import { fetchNbMyAreas, fetchNbScope, updateNbScope, type NbRef, type NbScope } from "./api";

/* IT-Monitoring › NetBird › Bereich pflegen (spec.md 8b, „NetBird-Bereiche“): Wer im Bereich
   bestätigt, pflegt dessen Gruppen und Präfixe. Neues darf keinen anderen Bereich treffen; das
   prüft der Server und nennt den Grund. Name und Rechte bleiben bei der NetBird-Verwaltung. */

interface Draft {
  groups: NbRef[];
  prefixes: string[];
  policy_prefixes: string[];
}

const draftOf = (scope: NbScope): Draft => ({
  groups: scope.groups,
  prefixes: scope.prefixes,
  policy_prefixes: scope.policy_prefixes,
});

const same = (a: Draft, b: Draft) => JSON.stringify(a) === JSON.stringify(b);

function wantedArea(): number | null {
  const value = new URLSearchParams(window.location.search).get("bereich") ?? "";
  return /^\d{1,9}$/.test(value) ? Number(value) : null;
}

interface GroupItem extends ComboItem {
  id: string;
}

export function NetbirdScopePage() {
  const [me, setMe] = useState<AreaChoices | null>(null);
  const [areaId, setAreaId] = useState<number | null>(wantedArea);
  const [scope, setScope] = useState<NbScope | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<FeedbackMessage | null>(null);
  const [busy, setBusy] = useState(false);
  const [ask, dialog] = useConfirm();

  const mine = (me?.areas ?? []).filter((area) => area.own && area.role === "bestaetigen");

  useEffect(() => {
    let active = true;
    fetchNbMyAreas().then(
      (value) => active && setMe(value),
      (caught: unknown) =>
        active && setError(errorText(caught, "Deine Bereiche konnten nicht geladen werden.")),
    );
    return () => {
      active = false;
    };
  }, []);

  // Ohne Wahl in der Adresse: der erste Bereich, in dem du bestätigst
  const current = areaId ?? mine[0]?.id ?? null;

  useEffect(() => {
    if (current === null) {
      return;
    }
    let active = true;
    fetchNbScope(current).then(
      (value) => {
        if (active) {
          setScope(value);
          setDraft(draftOf(value));
          setError(null);
        }
      },
      (caught: unknown) =>
        active && setError(errorText(caught, "Der Bereich konnte nicht geladen werden.")),
    );
    return () => {
      active = false;
    };
  }, [current]);

  const choose = (next: number) => {
    setAreaId(next);
    const url = new URL(window.location.href);
    url.searchParams.set("bereich", String(next));
    window.history.replaceState(null, "", url);
  };

  const change = (patch: Partial<Draft>) =>
    setDraft((value) => (value ? { ...value, ...patch } : value));

  const save = () => {
    if (!scope || !draft) {
      return;
    }
    ask(
      {
        title: `Umfang von „${scope.name}“ speichern?`,
        text: "Peers, Policies und zu bestätigende Änderungen des Bereichs richten sich danach. Wer den Bereich sieht, sieht dann genau das.",
        action: "Speichern",
      },
      () => {
        setBusy(true);
        return updateNbScope(scope.id, draft)
          .then((value) => {
            setScope(value);
            setDraft(draftOf(value));
            setMessage({ kind: "status", text: `Der Bereich „${value.name}“ wurde gespeichert.` });
          })
          .catch((caught: unknown) =>
            setMessage({
              kind: "alert",
              text: errorText(caught, "Der Bereich konnte nicht gespeichert werden."),
            }),
          )
          .finally(() => setBusy(false));
      },
    );
  };

  const groupItems: GroupItem[] = (scope?.catalog ?? [])
    .filter((group) => !group.taken)
    .map((group) => ({
      id: group.id,
      label: group.name,
      detail: group.peers === 1 ? "1 Peer" : `${group.peers} Peers`,
    }));
  const search = (query: string) => {
    const text = query.trim().toLowerCase();
    const found = text
      ? groupItems.filter((item) => item.label.toLowerCase().includes(text))
      : groupItems;
    return Promise.resolve({ items: found.slice(0, 50), total: found.length });
  };
  const takenCount = (scope?.catalog ?? []).filter((group) => group.taken).length;

  return (
    <div className="page">
      <BackLink to={MONITORING_NETBIRD_PATH}>NetBird</BackLink>
      <header className="page-head">
        <div>
          <p className="module-label">IT-Monitoring · NetBird</p>
          <h1>Bereich pflegen</h1>
          <p className="page-sub">
            Gruppen und Präfixe deines Bereichs. Was du ergänzt, darf zu keinem anderen Bereich
            gehören. <InfoTip term="netbird.bereich_pflegen" />
          </p>
        </div>
      </header>
      <Feedback message={message} onClose={() => setMessage(null)} />
      {error && (
        <p role="alert" className="hint-box hint-bad">
          {error}
        </p>
      )}
      {me && mine.length === 0 && !error && (
        <p className="hint-box">
          Du bestätigst in keinem Bereich. Den Umfang pflegt, wer im Bereich „Bestätigen“ hat, oder
          die NetBird-Verwaltung.
        </p>
      )}
      {mine.length > 1 && (
        <div className="filter-bar filter-bar-plain">
          <div className="filter-row">
            <Field label="Bereich" id="nb-scope-area">
              {(control) => (
                <select
                  {...control}
                  value={current ?? ""}
                  onChange={(event) => choose(Number(event.target.value))}
                >
                  {mine.map((area) => (
                    <option key={area.id} value={area.id}>
                      {area.name}
                    </option>
                  ))}
                </select>
              )}
            </Field>
          </div>
        </div>
      )}
      {current !== null && scope?.id !== current && !error && <p role="status">Wird geladen …</p>}
      {scope && draft && scope.id === current && (
        <section className="panel" aria-labelledby="nb-scope-title">
          <div className="panel-head">
            <h2 id="nb-scope-title">{scope.name}</h2>
          </div>
          <div className="detail-body">
            {scope.all_groups ? (
              <p className="hint-box">
                Der Bereich umfasst alle Gruppen. Das ändert nur die NetBird-Verwaltung.
              </p>
            ) : (
              <form
                noValidate
                onSubmit={(event) => {
                  event.preventDefault();
                  save();
                }}
              >
                <fieldset className="mon-area-set">
                  <legend className="field-label">Gruppen</legend>
                  <ComboField<GroupItem>
                    id="nb-scope-groups"
                    label="Gruppe hinzufügen"
                    value={null}
                    onChange={(item) =>
                      item &&
                      change({ groups: [...draft.groups, { id: item.id, name: item.label }] })
                    }
                    search={search}
                    exclude={draft.groups.map((group) => group.id)}
                    unit="Gruppen"
                    placeholder="Name der Gruppe"
                    hint={
                      takenCount > 0
                        ? `Zur Wahl stehen nur Gruppen ohne anderen Bereich; ${takenCount === 1 ? "1 Gruppe gehört" : `${takenCount} Gruppen gehören`} schon zu einem.`
                        : "Ein Peer gehört zum Bereich, wenn er in einer dieser Gruppen ist."
                    }
                    nothingFound={() => "Keine freie Gruppe gefunden."}
                  />
                  {draft.groups.length > 0 && (
                    <ul className="mon-area-chips" aria-label="Gewählte Gruppen">
                      {draft.groups.map((group) => (
                        <li key={group.id} className="mon-area-chip">
                          {group.name}
                          <IconButton
                            icon="schliessen"
                            variant="ghost"
                            small
                            label={`Gruppe ${group.name} entfernen`}
                            onClick={() =>
                              change({
                                groups: draft.groups.filter((entry) => entry.id !== group.id),
                              })
                            }
                          />
                        </li>
                      ))}
                    </ul>
                  )}
                  <PrefixEditor
                    id="nb-scope-prefix"
                    label="Präfix hinzufügen"
                    values={draft.prefixes}
                    onChange={(prefixes) => change({ prefixes })}
                    catalog={scope.catalog}
                    noun={{ one: "Gruppe", many: "Gruppen" }}
                    term="netbird.bereich_praefix"
                    placeholder="z. B. grp-team-"
                  />
                </fieldset>
                <fieldset className="mon-area-set">
                  <legend className="field-label">Policies</legend>
                  <p className="small">
                    Policies, deren Name so beginnt, gehören zum Bereich und werden auf Änderungen
                    überwacht. Policies, die eine Gruppe des Bereichs nutzen, gehören ohnehin dazu.
                  </p>
                  <PrefixEditor
                    id="nb-scope-policy-prefix"
                    label="Präfix für Policies hinzufügen"
                    values={draft.policy_prefixes}
                    onChange={(policy_prefixes) => change({ policy_prefixes })}
                    catalog={scope.policies}
                    noun={{ one: "Policy", many: "Policies" }}
                    term="netbird.bereich_policy_praefix"
                    placeholder="z. B. pol-team-"
                  />
                </fieldset>
                <div className="form-actions">
                  <button
                    type="submit"
                    className="button button-primary"
                    disabled={busy || same(draft, draftOf(scope))}
                  >
                    Speichern
                  </button>
                  <button
                    type="button"
                    className="button button-secondary"
                    disabled={busy || same(draft, draftOf(scope))}
                    onClick={() => setDraft(draftOf(scope))}
                  >
                    Verwerfen
                  </button>
                </div>
              </form>
            )}
          </div>
        </section>
      )}
      {dialog}
    </div>
  );
}
