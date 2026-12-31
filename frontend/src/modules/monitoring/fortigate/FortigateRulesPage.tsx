import { useEffect, useState } from "react";
import { errorText, formatDateTime } from "../../../api";
import { InfoTip } from "../../../components/InfoTip";
import { Link } from "../../../components/Link";
import { Loading } from "../../../components/Loading";
import { PageTabs } from "../../../components/PageTabs";
import {
  ADMIN_FORTIGATE_RULES_PATH,
  MONITORING_FORTIGATE_RULE_ENTRIES_PATH,
} from "../../../navigation";
import { fetchRules, type RuleEntry, type RuleOverview } from "./rulesApi";

/* IT-Monitoring › FortiGate › Regelwerk › Übersicht: Zahlen je Gerät und je Vorgabe. */

function entriesLink(values: Record<string, string>): string {
  return `${MONITORING_FORTIGATE_RULE_ENTRIES_PATH}?${new URLSearchParams(values).toString()}`;
}

export function RulesHead() {
  return (
    <>
      <header className="page-head">
        <div>
          <p className="module-label">IT-Monitoring · FortiGate</p>
          <h1>
            Regelwerk <InfoTip term="fortigate.regelwerk" />
          </h1>
          <p className="page-sub">
            Prüft nach jedem Abruf, ob die Policies euren eigenen Vorgaben entsprechen. Die Werkbank
            ändert nichts an den Firewalls.
          </p>
        </div>
      </header>
      <PageTabs label="Regelwerk" />
    </>
  );
}

/** Noch keine Vorgaben gepflegt oder kein Gerät zugeordnet */
export function RulesNotConfigured({ admin }: { admin: boolean }) {
  return (
    <p className="panel panel-empty">
      Es sind noch keine Vorgaben gepflegt oder keinem Gerät zugeordnet.{" "}
      {admin ? (
        <Link to={ADMIN_FORTIGATE_RULES_PATH}>Vorgaben pflegen</Link>
      ) : (
        "Das macht ein Admin in der Verwaltung."
      )}
    </p>
  );
}

export function FortigateRulesPage({ admin }: { admin: boolean }) {
  const [data, setData] = useState<RuleOverview | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let active = true;
    fetchRules().then(
      (value) => active && setData(value),
      (caught: unknown) =>
        active && setError(errorText(caught, "Das Regelwerk konnte nicht geladen werden.")),
    );
    return () => {
      active = false;
    };
  }, []);

  return (
    <div className="page page-wide fg-page">
      <RulesHead />
      {error && (
        <p role="alert" className="hint-box hint-bad">
          {error}
        </p>
      )}
      {!data && !error && <Loading page />}
      {data && !data.configured && <RulesNotConfigured admin={admin} />}
      {data?.configured && (
        <>
          <Numbers data={data} />
          <Devices data={data} />
          <Rules data={data} />
        </>
      )}
    </div>
  );
}

function Numbers({ data }: { data: RuleOverview }) {
  const count = (status: RuleEntry["status"]) =>
    data.rows.filter((row) => row.status === status).length;
  const policies = data.devices.reduce((sum, device) => sum + device.policies, 0);
  const fine = data.devices.reduce((sum, device) => sum + device.fine, 0);
  const now = count("jetzt");
  return (
    <dl className="kpis">
      <div className="kpi">
        <dt>Jetzt zu erledigen</dt>
        <dd className={now > 0 ? "kpi-number kpi-todo" : "kpi-number"}>{now}</dd>
        <dd className="small">
          <Link to={entriesLink({ stand: "jetzt" })}>neu, geändert oder Review fällig</Link>
        </dd>
      </div>
      {data.separate_legacy && (
        <div className="kpi">
          <dt>
            Altbestand <InfoTip term="fortigate.altbestand" />
          </dt>
          <dd className="kpi-number">{count("altbestand")}</dd>
          <dd className="small">
            <Link to={entriesLink({ stand: "altbestand" })}>nach und nach aufräumen</Link>
          </dd>
        </div>
      )}
      <div className="kpi">
        <dt>Bewusst so gelassen</dt>
        <dd className="kpi-number">{count("gelassen")}</dd>
        <dd className="small">
          <Link to={entriesLink({ stand: "gelassen" })}>mit Grund und Frist</Link>
        </dd>
      </div>
      <div className="kpi">
        <dt>Policies ohne offenen Punkt</dt>
        <dd className="kpi-number">
          {fine} von {policies}
        </dd>
        <dd className="small">Stand des letzten Abrufs</dd>
      </div>
    </dl>
  );
}

function Devices({ data }: { data: RuleOverview }) {
  return (
    <section className="panel" aria-labelledby="fg-regelwerk-geraete">
      <div className="panel-head">
        <h2 id="fg-regelwerk-geraete">Je Gerät</h2>
      </div>
      <div className="fg-rule-box">
        <p className="small">Anteil der Policies ohne offenen Punkt.</p>
        <ul className="fg-rule-devices">
          {data.devices.map((device) => (
            <li key={device.name}>
              <span>
                <strong>{device.name}</strong>
                <span className="fg-sub">
                  Vorlage „{device.template}“ ·{" "}
                  {device.data_at ? `Stand ${formatDateTime(device.data_at)}` : "noch kein Abruf"}
                </span>
              </span>
              <span className="fg-rule-track" aria-hidden="true">
                <span
                  style={{
                    width: `${device.policies ? (device.fine / device.policies) * 100 : 0}%`,
                  }}
                />
              </span>
              <span className="fg-rule-share">
                {device.fine} von {device.policies} passen
              </span>
            </li>
          ))}
        </ul>
        {data.without_template.length > 0 && (
          <p className="small">
            Nicht geprüft, weil keine Vorlage zugeordnet ist: {data.without_template.join(", ")}.
          </p>
        )}
      </div>
    </section>
  );
}

function Rules({ data }: { data: RuleOverview }) {
  const open = data.rows.filter((row) => row.status !== "gelassen");
  const count = (code: string, device: string) =>
    open.filter((row) => row.device === device && row.issues.some((issue) => issue.code === code))
      .length;
  return (
    <section className="panel" aria-labelledby="fg-regelwerk-vorgaben">
      <div className="panel-head">
        <h2 id="fg-regelwerk-vorgaben">Je Vorgabe</h2>
      </div>
      <div className="fg-rule-box">
        <p className="small">
          So viele Policies verletzen die Vorgabe, Altbestand mitgezählt. Die Zahl führt in die
          Liste.
        </p>
      </div>
      <div
        className="table-wrap card-wrap table-sticky"
        role="region"
        aria-labelledby="fg-regelwerk-vorgaben"
        tabIndex={0}
      >
        <table className="table-cards fg-table fg-rule-matrix">
          <thead>
            <tr>
              <th scope="col">Vorgabe</th>
              {data.devices.map((device) => (
                <th key={device.name} scope="col">
                  {device.name}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {data.rules.map((rule) => (
              <tr key={rule.code}>
                <th scope="row">
                  {rule.title}
                  <span className="fg-sub">{rule.description}</span>
                </th>
                {data.devices.map((device) => {
                  const found = count(rule.code, device.name);
                  return (
                    <td key={device.name} data-label={device.name}>
                      {found > 0 ? (
                        <Link
                          to={entriesLink({
                            stand: "alle",
                            geraet: device.name,
                            vorgabe: rule.code,
                          })}
                        >
                          <span className="visually-hidden">
                            {rule.title}, {device.name}:
                          </span>{" "}
                          {found} offen
                        </Link>
                      ) : (
                        <span className="fg-muted">passt</span>
                      )}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}
