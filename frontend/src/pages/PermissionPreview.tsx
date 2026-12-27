import { useEffect, useId, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { errorText, getJson } from "../api";
import { Icon } from "../components/Icon";
import { IconButton } from "../components/IconButton";
import { useModal } from "../components/nav/useModal";
import { START_AREA, type BarSection, type NavArea, type NavItem } from "../navigation";
import { LevelSelect, type ProfileArea } from "./PermissionProfiles";
import {
  extraFor,
  levelOf,
  pagesOnlyIn,
  partsOf,
  previewMenu,
  previewPages,
  reasonsFor,
  type ExtraState,
  type Grants,
  type Levels,
  type PreviewPage,
  type PreviewSubject,
} from "./permissionPreview";

/* Verwaltung › Berechtigungen, „Vorschau“: links das Menü wie in der Werkbank, rechts, was man
   dort darf, was noch fehlt und was die nächste Stufe bringt. Zeigt keine Inhalte und speichert
   nichts; geänderte Stufen gehen zurück in das Profil bzw. zur Person. */

const SECTIONS: readonly BarSection[] = ["start", "anwendungen", "betrieb", "planung", "werkzeuge"];

const GROUPS_MISSING =
  "Die Gruppen aus Entra sind gerade nicht abrufbar, Rollen über Gruppen fehlen hier deshalb.";

interface PreviewData {
  areas: readonly ProfileArea[];
  levels: Levels;
  saved: Levels;
  subject: PreviewSubject;
  menu: readonly NavArea[];
  /** Seiten, die erst mit den ungespeicherten Änderungen da sind */
  added: readonly PreviewPage[];
  removed: readonly PreviewPage[];
}

export function PermissionPreview({
  title,
  kind,
  admin = false,
  grantsUrl,
  areas,
  levels,
  saved,
  onLevel,
  onClose,
}: {
  /** z. B. „Profil „IT-Team““ oder der Name der Person */
  title: string;
  kind: "profile" | "person";
  /** Person ist Mitglied der Admin-Gruppe */
  admin?: boolean;
  grantsUrl: string;
  areas: readonly ProfileArea[];
  /** Gewählte Stufen, auch ungespeichert */
  levels: Levels;
  /** Gespeicherte Stufen */
  saved: Levels;
  onLevel: (key: string, level: number) => void;
  onClose: () => void;
}) {
  const box = useRef<HTMLDivElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const main = useRef<HTMLDivElement>(null);
  const titleId = useId();
  const [grants, setGrants] = useState<Grants | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [areaId, setAreaId] = useState(START_AREA);
  const [path, setPath] = useState<string | null>(null);
  useModal(box, true, onClose, heading);

  useEffect(() => {
    let active = true;
    getJson<Grants>(grantsUrl).then(
      (result) => active && setGrants(result),
      (failure: unknown) =>
        active && setProblem(errorText(failure, "Die Freigaben konnten nicht geladen werden.")),
    );
    return () => {
      active = false;
    };
  }, [grantsUrl]);

  const subject: PreviewSubject = { kind, admin, grants };
  const menu = previewMenu(areas, levels, subject);
  const now = previewPages(menu);
  const before = previewPages(previewMenu(areas, saved, subject));
  const data: PreviewData = {
    areas,
    levels,
    saved,
    subject,
    menu,
    added: pagesOnlyIn(now, before),
    removed: pagesOnlyIn(before, now),
  };
  // Fällt der gewählte Bereich durch eine neue Stufe weg, geht es zurück zum Überblick
  const area = menu.find((entry) => entry.id === areaId) ?? menu[0];
  const page = now.find((entry) => entry.path === path && entry.area.id === area?.id);
  const dirty = areas.some((entry) => levelOf(levels, entry.key) !== levelOf(saved, entry.key));
  const open = (id: string) => {
    setAreaId(id);
    setPath(null);
  };
  if (!area) {
    return null;
  }

  return createPortal(
    <div
      className="form-dialog-backdrop"
      onMouseDown={(event) => event.target === event.currentTarget && onClose()}
    >
      <div
        ref={box}
        className="form-dialog form-dialog-wide perm-preview-window"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
      >
        <div className="form-dialog-head">
          <div>
            <h2 id={titleId} ref={heading} tabIndex={-1}>
              Vorschau: {title}
            </h2>
            <p className="small">
              So sieht das Menü {kind === "profile" ? "mit diesem Profil" : "für diese Person"} aus
              {dirty ? ", mit deinen ungespeicherten Änderungen" : ""}.
            </p>
          </div>
          <IconButton
            icon="schliessen"
            label="Vorschau schließen"
            title="Vorschau schließen (Esc)"
            onClick={onClose}
          />
        </div>
        <div className="perm-preview-body">
          <label className="filter-field perm-preview-pick">
            Bereich
            <select value={area.id} onChange={(event) => open(event.target.value)}>
              {menu.map((entry) => (
                <option key={entry.id} value={entry.id}>
                  {entry.id === START_AREA ? "Start und Überblick" : entry.label}
                </option>
              ))}
            </select>
          </label>
          <PreviewBar data={data} current={area.id} onOpen={open} />
          <PreviewMenu
            key={area.id}
            area={area}
            added={data.added}
            path={page?.path ?? null}
            onPath={(next) => {
              setPath(next);
              // Am Handy steht die Erklärung unter dem Menü
              main.current?.scrollIntoView?.({ block: "nearest" });
            }}
          />
          <div
            ref={main}
            className="perm-preview-main"
            role="region"
            aria-label="Was zu sehen und zu tun ist"
            tabIndex={0}
          >
            {problem && (
              <p role="alert" className="hint-box hint-warn">
                {problem} Ob noch etwas freigegeben werden muss, ist deshalb nicht zu sehen.
              </p>
            )}
            {area.id === START_AREA ? (
              <Overview data={data} onOpen={open} />
            ) : (
              <AreaDetail data={data} area={area} page={page} onLevel={onLevel} />
            )}
          </div>
        </div>
        <div className="form-dialog-foot">
          <div className="form-dialog-summary">
            {dirty
              ? `Gespeichert wird erst ${kind === "profile" ? "im Profil" : "bei der Person"}.`
              : "Die Vorschau ändert keine Rechte und zeigt keine Inhalte."}
          </div>
          <div className="actions">
            <button type="button" className="button button-secondary" onClick={onClose}>
              Schließen
            </button>
          </div>
        </div>
      </div>
    </div>,
    document.body,
  );
}

/** Bereichsleiste wie links in der Werkbank; ein Punkt heißt hier „neue Seiten“. */
function PreviewBar({
  data,
  current,
  onOpen,
}: {
  data: PreviewData;
  current: string;
  onOpen: (id: string) => void;
}) {
  const sections = SECTIONS.map((section) =>
    data.menu.filter((area) => area.section === section),
  ).filter((list) => list.length > 0);
  return (
    <nav className="area-bar" aria-label="Bereiche in der Vorschau">
      <div className="area-top">
        {sections.map((list) => (
          <ul className="area-section" key={list[0]?.id}>
            {list.map((area) => {
              const fresh = data.added.some((page) => page.area.id === area.id);
              return (
                <li key={area.id}>
                  <button
                    type="button"
                    className="area-link"
                    title={area.label}
                    aria-current={area.id === current ? "true" : undefined}
                    onClick={() => onOpen(area.id)}
                  >
                    <Icon name={area.icon} />
                    <span className="area-short" aria-hidden="true">
                      {area.short}
                    </span>
                    <span className="visually-hidden">
                      {fresh ? `${area.label}, neue Seiten` : area.label}
                    </span>
                    {fresh && <span className="area-dot" aria-hidden="true" />}
                  </button>
                </li>
              );
            })}
          </ul>
        ))}
      </div>
    </nav>
  );
}

/** Seitenmenü des gewählten Bereichs; ein Klick erklärt die Seite, statt sie zu öffnen. */
function PreviewMenu({
  area,
  added,
  path,
  onPath,
}: {
  area: NavArea;
  added: readonly PreviewPage[];
  path: string | null;
  onPath: (path: string) => void;
}) {
  const baseId = useId();
  const [toggled, setToggled] = useState<Record<number, boolean>>({});
  const start = area.id === START_AREA;
  const entry = (item: NavItem, tab: boolean) => (
    <li className="side-item" key={item.path}>
      <button
        type="button"
        disabled={start}
        aria-current={path === item.path ? "page" : undefined}
        onClick={() => onPath(item.path)}
      >
        <Icon name={item.icon} />
        <span className="nav-label">
          {item.label}
          {tab && <span className="nav-sub"> auf der Seite darüber</span>}
        </span>
        {!start && added.some((page) => page.path === item.path) && (
          <span className="side-chip">neu</span>
        )}
      </button>
    </li>
  );
  return (
    <nav
      className={start ? "side-menu perm-preview-start" : "side-menu"}
      aria-label={`Seiten in der Vorschau: ${area.label}`}
    >
      <p className="side-title">{area.label}</p>
      <div className="side-groups">
        {area.groups.map((group, index) => {
          const open = group.title === null || (toggled[index] ?? !group.collapsed);
          const listId = `${baseId}-${index}`;
          return (
            <div className="side-group" key={listId}>
              {group.title && (
                <button
                  type="button"
                  className="side-group-toggle"
                  aria-expanded={open}
                  aria-controls={listId}
                  onClick={() => setToggled({ ...toggled, [index]: !open })}
                >
                  <span>{group.title}</span>
                  <Icon name="pfeil-unten" />
                </button>
              )}
              <ul id={listId} hidden={!open}>
                {group.items.flatMap((item) => [
                  entry(item, false),
                  ...(item.pages ?? []).map((page) => entry(page, true)),
                ])}
              </ul>
            </div>
          );
        })}
      </div>
    </nav>
  );
}

/** „IT-Budget: Übersicht, Rechnungen“ je Bereich eine Zeile. */
function PageList({ title, pages }: { title: string; pages: readonly PreviewPage[] }) {
  const areas = [...new Set(pages.map((page) => page.area.label))];
  return pages.length === 0 ? null : (
    <div className="small">
      <strong>{title}</strong>
      {areas.map((name) => (
        <div key={name}>
          {name}:{" "}
          {pages
            .filter((page) => page.area.label === name)
            .map((page) => page.label)
            .join(", ")}
        </div>
      ))}
    </div>
  );
}

function Pills({ names }: { names: string[] }) {
  return (
    <ul className="plain perm-chips">
      {names.map((name) => (
        <li key={name} className="pill pill-neutral">
          {name}
        </li>
      ))}
    </ul>
  );
}

function Overview({ data, onOpen }: { data: PreviewData; onOpen: (id: string) => void }) {
  const { areas, levels, saved, subject, menu, added, removed } = data;
  const visible = menu.filter((area) => area.id !== START_AREA);
  const count = previewPages(visible).length;
  const changed = areas.filter((area) => levelOf(levels, area.key) !== levelOf(saved, area.key));
  const missing = areas.flatMap((area) => {
    const extra = extraFor(area.key, levels, subject);
    return extra?.state === "fehlt" ? [{ area, extra }] : [];
  });
  const tickets = visible.some((area) => area.id === "tickets");
  const hidden = areas.filter(
    (area) => levelOf(levels, area.key) === 0 && !(area.key === "tickets" && tickets),
  );
  return (
    <>
      <h3>Überblick</h3>
      <p>
        {visible.length === 0
          ? "Zu sehen ist nur die Startseite."
          : `Zu sehen ${visible.length === 1 ? "ist 1 Bereich" : `sind ${visible.length} Bereiche`} mit ${count === 1 ? "1 Seite" : `${count} Seiten`}. Wähl einen Bereich, um zu sehen, was dort geht.`}
      </p>
      {changed.length > 0 && (
        <section className="perm-preview-card">
          <h4>Noch nicht gespeichert</h4>
          <ul className="perm-preview">
            {changed.map((area) => (
              <li key={area.key}>
                {area.name}: {area.levels[levelOf(saved, area.key)]?.label}
                <Icon name="pfeil-rechts" small />
                <strong>{area.levels[levelOf(levels, area.key)]?.label}</strong>
              </li>
            ))}
          </ul>
          <PageList title="Neue Seiten" pages={added} />
          <PageList title="Fällt weg" pages={removed} />
          {added.length + removed.length === 0 && (
            <p className="small">
              Am Menü ändert sich nichts, nur an dem, was man auf den Seiten tun darf.
            </p>
          )}
        </section>
      )}
      {missing.length > 0 && (
        <section className="perm-preview-card">
          <h4>
            {subject.kind === "profile"
              ? "Hier reicht das Profil allein nicht"
              : "Hier fehlt noch etwas"}
          </h4>
          <ul className="plain perm-preview-missing">
            {missing.map(({ area, extra }) => {
              const target = visible.find((entry) => partsOf(entry.id).includes(area.key));
              return (
                <li key={area.key}>
                  {target ? (
                    <button
                      type="button"
                      className="button-link link-title"
                      onClick={() => onOpen(target.id)}
                    >
                      {area.name}
                    </button>
                  ) : (
                    <strong>{area.name}</strong>
                  )}
                  <span className="small">
                    Nötig ist {extra.need}. {extra.without} Zu vergeben: {extra.where}.
                    {extra.groupsMissing && ` ${GROUPS_MISSING}`}
                  </span>
                </li>
              );
            })}
          </ul>
        </section>
      )}
      <section className="perm-preview-card">
        <h4>Nicht zu sehen</h4>
        {hidden.length === 0 ? (
          <p>Alle Bereiche sind zu sehen.</p>
        ) : (
          <Pills names={hidden.map((area) => area.name)} />
        )}
      </section>
    </>
  );
}

function AreaDetail({
  data,
  area,
  page,
  onLevel,
}: {
  data: PreviewData;
  area: NavArea;
  page: PreviewPage | undefined;
  onLevel: (key: string, level: number) => void;
}) {
  const { areas, levels, subject } = data;
  const parts = areas.filter((entry) => partsOf(area.id).includes(entry.key));
  const active = parts.filter((entry) => levelOf(levels, entry.key) > 0);
  const missing = parts.filter((entry) => levelOf(levels, entry.key) === 0);
  const reasons = page ? reasonsFor(page.path, areas, levels, subject) : [];
  const names = reasons.map(
    (entry) => `${entry.name} (${entry.levels[levelOf(levels, entry.key)]?.label})`,
  );
  return (
    <>
      <h3>{area.label}</h3>
      <p role="status">
        {page
          ? `Die Seite „${page.label}“ ist zu sehen durch ${names.length > 0 ? names.join(" und ") : "die Admin-Gruppe"}.`
          : "Das ist hier zu sehen und zu tun. Ein Klick auf eine Seite im Menü zeigt, welches Recht sie sichtbar macht."}
      </p>
      {active.map((entry) => (
        <RightCard
          key={entry.key}
          data={data}
          right={entry}
          marked={reasons.includes(entry)}
          onLevel={onLevel}
        />
      ))}
      {missing.length > 0 && (
        <section className="perm-preview-card">
          <h4>Fehlt in diesem Bereich</h4>
          <Pills names={missing.map((entry) => entry.name)} />
        </section>
      )}
    </>
  );
}

/** Freigegebene Bereiche beim Namen, Arbeitsbereiche und Projekte nur als Zahl. */
function Granted({ extra, right }: { extra: ExtraState; right: string }) {
  if (extra.areas.length === 0) {
    const [one, many] =
      right === "projekte" ? ["Projekt", "Projekten"] : ["Arbeitsbereich", "Arbeitsbereichen"];
    return (
      <p className="small">
        <strong>Zugang:</strong> in {extra.count} {extra.count === 1 ? one : many}.
      </p>
    );
  }
  return (
    <div className="small">
      <strong>Freigegebene Bereiche:</strong>
      <ul className="perm-preview">
        {extra.areas.map((area, index) => (
          <li key={index}>
            {area.name} ({area.right}
            {area.others && ", dazu andere Bereiche einsehen"})
            {area.profile !== null && ` über Profil „${area.profile}“`}
          </li>
        ))}
      </ul>
      {right === "monitoring" && extra.areas.every((area) => area.right === "Nur Berichte") && (
        <p>Damit ist nur die Seite „Berichte“ gefüllt.</p>
      )}
    </div>
  );
}

/** Ein Recht mit seiner Stufe: was es darf, was noch nötig ist, was die nächste Stufe bringt. */
function RightCard({
  data: { areas, levels, subject },
  right,
  marked,
  onLevel,
}: {
  data: PreviewData;
  right: ProfileArea;
  marked: boolean;
  onLevel: (key: string, level: number) => void;
}) {
  const value = levelOf(levels, right.key);
  const level = right.levels[value];
  const next = right.levels[value + 1];
  const extra = extraFor(right.key, levels, subject);
  const pages = (step: number) =>
    previewPages(previewMenu(areas, { [right.key]: step }, { ...subject, admin: false }));
  const more = next ? pagesOnlyIn(pages(value + 1), pages(value)) : [];
  const builds = level?.text?.startsWith("Zusätzlich") ?? false;
  return (
    <section
      className={marked ? "perm-preview-card perm-preview-marked" : "perm-preview-card"}
      aria-label={right.name}
    >
      <div className="perm-preview-right">
        <h4>{right.name}</h4>
        <LevelSelect area={right} value={value} onChange={(step) => onLevel(right.key, step)} />
      </div>
      <p>
        {builds && `Alles aus „${right.levels[value - 1]?.label}“. `}
        {level?.text ?? right.hint}
      </p>
      {extra?.state === "da" && <Granted extra={extra} right={right.key} />}
      {extra?.state === "fehlt" && (
        <div className="hint-box hint-warn">
          <p>
            <strong>
              {subject.kind === "profile"
                ? "Das Profil allein reicht nicht."
                : "Hier fehlt noch etwas."}
            </strong>{" "}
            Nötig ist zusätzlich {extra.need}. {extra.without}
          </p>
          <p className="small">
            Zu vergeben: {extra.where}.{extra.groupsMissing && ` ${GROUPS_MISSING}`}
          </p>
        </div>
      )}
      {next && (
        <p className="small perm-preview-next">
          <strong>Erst mit „{next.label}“:</strong> {next.text}
          {more.length > 0 && ` Neue Seiten: ${more.map((page) => page.label).join(", ")}.`}
        </p>
      )}
    </section>
  );
}
