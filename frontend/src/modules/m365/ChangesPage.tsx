import { useEffect, useRef, useState } from "react";
import { FilterBar } from "../../components/FilterBar";
import { ApiError, formatDateTime, type Me } from "../../api";
import { Placeholder } from "../../components/Placeholder";
import { navigate } from "../../router";
import { createEntryFromChange, entryPath } from "../evergreen/api";
import {
  areaLabel,
  fetchChanges,
  kindLabel,
  applyChangeBulk,
  exportChanges,
  previewChangeBulk,
  reviewChanges,
  type ChangeBulk,
  settingTitle,
  statusClass,
  statusLabel,
  workloadLabel,
  type Change,
  type ChangeCounts,
  type ChangeGroup,
  type ReviewStatus,
} from "./api";
import { ChangeDetail } from "./ChangeDetail";
import { Feedback } from "../../components/Feedback";
import { SelectionBar, useBulkRun, useSelection } from "../../components/Bulk";
import { useConfirm } from "../../components/ConfirmDialog";
import {
  listView,
  SortGroupFields,
  useSortGroup,
  type GroupOption,
  type SortOption,
} from "../../components/SortGroup";

type ChangeSort = "erkannt" | "einstellung" | "art" | "status";
type ChangeGrouping = "bereich" | "keine";

const CHANGE_SORTS: SortOption<ChangeSort>[] = [
  { key: "erkannt", label: "Erkannt", up: "älteste zuerst", down: "neueste zuerst" },
  { key: "einstellung", label: "Einstellung", up: "A bis Z", down: "Z bis A" },
  { key: "art", label: "Art", up: "A bis Z", down: "Z bis A" },
  { key: "status", label: "Bewertung", up: "A bis Z", down: "Z bis A" },
];
const CHANGE_GROUPS: GroupOption<ChangeGrouping>[] = [
  { key: "bereich", label: "nach Dienst und Bereich" },
  { key: "keine", label: "nicht gruppieren" },
];

interface ChangesPageProps {
  me: Me;
}

const FILTERS: { value: "" | ReviewStatus; label: string; key: keyof ChangeCounts }[] = [
  { value: "offen", label: "Offen", key: "offen" },
  { value: "ungewollt", label: "Ungewollt", key: "ungewollt" },
  { value: "gewollt", label: "Gewollt", key: "gewollt" },
  { value: "", label: "Alle", key: "alle" },
];

type Message = { kind: "status" | "alert"; text: string };

interface Place {
  workload: string;
  area: string;
}

const ALL: Place = { workload: "", area: "" };

/** Wert in der Auswahl „Dienst und Bereich“: „entra“ oder „entra|conditionalAccessPolicy“. */
function placeValue(place: Place): string {
  return place.area ? `${place.workload}|${place.area}` : place.workload;
}

function parsePlace(value: string): Place {
  const [workload = "", area = ""] = value.split("|");
  return { workload, area };
}

function placeTitle(workload: string, area: string): string {
  return `${workloadLabel(workload)} › ${areaLabel(area)}`;
}

function plural(count: number): string {
  return `${count} ${count === 1 ? "Änderung" : "Änderungen"}`;
}

interface Section {
  key: string;
  workload: string;
  area: string;
  entries: Change[];
}

/** Geladene Änderungen nach Dienst und Bereich; der Bereich mit der neuesten Änderung zuerst. */
function sections(entries: Change[]): Section[] {
  const result: Section[] = [];
  for (const entry of entries) {
    const key = `${entry.workload}|${entry.area}`;
    const section = result.find((item) => item.key === key);
    if (section) {
      section.entries.push(entry);
    } else {
      result.push({ key, workload: entry.workload, area: entry.area, entries: [entry] });
    }
  }
  return result;
}

/** Dienste mit ihren Bereichen für die Auswahl, alphabetisch nach Anzeigenamen. */
function placeOptions(groups: ChangeGroup[]): { workload: string; areas: ChangeGroup[] }[] {
  const workloads = [...new Set(groups.map((group) => group.workload))].sort((a, b) =>
    workloadLabel(a).localeCompare(workloadLabel(b)),
  );
  return workloads.map((workload) => ({
    workload,
    areas: groups
      .filter((group) => group.workload === workload)
      .sort((a, b) => areaLabel(a.area).localeCompare(areaLabel(b.area))),
  }));
}

export function ChangesPage({ me }: ChangesPageProps) {
  const [filter, setFilter] = useState<string>("offen");
  const [place, setPlace] = useState<Place>(ALL);
  const [groups, setGroups] = useState<ChangeGroup[]>([]);
  const [reloadKey, setReloadKey] = useState(0);
  const [entries, setEntries] = useState<Change[]>([]);
  const [counts, setCounts] = useState<ChangeCounts | null>(null);
  const [hasMore, setHasMore] = useState(false);
  const [status, setStatus] = useState<"loading" | "ready" | "error">("loading");
  const [current, setCurrent] = useState<number | null>(null);
  const [total, setTotal] = useState(0);
  const [allIds, setAllIds] = useState<number[]>([]);
  const [bulkStatus, setBulkStatus] = useState<ReviewStatus>("gewollt");
  const [bulkComment, setBulkComment] = useState("");
  const [ask, confirmDialog] = useConfirm();
  const sortGroup = useSortGroup<ChangeSort, ChangeGrouping>({
    storageKey: "werkbank-aenderungen-ansicht",
    sorts: CHANGE_SORTS,
    groups: CHANGE_GROUPS,
    sort: { key: "erkannt", up: false },
    group: "bereich",
  });
  const sort = listView(sortGroup).sort;
  const selection = useSelection(
    entries.map((entry) => entry.id),
    allIds,
  );
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<Message | null>(null);
  const detailRef = useRef<HTMLDivElement>(null);
  const canReview = me.roles.includes("Config.Reviewer");
  const canCreateItem = me.roles.includes("Evergreen.Editor");

  useEffect(() => {
    let active = true;
    fetchChanges(filter, 0, 50, place, sort)
      .then((page) => {
        if (active) {
          setEntries(page.entries);
          setTotal(page.total ?? page.entries.length);
          setAllIds(page.ids ?? page.entries.map((entry) => entry.id));
          setHasMore(page.has_more);
          setCounts(page.counts ?? null);
          setGroups(page.groups ?? []);
          setStatus("ready");
        }
      })
      .catch(() => {
        if (active) {
          setStatus("error");
        }
      });
    return () => {
      active = false;
    };
  }, [filter, place, reloadKey, sort]);

  const loadMore = () => {
    fetchChanges(filter, entries.length, 50, place, sort)
      .then((page) => {
        setEntries((previous) => [...previous, ...page.entries]);
        setHasMore(page.has_more);
      })
      .catch(() => {
        setStatus("error");
      });
  };

  const pickFilter = (value: string) => {
    if (value === filter) {
      return;
    }
    setStatus("loading");
    selection.clear();
    setCurrent(null);
    setMessage(null);
    setFilter(value);
  };

  const pickPlace = (value: string) => {
    setStatus("loading");
    selection.clear();
    setCurrent(null);
    setMessage(null);
    setPlace(parsePlace(value));
  };

  /** Wählt alle geladenen Änderungen eines Bereichs aus oder hebt die Auswahl auf. */
  const toggleSection = (section: Section) => {
    const ids = section.entries.map((entry) => entry.id);
    const all = ids.every((id) => selection.has(id));
    for (const id of ids) {
      selection.toggle(id, !all);
    }
  };

  const open = (id: number) => {
    setCurrent(id);
    setMessage(null);
    // Auf schmalen Bildschirmen steht der Detailbereich unter der Liste.
    window.requestAnimationFrame(() => {
      const target = detailRef.current;
      if (target && typeof target.scrollIntoView === "function" && window.innerWidth < 1100) {
        target.scrollIntoView({ block: "start" });
      }
    });
  };

  const onCreateItem = (entry: Change) => {
    setMessage(null);
    createEntryFromChange(entry.id)
      .then((created) => {
        navigate(entryPath(created.id));
      })
      .catch((error: unknown) => {
        const detail = error instanceof ApiError ? error.detail : null;
        setMessage({
          kind: "alert",
          text: detail ?? "Der Evergreen-Eintrag konnte nicht angelegt werden.",
        });
      });
  };

  const send = (ids: number[], target: ReviewStatus, comment: string, after: () => void) => {
    setBusy(true);
    setMessage(null);
    reviewChanges(ids, target, comment)
      .then((result) => {
        const text =
          target === "offen"
            ? `${result.updated} Bewertung(en) zurückgesetzt.`
            : `${result.updated} Änderung(en) als ${statusLabel(target).toLowerCase()} bewertet.`;
        setMessage({ kind: "status", text });
        after();
        setReloadKey((key) => key + 1);
      })
      .catch((error: unknown) => {
        const detail = error instanceof ApiError ? error.detail : null;
        setMessage({
          kind: "alert",
          text: detail ?? "Die Bewertung konnte nicht gespeichert werden.",
        });
      })
      .finally(() => setBusy(false));
  };

  const noun = (count: number) => plural(count);
  const exportRows = (ids?: number[]) =>
    exportChanges(
      ids
        ? { ids, sort }
        : {
            status: filter || null,
            workload: place.workload || null,
            area: place.area || null,
            sort,
          },
    ).catch(() => setMessage({ kind: "alert", text: "Der Excel-Export ist fehlgeschlagen." }));
  const bulk = useBulkRun<ChangeBulk>({
    preview: previewChangeBulk,
    apply: applyChangeBulk,
    noun,
    ask,
    onMessage: setMessage,
    onDone: () => {
      selection.clear();
      setBulkComment("");
      setReloadKey((key) => key + 1);
    },
    onExport: (ids) => void exportRows(ids),
    failText: "Die Bewertung konnte nicht gespeichert werden.",
  });
  const reviewSelection = () => {
    if (bulkStatus === "ungewollt" && bulkComment.trim() === "") {
      setMessage({ kind: "alert", text: "Für „ungewollt“ ist ein Kommentar nötig." });
      return;
    }
    bulk.run(
      { ids: selection.ids, status: bulkStatus, comment: bulkComment.trim() || null },
      {
        title:
          bulkStatus === "offen"
            ? `Bewertung von ${noun(selection.count)} zurücksetzen?`
            : `${noun(selection.count)} als ${statusLabel(bulkStatus).toLowerCase()} bewerten?`,
        action: bulkStatus === "offen" ? "Für {n} zurücksetzen" : "{n} bewerten",
        verb: bulkStatus === "offen" ? "zurückgesetzt" : "bewertet",
      },
    );
  };

  const shown = entries.find((entry) => entry.id === current) ?? null;

  return (
    <div className="page page-wide">
      <header className="page-head">
        <p className="module-label">M365-Konfiguration</p>
        <h1>Änderungen</h1>
        <p className="page-sub">
          Erkannte Änderungen an Einstellungen des Tenants. Jede Änderung wird als gewollt oder
          ungewollt bewertet.
        </p>
      </header>

      <FilterBar
        status={{
          label: "Änderungen filtern",
          value: filter,
          onChange: pickFilter,
          options: FILTERS.map((option) => ({
            value: option.value,
            label: option.label,
            count: counts ? counts[option.key] : null,
          })),
        }}
        moreTitle="Dienst und Bereich"
        moreActive={place.workload ? 1 : 0}
        onReset={
          filter !== "offen" || place.workload || sortGroup.changed
            ? () => {
                pickFilter("offen");
                if (place.workload) {
                  pickPlace("");
                }
                sortGroup.reset();
              }
            : undefined
        }
        extra={<SortGroupFields state={sortGroup} />}
        more={
          groups.length > 0 || place.workload ? (
            <label className="filter-field changes-place">
              Dienst und Bereich
              <select value={placeValue(place)} onChange={(event) => pickPlace(event.target.value)}>
                <option value="">Alle</option>
                {placeOptions(groups).map((option) => (
                  <optgroup key={option.workload} label={workloadLabel(option.workload)}>
                    <option value={option.workload}>
                      {workloadLabel(option.workload)}: alle Bereiche (
                      {option.areas.reduce((sum, group) => sum + group.count, 0)})
                    </option>
                    {option.areas.map((group) => (
                      <option key={group.area} value={`${group.workload}|${group.area}`}>
                        {areaLabel(group.area)} ({group.count})
                      </option>
                    ))}
                  </optgroup>
                ))}
                {/* Gewählt, aber im aktuellen Status ohne Änderungen: bleibt sichtbar */}
                {place.workload &&
                  !groups.some(
                    (group) =>
                      group.workload === place.workload &&
                      (!place.area || group.area === place.area),
                  ) && (
                    <option value={placeValue(place)}>
                      {place.area
                        ? placeTitle(place.workload, place.area)
                        : workloadLabel(place.workload)}{" "}
                      (0)
                    </option>
                  )}
              </select>
            </label>
          ) : undefined
        }
      />

      <Feedback message={message} onClose={() => setMessage(null)} />
      {confirmDialog}
      {entries.length > 0 && (
        <div className="list-head">
          <p className="small" role="status">
            {entries.length < total ? `${entries.length} von ${total}` : total}{" "}
            {total === 1 ? "Änderung" : "Änderungen"}
          </p>
          <span className="list-head-actions">
            {canReview && (
              <button
                type="button"
                className="button button-secondary"
                onClick={() => selection.toggleVisible(!selection.allVisible)}
              >
                {selection.allVisible ? "Auswahl der angezeigten aufheben" : "Angezeigte wählen"}
              </button>
            )}
            <button
              type="button"
              className="button button-secondary"
              onClick={() => void exportRows()}
            >
              Excel-Export
            </button>
          </span>
        </div>
      )}

      {status === "error" && <p role="alert">Die Änderungen konnten nicht geladen werden.</p>}
      {status === "loading" && <p role="status">Wird geladen …</p>}
      {status === "ready" && entries.length === 0 && (
        <p className="panel panel-empty">Keine Änderungen für diese Auswahl.</p>
      )}

      {entries.length > 0 && (
        <div className="split">
          <div className="split-list">
            <section className="panel" aria-label="Änderungen">
              {(sortGroup.group === "keine"
                ? [{ key: "alle", workload: "", area: "", entries }]
                : sections(entries)
              ).map((section) => {
                const total = groups.find(
                  (group) => group.workload === section.workload && group.area === section.area,
                )?.count;
                const titleId = `bereich-${section.key.replace(/[^A-Za-z0-9-]/g, "-")}`;
                const allSelected = section.entries.every((entry) => selection.has(entry.id));
                return (
                  <div key={section.key} className="change-section">
                    <div className="change-section-head">
                      <h2 id={titleId}>
                        {section.workload
                          ? placeTitle(section.workload, section.area)
                          : "Alle Änderungen"}
                      </h2>
                      <span className="small">
                        {total !== undefined && total > section.entries.length
                          ? `${section.entries.length} von ${total} geladen`
                          : plural(section.entries.length)}
                      </span>
                      {canReview && (
                        <button
                          type="button"
                          className="button button-link"
                          onClick={() => toggleSection(section)}
                        >
                          {allSelected ? "Auswahl aufheben" : "Alle auswählen"}
                          {section.workload && (
                            <span className="visually-hidden">
                              {" "}
                              in {placeTitle(section.workload, section.area)}
                            </span>
                          )}
                        </button>
                      )}
                    </div>
                    <ul className="rows change-rows" aria-labelledby={titleId}>
                      {section.entries.map((entry) => (
                        <li
                          key={entry.id}
                          className={entry.id === current ? "row-current" : undefined}
                        >
                          {canReview && (
                            <input
                              type="checkbox"
                              className="check"
                              checked={selection.has(entry.id)}
                              onChange={(event) => selection.toggle(entry.id, event.target.checked)}
                              aria-label={`${settingTitle(entry)} auswählen`}
                            />
                          )}
                          <span className="row-main">
                            <button
                              type="button"
                              className="row-title row-button"
                              aria-current={entry.id === current ? "true" : undefined}
                              onClick={() => open(entry.id)}
                            >
                              {settingTitle(entry)}
                            </button>
                            <span className="small">
                              {kindLabel(entry.kind)} · {formatDateTime(entry.detected_at)} · von{" "}
                              {entry.changed_by ?? "unbekannt"}
                            </span>
                          </span>
                          <span className={statusClass(entry.status)}>
                            {statusLabel(entry.status)}
                          </span>
                        </li>
                      ))}
                    </ul>
                  </div>
                );
              })}
            </section>
            {hasMore && (
              <button
                type="button"
                className="button button-secondary load-more"
                onClick={loadMore}
              >
                Weitere {Math.min(50, Math.max(total - entries.length, 0))} anzeigen
              </button>
            )}

            {canReview && (
              <SelectionBar selection={selection} total={total} noun={["Änderung", "Änderungen"]}>
                <label className="filter-field">
                  Bewertung
                  <select
                    value={bulkStatus}
                    onChange={(event) => setBulkStatus(event.target.value as ReviewStatus)}
                  >
                    <option value="gewollt">gewollt</option>
                    <option value="ungewollt">ungewollt</option>
                    <option value="offen">zurücksetzen</option>
                  </select>
                </label>
                <label className="filter-field">
                  Kommentar (Pflicht bei „ungewollt“)
                  <input
                    value={bulkComment}
                    maxLength={2000}
                    onChange={(event) => setBulkComment(event.target.value)}
                  />
                </label>
                <button
                  type="button"
                  className="button button-primary"
                  disabled={bulk.busy || busy}
                  onClick={reviewSelection}
                >
                  Bewerten
                </button>
                <button
                  type="button"
                  className="button button-secondary"
                  onClick={() => void exportRows(selection.ids)}
                >
                  Auswahl exportieren
                </button>
              </SelectionBar>
            )}
          </div>

          <div className="split-detail" ref={detailRef}>
            {shown ? (
              <ChangeDetail
                key={`${shown.id}-${shown.status}`}
                change={shown}
                canReview={canReview}
                canCreateItem={canCreateItem}
                busy={busy}
                onReview={(target, comment) => send([shown.id], target, comment, () => undefined)}
                onCreateItem={() => onCreateItem(shown)}
              />
            ) : (
              <Placeholder>
                Änderung in der Liste wählen, um Vorher und Nachher zu sehen.
              </Placeholder>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
