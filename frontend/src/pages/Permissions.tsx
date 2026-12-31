import { BackLink } from "../components/BackLink";
import { Icon } from "../components/Icon";
import { IconButton } from "../components/IconButton";
import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { Loading } from "../components/Loading";
import { rowLink } from "../components/rowLink";
import { downloadFile, errorText, formatDateTime, getJson, postJson, putJson } from "../api";
import { Avatar } from "../components/Avatar";
import { Link } from "../components/Link";
import { PersonName, personPath } from "../components/PersonName";
import { useConfirm } from "../components/ConfirmDialog";
import { Feedback, type FeedbackMessage } from "../components/Feedback";
import { FilterBar } from "../components/FilterBar";
import { InfoTip } from "../components/InfoTip";
import { useLeaveGuard } from "../components/LeaveGuard";
import { ShowMore, useShowMore } from "../components/ShowMore";
import { SplitHandle, useSplit } from "../components/SplitHandle";
import { LevelInfo, LevelSelect, ProfileBadge, ProfilesView } from "./PermissionProfiles";
import { PermissionPreview } from "./PermissionPreview";
import {
  baselineOf,
  groupBySection,
  originOf,
  overridesFor,
  profileTone,
  type PermissionOverride,
  type PermissionProfile,
} from "./permissionModel";

/* Verwaltung › Berechtigungen (design.md, „Tabelle mit Ansicht rechts“): Personen als Tabelle,
   gewählt die Rechte je Bereich rechts daneben; unter 1024 px Karten und nur die Ansicht.
   Rechte kommen aus Profilen (höchste Stufe gewinnt) und Abweichungen je Person (spec.md 6.1a). */

export interface PermissionArea {
  key: string;
  name: string;
  hint: string;
  section: string;
  levels: { label: string; text?: string; roles?: readonly string[] }[];
}

export interface PermissionPerson {
  id: string;
  oid: string;
  display_name: string;
  email: string | null;
  avatar_url: string | null;
  last_login_at: string | null;
  is_admin: boolean;
  levels: Record<string, number>;
  permissions_since: string | null;
  permissions_origin: "app_rollen" | "verwaltung" | null;
  /** Release Notes („Neuigkeiten“, „Was ist neu“) eingeschaltet */
  release_notes?: boolean;
  /** Profile der Person */
  profile_ids: number[];
  /** Abweichungen von den Profilen je Bereich */
  overrides: Record<string, PermissionOverride>;
}

interface Overview {
  groups_configured: boolean;
  sections: string[];
  areas: PermissionArea[];
  profiles: PermissionProfile[];
  people: PermissionPerson[];
}

type View = "person" | "profile" | "wer";

interface Candidate {
  oid: string;
  display_name: string;
  email: string;
  department: string;
}

const BASE = "/api/admin/permissions";
const WITHOUT = "ohne";
/** So viele Personen stehen zuerst da; der Rest mit „Weitere anzeigen“. */
const PEOPLE_STEP = 50;

/** Kurztexte der Rechte einer Person, z. B. „IT-Budget · Bearbeiten“. */
export function rightLabels(person: PermissionPerson, areas: PermissionArea[]): string[] {
  return areas
    .filter((area) => (person.levels[area.key] ?? 0) > 0)
    .map((area) => {
      const level = area.levels[person.levels[area.key] ?? 0];
      return area.levels.length > 2 && level ? `${area.name} · ${level.label}` : area.name;
    });
}

/** Suche nach Name oder Mail-Adresse, Filter nach Bereich oder „ohne Rechte“, nach Profil
    und „nur mit Abweichungen“. */
export function filterPermissionPeople(
  people: PermissionPerson[],
  query: string,
  area: string,
  options: { profile?: number | null; deviations?: boolean } = {},
): PermissionPerson[] {
  const needle = query.trim().toLowerCase();
  return people.filter((person) => {
    const count = Object.values(person.levels).filter((level) => level > 0).length;
    if (area === WITHOUT ? count > 0 : area !== "" && (person.levels[area] ?? 0) === 0) {
      return false;
    }
    if (options.profile != null && !(person.profile_ids ?? []).includes(options.profile)) {
      return false;
    }
    if (options.deviations && Object.keys(person.overrides ?? {}).length === 0) {
      return false;
    }
    return (
      needle === "" ||
      person.display_name.toLowerCase().includes(needle) ||
      (person.email ?? "").toLowerCase().includes(needle)
    );
  });
}

function sameLevels(a: Record<string, number>, b: Record<string, number>): boolean {
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
  return [...keys].every((key) => (a[key] ?? 0) === (b[key] ?? 0));
}

function readView(): View {
  const value = new URLSearchParams(window.location.search).get("ansicht");
  return value === "profile" ? "profile" : value === "wer" ? "wer" : "person";
}

function writeView(view: View) {
  const url = new URL(window.location.href);
  if (view === "person") {
    url.searchParams.delete("ansicht");
  } else {
    url.searchParams.set("ansicht", view);
  }
  window.history.replaceState(window.history.state, "", url);
}

export function Permissions() {
  const [data, setData] = useState<Overview | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [areaFilter, setAreaFilter] = useState("");
  const [profileFilter, setProfileFilter] = useState("");
  const [onlyDeviations, setOnlyDeviations] = useState(false);
  const [view, setViewState] = useState<View>(readView);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [message, setMessage] = useState<FeedbackMessage | null>(null);
  const [split, changeSplit] = useSplit("werkbank.split.berechtigungen");
  const layoutRef = useRef<HTMLDivElement>(null);
  const paging = useShowMore(
    PEOPLE_STEP,
    `${search}|${areaFilter}|${profileFilter}|${onlyDeviations}`,
  );

  const load = useCallback(() => {
    getJson<Overview>(BASE).then(setData, (problem: unknown) =>
      setFailed(errorText(problem, "Die Berechtigungen konnten nicht geladen werden.")),
    );
  }, []);
  useEffect(load, [load]);

  const shown = useMemo(
    () =>
      data
        ? filterPermissionPeople(data.people, search, areaFilter, {
            profile: profileFilter === "" ? null : Number(profileFilter),
            deviations: onlyDeviations,
          })
        : [],
    [data, search, areaFilter, profileFilter, onlyDeviations],
  );
  const selected = data?.people.find((person) => person.id === selectedId) ?? null;
  const paneOpen = adding || selected !== null;

  if (failed) {
    return <p role="alert">{failed}</p>;
  }
  if (!data) {
    return <Loading page />;
  }

  const setView = (next: View) => {
    setViewState(next);
    writeView(next);
  };
  const replace = (person: PermissionPerson) =>
    setData({
      ...data,
      people: data.people.some((entry) => entry.id === person.id)
        ? data.people.map((entry) => (entry.id === person.id ? person : entry))
        : [...data.people, person].sort((a, b) => a.display_name.localeCompare(b.display_name)),
    });
  const close = () => {
    setSelectedId(null);
    setAdding(false);
  };
  const filtersActive =
    (areaFilter !== "" ? 1 : 0) + (profileFilter !== "" ? 1 : 0) + (onlyDeviations ? 1 : 0);

  return (
    <div className="admin-section">
      {!data.groups_configured && (
        <p className="notice">
          Die Gruppen aus Entra sind noch nicht eingetragen. Bis dahin entscheiden die alten
          App-Rollen, wer sich anmelden darf und wer in die Verwaltung darf.
        </p>
      )}
      <p className="note">
        Wer sich anmelden darf, regelt die Zugangs-Gruppe in Entra, wer hierher darf, die
        Admin-Gruppe. Was jemand in den Bereichen darf, legst du hier mit Profilen und Abweichungen
        fest. Änderungen wirken sofort. <InfoTip term="verwaltung.berechtigungen" />
      </p>
      <div className="perm-top">
        <div className="chips" role="group" aria-label="Ansicht der Berechtigungen">
          <button
            type="button"
            className="chip chip-filter"
            aria-pressed={view === "person"}
            onClick={() => setView("person")}
          >
            Personen · {data.people.length}
          </button>
          <button
            type="button"
            className="chip chip-filter"
            aria-pressed={view === "profile"}
            onClick={() => {
              setView("profile");
              close();
            }}
          >
            Profile · {data.profiles.length}
          </button>
          <button
            type="button"
            className="chip chip-filter"
            aria-pressed={view === "wer"}
            onClick={() => {
              setView("wer");
              close();
            }}
          >
            Wer darf was?
          </button>
        </div>
        {view === "person" && (
          <button
            type="button"
            className="button button-secondary"
            onClick={() => {
              setSelectedId(null);
              setAdding(true);
            }}
          >
            Person hinzufügen
          </button>
        )}
      </div>
      <Feedback message={message} onClose={() => setMessage(null)} />

      {view === "profile" && (
        <ProfilesView
          areas={data.areas}
          sections={data.sections}
          profiles={data.profiles}
          onChanged={load}
          onMessage={(kind, text) => setMessage({ kind, text })}
        />
      )}

      {view === "wer" && (
        <WhoView data={data} onFailed={(text) => setMessage({ kind: "alert", text })} />
      )}

      {view === "person" && (
        <>
          <FilterBar<string>
            search={{
              label: "Suchen",
              value: search,
              placeholder: "Name oder Mail-Adresse",
              onChange: setSearch,
              hits: shown.map((person) => ({
                key: person.id,
                title: person.display_name,
                extra: person.email ?? undefined,
                onOpen: () => {
                  setAdding(false);
                  setSelectedId(person.id);
                },
              })),
              total: shown.length,
            }}
            moreActive={filtersActive}
            onReset={
              search !== "" || filtersActive > 0
                ? () => {
                    setSearch("");
                    setAreaFilter("");
                    setProfileFilter("");
                    setOnlyDeviations(false);
                  }
                : undefined
            }
            more={
              <>
                <label className="filter-field">
                  Profil
                  <select
                    value={profileFilter}
                    onChange={(event) => setProfileFilter(event.target.value)}
                  >
                    <option value="">alle</option>
                    {data.profiles.map((profile) => (
                      <option key={profile.id} value={String(profile.id)}>
                        {profile.name}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="filter-field">
                  Bereich
                  <select
                    value={areaFilter}
                    onChange={(event) => setAreaFilter(event.target.value)}
                  >
                    <option value="">alle</option>
                    {data.areas.map((area) => (
                      <option key={area.key} value={area.key}>
                        {area.name}
                      </option>
                    ))}
                    <option value={WITHOUT}>ohne Rechte</option>
                  </select>
                </label>
                <label className="filter-field">
                  Abweichungen
                  <select
                    value={onlyDeviations ? "ja" : ""}
                    onChange={(event) => setOnlyDeviations(event.target.value === "ja")}
                  >
                    <option value="">alle</option>
                    <option value="ja">nur mit Abweichungen</option>
                  </select>
                </label>
              </>
            }
          />
          <div
            ref={layoutRef}
            className={
              paneOpen
                ? "case-layout case-layout-table case-layout-detail"
                : "case-layout case-layout-table"
            }
            style={{ "--case-split": split } as CSSProperties}
          >
            <div className="panel case-list">
              <div className="case-scroll">
                {shown.length === 0 && (
                  <p className="empty">Keine Person passt zu Suche und Filter.</p>
                )}
                {shown.length > 0 && (
                  <table className="case-table">
                    <caption className="visually-hidden">Personen und ihre Rechte</caption>
                    <thead>
                      <tr>
                        <th scope="col">Name</th>
                        <th scope="col">Profile und Rechte</th>
                        <th scope="col" className="col-extra">
                          Zuletzt angemeldet
                        </th>
                      </tr>
                    </thead>
                    <tbody>
                      {shown.slice(0, paging.limit).map((person) => (
                        <PersonRow
                          key={person.id}
                          person={person}
                          areas={data.areas}
                          profiles={data.profiles}
                          selected={person.id === selectedId}
                          onOpen={() => {
                            setAdding(false);
                            setSelectedId(person.id);
                          }}
                        />
                      ))}
                    </tbody>
                  </table>
                )}
                <ShowMore
                  shown={Math.min(paging.limit, shown.length)}
                  total={shown.length}
                  onMore={paging.more}
                  onAll={paging.all}
                />
              </div>
            </div>
            {paneOpen && (
              <SplitHandle
                value={split}
                onChange={changeSplit}
                container={() => layoutRef.current}
              />
            )}
            <div className="case-main">
              {paneOpen && (
                <>
                  <BackLink
                    className="case-back"
                    to="/verwaltung/berechtigungen"
                    onBack={() => close()}
                  >
                    Alle Personen
                  </BackLink>
                  {adding && (
                    <AddPerson
                      onClose={close}
                      onAdded={(person) => {
                        replace(person);
                        setAdding(false);
                        setSelectedId(person.id);
                        setMessage({
                          kind: "status",
                          text: `${person.display_name} ist aufgenommen. Weise jetzt Profile zu.`,
                        });
                      }}
                    />
                  )}
                  {!adding && selected && (
                    <PersonDetail
                      key={selected.id}
                      person={selected}
                      areas={data.areas}
                      sections={data.sections}
                      profiles={data.profiles}
                      onClose={close}
                      onSaved={(person, text) => {
                        replace(person);
                        setMessage({ kind: "status", text });
                      }}
                      onProfilesChanged={load}
                      onFailed={(text) => setMessage({ kind: "alert", text })}
                    />
                  )}
                </>
              )}
            </div>
          </div>
        </>
      )}
    </div>
  );
}

/** Zeile der Personentabelle: ganz anklickbar; für die Tastatur zählt der Verweis im Namen. */
function PersonRow({
  person,
  areas,
  profiles,
  selected,
  onOpen,
}: {
  person: PermissionPerson;
  areas: PermissionArea[];
  profiles: PermissionProfile[];
  selected: boolean;
  onOpen: () => void;
}) {
  const rights = rightLabels(person, areas);
  const own = profiles.filter((profile) => person.profile_ids.includes(profile.id));
  const deviations = Object.keys(person.overrides).length;
  return (
    <tr {...rowLink({ onOpen, selected: selected, className: "case-row" })}>
      <td className="case-title-cell">
        <span className="case-meta small">
          {person.last_login_at
            ? `zuletzt ${formatDateTime(person.last_login_at)}`
            : "noch nie angemeldet"}
        </span>
        <a
          href="/verwaltung/berechtigungen"
          aria-current={selected ? "true" : undefined}
          onClick={(event) => {
            event.preventDefault();
            onOpen();
          }}
        >
          <PersonName
            oid={person.oid}
            name={person.display_name}
            avatarUrl={person.avatar_url}
            link={false}
          />
        </a>
        {person.email && <span className="small perm-mail">{person.email}</span>}
      </td>
      <td>
        <span className="perm-chips">
          {person.is_admin && <span className="pill pill-info">Verwaltung</span>}
          {own.slice(0, 3).map((profile) => (
            <ProfileBadge key={profile.id} profile={profile} profiles={profiles} />
          ))}
          {own.length > 3 && <span className="perm-chip">+ {own.length - 3} weitere</span>}
          {own.length === 0 && rights.length === 0 && !person.is_admin && (
            <span className="pill pill-neutral">ohne Rechte</span>
          )}
          {own.length === 0 && rights.length > 0 && <span className="perm-chip">ohne Profil</span>}
          {deviations > 0 && (
            <span className="pill pill-todo">
              {deviations === 1 ? "1 Abweichung" : `${deviations} Abweichungen`}
            </span>
          )}
        </span>
      </td>
      <td className="col-extra">
        {person.last_login_at ? formatDateTime(person.last_login_at) : "noch nie"}
      </td>
    </tr>
  );
}

/** Herkunft einer Stufe: Profil(e) in ihren Farben, Abweichung oder nichts. */
function OriginCell({
  area,
  level,
  profiles,
  profileIds,
  reason,
  onReset,
  onReason,
}: {
  area: PermissionArea;
  level: number;
  profiles: PermissionProfile[];
  profileIds: number[];
  reason: string;
  onReset: (level: number) => void;
  onReason: (text: string) => void;
}) {
  const origin = originOf(area.key, level, profiles, profileIds);
  if (origin.kind === "none") {
    return <span className="perm-none">–</span>;
  }
  if (origin.kind === "override") {
    const baseLabel = origin.base > 0 ? area.levels[origin.base]?.label : "kein Zugriff";
    return (
      <span className="perm-origin">
        <span className="perm-dev">
          <span className="perm-dev-dot" aria-hidden="true" />
          {origin.lower ? "Abweichung, weniger als im Profil" : "Abweichung"}
        </span>
        <button
          type="button"
          className="button button-ghost button-dense with-icon"
          onClick={() => onReset(origin.base)}
        >
          <Icon name="rueckgaengig" small />
          Zurück auf {baseLabel}
        </button>
        <input
          type="text"
          className="field-control perm-reason"
          aria-label={`Begründung ${area.name}`}
          placeholder="Begründung (optional)"
          maxLength={200}
          value={reason}
          onChange={(event) => onReason(event.target.value)}
        />
      </span>
    );
  }
  return (
    <span className="perm-origin">
      <span className="perm-chips">
        {origin.from.map((profile) => (
          <ProfileBadge key={profile.id} profile={profile} profiles={profiles} />
        ))}
      </span>
      {origin.also.map(({ profile, level: other }) => (
        <span key={profile.id} className="small perm-also">
          auch {area.levels[other]?.label} über {profile.name}
        </span>
      ))}
    </span>
  );
}

function PersonDetail({
  person,
  areas,
  sections,
  profiles,
  onClose,
  onSaved,
  onProfilesChanged,
  onFailed,
}: {
  person: PermissionPerson;
  areas: PermissionArea[];
  sections: string[];
  profiles: PermissionProfile[];
  onClose: () => void;
  onSaved: (person: PermissionPerson, text: string) => void;
  onProfilesChanged: () => void;
  onFailed: (text: string) => void;
}) {
  const savedReasons = Object.fromEntries(
    Object.entries(person.overrides).map(([key, value]) => [key, value.reason]),
  );
  const [levels, setLevels] = useState<Record<string, number>>(person.levels);
  const [reasons, setReasons] = useState<Record<string, string>>(savedReasons);
  const [releaseNotes, setReleaseNotes] = useState(person.release_notes !== false);
  const [addProfile, setAddProfile] = useState("");
  const [preview, setPreview] = useState(false);
  const [busy, setBusy] = useState(false);
  const [ask, dialog] = useConfirm();
  const keys = areas.map((area) => area.key);
  const base = baselineOf(profiles, person.profile_ids);
  const deviations = overridesFor(levels, base, keys);
  const reasonsChanged = deviations.some(
    (key) => (reasons[key] ?? "").trim() !== (savedReasons[key] ?? ""),
  );
  const changed = !sameLevels(levels, person.levels) || reasonsChanged;
  const leaveDialog = useLeaveGuard(changed);
  const hasRights =
    Object.values(person.levels).some((level) => level > 0) || person.profile_ids.length > 0;
  const own = profiles.filter((profile) => person.profile_ids.includes(profile.id));
  const others = profiles.filter((profile) => !person.profile_ids.includes(profile.id));

  const save = (next: Record<string, number>, text: string) => {
    setBusy(true);
    const nextBase = baselineOf(profiles, person.profile_ids);
    const nextReasons = Object.fromEntries(
      overridesFor(next, nextBase, keys).map((key) => [key, (reasons[key] ?? "").trim()]),
    );
    return putJson<PermissionPerson>(`${BASE}/${person.id}`, {
      levels: next,
      reasons: nextReasons,
    })
      .then((saved) => {
        setLevels(saved.levels);
        onSaved(saved, text);
      })
      .catch((problem: unknown) =>
        onFailed(errorText(problem, "Die Rechte konnten nicht gespeichert werden.")),
      )
      .finally(() => setBusy(false));
  };

  const saveProfiles = (ids: number[], text: string) => {
    setBusy(true);
    return putJson<PermissionPerson>(`${BASE}/${person.id}/profiles`, { profile_ids: ids })
      .then((saved) => {
        setLevels(saved.levels);
        setReasons(
          Object.fromEntries(
            Object.entries(saved.overrides).map(([key, value]) => [key, value.reason]),
          ),
        );
        onSaved(saved, text);
        onProfilesChanged();
      })
      .catch((problem: unknown) =>
        onFailed(errorText(problem, "Die Profile konnten nicht gespeichert werden.")),
      )
      .finally(() => setBusy(false));
  };

  return (
    <section className="panel perm-detail" aria-labelledby="perm-person">
      <div className="panel-head case-head">
        <div className="perm-head">
          <Avatar name={person.display_name} url={person.avatar_url} />
          <div>
            <h2 id="perm-person">{person.display_name}</h2>
            <p className="small">
              {person.email ?? "ohne Mail-Adresse"} ·{" "}
              {person.last_login_at
                ? `zuletzt angemeldet ${formatDateTime(person.last_login_at)}`
                : "noch nie angemeldet"}{" "}
              · <Link to={personPath(person.oid)}>Profil ansehen</Link>
            </p>
          </div>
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
            label="Ansicht schließen"
            onClick={onClose}
          />
        </div>
      </div>
      <div className="detail-body">
        {person.is_admin && (
          <p className="notice-neutral">
            Mitglied der Admin-Gruppe: darf in die Verwaltung. Das kommt aus Entra und lässt sich
            hier nicht ändern.
          </p>
        )}
        {person.permissions_since === null && (
          <p className="small">
            Die alten App-Rollen werden bei der nächsten Anmeldung übernommen, solange du hier
            nichts speicherst.
          </p>
        )}
        {person.permissions_since !== null && person.permissions_origin === "app_rollen" && (
          <p className="small">
            Übernommen aus den App-Rollen am {formatDateTime(person.permissions_since)}.
          </p>
        )}

        <div className="perm-profile-block" role="group" aria-labelledby="perm-person-profiles">
          <h3 id="perm-person-profiles" className="perm-block-title">
            Profile <InfoTip term="verwaltung.profil" />
          </h3>
          {own.length === 0 && (
            <p className="small">
              Kein Profil. Alle Rechte stehen unten als Abweichungen dieser Person.
            </p>
          )}
          {own.length > 0 && (
            <ul className="plain perm-profile-cards">
              {own.map((profile) => (
                <li
                  key={profile.id}
                  className={`perm-profile-card perm-tone-${profileTone(profiles, profile.id)}`}
                >
                  <span>
                    <strong>{profile.name}</strong>
                    {profile.description && (
                      <span className="small perm-profile-desc">{profile.description}</span>
                    )}
                  </span>
                  <IconButton
                    icon="schliessen"
                    label={`Profil ${profile.name} entfernen`}
                    disabled={busy || changed}
                    onClick={() =>
                      ask(
                        {
                          title: `Profil „${profile.name}“ bei ${person.display_name} entfernen?`,
                          text: "Die Stufen aus diesem Profil fallen weg, sofern kein anderes Profil und keine Abweichung sie liefert. Das wirkt sofort.",
                          action: "Profil entfernen",
                        },
                        () =>
                          saveProfiles(
                            person.profile_ids.filter((id) => id !== profile.id),
                            `Das Profil „${profile.name}“ ist bei ${person.display_name} entfernt.`,
                          ),
                      )
                    }
                  />
                </li>
              ))}
            </ul>
          )}
          {others.length > 0 && (
            <div className="perm-add-profile">
              <label className="filter-field">
                Profil hinzufügen
                <select
                  value={addProfile}
                  disabled={busy || changed}
                  onChange={(event) => setAddProfile(event.target.value)}
                >
                  <option value="">Profil wählen</option>
                  {others.map((profile) => (
                    <option key={profile.id} value={String(profile.id)}>
                      {profile.name}
                    </option>
                  ))}
                </select>
              </label>
              <button
                type="button"
                className="button button-secondary"
                disabled={busy || changed || addProfile === ""}
                onClick={() => {
                  const profile = others.find((entry) => String(entry.id) === addProfile);
                  if (!profile) {
                    return;
                  }
                  setAddProfile("");
                  void saveProfiles(
                    [...person.profile_ids, profile.id],
                    `${person.display_name} hat jetzt das Profil „${profile.name}“.`,
                  );
                }}
              >
                Hinzufügen
              </button>
            </div>
          )}
          {changed && <p className="small">Speichere oder verwirf zuerst die geänderten Stufen.</p>}
          {profiles.length === 0 && (
            <p className="small">Es gibt noch keine Profile. Du legst sie unter „Profile“ an.</p>
          )}
        </div>

        <form
          className="perm-form"
          onSubmit={(event) => {
            event.preventDefault();
            void save(levels, `Die Rechte von ${person.display_name} sind gespeichert.`);
          }}
        >
          {groupBySection(areas, sections).map((group) => (
            <div
              key={group.section}
              className="perm-section"
              role="group"
              aria-label={group.section}
            >
              <div className="perm-section-head perm-cols-3" aria-hidden="true">
                <span>{group.section}</span>
                <span>Stufe</span>
                <span>Herkunft</span>
              </div>
              {group.areas.map((area) => {
                const level = levels[area.key] ?? 0;
                const origin = originOf(area.key, level, profiles, person.profile_ids);
                const tone =
                  origin.kind === "override"
                    ? ("abweichung" as const)
                    : origin.kind === "profile" && origin.from[0]
                      ? profileTone(profiles, origin.from[0].id)
                      : undefined;
                return (
                  <div key={area.key} className="perm-section-row-grid perm-cols-3">
                    <span>
                      <span className="perm-area-name">{area.name}</span>
                      <LevelInfo area={area} value={level} />
                    </span>
                    <LevelSelect
                      area={area}
                      value={level}
                      tone={tone}
                      onChange={(next) => setLevels({ ...levels, [area.key]: next })}
                    />
                    <OriginCell
                      area={area}
                      level={level}
                      profiles={profiles}
                      profileIds={person.profile_ids}
                      reason={reasons[area.key] ?? ""}
                      onReset={(next) => setLevels({ ...levels, [area.key]: next })}
                      onReason={(text) => setReasons({ ...reasons, [area.key]: text })}
                    />
                  </div>
                );
              })}
            </div>
          ))}
          <p className="small perm-legend">
            {own.map((profile) => (
              <ProfileBadge key={profile.id} profile={profile} profiles={profiles} />
            ))}{" "}
            {own.length > 0 && "Profil, das die Stufe liefert; bei mehreren gilt die höchste · "}
            <span className="perm-dev">
              <span className="perm-dev-dot" aria-hidden="true" />
              Abweichung ({deviations.length})
            </span>{" "}
            gilt nur für diese Person und geht dem Profil vor.{" "}
            <InfoTip term="verwaltung.abweichung" />
          </p>
          <div className="perm-row perm-release-notes">
            <label className="project-module-label">
              <span>
                <strong>Release Notes</strong>
                <span className="small tenant-part">
                  „Neuigkeiten“, Hinweis auf neue Versionen im Konto und das Fenster „Was ist neu“
                  nach der Anmeldung. Wirkt sofort.
                </span>
              </span>
              <input
                type="checkbox"
                role="switch"
                className="switch"
                checked={releaseNotes}
                disabled={busy}
                onChange={(event) => {
                  const enabled = event.target.checked;
                  setReleaseNotes(enabled);
                  setBusy(true);
                  putJson<PermissionPerson>(`${BASE}/${person.id}/release-notes`, { enabled })
                    .then((saved) =>
                      onSaved(
                        saved,
                        enabled
                          ? `Release Notes für ${person.display_name} sind eingeschaltet.`
                          : `Release Notes für ${person.display_name} sind ausgeschaltet.`,
                      ),
                    )
                    .catch((problem: unknown) => {
                      setReleaseNotes(!enabled);
                      onFailed(errorText(problem, "Das ließ sich nicht speichern."));
                    })
                    .finally(() => setBusy(false));
                }}
              />
            </label>
          </div>
          <div className="perm-actions">
            <button type="submit" className="button button-primary" disabled={busy || !changed}>
              Rechte speichern
            </button>
            <button
              type="button"
              className="button button-secondary with-icon"
              onClick={() => setPreview(true)}
            >
              <Icon name="vorschau" small />
              Vorschau
            </button>
            {changed && (
              <button
                type="button"
                className="button button-secondary"
                disabled={busy}
                onClick={() => {
                  setLevels(person.levels);
                  setReasons(savedReasons);
                }}
              >
                Änderungen verwerfen
              </button>
            )}
            {deviations.length > 0 && (
              <button
                type="button"
                className="button button-secondary"
                disabled={busy}
                onClick={() => setLevels(base)}
              >
                Alle Abweichungen zurücksetzen
              </button>
            )}
            {hasRights && (
              <button
                type="button"
                className="button button-danger"
                disabled={busy}
                onClick={() =>
                  ask(
                    {
                      title: `Alle Rechte von ${person.display_name} entziehen?`,
                      text: "Profile und Abweichungen werden entfernt. Die Person kann sich weiter anmelden, sieht aber nur noch die Startseite. Offene Sitzungen verlieren den Zugriff sofort.",
                      action: "Rechte entziehen",
                    },
                    async () => {
                      if (person.profile_ids.length > 0) {
                        await putJson(`${BASE}/${person.id}/profiles`, { profile_ids: [] });
                        onProfilesChanged();
                      }
                      await save({}, `${person.display_name} hat jetzt keine Rechte mehr.`);
                    },
                  )
                }
              >
                Alle Rechte entziehen
              </button>
            )}
          </div>
        </form>
      </div>
      {preview && (
        <PermissionPreview
          title={person.display_name}
          kind="person"
          admin={person.is_admin}
          grantsUrl={`${BASE}/${person.id}/grants`}
          areas={areas}
          levels={levels}
          saved={person.levels}
          onLevel={(key, level) => setLevels({ ...levels, [key]: level })}
          onClose={() => setPreview(false)}
        />
      )}
      {dialog}
      {leaveDialog}
    </section>
  );
}

function AddPerson({
  onClose,
  onAdded,
}: {
  onClose: () => void;
  onAdded: (person: PermissionPerson) => void;
}) {
  const [query, setQuery] = useState("");
  const [hits, setHits] = useState<Candidate[] | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const term = query.trim();

  useEffect(() => {
    if (term.length < 2) {
      return;
    }
    let active = true;
    const timer = window.setTimeout(() => {
      getJson<Candidate[]>(`${BASE}/candidates?q=${encodeURIComponent(term)}`).then(
        (result) => {
          if (active) {
            setHits(result);
            setProblem(null);
          }
        },
        (failure: unknown) =>
          active && setProblem(errorText(failure, "Die Suche in Entra ist nicht möglich.")),
      );
    }, 300);
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [term]);

  return (
    <section className="panel perm-detail" aria-labelledby="perm-add">
      <div className="panel-head case-head">
        <div>
          <h2 id="perm-add">Person hinzufügen</h2>
          <p className="small">
            Nur nötig für Personen, die sich noch nie angemeldet haben. Anmelden können sie sich nur
            als Mitglied der Zugangs-Gruppe.
          </p>
        </div>
        <IconButton
          icon="schliessen"
          className="case-close"
          label="Maske schließen"
          onClick={onClose}
        />
      </div>
      <div className="detail-body">
        <label className="perm-search">
          Name in Entra suchen
          <input
            type="search"
            value={query}
            maxLength={60}
            autoComplete="off"
            placeholder="mindestens zwei Zeichen"
            onChange={(event) => setQuery(event.target.value)}
          />
        </label>
        {problem && <p role="alert">{problem}</p>}
        {!problem && term.length >= 2 && hits !== null && hits.length === 0 && (
          <p className="empty">Niemand gefunden, der noch nicht in der Liste steht.</p>
        )}
        {!problem && term.length >= 2 && hits !== null && hits.length > 0 && (
          <ul className="plain perm-hits">
            {hits.map((hit) => (
              <li key={hit.oid}>
                <span>
                  <strong>{hit.display_name}</strong>
                  <span className="small">
                    {" "}
                    · {[hit.department, hit.email].filter(Boolean).join(" · ")}
                  </span>
                </span>
                <button
                  type="button"
                  className="button button-secondary"
                  disabled={busy}
                  onClick={() => {
                    setBusy(true);
                    postJson<PermissionPerson>(`${BASE}/people`, { oid: hit.oid })
                      .then(onAdded)
                      .catch((failure: unknown) =>
                        setProblem(
                          errorText(failure, "Die Person konnte nicht aufgenommen werden."),
                        ),
                      )
                      .finally(() => setBusy(false));
                  }}
                >
                  Hinzufügen
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </section>
  );
}

/** Wer darf was: je Bereich alle Personen mit Stufe und Herkunft, dazu der Excel-Export. */
function WhoView({ data, onFailed }: { data: Overview; onFailed: (text: string) => void }) {
  const [areaKey, setAreaKey] = useState(data.areas[0]?.key ?? "");
  const [onlyDeviations, setOnlyDeviations] = useState(false);
  const [busy, setBusy] = useState(false);
  const area = data.areas.find((entry) => entry.key === areaKey);
  const rows = area
    ? data.people
        .map((person) => ({ person, level: person.levels[area.key] ?? 0 }))
        .filter(
          ({ person, level }) =>
            (level > 0 || area.key in person.overrides) &&
            (!onlyDeviations || area.key in person.overrides),
        )
        .sort(
          (a, b) => b.level - a.level || a.person.display_name.localeCompare(b.person.display_name),
        )
    : [];
  return (
    <section className="perm-who" aria-labelledby="perm-who-title">
      <h2 id="perm-who-title" className="visually-hidden">
        Wer darf was?
      </h2>
      <div className="perm-who-bar">
        <label className="filter-field">
          Bereich
          <select value={areaKey} onChange={(event) => setAreaKey(event.target.value)}>
            {groupBySection(data.areas, data.sections).map((group) => (
              <optgroup key={group.section} label={group.section}>
                {group.areas.map((entry) => (
                  <option key={entry.key} value={entry.key}>
                    {entry.name}
                  </option>
                ))}
              </optgroup>
            ))}
          </select>
        </label>
        <label className="filter-field">
          Herkunft
          <select
            value={onlyDeviations ? "abweichung" : ""}
            onChange={(event) => setOnlyDeviations(event.target.value === "abweichung")}
          >
            <option value="">alle</option>
            <option value="abweichung">nur Abweichungen</option>
          </select>
        </label>
        <span className="perm-who-count small" role="status">
          {rows.length === 1 ? "1 Person" : `${rows.length} Personen`}
        </span>
        <button
          type="button"
          className="button button-secondary with-icon"
          disabled={busy}
          onClick={() => {
            setBusy(true);
            downloadFile(`${BASE}/export`, {}, "berechtigungen.xlsx")
              .catch((problem: unknown) =>
                onFailed(errorText(problem, "Der Export ist fehlgeschlagen.")),
              )
              .finally(() => setBusy(false));
          }}
        >
          <Icon name="herunterladen" small />
          Excel-Export
        </button>
      </div>
      {area && rows.length === 0 && <p className="empty">Niemand hat Zugriff auf {area.name}.</p>}
      {area && rows.length > 0 && (
        <div
          className="table-wrap table-sticky"
          tabIndex={0}
          role="region"
          aria-label={`Wer darf ${area.name}`}
        >
          <table className="perm-who-table">
            <caption className="visually-hidden">Personen mit Zugriff auf {area.name}</caption>
            <thead>
              <tr>
                <th scope="col">Person</th>
                <th scope="col">Stufe und Herkunft</th>
              </tr>
            </thead>
            <tbody>
              {rows.map(({ person, level }) => {
                const origin = originOf(area.key, level, data.profiles, person.profile_ids);
                const top = level === area.levels.length - 1;
                return (
                  <tr key={person.id}>
                    <td>
                      <PersonName
                        oid={person.oid}
                        name={person.display_name}
                        avatarUrl={person.avatar_url}
                      />
                    </td>
                    <td>
                      <div className="perm-who-level">
                        {level > 0 ? (
                          <span className={top ? "pill pill-info" : "pill pill-ok"}>
                            {area.levels[level]?.label}
                          </span>
                        ) : (
                          <span className="pill pill-neutral">kein Zugriff</span>
                        )}
                        {origin.kind === "override" ? (
                          <span className="perm-dev">
                            <span className="perm-dev-dot" aria-hidden="true" />
                            Abweichung
                            {person.overrides[area.key]?.reason
                              ? ` · ${person.overrides[area.key]?.reason}`
                              : ""}
                          </span>
                        ) : origin.kind === "profile" ? (
                          <span className="perm-chips">
                            {origin.from.map((profile) => (
                              <ProfileBadge
                                key={profile.id}
                                profile={profile}
                                profiles={data.profiles}
                              />
                            ))}
                          </span>
                        ) : null}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
