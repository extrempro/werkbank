import { useEffect, useState } from "react";
import { formatDateTime } from "../api";
import {
  CATCHUP_PATH,
  fetchCatchup,
  markCatchupSeen,
  newsText,
  PERIODS,
  saveCatchupPeriod,
  sinceText,
  type Catchup,
  type CatchupEntry,
  type CatchupItem,
  type CatchupLevel,
  type CatchupPeriod,
} from "../catchup";
import { Feedback, type FeedbackMessage } from "../components/Feedback";
import { FilterBar } from "../components/FilterBar";
import { InfoTip } from "../components/InfoTip";
import { Link } from "../components/Link";
import { Loading } from "../components/Loading";
import {
  NOTIFICATION_SETTINGS_PATH,
  NOTIFICATIONS_PATH,
  safeLink,
  timeAgo,
} from "../notifications";
import { navigate, useSearchParam } from "../router";

const EMPTY: Record<CatchupLevel, string> = {
  braucht_dich: "Nichts, das auf dich wartet.",
  wichtig: "Nichts Wichtiges.",
  info: "Nichts weiter.",
};

function When({ at }: { at: string }) {
  return (
    <time dateTime={at} title={formatDateTime(at)}>
      {timeAgo(at)}
    </time>
  );
}

function ItemLink({ item }: { item: CatchupItem }) {
  return (
    <Link to={safeLink(item.link)} className="catchup-title">
      {!item.read && <span className="visually-hidden">Ungelesen: </span>}
      {item.title}
    </Link>
  );
}

/** Ein Eintrag: einzeln als Verweis, mehrere gleicher Art gebündelt zum Aufklappen. */
function Entry({ entry }: { entry: CatchupEntry }) {
  const item = entry.items[0];
  if (entry.count === 1 && item) {
    return (
      <li className="catchup-entry">
        <ItemLink item={item} />
        <span className="small">
          {entry.module} · {entry.label} · <When at={item.at} />
        </span>
      </li>
    );
  }
  const more = entry.count - entry.items.length;
  return (
    <li className="catchup-entry">
      <details className="catchup-bundle">
        <summary>
          <span className="catchup-title">
            {entry.label} <span className="catchup-count">{entry.count}</span>
          </span>
          <span className="small">
            {entry.module} · zuletzt <When at={entry.at} />
          </span>
        </summary>
        <ul className="catchup-items">
          {entry.items.map((item) => (
            <li key={`${item.link}-${item.at}`}>
              <ItemLink item={item} />
              <span className="small">
                <When at={item.at} />
              </span>
            </li>
          ))}
        </ul>
        {more > 0 && (
          <p className="small catchup-more">
            {more === 1 ? "1 weiterer" : `${more} weitere`} unter{" "}
            <Link to={NOTIFICATIONS_PATH}>Benachrichtigungen</Link>.
          </p>
        )}
      </details>
    </li>
  );
}

/** Was ist passiert: seit dem letzten Besuch oder im gewählten Zeitraum, nach Relevanz. */
export function CatchupPage() {
  const area = useSearchParam("bereich");
  const [period, setPeriod] = useState<CatchupPeriod | null>(null);
  const [data, setData] = useState<Catchup | null>(null);
  const [failed, setFailed] = useState(false);
  const [reload, setReload] = useState(0);
  const [message, setMessage] = useState<FeedbackMessage | null>(null);

  useEffect(() => {
    let active = true;
    fetchCatchup(period, area).then(
      (result) => {
        if (active) {
          setData(result);
          setFailed(false);
        }
      },
      () => active && setFailed(true),
    );
    return () => {
      active = false;
    };
  }, [period, area, reload]);

  const shown = period ?? data?.period ?? "besuch";

  const pickPeriod = (value: CatchupPeriod) => {
    setPeriod(value);
    saveCatchupPeriod(value).catch(() => undefined);
  };

  const pickArea = (value: string) => {
    navigate(value ? `${CATCHUP_PATH}?bereich=${encodeURIComponent(value)}` : CATCHUP_PATH);
  };

  const onSeen = () => {
    markCatchupSeen().then(
      () => {
        setMessage({
          kind: "status",
          text: "Alles gesehen. „Seit letztem Besuch“ zählt ab jetzt neu.",
        });
        setReload((value) => value + 1);
      },
      () => setMessage({ kind: "alert", text: "Konnte nicht gespeichert werden." }),
    );
  };

  const modules = data?.modules ?? [];
  const areaKnown = !area || modules.some((m) => m.module === area);

  return (
    <div className="page catchup">
      <header className="page-head catchup-head">
        <div>
          <h1>
            Was ist passiert? <InfoTip term="start.was_ist_passiert" />
          </h1>
          <p className="page-sub">
            {data
              ? `Seit ${sinceText(data.since)} · ${newsText(data.total)} · nur, was du sehen darfst`
              : "Nur, was du sehen darfst"}
          </p>
        </div>
        <button type="button" className="button" onClick={onSeen}>
          Alles gesehen
        </button>
      </header>

      <FilterBar
        status={{
          label: "Zeitraum",
          value: shown,
          onChange: pickPeriod,
          options: PERIODS.map((option) => ({ value: option.value, label: option.label })),
        }}
        moreTitle="Bereich"
        moreActive={area ? 1 : 0}
        more={
          <label className="filter-field">
            Bereich
            <select
              value={areaKnown ? area : ""}
              onChange={(event) => pickArea(event.target.value)}
            >
              <option value="">Alle Bereiche</option>
              {modules.map((m) => (
                <option key={m.module} value={m.module}>
                  {m.module} ({m.total})
                </option>
              ))}
            </select>
          </label>
        }
        onReset={area ? () => pickArea("") : undefined}
      />

      {failed && (
        <p className="hint-box hint-bad" role="alert">
          Konnte nicht geladen werden. Bitte später noch einmal versuchen.
        </p>
      )}
      {!data && !failed && <Loading page />}

      {data &&
        data.levels.map((group) => (
          <section
            key={group.level}
            className={`panel catchup-level catchup-level-${group.level}`}
            aria-labelledby={`catchup-${group.level}`}
          >
            <div className="panel-head">
              <h2 id={`catchup-${group.level}`}>
                {group.label}
                {group.count > 0 && <span className="catchup-count">{group.count}</span>}
              </h2>
            </div>
            {group.entries.length === 0 ? (
              <p className="panel-empty">{EMPTY[group.level]}</p>
            ) : (
              <ul className="catchup-list">
                {group.entries.map((entry) => (
                  <Entry key={entry.kind} entry={entry} />
                ))}
              </ul>
            )}
          </section>
        ))}

      <p className="small">
        Abgeschaltete Benachrichtigungen fehlen auch hier; einstellen kannst du sie unter{" "}
        <Link to={NOTIFICATION_SETTINGS_PATH}>Konto › Benachrichtigungen</Link>.
      </p>
      <Feedback message={message} onClose={() => setMessage(null)} />
    </div>
  );
}
