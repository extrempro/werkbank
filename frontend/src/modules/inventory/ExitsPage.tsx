import { DeptTag } from "../../components/DeptTag";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { errorText, formatDateTime } from "../../api";
import { ColumnResetButton, useColumnResize } from "../../components/ColumnResize";
import { ConfirmButton } from "../../components/ConfirmDialog";
import { Feedback, type FeedbackMessage } from "../../components/Feedback";
import { Field } from "../../components/Field";
import { FilterBar } from "../../components/FilterBar";
import { InfoTip } from "../../components/InfoTip";
import { Link } from "../../components/Link";
import { Loading } from "../../components/Loading";
import { PersonName } from "../../components/PersonName";
import {
  ReviewSheet,
  useReviewSelection,
  type ReviewSelection,
} from "../../components/ReviewSheet";
import { rowLink } from "../../components/rowLink";
import {
  compareStable,
  SortGroupFields,
  SortHeader,
  useSortGroup,
  type GroupOption,
  type SortOption,
} from "../../components/SortGroup";
import { LICENSING_POSITIONS_PATH, LICENSING_QUOTAS_PATH, SOFTWARE_PATH } from "../../navigation";
import { formatDate, hardwarePath, positionPath } from "./api";
import {
  closeAsNoExit,
  EXIT_AREAS,
  EXIT_KINDS,
  EXIT_STATES,
  fetchExit,
  fetchExits,
  freeExitPosition,
  keepExitPosition,
  removeExitQuotas,
  removeExitSoftware,
  reopenExit,
  type Exit,
  type ExitKind,
  type ExitPart,
  type ExitPosition,
  type ExitSummary,
} from "./exitsApi";
import {
  completeReturn,
  returnPath,
  updateReturnItem,
  type Return,
  type ReturnItem,
  type ReturnItemState,
} from "./issuesApi";
import { useKept, viewParam } from "../../router";

type ExitSort = "seit" | "person";
type ExitFilter = "offen" | "dein" | "geschlossen" | "alle";

const SORTS: readonly SortOption<ExitSort>[] = [
  { key: "seit", label: "Konto aus seit", up: "älteste zuerst", down: "neueste zuerst" },
  { key: "person", label: "Person", up: "A–Z", down: "Z–A" },
];
const NO_GROUPS: readonly GroupOption<"keine">[] = [{ key: "keine", label: "nicht gruppieren" }];

const FILTERS: Record<ExitFilter, { label: string; test: (row: ExitSummary) => boolean }> = {
  offen: { label: "Offen", test: (row) => row.state === "offen" },
  dein: { label: "Für dich offen", test: (row) => row.mine },
  geschlossen: { label: "Geschlossen", test: (row) => row.state !== "offen" },
  alle: { label: "Alle", test: () => true },
};

/** Was an einem Austritt noch fehlt, als Schildchen je Teil. */
function OpenParts({ row }: { row: ExitSummary }) {
  if (row.state !== "offen") {
    const state = EXIT_STATES[row.state];
    return <span className={`pill ${state.pill}`}>{state.label}</span>;
  }
  return (
    <span className="exit-parts">
      {row.parts
        .filter((part) => !part.done)
        .map((part) => (
          <span key={part.kind} className="pill pill-todo">
            {EXIT_KINDS[part.kind]}
          </span>
        ))}
    </span>
  );
}

/** IT-Bestand › Austritte: je Person mit inaktivem Konto alles, was noch an ihr hängt. */
export function ExitsPage({ roles }: { roles: readonly string[] }) {
  const table = useRef<HTMLTableElement>(null);
  const columns = useColumnResize(table, "austritte");
  const [rows, setRows] = useState<ExitSummary[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [search, setSearch] = useKept("suche");
  const [filter, setFilter] = useState<ExitFilter>(() =>
    viewParam(Object.keys(FILTERS) as ExitFilter[], "offen"),
  );
  const [message, setMessage] = useState<FeedbackMessage | null>(null);
  const sortGroup = useSortGroup<ExitSort, "keine">({
    storageKey: "werkbank-austritte-ansicht",
    sorts: SORTS,
    groups: NO_GROUPS,
    sort: { key: "seit", up: false },
    group: "keine",
  });
  const load = () =>
    fetchExits().then(
      (result) => {
        setRows(result.exits);
        setFailed(false);
      },
      () => setFailed(true),
    );
  useEffect(() => {
    void load();
  }, []);

  const all = rows ?? [];
  const needle = search.trim().toLocaleLowerCase("de");
  const shown = all.filter(
    (row) =>
      FILTERS[filter].test(row) &&
      `${row.person_name} ${row.person_upn}`.toLocaleLowerCase("de").includes(needle),
  );
  const compare = (left: ExitSummary, right: ExitSummary): number =>
    sortGroup.sort.key === "person"
      ? left.person_name.localeCompare(right.person_name, "de", { sensitivity: "base" })
      : left.since.localeCompare(right.since);
  const ordered = [...shown].sort(
    compareStable(compare, sortGroup.sort.up, (left, right) => left.id - right.id),
  );
  // Ein Verweis aus der Glocke zeigt den Austritt auch, wenn der Filter ihn gerade ausblendet
  const review = useReviewSelection(ordered, (row) => String(row.id));
  const linked = review.current ?? all.find((row) => String(row.id) === review.key) ?? null;

  return (
    <div className="page page-wide fg-page">
      <header className="page-head">
        <h1>
          Austritte <InfoTip term="bestand.austritt" />
        </h1>
        <p className="page-sub">
          Je Person ein Austritt, sobald Entra das Konto deaktiviert oder löscht. Wird es wieder
          aktiv, schließt er sich von selbst.
        </p>
      </header>
      {failed && (
        <p role="alert" className="panel panel-empty">
          Die Austritte konnten nicht geladen werden.
        </p>
      )}
      {!failed && !rows && <Loading page />}
      {rows && all.length === 0 && (
        <p className="panel panel-empty">Bisher gibt es keinen Austritt.</p>
      )}
      {all.length > 0 && (
        <FilterBar<ExitFilter>
          search={{
            label: "Suchen",
            value: search,
            placeholder: "Name oder Anmeldename",
            onChange: setSearch,
          }}
          status={{
            label: "Stand",
            value: filter,
            onChange: setFilter,
            options: (Object.keys(FILTERS) as ExitFilter[]).map((value) => ({
              value,
              label: FILTERS[value].label,
              count: all.filter(FILTERS[value].test).length,
            })),
          }}
          onReset={
            needle !== "" || filter !== "offen" || sortGroup.changed
              ? () => {
                  setSearch("");
                  setFilter("offen");
                  sortGroup.reset();
                }
              : undefined
          }
          extra={<SortGroupFields state={sortGroup} />}
        />
      )}
      {all.length > 0 && shown.length === 0 && (
        <p className="empty">
          {needle === "" && filter === "offen"
            ? "Alles erledigt, kein Austritt ist offen."
            : "Kein Austritt passt zu Suche und Filter."}
        </p>
      )}
      {shown.length > 0 && (
        <>
          <div className="list-head">
            <p className="small fg-count" role="status">
              {shown.length} {shown.length === 1 ? "Austritt" : "Austritte"}
            </p>
            <ColumnResetButton state={columns} />
          </div>
          <div
            className="table-wrap card-wrap table-sticky"
            role="region"
            aria-label="Liste der Austritte"
            tabIndex={0}
          >
            <table ref={table} className="table-cards fg-table" aria-label="Austritte">
              <thead>
                <tr>
                  <SortHeader state={sortGroup} sortKey="person">
                    Person
                  </SortHeader>
                  <SortHeader state={sortGroup} sortKey="seit">
                    Konto aus seit
                  </SortHeader>
                  <th scope="col">Noch offen</th>
                </tr>
              </thead>
              <tbody>
                {ordered.map((row) => (
                  <tr key={row.id} {...rowLink({ onOpen: () => review.open(String(row.id)) })}>
                    <th scope="row">
                      <button
                        type="button"
                        className="button-link link-title row-title"
                        onClick={() => review.open(String(row.id))}
                      >
                        {row.person_name || row.person_upn || "Unbekannte Person"}
                      </button>
                      {row.person_upn && <span className="fg-sub">{row.person_upn}</span>}
                    </th>
                    <td data-label="Konto aus seit" className="nowrap">
                      {formatDate(row.since)}
                    </td>
                    <td data-label="Noch offen">
                      <OpenParts row={row} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
      {linked && (
        <ExitSheet
          key={linked.id}
          row={linked}
          roles={roles}
          review={review}
          onChanged={(text) => {
            setMessage({ kind: "status", text });
            void load();
          }}
        />
      )}
      <Feedback message={message} onClose={() => setMessage(null)} />
    </div>
  );
}

type Run = (action: () => Promise<unknown>, text: string) => Promise<void>;

/** Ein Austritt: je Teil, was da ist und was zu tun bleibt. */
function ExitSheet({
  row,
  roles,
  review,
  onChanged,
}: {
  row: ExitSummary;
  roles: readonly string[];
  review: ReviewSelection<ExitSummary>;
  onChanged: (text: string) => void;
}) {
  const [data, setData] = useState<Exit | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const load = () =>
    fetchExit(row.id).then(setData, (problem: unknown) =>
      setError(errorText(problem, "Der Austritt konnte nicht geladen werden.")),
    );
  useEffect(() => {
    let active = true;
    fetchExit(row.id).then(
      (result) => active && setData(result),
      (problem: unknown) =>
        active && setError(errorText(problem, "Der Austritt konnte nicht geladen werden.")),
    );
    return () => {
      active = false;
    };
  }, [row.id]);
  const run: Run = (action, text) => {
    setBusy(true);
    setError(null);
    return action()
      .then(
        () => onChanged(text),
        (problem: unknown) => setError(errorText(problem, "Das hat nicht geklappt.")),
      )
      .then(load)
      .finally(() => setBusy(false));
  };

  const name = row.person_name || row.person_upn || "Unbekannte Person";
  const shown = data ?? row;
  const open = shown.parts.filter((part) => !part.done).length;
  const account = shown.reason === "geloescht" ? "gelöscht" : "deaktiviert";
  return (
    <ReviewSheet
      label={`Austritt: ${name}`}
      badges={
        <span className={`pill ${EXIT_STATES[shown.state].pill}`}>
          {EXIT_STATES[shown.state].label}
        </span>
      }
      title={<PersonName oid={row.person_oid} name={name} />}
      summary={
        shown.state === "kein_austritt" ? (
          <>
            <strong>Kein Austritt</strong>
            {shown.note && `: ${shown.note}`}
          </>
        ) : shown.state === "wieder_aktiv" ? (
          "Das Konto ist wieder aktiv, der Austritt hat sich geschlossen."
        ) : (
          <>
            Konto in Entra {account} seit {formatDate(shown.since)}.{" "}
            {open > 0
              ? `Noch ${open} ${open === 1 ? "Teil" : "Teile"} offen.`
              : "Alles erledigt, der Austritt ist abgeschlossen."}
          </>
        )
      }
      position={review.position}
      total={review.total}
      onPrev={review.prev}
      onNext={review.next}
      onClose={review.close}
    >
      <div aria-busy={busy} className="exit-sections">
        {error && (
          <p role="alert" className="hint-box hint-bad">
            {error}
          </p>
        )}
        {!data && !error && <Loading />}
        {data?.details.map((part) => (
          <PartSection key={part.kind} part={part} closed={data.state === "kein_austritt"}>
            <PartBody part={part} data={data} roles={roles} busy={busy} run={run} />
          </PartSection>
        ))}
        {data?.can_decide && data.state === "kein_austritt" && (
          <ConfirmButton
            className="button button-secondary"
            disabled={busy}
            confirm={{
              title: "Austritt wieder öffnen?",
              text: "Er steht danach wieder bei den offenen, und für die Geräte entsteht eine Rückgabe.",
              action: "Wieder öffnen",
            }}
            onConfirm={() => run(() => reopenExit(data.id), "Der Austritt ist wieder offen.")}
          >
            Wieder öffnen
          </ConfirmButton>
        )}
        {data?.can_decide && data.state === "offen" && (
          <NoExit
            busy={busy}
            onClose={(reason) =>
              run(() => closeAsNoExit(data.id, reason), "Als kein Austritt geschlossen.")
            }
          />
        )}
      </div>
    </ReviewSheet>
  );
}

function PartSection({
  part,
  closed,
  children,
}: {
  part: ExitPart;
  /** „Kein Austritt“: Dann ist kein Teil mehr offen */
  closed: boolean;
  children: ReactNode;
}) {
  const id = `austritt-${part.kind}`;
  return (
    <section className="exit-part" aria-labelledby={id}>
      <div className="exit-part-head">
        <h3 id={id}>{EXIT_KINDS[part.kind]}</h3>
        <span className="small">{EXIT_AREAS[part.kind]}</span>
        {(part.done || !closed) && (
          <span className={`pill ${part.done ? "pill-ok" : "pill-todo"}`}>
            {part.done ? "erledigt" : "offen"}
          </span>
        )}
      </div>
      {children}
      {part.done && part.done_at && (
        <p className="small">
          {part.done_by ? `Erledigt von ${part.done_by}` : "Beim Abgleich erkannt"} am{" "}
          {formatDateTime(part.done_at)}
        </p>
      )}
    </section>
  );
}

interface BodyProps {
  part: ExitPart;
  data: Exit;
  roles: readonly string[];
  busy: boolean;
  run: Run;
}

function PartBody(props: BodyProps) {
  const { part } = props;
  if (!part.visible) {
    return part.done ? null : (
      <p className="small">Einzelheiten sieht nur, wer in diesem Bereich lesen darf.</p>
    );
  }
  const bodies: Record<ExitKind, (props: BodyProps) => ReactNode> = {
    stelle: PositionBody,
    geraete: DevicesBody,
    lizenz: LicenseBody,
    kontingent: QuotaBody,
    software: SoftwareBody,
  };
  const Body = bodies[part.kind];
  return <Body {...props} />;
}

function PositionBody({ part, data, roles, busy, run }: BodyProps) {
  const editable = part.can_edit && data.state !== "kein_austritt";
  const inventory = roles.some((role) => role.startsWith("Bestand."));
  const label = (item: ExitPosition) => `${item.number} ${item.name}`;
  if (data.positions.length === 0) {
    return (
      <p>Die Person steht auf keiner Stelle mehr. Ein geplantes Paket bleibt an der Stelle.</p>
    );
  }
  return (
    <ul className="exit-list">
      {data.positions.map((item) => (
        <li key={item.id}>
          <Link
            to={
              inventory || item.license_id === null
                ? positionPath(item.id)
                : `${LICENSING_POSITIONS_PATH}?auswahl=${item.license_id}`
            }
          >
            {label(item)}
          </Link>
          {item.department_ref && <DeptTag department={item.department_ref} small />}
          {item.kept && <span className="fg-sub">Bleibt vorerst besetzt.</span>}
          {editable && (
            <div className="actions">
              <ConfirmButton
                className={`button ${item.kept ? "button-secondary" : "button-primary"}`}
                disabled={busy}
                aria-label={`Stelle frei machen: ${label(item)}`}
                confirm={{
                  title: "Stelle frei machen?",
                  text: `${data.person_name} steht danach nicht mehr auf ${label(item)}. Ein geplantes Paket bleibt für die Nachfolge, die Geräte laufen über die Rückgabe.`,
                  action: "Frei machen",
                }}
                onConfirm={() =>
                  run(() => freeExitPosition(data.id, item.id), "Die Stelle ist frei.")
                }
              >
                Stelle frei machen
              </ConfirmButton>
              {!item.kept && (
                <button
                  type="button"
                  className="button button-secondary"
                  disabled={busy}
                  aria-label={`Vorerst so lassen: ${label(item)}`}
                  onClick={() =>
                    void run(
                      () => keepExitPosition(data.id, item.id),
                      "Die Stelle bleibt vorerst besetzt.",
                    )
                  }
                >
                  Vorerst so lassen
                </button>
              )}
            </div>
          )}
        </li>
      ))}
    </ul>
  );
}

const ITEM_TEXT: Record<ReturnItemState, string> = {
  offen: "noch offen",
  zurueck: "zurück",
  fehlt: "nicht zurückgegeben",
};

function DevicesBody({ part, data, busy, run }: BodyProps) {
  if (data.returns.length === 0) {
    return part.done ? <p>Es ist kein Gerät mehr offen.</p> : null;
  }
  const save = (row: Return, item: ReturnItem, state: ReturnItemState) =>
    run(
      () =>
        updateReturnItem(row.id, item.id, {
          state,
          condition: item.condition,
          room_id: item.room_id,
          accessories_ok: item.accessories_ok,
          wiped: item.wiped,
        }),
      state === "fehlt"
        ? "Als nicht zurückgegeben vermerkt."
        : "Das Gerät ist als zurück vermerkt.",
    );
  return data.returns.map((row) => {
    const editable = part.can_edit && row.state === "offen" && data.state !== "kein_austritt";
    const undecided = row.entries.filter((item) => item.state === "offen").length;
    return (
      <div key={row.id} className="exit-return">
        <ul className="exit-list">
          {row.entries.map((item) => (
            <li key={item.id} className="exit-device">
              <span>
                <Link to={hardwarePath(item.hardware_id)}>{item.name}</Link>
                <span className="fg-sub">
                  {item.kind} · {ITEM_TEXT[item.state]}
                </span>
              </span>
              {editable && (
                <span className="actions">
                  {(["zurueck", "fehlt"] as const).map((state) => (
                    <button
                      key={state}
                      type="button"
                      className="button button-secondary"
                      disabled={busy}
                      aria-pressed={item.state === state}
                      aria-label={`${item.name}: ${state === "fehlt" ? "Fehlt" : "Zurück"}`}
                      onClick={() => void save(row, item, state)}
                    >
                      {state === "fehlt" ? "Fehlt" : "Zurück"}
                    </button>
                  ))}
                </span>
              )}
            </li>
          ))}
        </ul>
        {editable && undecided === 0 && (
          <div className="actions">
            <ConfirmButton
              className="button button-primary"
              disabled={busy}
              confirm={{
                title: "Rückgabe abschließen?",
                text: "Zurückgegebene Geräte sind danach frei. Was fehlt, bleibt als nicht zurückgegeben vermerkt. Danach lässt sich nichts mehr ändern.",
                action: "Abschließen",
              }}
              onConfirm={() => run(() => completeReturn(row.id), "Die Rückgabe ist abgeschlossen.")}
            >
              Rückgabe abschließen
            </ConfirmButton>
          </div>
        )}
        <p className="small">
          <Link to={returnPath(row.id)}>Rückgabe {row.number}</Link>
          {editable ? ": dort trägst du auch Zustand, Raum und Zubehör ein." : ""}
        </p>
      </div>
    );
  });
}

function LicenseBody({ part, data }: BodyProps) {
  if (part.done) {
    return <p>Die Person ist in keiner Lizenzgruppe mehr.</p>;
  }
  return (
    <p>
      <strong>{data.packages.join(", ")}</strong>. Nimm die Person in Entra aus der Lizenzgruppe,
      der stündliche Abgleich hakt es dann selbst ab.
    </p>
  );
}

function QuotaBody({ part, data, busy, run }: BodyProps) {
  if (part.done) {
    return <p>Die Person ist in keinem Kontingent mehr.</p>;
  }
  return (
    <>
      <p>
        <Link to={LICENSING_QUOTAS_PATH}>{data.quotas.map((item) => item.name).join(", ")}</Link>
      </p>
      {part.can_edit && data.state !== "kein_austritt" && (
        <div className="actions">
          <ConfirmButton
            className="button button-primary"
            disabled={busy}
            confirm={{
              title: "Aus dem Kontingent nehmen?",
              text: `${data.person_name} steht danach in keinem Kontingent der Lizenzverwaltung mehr. In Entra ändert sich nichts.`,
              action: "Herausnehmen",
            }}
            onConfirm={() => run(() => removeExitQuotas(data.id), "Aus dem Kontingent genommen.")}
          >
            Aus dem Kontingent nehmen
          </ConfirmButton>
        </div>
      )}
    </>
  );
}

function SoftwareBody({ part, data, busy, run }: BodyProps) {
  if (part.done) {
    return <p>Die Person steht in keiner Nutzerliste mehr.</p>;
  }
  const byHand = data.software.some((item) => !item.follows);
  return (
    <>
      <ul className="exit-list">
        {data.software.map((item) => (
          <li key={`${item.id}-${item.quota_name}`}>
            <Link to={`${SOFTWARE_PATH}/${item.id}/nutzer`}>{item.name}</Link>
            {item.follows && (
              <span className="fg-sub">
                Folgt der Gruppe: Nimm die Person in Entra heraus, der Abgleich hakt es ab.
              </span>
            )}
          </li>
        ))}
      </ul>
      {part.can_edit && byHand && data.state !== "kein_austritt" && (
        <div className="actions">
          <ConfirmButton
            className="button button-primary"
            disabled={busy}
            confirm={{
              title: "Aus den Nutzerlisten nehmen?",
              text: `${data.person_name} steht danach in keiner von Hand geführten Nutzerliste mehr. In Entra ändert sich nichts.`,
              action: "Herausnehmen",
            }}
            onConfirm={() =>
              run(() => removeExitSoftware(data.id), "Aus den Nutzerlisten genommen.")
            }
          >
            Aus den Nutzerlisten nehmen
          </ConfirmButton>
        </div>
      )}
    </>
  );
}

function NoExit({ busy, onClose }: { busy: boolean; onClose: (reason: string) => Promise<void> }) {
  const [reason, setReason] = useState("");
  return (
    <details className="exit-none">
      <summary>Kein Austritt, z. B. längere Abwesenheit</summary>
      <Field
        label="Grund"
        hint="Kurz genügt, zum Beispiel: kommt im Sommer zurück. Ohne Angaben zu Gesundheit oder Familie."
      >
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
            title: "Als kein Austritt schließen?",
            text: "Stelle, Lizenz und Listen bleiben, wie sie sind, und eine noch nicht begonnene Rückgabe entfällt. Ist die Stelle schon frei, bleibt sie offen. Löscht Entra das Konto, öffnet sich der Austritt wieder.",
            action: "Schließen",
          }}
          onConfirm={() => onClose(reason.trim())}
        >
          Als kein Austritt schließen
        </ConfirmButton>
      </div>
    </details>
  );
}
