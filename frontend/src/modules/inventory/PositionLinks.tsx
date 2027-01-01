/**
 * Seite der Stelle: Wofür sie zuständig ist und was ihre Person an Software und Leihgeräten hat.
 *
 * Zuständigkeiten hängen an der Stelle und bleiben beim Wechsel; Software und Verleih gehören der
 * Person und stehen hier nur, damit alles an einem Ort zu sehen ist.
 */
import { useEffect, useState } from "react";
import { InfoTip } from "../../components/InfoTip";
import { Link } from "../../components/Link";
import { Loading } from "../../components/Loading";
import { ShowMore, useShowMore } from "../../components/ShowMore";
import { KIND_LABELS } from "../responsibilities/api";
import { softwarePath } from "../software/api";
import {
  fetchPositionLinks,
  formatDay,
  loanPath,
  type PositionDuty,
  type PositionLinks,
  type PositionLoan,
  type SoftwareUse,
} from "./api";

const STEP = 10;
const DUTY_LABELS: Record<PositionDuty["kind"], string> = {
  ...KIND_LABELS,
  konto: "Konto ohne Stelle",
  einstellung: "M365-Einstellung",
};

function Duties({ duties }: { duties: readonly PositionDuty[] }) {
  const paging = useShowMore(STEP, "");
  return (
    <section className="panel" aria-labelledby="stelle-zustaendig">
      <div className="panel-head">
        <h2 id="stelle-zustaendig">
          Zuständig für ({duties.length}) <InfoTip term="bestand.stelle-zustaendig" />
        </h2>
      </div>
      {duties.length === 0 ? (
        <p className="asset-note">Die Stelle ist für nichts eingetragen.</p>
      ) : (
        <ul className="asset-rows">
          {duties.slice(0, paging.limit).map((duty) => (
            <li key={duty.key}>
              <span className="asset-row-name">
                <Link to={duty.link}>{duty.name}</Link>
                <span className="fg-sub">{duty.roles.join(", ")}</span>
              </span>
              <span className="pill pill-neutral">{DUTY_LABELS[duty.kind]}</span>
            </li>
          ))}
        </ul>
      )}
      <ShowMore
        shown={Math.min(paging.limit, duties.length)}
        total={duties.length}
        onMore={paging.more}
        onAll={paging.all}
      />
    </section>
  );
}

function PersonSoftware({
  software,
  hidden,
}: {
  software: readonly SoftwareUse[];
  hidden: boolean;
}) {
  const paging = useShowMore(STEP, "");
  if (software.length === 0 && !hidden) {
    return null;
  }
  return (
    <section className="panel" aria-labelledby="stelle-software">
      <div className="panel-head">
        <h2 id="stelle-software">
          Software der Person {!hidden && `(${software.length})`}{" "}
          <InfoTip term="bestand.stelle-software" />
        </h2>
      </div>
      {hidden && (
        <p className="asset-note">
          Die Person hat Software-Zugänge. Welche, siehst du nur mit Leserecht für Software.
        </p>
      )}
      <ul className="asset-rows">
        {software.slice(0, paging.limit).map((entry) => (
          <li key={entry.quota_id}>
            <span className="asset-row-name">
              <Link to={softwarePath(entry.id, "nutzer")}>{entry.name}</Link>
              <span className="fg-sub">{entry.quota_name}</span>
            </span>
          </li>
        ))}
      </ul>
      <ShowMore
        shown={Math.min(paging.limit, software.length)}
        total={software.length}
        onMore={paging.more}
        onAll={paging.all}
      />
    </section>
  );
}

function PersonLoans({ loans }: { loans: readonly PositionLoan[] }) {
  if (loans.length === 0) {
    return null;
  }
  return (
    <section className="panel" aria-labelledby="stelle-verleih">
      <div className="panel-head">
        <h2 id="stelle-verleih">Verleih an die Person ({loans.length})</h2>
      </div>
      <ul className="asset-rows">
        {loans.map((loan) => (
          <li key={loan.id}>
            <span className="asset-row-name">
              <Link to={loanPath(loan.id)}>{loan.devices.join(", ")}</Link>
              <span className="fg-sub">{loan.number}</span>
            </span>
            <span className={loan.overdue ? "pill pill-todo" : "pill pill-neutral"}>
              {loan.planned
                ? `geplant ab ${formatDay(loan.start_on)}`
                : `${loan.overdue ? "überfällig seit" : "bis"} ${formatDay(loan.due_on)}`}
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}

export function PositionLinksPanels({ positionId }: { positionId: number }) {
  const [data, setData] = useState<PositionLinks | "fehler" | null>(null);
  useEffect(() => {
    let active = true;
    fetchPositionLinks(positionId).then(
      (result) => active && setData(result),
      () => active && setData("fehler"),
    );
    return () => {
      active = false;
    };
  }, [positionId]);
  if (data === null) {
    return <Loading />;
  }
  if (data === "fehler") {
    return (
      <p className="hint-box hint-bad" role="alert">
        Zuständigkeiten, Software und Verleih konnten nicht geladen werden.
      </p>
    );
  }
  return (
    <>
      <Duties duties={data.duties} />
      <PersonSoftware software={data.software} hidden={data.software_hidden} />
      <PersonLoans loans={data.loans} />
    </>
  );
}
