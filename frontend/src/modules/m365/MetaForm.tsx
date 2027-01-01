import { Field } from "../../components/Field";
import { useId, useState, type FormEvent } from "react";
import { ApiError } from "../../api";
import { InfoTip } from "../../components/InfoTip";
import { LegacyOwner } from "../responsibilities/LegacyOwner";
import { PositionPicker, refItem } from "../responsibilities/PositionPicker";
import {
  parseTargetInput,
  searchOwnerPositions,
  targetInputText,
  updateMeta,
  type Meta,
} from "./api";

interface MetaFormProps {
  settingId: number;
  meta: Meta;
  onSaved: () => void;
  onCancel: () => void;
}

/** Formular für Beschreibung, Begründung, Kritikalität, Verantwortliche, Link und Soll-Wert. */
export function MetaForm({ settingId, meta, onSaved, onCancel }: MetaFormProps) {
  const criticalityId = useId();
  const [description, setDescription] = useState(meta.description ?? "");
  const [reasoning, setReasoning] = useState(meta.reasoning ?? "");
  const [criticality, setCriticality] = useState(meta.criticality ?? "");
  const [owner, setOwner] = useState(() => refItem(meta.owner_position));
  const [legacyOwner, setLegacyOwner] = useState(meta.owner ?? "");
  const [learnUrl, setLearnUrl] = useState(meta.learn_url ?? "");
  const [targetSet, setTargetSet] = useState(meta.target_set);
  const [target, setTarget] = useState(meta.target_set ? targetInputText(meta.target_value) : "");
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const onSubmit = (event: FormEvent) => {
    event.preventDefault();
    const url = learnUrl.trim();
    if (url !== "" && !url.startsWith("https://")) {
      setError("Der Link muss mit https:// beginnen.");
      return;
    }
    if (targetSet && target.trim() === "") {
      setError("Bitte trag einen Soll-Wert ein oder entferne das Häkchen.");
      return;
    }
    setError(null);
    setSaving(true);
    updateMeta(settingId, {
      description,
      reasoning,
      criticality: criticality === "" ? null : criticality,
      // Nur geändert mitschicken: Was jemand anders inzwischen gewählt hat, bleibt sonst stehen
      ...((owner?.position.id ?? null) !== (meta.owner_position?.id ?? null)
        ? { owner_position_id: owner?.position.id ?? null }
        : {}),
      ...(meta.owner && !legacyOwner ? { owner: "" } : {}),
      learn_url: url,
      target_set: targetSet,
      target_value: targetSet ? parseTargetInput(target) : null,
    })
      .then(() => {
        onSaved();
      })
      .catch((failure: unknown) => {
        const detail = failure instanceof ApiError ? failure.detail : null;
        setError(detail ?? "Die Angaben konnten nicht gespeichert werden.");
        setSaving(false);
      });
  };

  return (
    <form className="meta-form" onSubmit={onSubmit} aria-label="Angaben bearbeiten">
      <Field label="Beschreibung">
        {(control) => (
          <textarea
            {...control}
            value={description}
            maxLength={4000}
            rows={3}
            onChange={(event) => setDescription(event.target.value)}
          />
        )}
      </Field>
      <Field label="Warum bei uns so">
        {(control) => (
          <textarea
            {...control}
            value={reasoning}
            maxLength={4000}
            rows={3}
            onChange={(event) => setReasoning(event.target.value)}
          />
        )}
      </Field>
      <div className="field-info">
        <span className="field-info-head">
          <label htmlFor={criticalityId}>Kritikalität</label>
          <InfoTip term="m365.kritikalitaet" />
        </span>
        <select
          id={criticalityId}
          value={criticality}
          onChange={(event) => setCriticality(event.target.value)}
        >
          <option value="">Nicht festgelegt</option>
          <option value="niedrig">Niedrig</option>
          <option value="mittel">Mittel</option>
          <option value="hoch">Hoch</option>
        </select>
      </div>
      <PositionPicker
        label="Verantwortliche Stelle"
        value={owner}
        onChange={setOwner}
        search={searchOwnerPositions}
        required={false}
        hint="Verantwortlich ist, wer die Stelle gerade besetzt."
      />
      {owner === null && legacyOwner && (
        <LegacyOwner name={legacyOwner} onRemove={() => setLegacyOwner("")} />
      )}
      <Field label="Link zu Microsoft Learn">
        {(control) => (
          <input
            {...control}
            type="url"
            value={learnUrl}
            maxLength={500}
            placeholder="https://learn.microsoft.com/…"
            onChange={(event) => setLearnUrl(event.target.value)}
          />
        )}
      </Field>
      <span className="field-info-head">
        <label className="check-label">
          <input
            type="checkbox"
            className="check"
            checked={targetSet}
            onChange={(event) => setTargetSet(event.target.checked)}
          />
          Soll-Wert festlegen
        </label>
        <InfoTip term="m365.soll-wert" />
      </span>
      {targetSet && (
        <>
          <Field
            label="Soll-Wert"
            hint="Einfacher Text oder JSON, so wie der Wert oben angezeigt wird. Weicht der gelesene Wert davon ab, wird die Einstellung markiert."
          >
            {(control) => (
              <textarea
                {...control}
                className={`${control.className} mono`}
                value={target}
                rows={4}
                onChange={(event) => setTarget(event.target.value)}
              />
            )}
          </Field>
        </>
      )}
      {error && <p role="alert">{error}</p>}
      <div className="filter-actions">
        <button type="submit" className="button button-primary" disabled={saving}>
          Speichern
        </button>
        <button type="button" className="button button-secondary" onClick={onCancel}>
          Abbrechen
        </button>
      </div>
    </form>
  );
}
