import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { ColumnResetButton, useColumnResize } from "../../components/ColumnResize";
import { errorText, formatDateTime } from "../../api";
import { ConfirmButton } from "../../components/ConfirmDialog";
import { CopyButton } from "../../components/CopyButton";
import { DetailSheet } from "../../components/DetailSheet";
import { Feedback, type FeedbackMessage } from "../../components/Feedback";
import { Field } from "../../components/Field";
import { FilterBar } from "../../components/FilterBar";
import { InfoTip } from "../../components/InfoTip";
import { Link } from "../../components/Link";
import { PersonName } from "../../components/PersonName";
import { rowLink } from "../../components/rowLink";
import {
  compareStable,
  GroupHead,
  SortGroupFields,
  SortHeader,
  useClosedGroups,
  useSortGroup,
  type GroupOption,
  type SortOption,
} from "../../components/SortGroup";
import {
  LICENSING_PACKAGES_PATH,
  LICENSING_POSITIONS_PATH,
  LICENSING_QUOTAS_PATH,
} from "../../navigation";
import {
  acceptDeviation,
  fetchDeviations,
  fixDeviation,
  refreshPackages,
  reopenDeviation,
  type Deviation,
  type DeviationGroup as EntraGroup,
  type DeviationList,
} from "./api";
import { LicensingHead, LicensingReadOnlyNote, useCanEditLicensing } from "./shared";

const PAGE = 200;

type DeviationSort = "art" | "betrifft" | "seit";
type DeviationGroup = "keine" | "art" | "stufe";
type DeviationFilter = "alle" | "warnung" | "hinweis" | "neu" | "gelassen";

const SORTS: readonly SortOption<DeviationSort>[] = [
  { key: "art", label: "Art", up: "feste Reihenfolge", down: "umgekehrt" },
  { key: "betrifft", label: "Betrifft", up: "A–Z", down: "Z–A" },
  { key: "seit", label: "Seit", up: "älteste zuerst", down: "neueste zuerst" },
];

const GROUPS: readonly GroupOption<DeviationGroup>[] = [
  { key: "keine", label: "nicht gruppieren" },
  { key: "art", label: "nach Art" },
  { key: "stufe", label: "nach Stufe" },
];

const LEVEL_LABELS = { warnung: "Warnung", hinweis: "Hinweis" } as const;

/** Wohin eine Abweichung führt: zur Stelle, sonst zu den Paketen. */
export function deviationHref(item: Deviation): string {
  if (item.position_id !== null) {
    return `${LICENSING_POSITIONS_PATH}?auswahl=${item.position_id}`;
  }
  return item.quota_id !== null ? LICENSING_QUOTAS_PATH : LICENSING_PACKAGES_PATH;
}

/** M365 › Lizenzverwaltung › Abgleich: Plan gegen Lizenzgruppen in Entra. */
export function DeviationsPage() {
  const columnsRef = useRef<HTMLTableElement>(null);
  const columns = useColumnResize(columnsRef, "lizenz-abgleich");
  const canEdit = useCanEditLicensing();
  const [data, setData] = useState<DeviationList | null>(null);
  const [failed, setFailed] = useState(false);
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState<DeviationFilter>("alle");
  const [kind, setKind] = useState("");
  const [limit, setLimit] = useState(PAGE);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<FeedbackMessage | null>(null);
  const sortGroup = useSortGroup<DeviationSort, DeviationGroup>({
    storageKey: "werkbank-lizenz-abgleich-ansicht",
    sorts: SORTS,
    groups: GROUPS,
    sort: { key: "art", up: true },
    group: "art",
  });
  const groupsOpen = useClosedGroups(sortGroup.group);

  const load = () =>
    fetchDeviations().then(
      (result) => {
        setData(result);
        setFailed(false);
      },
      () => setFailed(true),
    );

  useEffect(() => {
    void load();
  }, []);

  const all = data?.entries ?? [];
  // „So gelassen“ nur im eigenen Filter, sonst die offenen
  const entries = all.filter((item) => item.accepted === (status === "gelassen"));
  const accepted = all.filter((item) => item.accepted).length;
  const kindOrder = Object.keys(data?.kinds ?? {});
  const needle = search.trim().toLocaleLowerCase("de");
  const shown = entries.filter(
    (item) =>
      (status === "alle" ||
        status === "gelassen" ||
        (status === "neu" ? item.new : item.level === status)) &&
      (kind === "" || item.kind === kind) &&
      (needle === "" ||
        [item.title, item.subject, item.detail].some((text) =>
          text.toLocaleLowerCase("de").includes(needle),
        )),
  );
  const compare = (left: Deviation, right: Deviation): number => {
    switch (sortGroup.sort.key) {
      case "betrifft":
        return left.subject.localeCompare(right.subject, "de", { sensitivity: "base" });
      case "seit":
        return (left.first_seen ?? "").localeCompare(right.first_seen ?? "");
      default:
        return kindOrder.indexOf(left.kind) - kindOrder.indexOf(right.kind);
    }
  };
  const ordered = [...shown].sort(
    compareStable(compare, sortGroup.sort.up, (left, right) => left.key.localeCompare(right.key)),
  );
  const visible = ordered.slice(0, limit);
  const buckets: { key: string; title: string; rows: Deviation[] }[] = [];
  if (sortGroup.group === "keine") {
    buckets.push({ key: "", title: "", rows: visible });
  } else {
    const keys =
      sortGroup.group === "art" ? kindOrder : (["warnung", "hinweis"] as readonly string[]);
    for (const key of keys) {
      const rows = visible.filter((item) =>
        sortGroup.group === "art" ? item.kind === key : item.level === key,
      );
      if (rows.length) {
        buckets.push({
          key,
          title:
            sortGroup.group === "art"
              ? (data?.kinds[key] ?? key)
              : LEVEL_LABELS[key as keyof typeof LEVEL_LABELS],
          rows,
        });
      }
    }
  }
  const filtered = needle !== "" || status !== "alle" || kind !== "";
  const open = all.filter((item) => !item.accepted);
  const counts = {
    warnung: open.filter((item) => item.level === "warnung").length,
    hinweis: open.filter((item) => item.level === "hinweis").length,
    neu: open.filter((item) => item.new).length,
  };
  const [openKey, setOpenKey] = useState<string | null>(null);
  const opened = ordered.find((item) => item.key === openKey) ?? null;
  const position = opened ? ordered.indexOf(opened) : -1;
  const changed = (saved: Deviation, text: string, keep: boolean) => {
    setMessage({ kind: "status", text });
    // Nach einer Korrektur rechnet der Server neu: Liste laden, das Blatt springt weiter
    const next = ordered[position + 1] ?? ordered[position - 1] ?? null;
    void load().then(() => setOpenKey(keep ? saved.key : (next?.key ?? null)));
  };

  const refresh = () => {
    setBusy(true);
    refreshPackages()
      .then(() => load())
      .then(() => setMessage({ kind: "status", text: "Der Abgleich mit Entra ist aktuell." }))
      .catch((problem: unknown) =>
        setMessage({
          kind: "alert",
          text: errorText(problem, "Der Abgleich mit Entra ist fehlgeschlagen."),
        }),
      )
      .finally(() => setBusy(false));
  };

  return (
    <div className="page page-wide fg-page">
      <LicensingHead
        title="Abgleich"
        sub="Wo die Planung und die Lizenzgruppen in Entra nicht zusammenpassen. Die Werkbank gleicht stündlich ab und ändert nichts in Entra."
        actions={
          canEdit ? (
            <button
              type="button"
              className="button button-secondary"
              disabled={busy}
              onClick={refresh}
            >
              {busy ? "Wird abgeglichen …" : "Jetzt abgleichen"}
            </button>
          ) : undefined
        }
      />
      <LicensingReadOnlyNote />
      {failed && (
        <p role="alert" className="panel panel-empty">
          Der Abgleich konnte nicht geladen werden.
        </p>
      )}
      {!failed && !data && <p role="status">Wird geladen …</p>}
      {data && (
        <p className="small fg-count">
          {data.fetched_at
            ? `Stand der Lizenzgruppen: ${formatDateTime(data.fetched_at)}`
            : "Die Lizenzgruppen wurden noch nicht gelesen."}{" "}
          <InfoTip term="lizenzen.abgleich" />
        </p>
      )}
      {data && all.length === 0 && (
        <p className="panel panel-empty">Planung und Entra passen zusammen.</p>
      )}
      {data && all.length > 0 && (
        <FilterBar<DeviationFilter>
          search={{
            label: "Suchen",
            value: search,
            placeholder: "Person, Stelle oder Paket",
            onChange: (value) => {
              setSearch(value);
              setLimit(PAGE);
            },
          }}
          status={{
            label: "Stufe",
            value: status,
            onChange: (value) => {
              setStatus(value);
              setLimit(PAGE);
            },
            options: [
              { value: "alle", label: "Alle offenen", count: open.length },
              { value: "warnung", label: "Warnungen", count: counts.warnung },
              { value: "hinweis", label: "Hinweise", count: counts.hinweis },
              { value: "neu", label: "Neu", count: counts.neu },
              { value: "gelassen", label: "Bewusst so gelassen", count: accepted },
            ],
          }}
          moreActive={kind ? 1 : 0}
          onReset={
            filtered || sortGroup.changed
              ? () => {
                  setSearch("");
                  setStatus("alle");
                  setKind("");
                  setLimit(PAGE);
                  sortGroup.reset();
                }
              : undefined
          }
          extra={<SortGroupFields state={sortGroup} />}
          more={
            <label className="filter-field">
              Art
              <select value={kind} onChange={(event) => setKind(event.target.value)}>
                <option value="">alle</option>
                {kindOrder.map((key) => (
                  <option key={key} value={key}>
                    {data.kinds[key]}
                  </option>
                ))}
              </select>
            </label>
          }
        />
      )}
      {data && all.length > 0 && entries.length === 0 && (
        <p className="empty">
          {status === "gelassen"
            ? "Keine Abweichung ist bewusst so gelassen."
            : "Alle Abweichungen sind bewusst so gelassen."}
        </p>
      )}
      {data && entries.length > 0 && (
        <p className="small fg-count" role="status">
          {filtered ? `${shown.length} von ${entries.length}` : entries.length}{" "}
          {entries.length === 1 ? "Abweichung" : "Abweichungen"}
        </p>
      )}
      {entries.length > 0 && shown.length === 0 && (
        <p className="empty">Keine Abweichung passt zu Suche und Filter.</p>
      )}
      {shown.length > 0 && (
        <>
          <ColumnResetButton state={columns} />
          <div
            className="table-wrap card-wrap table-sticky"
            role="region"
            aria-label="Liste der Abweichungen"
            tabIndex={0}
          >
            <table ref={columnsRef} className="table-cards fg-table" aria-label="Abweichungen">
              <thead>
                <tr>
                  <SortHeader state={sortGroup} sortKey="art">
                    Art
                  </SortHeader>
                  <SortHeader state={sortGroup} sortKey="betrifft">
                    Betrifft
                  </SortHeader>
                  <th scope="col">Einzelheiten</th>
                  <SortHeader state={sortGroup} sortKey="seit">
                    Seit
                  </SortHeader>
                </tr>
              </thead>
              {buckets.map((bucket) => (
                <tbody key={bucket.key || "alle"}>
                  {bucket.key && (
                    <GroupHead
                      colSpan={4}
                      title={bucket.title}
                      meta={`${bucket.rows.length} ${bucket.rows.length === 1 ? "Abweichung" : "Abweichungen"}`}
                      open={groupsOpen.isOpen(bucket.key)}
                      onToggle={() => groupsOpen.toggle(bucket.key)}
                    />
                  )}
                  {(bucket.key && !groupsOpen.isOpen(bucket.key) ? [] : bucket.rows).map((item) => (
                    <tr key={item.key} {...rowLink({ onOpen: () => setOpenKey(item.key) })}>
                      <td data-label="Art">
                        <span
                          className={item.level === "warnung" ? "pill pill-bad" : "pill pill-info"}
                        >
                          {LEVEL_LABELS[item.level]}
                        </span>{" "}
                        {item.title}
                      </td>
                      <th scope="row">
                        <button
                          type="button"
                          className="button-link row-title"
                          onClick={() => setOpenKey(item.key)}
                        >
                          {item.subject}
                        </button>
                      </th>
                      <td data-label="Einzelheiten">{item.detail}</td>
                      <td data-label="Seit" className="nowrap">
                        {item.first_seen ? formatDateTime(item.first_seen) : "–"}
                        {item.new && (
                          <>
                            {" "}
                            <span className="pill pill-todo">neu</span>
                          </>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              ))}
            </table>
          </div>
        </>
      )}
      {ordered.length > limit && (
        <p className="detail-body">
          <button
            type="button"
            className="button button-secondary"
            onClick={() => setLimit(limit + PAGE)}
          >
            Weitere {Math.min(PAGE, ordered.length - limit)} anzeigen
          </button>
        </p>
      )}
      {opened && (
        <DetailSheet label={`Abweichung: ${opened.title}`} onClose={() => setOpenKey(null)}>
          <DeviationDetail
            key={opened.key}
            item={opened}
            canEdit={canEdit}
            position={position + 1}
            total={ordered.length}
            onPrev={position > 0 ? () => setOpenKey(ordered[position - 1]?.key ?? null) : null}
            onNext={
              position < ordered.length - 1
                ? () => setOpenKey(ordered[position + 1]?.key ?? null)
                : null
            }
            onChanged={changed}
            onFail={(problem, text) =>
              setMessage({ kind: "alert", text: errorText(problem, text) })
            }
          />
        </DetailSheet>
      )}
      <Feedback message={message} onClose={() => setMessage(null)} />
    </div>
  );
}

const ENTRA_GROUP_URL =
  "https://entra.microsoft.com/#view/Microsoft_AAD_IAM/GroupDetailsMenuBlade/~/Members/groupId/";

function GroupList({ groups, empty }: { groups: EntraGroup[]; empty: string }) {
  if (groups.length === 0) {
    return <p className="small">{empty}</p>;
  }
  return (
    <ul className="lz-dev-groups">
      {groups.map((group) => (
        <li key={group.package_id}>
          <strong>{group.package_name}</strong>
          {group.group_name && <span className="fg-sub">Gruppe {group.group_name}</span>}
        </li>
      ))}
    </ul>
  );
}

/** Detail einer Abweichung: was nicht stimmt, geplant gegen Entra, und was du tun kannst. */
function DeviationDetail({
  item,
  canEdit,
  position,
  total,
  onPrev,
  onNext,
  onChanged,
  onFail,
}: {
  item: Deviation;
  canEdit: boolean;
  position: number;
  total: number;
  onPrev: (() => void) | null;
  onNext: (() => void) | null;
  onChanged: (saved: Deviation, text: string, keep: boolean) => void;
  onFail: (problem: unknown, text: string) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [reason, setReason] = useState("");
  const run = (call: () => Promise<Deviation>, text: string, keep: boolean) => {
    setBusy(true);
    call()
      .then((saved) => onChanged(saved, text, keep))
      .catch((problem: unknown) => onFail(problem, "Das ließ sich nicht speichern."))
      .finally(() => setBusy(false));
  };
  // ↑↓ blättern, solange der Fokus nicht in einem Eingabefeld steht
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const target = event.target as HTMLElement;
    if (["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName)) {
      return;
    }
    if (event.key === "ArrowDown" && onNext) {
      event.preventDefault();
      onNext();
    } else if (event.key === "ArrowUp" && onPrev) {
      event.preventDefault();
      onPrev();
    }
  };
  // Gruppen, um die es in Entra geht: die geplanten, die der Person fehlen, und die, in denen
  // sie ohne Plan ist
  const plannedIds = new Set(item.planned.map((group) => group.package_id));
  const entraIds = new Set(item.in_entra.map((group) => group.package_id));
  const missing = item.planned.filter((group) => !entraIds.has(group.package_id));
  const extra = item.in_entra.filter((group) => !plannedIds.has(group.package_id));
  const showEntra = Boolean(item.person_oid) && (missing.length > 0 || extra.length > 0);
  return (
    <div className="detail-body lz-dev" onKeyDown={onKeyDown}>
      <nav className="lz-dev-nav" aria-label="Blättern">
        <button
          type="button"
          className="button button-secondary"
          disabled={!onPrev}
          onClick={() => onPrev?.()}
        >
          ↑ Vorige
        </button>
        <span className="small">
          {position} von {total}
        </span>
        <button
          type="button"
          className="button button-secondary"
          disabled={!onNext}
          onClick={() => onNext?.()}
        >
          Nächste ↓
        </button>
      </nav>
      <p className="small">
        <span className={item.level === "warnung" ? "pill pill-bad" : "pill pill-info"}>
          {LEVEL_LABELS[item.level]}
        </span>{" "}
        {item.accepted && <span className="pill pill-neutral">bewusst so gelassen</span>}
      </p>
      <h2>{item.title}</h2>
      <p>{item.detail}</p>
      <dl className="facts">
        {item.person_oid && (
          <>
            <dt>Person</dt>
            <dd>
              <PersonName oid={item.person_oid} name={item.subject} />
              {item.person_upn && <span className="fg-sub">{item.person_upn}</span>}
            </dd>
          </>
        )}
        {item.position && (
          <>
            <dt>Stelle</dt>
            <dd>
              <Link to={`${LICENSING_POSITIONS_PATH}?auswahl=${item.position.id}`}>
                {item.position.title}
              </Link>
              <span className="fg-sub">
                {[item.position.org_name, item.position.cost_center].filter(Boolean).join(" · ")}
              </span>
            </dd>
          </>
        )}
        {item.quota_name && (
          <>
            <dt>Kontingent</dt>
            <dd>
              <Link to={LICENSING_QUOTAS_PATH}>{item.quota_name}</Link>
            </dd>
          </>
        )}
      </dl>
      {(item.planned.length > 0 || item.in_entra.length > 0) && (
        <div className="lz-dev-compare">
          <section aria-labelledby="lz-dev-plan">
            <h3 id="lz-dev-plan">Geplant</h3>
            <GroupList groups={item.planned} empty="keine Lizenz" />
          </section>
          <section aria-labelledby="lz-dev-entra">
            <h3 id="lz-dev-entra">In Entra</h3>
            <GroupList
              groups={item.in_entra}
              empty={item.person_oid ? "in keiner Lizenzgruppe" : "–"}
            />
          </section>
        </div>
      )}
      {canEdit && !item.accepted && (
        <section aria-labelledby="lz-dev-todo">
          <h3 id="lz-dev-todo">Was du tun kannst</h3>
          {item.fixes.length > 0 && (
            <>
              <h4>Plan an Entra anpassen</h4>
              <div className="actions">
                {item.fixes.map((fix) => (
                  <ConfirmButton
                    key={fix.action}
                    className="button button-primary"
                    disabled={busy}
                    confirm={{
                      title: `${fix.label}?`,
                      text: `Danach plant die Stelle „${fix.after}“. In Entra ändert sich nichts.`,
                      action: "Anpassen",
                    }}
                    onConfirm={() =>
                      run(() => fixDeviation(item.key, fix.action), "Plan angepasst.", false)
                    }
                  >
                    {fix.label}
                  </ConfirmButton>
                ))}
              </div>
            </>
          )}
          {showEntra && (
            <>
              <h4>Entra an den Plan anpassen</h4>
              <p className="small">
                Die Werkbank schreibt nichts in Entra. Nimm die Person im Entra Admin Center in die
                Gruppe auf bzw. aus ihr heraus; beim nächsten Abgleich ist die Abweichung weg.
              </p>
              <ul className="lz-dev-entra">
                {item.person_upn && (
                  <li>
                    Anmeldename: <code>{item.person_upn}</code>{" "}
                    <CopyButton value={item.person_upn} label="Anmeldename kopieren" />
                  </li>
                )}
                {[
                  ...missing.map((group) => ({ group, add: true })),
                  ...extra.map((group) => ({ group, add: false })),
                ].map(({ group, add }) => (
                  <li key={`${add}-${group.package_id}`}>
                    {add ? "Aufnehmen in" : "Herausnehmen aus"}{" "}
                    <strong>{group.group_name || group.package_name}</strong>{" "}
                    <CopyButton
                      value={group.group_name || group.package_name}
                      label="Gruppennamen kopieren"
                    />{" "}
                    <a
                      href={`${ENTRA_GROUP_URL}${group.group_oid}`}
                      target="_blank"
                      rel="noopener noreferrer"
                    >
                      In Entra öffnen
                    </a>
                  </li>
                ))}
              </ul>
            </>
          )}
          {item.fixes.length === 0 && !showEntra && (
            <p className="small">
              Für diese Art gibt es keine Korrektur auf Knopfdruck.{" "}
              <Link to={deviationHref(item)}>
                {item.position_id !== null
                  ? "Stelle öffnen"
                  : item.quota_id !== null
                    ? "Kontingente öffnen"
                    : "Pakete öffnen"}
              </Link>
            </p>
          )}
          <h4>Bewusst so lassen</h4>
          <Field label="Grund" hint="Zum Beispiel: Stelle wird bald besetzt.">
            {(control) => (
              <input
                {...control}
                type="text"
                maxLength={300}
                value={reason}
                onChange={(event) => setReason(event.target.value)}
              />
            )}
          </Field>
          <div className="actions">
            <ConfirmButton
              className="button button-secondary"
              disabled={busy || !reason.trim()}
              confirm={{
                title: "Bewusst so lassen?",
                text: "Die Abweichung verschwindet aus den offenen und aus den Aufgaben. Ändert sich an ihr etwas, ist sie wieder offen.",
                action: "So lassen",
              }}
              onConfirm={() =>
                run(() => acceptDeviation(item.key, reason.trim()), "Bewusst so gelassen.", false)
              }
            >
              So lassen
            </ConfirmButton>
          </div>
        </section>
      )}
      {item.accepted && (
        <section aria-labelledby="lz-dev-kept">
          <h3 id="lz-dev-kept">Bewusst so gelassen</h3>
          <p>
            {item.accepted_reason}
            <span className="fg-sub">
              {[item.accepted_by, item.accepted_at ? formatDateTime(item.accepted_at) : ""]
                .filter(Boolean)
                .join(" · ")}
            </span>
          </p>
          {canEdit && (
            <ConfirmButton
              className="button button-secondary"
              disabled={busy}
              confirm={{
                title: "Wieder als offen führen?",
                text: "Die Abweichung steht dann wieder in der Liste und in den Aufgaben.",
                action: "Wieder öffnen",
              }}
              onConfirm={() => run(() => reopenDeviation(item.key), "Wieder offen.", true)}
            >
              Wieder öffnen
            </ConfirmButton>
          )}
        </section>
      )}
    </div>
  );
}
