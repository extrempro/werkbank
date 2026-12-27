import { useState } from "react";
import { deleteJson, errorText, postJson, putJson } from "../api";
import { useConfirm } from "../components/ConfirmDialog";
import { ErrorSummary, Field, RequiredNote } from "../components/Field";
import { Icon } from "../components/Icon";
import { IconButton } from "../components/IconButton";
import { InfoTip } from "../components/InfoTip";
import { Link } from "../components/Link";
import { useLeaveGuard } from "../components/LeaveGuard";
import { useOwnRoles } from "../help/HelpContext";
import { PermissionPreview } from "./PermissionPreview";
import { canOpen, levelOf, limitOf } from "./permissionPreview";
import { groupBySection, profileTone, type PermissionProfile } from "./permissionModel";

/* Verwaltung › Berechtigungen, Ansicht „Profile“: alle Profile mit ihren Stufen je Bereich
   (Bereiche als Zeilen, Profile als Spalten) und das Bearbeiten eines Profils mit Vorschau. */

export interface ProfileArea {
  key: string;
  name: string;
  hint: string;
  section: string;
  /** Stufen mit der Beschreibung, was sie dürfen */
  levels: { label: string; text?: string; roles?: readonly string[] }[];
}

interface Change {
  user_id: string;
  name: string;
  area: string;
  before: number;
  after: number;
}

const BASE = "/api/admin/permissions";
/** So viele Änderungen nennt die Vorschau einzeln. */
const PREVIEW_SHOWN = 8;

/** Farbiges Kennzeichen eines Profils. */
export function ProfileBadge({
  profile,
  profiles,
}: {
  profile: PermissionProfile;
  profiles: PermissionProfile[];
}) {
  return (
    <span className={`perm-badge perm-tone-${profileTone(profiles, profile.id)}`}>
      {profile.name}
    </span>
  );
}

/** Hinweis an der Stufe, wenn sie nur für einen Teil gilt, mit dem Weg zur Freigabe. */
function LevelLimit({ areaKey, value }: { areaKey: string; value: number }) {
  const roles = useOwnRoles();
  const found = limitOf(areaKey, value);
  if (!found) {
    return null;
  }
  const { limit, page } = found;
  return (
    <span className="small perm-limit">
      <strong>{limit}.</strong> Freigabe:{" "}
      {/* Die Verwaltung allein öffnet die Seite nicht: ohne das Recht nur der Weg als Text */}
      {canOpen(page.path, roles) ? <Link to={page.path}>{page.label}</Link> : page.label}
    </span>
  );
}

/** Unter dem Namen des Bereichs: was die gewählte Stufe darf, dazu alle Stufen zum Aufklappen. */
export function LevelInfo({ area, value }: { area: ProfileArea; value: number }) {
  const current = area.levels[value];
  const described = area.levels.slice(1).filter((level) => level.text);
  return (
    <>
      <span className="small perm-hint" aria-live="polite">
        {current?.text ? (
          <>
            <strong>{current.label}:</strong> {current.text}
          </>
        ) : (
          area.hint
        )}
      </span>
      <LevelLimit areaKey={area.key} value={value} />
      {described.length > 1 && (
        <details className="perm-level-list">
          <summary>Stufen im Überblick</summary>
          <dl>
            {described.map((level) => (
              <div key={level.label}>
                <dt>{level.label}</dt>
                <dd>{level.text}</dd>
              </div>
            ))}
          </dl>
        </details>
      )}
    </>
  );
}

/** Auswahl der Stufe eines Bereichs (Personen und Profile). */
export function LevelSelect({
  area,
  value,
  onChange,
  tone,
  disabled = false,
}: {
  area: ProfileArea;
  value: number;
  onChange: (level: number) => void;
  /** Farbe der Herkunft: Nummer des Profils, „abweichung“ oder leer */
  tone?: number | "abweichung";
  disabled?: boolean;
}) {
  const toneClass =
    tone === undefined ? "" : tone === "abweichung" ? " perm-select-dev" : ` perm-tone-${tone}`;
  return (
    <select
      className={`perm-select${toneClass}`}
      aria-label={`Stufe ${area.name}`}
      value={value}
      disabled={disabled}
      onChange={(event) => onChange(Number(event.target.value))}
    >
      {area.levels.map((level, index) => (
        <option key={level.label} value={index}>
          {level.label}
        </option>
      ))}
    </select>
  );
}

export function ProfilesView({
  areas,
  sections,
  profiles,
  onChanged,
  onMessage,
}: {
  areas: ProfileArea[];
  sections: string[];
  profiles: PermissionProfile[];
  onChanged: () => void;
  onMessage: (kind: "status" | "alert", text: string) => void;
}) {
  const [editing, setEditing] = useState<PermissionProfile | "neu" | null>(null);

  if (editing !== null) {
    return (
      <ProfileEditor
        key={editing === "neu" ? "neu" : editing.id}
        profile={editing === "neu" ? null : editing}
        areas={areas}
        sections={sections}
        profiles={profiles}
        onClose={() => setEditing(null)}
        onDone={(text) => {
          setEditing(null);
          onChanged();
          onMessage("status", text);
        }}
        onFailed={(text) => onMessage("alert", text)}
      />
    );
  }

  const groups = groupBySection(areas, sections);
  return (
    <section className="perm-profiles" aria-labelledby="perm-profiles-title">
      <div className="perm-profiles-head">
        <div>
          <h2 id="perm-profiles-title">Profile</h2>
          <p className="small">
            Ein Profil legt die Stufe für jeden Bereich fest. Wer mehrere Profile hat, bekommt je
            Bereich die höchste Stufe. <InfoTip term="verwaltung.profil" />
          </p>
        </div>
        <button
          type="button"
          className="button button-primary with-icon"
          onClick={() => setEditing("neu")}
        >
          <Icon name="plus" small />
          Profil anlegen
        </button>
      </div>
      {profiles.length === 0 && (
        <p className="empty">
          Noch keine Profile. Lege zum Beispiel ein Profil für das IT-Team an und weise es den
          Personen zu.
        </p>
      )}
      {profiles.length > 0 && (
        <div
          className="table-wrap table-sticky"
          tabIndex={0}
          role="region"
          aria-label="Profile und Stufen"
        >
          <table className="perm-matrix">
            <caption className="visually-hidden">Profile und ihre Stufen je Bereich</caption>
            <thead>
              <tr>
                <th scope="col">Bereich</th>
                {profiles.map((profile) => (
                  <th key={profile.id} scope="col" className="perm-matrix-profile">
                    <button
                      type="button"
                      className={`perm-badge perm-badge-button perm-tone-${profileTone(profiles, profile.id)}`}
                      onClick={() => setEditing(profile)}
                    >
                      {profile.name}
                    </button>
                    <span className="small perm-matrix-count">
                      {profile.member_count === 1 ? "1 Person" : `${profile.member_count} Personen`}
                    </span>
                  </th>
                ))}
              </tr>
            </thead>
            {groups.map((group) => (
              <tbody key={group.section}>
                <tr className="perm-section-row">
                  <th scope="rowgroup" colSpan={profiles.length + 1}>
                    {group.section}
                  </th>
                </tr>
                {group.areas.map((area) => (
                  <tr key={area.key}>
                    <th scope="row">{area.name}</th>
                    {profiles.map((profile) => {
                      const level = profile.levels[area.key] ?? 0;
                      const top = level === area.levels.length - 1;
                      return (
                        <td key={profile.id} className="perm-matrix-cell">
                          {level > 0 ? (
                            <span className={top ? "pill pill-info" : "pill pill-ok"}>
                              {area.levels[level]?.label}
                            </span>
                          ) : (
                            <span className="perm-none" aria-label="kein Zugriff">
                              –
                            </span>
                          )}
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            ))}
          </table>
        </div>
      )}
      {profiles.length > 0 && (
        <p className="small perm-legend">
          <span className="pill pill-info">Verwalten</span> höchste Stufe des Bereichs ·{" "}
          <span className="pill pill-ok">Lesen</span> niedrigere Stufe · – kein Zugriff. Ein Klick
          auf ein Profil öffnet es zum Bearbeiten.
        </p>
      )}
    </section>
  );
}

function ProfileEditor({
  profile,
  areas,
  sections,
  profiles,
  onClose,
  onDone,
  onFailed,
}: {
  profile: PermissionProfile | null;
  areas: ProfileArea[];
  sections: string[];
  profiles: PermissionProfile[];
  onClose: () => void;
  onDone: (text: string) => void;
  onFailed: (text: string) => void;
}) {
  const [name, setName] = useState(profile?.name ?? "");
  const [description, setDescription] = useState(profile?.description ?? "");
  const [levels, setLevels] = useState<Record<string, number>>(profile?.levels ?? {});
  const [nameProblem, setNameProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [preview, setPreview] = useState(false);
  const [ask, dialog] = useConfirm();
  const leaveDialog = useLeaveGuard(
    name !== (profile?.name ?? "") ||
      description !== (profile?.description ?? "") ||
      areas.some((area) => levelOf(levels, area.key) !== levelOf(profile?.levels ?? {}, area.key)),
  );
  const tone = profile ? profileTone(profiles, profile.id) : profiles.length % 6;
  const label = (key: string, level: number) =>
    areas.find((area) => area.key === key)?.levels[level]?.label ?? String(level);
  const areaName = (key: string) => areas.find((area) => area.key === key)?.name ?? key;

  const send = () => {
    setBusy(true);
    const body = { name: name.trim(), description: description.trim(), levels };
    const request = profile
      ? putJson<PermissionProfile>(`${BASE}/profiles/${profile.id}`, body)
      : postJson<PermissionProfile>(`${BASE}/profiles`, body);
    return request
      .then((saved) =>
        onDone(
          profile
            ? `Das Profil „${saved.name}“ ist gespeichert.`
            : `Das Profil „${saved.name}“ ist angelegt. Weise es jetzt Personen zu.`,
        ),
      )
      .catch((problem: unknown) =>
        onFailed(errorText(problem, "Das Profil konnte nicht gespeichert werden.")),
      )
      .finally(() => setBusy(false));
  };

  const save = () => {
    if (name.trim() === "") {
      setNameProblem("Gib dem Profil einen Namen.");
      return;
    }
    setNameProblem(null);
    if (!profile || profile.member_count === 0) {
      void send();
      return;
    }
    setBusy(true);
    postJson<Change[]>(
      `${BASE}/profiles/preview`,
      { profile_id: profile.id, levels },
      {
        quiet: true,
      },
    )
      .then((changes) => {
        const people = new Set(changes.map((change) => change.user_id)).size;
        ask(
          {
            title: `Profil „${name.trim()}“ speichern?`,
            text: (
              <>
                <p>
                  Die Änderung wirkt sofort für{" "}
                  {profile.member_count === 1
                    ? "die eine Person"
                    : `alle ${profile.member_count} Personen`}{" "}
                  mit diesem Profil, auch in offenen Sitzungen. Abweichungen einzelner Personen
                  bleiben.
                </p>
                {changes.length === 0 ? (
                  <p>An den wirksamen Stufen ändert sich für niemanden etwas.</p>
                ) : (
                  <>
                    <p>
                      {people === 1 ? "Eine Person bekommt" : `${people} Personen bekommen`} eine
                      andere Stufe:
                    </p>
                    <ul className="perm-preview">
                      {changes.slice(0, PREVIEW_SHOWN).map((change) => (
                        <li key={`${change.user_id}-${change.area}`}>
                          <strong>{change.name}</strong>, {areaName(change.area)}:{" "}
                          {label(change.area, change.before)}
                          <Icon name="pfeil-rechts" small />
                          {label(change.area, change.after)}
                          {change.after < change.before && (
                            <span className="pill pill-todo">weniger</span>
                          )}
                        </li>
                      ))}
                    </ul>
                    {changes.length > PREVIEW_SHOWN && (
                      <p className="small">+ {changes.length - PREVIEW_SHOWN} weitere</p>
                    )}
                  </>
                )}
              </>
            ),
            action: "Profil speichern",
          },
          () => send(),
        );
      })
      .catch((problem: unknown) =>
        onFailed(errorText(problem, "Die Vorschau konnte nicht geladen werden.")),
      )
      .finally(() => setBusy(false));
  };

  return (
    <section className="panel perm-detail" aria-labelledby="perm-profile-title">
      <div className="panel-head case-head">
        <div>
          <h2 id="perm-profile-title" className="perm-profile-title">
            <span className={`perm-swatch perm-tone-${tone}`} aria-hidden="true" />
            {profile ? `Profil „${profile.name}“` : "Neues Profil"}
          </h2>
          {profile && (
            <p className="small">
              {profile.member_count === 1
                ? "1 Person hat dieses Profil."
                : `${profile.member_count} Personen haben dieses Profil.`}
            </p>
          )}
        </div>
        <div className="actions perm-head-actions">
          <button
            type="button"
            className="button button-secondary with-icon"
            onClick={() => setPreview(true)}
          >
            <Icon name="vorschau" small />
            Vorschau
          </button>
          <IconButton
            icon="schliessen"
            className="case-close"
            label="Profil schließen"
            onClick={onClose}
          />
        </div>
      </div>
      <form
        className="detail-body"
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          save();
        }}
      >
        <RequiredNote />
        {nameProblem && (
          <ErrorSummary
            problems={[{ id: "perm-profile-name", label: "Name", text: nameProblem }]}
          />
        )}
        <div className="form-grid">
          <Field label="Name" required id="perm-profile-name" error={nameProblem}>
            {(control) => (
              <input
                {...control}
                value={name}
                maxLength={80}
                onChange={(event) => setName(event.target.value)}
              />
            )}
          </Field>
          <Field label="Beschreibung" hint="Für wen das Profil gedacht ist.">
            {(control) => (
              <input
                {...control}
                value={description}
                maxLength={300}
                onChange={(event) => setDescription(event.target.value)}
              />
            )}
          </Field>
        </div>
        {groupBySection(areas, sections).map((group) => (
          <div key={group.section} className="perm-section" role="group" aria-label={group.section}>
            <div className="perm-section-head perm-cols-2" aria-hidden="true">
              <span>{group.section}</span>
              <span>Stufe</span>
            </div>
            {group.areas.map((area) => (
              <div key={area.key} className="perm-section-row-grid perm-cols-2">
                <span>
                  <span className="perm-area-name">{area.name}</span>
                  <LevelInfo area={area} value={levels[area.key] ?? 0} />
                </span>
                <LevelSelect
                  area={area}
                  value={levels[area.key] ?? 0}
                  tone={(levels[area.key] ?? 0) > 0 ? tone : undefined}
                  onChange={(level) => setLevels({ ...levels, [area.key]: level })}
                />
              </div>
            ))}
          </div>
        ))}
        {profile && profile.member_count > 0 && (
          <p className="small perm-warn-note">
            Vor dem Speichern zeigt die Werkbank, wer welche Stufe gewinnt oder verliert.
          </p>
        )}
        <div className="perm-actions">
          <button type="submit" className="button button-primary" disabled={busy}>
            {profile ? "Profil speichern" : "Profil anlegen"}
          </button>
          <button
            type="button"
            className="button button-secondary with-icon"
            onClick={() => setPreview(true)}
          >
            <Icon name="vorschau" small />
            Vorschau
          </button>
          <button type="button" className="button button-secondary" onClick={onClose}>
            Abbrechen
          </button>
          {profile && (
            <button
              type="button"
              className="button button-danger"
              disabled={busy}
              onClick={() =>
                ask(
                  {
                    title: `Profil „${profile.name}“ löschen?`,
                    text:
                      profile.member_count === 0
                        ? "Niemand hat dieses Profil."
                        : `${profile.member_count === 1 ? "Die eine Person behält" : `Die ${profile.member_count} Personen behalten`} ihre Stufen. Was bisher aus dem Profil kam, steht danach bei ihnen als Abweichung.`,
                    action: "Profil löschen",
                    danger: true,
                  },
                  () => {
                    setBusy(true);
                    return deleteJson<{ members: number }>(`${BASE}/profiles/${profile.id}`)
                      .then(() => onDone(`Das Profil „${profile.name}“ ist gelöscht.`))
                      .catch((problem: unknown) =>
                        onFailed(errorText(problem, "Das Profil konnte nicht gelöscht werden.")),
                      )
                      .finally(() => setBusy(false));
                  },
                )
              }
            >
              Profil löschen
            </button>
          )}
        </div>
      </form>
      {preview && (
        <PermissionPreview
          title={profile ? `Profil „${profile.name}“` : "Neues Profil"}
          kind="profile"
          grantsUrl={`${BASE}/profiles/${profile ? `${profile.id}/` : ""}grants`}
          areas={areas}
          levels={levels}
          saved={profile?.levels ?? {}}
          onLevel={(key, level) => setLevels({ ...levels, [key]: level })}
          onClose={() => setPreview(false)}
        />
      )}
      {dialog}
      {leaveDialog}
    </section>
  );
}
