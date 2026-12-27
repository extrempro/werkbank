import type { ReactNode } from "react";
import { CopyButton } from "../../components/CopyButton";
import { PersonName } from "../../components/PersonName";
import { entraGroupUrl } from "../../entra";
import {
  KIND_LABELS,
  MODEL_LABELS,
  PURPOSE_LABELS,
  STATUS_LABELS,
  STATUS_PILLS,
} from "../software/api";
import { NEARLY_FULL_PERCENT } from "../software/parts";
import type {
  LiveSoftwareData,
  LiveSoftwareGroup,
  LiveSoftwareQuota,
  LiveSoftwareRole,
} from "./api";
import { day, deadlinePill, Fact, LiveTable, localDate } from "./LiveParts";

/* Live-Baustein „Softwarekarte“: eine Software mit Zuständigen, Vertrag, Lizenzen und
   Entra-Gruppen. Zeigt nur, was eingetragen ist; Leeres entfällt. */

/** So viele Personen je Rolle; alle stehen im Baustein „Ansprechpartner“ */
const PEOPLE = 3;
/** So viele Kontingente und Gruppen; alle stehen auf der Seite der Software */
const LINES = 8;

const when = new Intl.DateTimeFormat("de-DE", { dateStyle: "short", timeStyle: "short" });

function More({ hidden }: { hidden: number }) {
  return hidden > 0 ? (
    <p className="live-more">+ {hidden} weitere auf der Seite der Software</p>
  ) : null;
}

function RoleFact({ role, people }: LiveSoftwareRole) {
  return (
    <Fact name={role}>
      {people.slice(0, PEOPLE).map((person, index) =>
        person.vacant || !person.name ? (
          <span key={index} className="pill pill-todo">
            unbesetzt
          </span>
        ) : (
          <span key={index} className="live-value">
            <PersonName oid={person.oid} name={person.name} external={person.external} />
            {person.phone && (
              <a className="live-phone" href={`tel:${person.phone.replace(/[^\d+]/g, "")}`}>
                {person.phone}
              </a>
            )}
          </span>
        ),
      )}
      {people.length > PEOPLE && (
        <span className="live-quiet">+ {people.length - PEOPLE} weitere</span>
      )}
    </Fact>
  );
}

function ContractFacts({ contract }: { contract: NonNullable<LiveSoftwareData["contract"]> }) {
  const { ends_on: end, notice_deadline: deadline, days } = contract;
  return (
    <>
      <Fact name="Vertrag">
        {contract.title}{" "}
        {end && (
          <span className="live-quiet">
            {contract.cancelled ? "gekündigt zum" : "bis"} {day.format(localDate(end))}
          </span>
        )}
      </Fact>
      {deadline && days !== null && !contract.cancelled && (
        <Fact name="Kündigen bis">
          {day.format(localDate(deadline))}{" "}
          <span className={deadlinePill(days)}>{contract.days_text}</span>
        </Fact>
      )}
    </>
  );
}

function freePill(quantity: number, assigned: number): ReactNode {
  const free = quantity - assigned;
  if (free <= 0) {
    return (
      <span className="pill pill-bad">{free < 0 ? `${-free} zu viel vergeben` : "keine frei"}</span>
    );
  }
  const nearlyFull = (assigned / quantity) * 100 >= NEARLY_FULL_PERCENT;
  return <span className={nearlyFull ? "pill pill-todo" : "pill pill-ok"}>{free} frei</span>;
}

function QuotaItem({ quota }: { quota: LiveSoftwareQuota }) {
  const { quantity, assigned } = quota;
  const known = quantity !== null && assigned !== null;
  let text = "ohne feste Menge";
  if (known) {
    text = `${assigned} von ${quantity} vergeben`;
  } else if (quantity !== null) {
    text = `${quantity} vorhanden, Benutzung nicht eingetragen`;
  } else if (assigned) {
    text = `${assigned} in Benutzung, ohne feste Menge`;
  }
  return (
    <li className="live-quota">
      <span className="live-quota-top">
        <strong>{quota.name}</strong>
        <span className="live-quiet">
          {MODEL_LABELS[quota.model]}
          {quota.valid_until && `, gültig bis ${day.format(localDate(quota.valid_until))}`}
        </span>
        <span className="live-quota-count">{text}</span>
        {known && freePill(quantity, assigned)}
      </span>
      {known && quantity > 0 && (
        <progress
          className="live-progress"
          max={quantity}
          value={Math.min(assigned, quantity)}
          aria-label={`${quota.name}: ${text}`}
        />
      )}
    </li>
  );
}

function GroupRow({ group }: { group: LiveSoftwareGroup }) {
  const name = group.name || group.oid;
  return (
    <tr>
      <td className="live-full">
        <span className="live-value">
          <a
            className="live-mono"
            href={entraGroupUrl(group.oid)}
            target="_blank"
            rel="noopener noreferrer"
            title="In Entra öffnen"
          >
            {name}
          </a>
          <CopyButton value={name} label={`Namen der Gruppe ${name} kopieren`} />
        </span>
      </td>
      <td>
        <span className={group.purpose === "lizenz" ? "pill pill-info" : "pill pill-neutral"}>
          {PURPOSE_LABELS[group.purpose]}
        </span>{" "}
        {group.quota && <span className="live-quiet">{group.quota}</span>}
      </td>
      <td>
        {group.members === null ? (
          <span className="live-quiet">noch nicht abgeglichen</span>
        ) : (
          <>
            {group.members}{" "}
            <span className="live-quiet">{group.members === 1 ? "Mitglied" : "Mitglieder"}</span>
          </>
        )}
        {group.failed && <span className="live-sub">Letzter Abgleich fehlgeschlagen</span>}
      </td>
    </tr>
  );
}

/** Ältester Stand der Gruppen: so alt kann eine der Zahlen sein. */
function syncedText(groups: LiveSoftwareGroup[]): string {
  const times = groups.flatMap((group) => (group.synced_at ? [group.synced_at] : [])).sort();
  return times[0] ? `Abgleich vom ${when.format(new Date(times[0]))}` : "";
}

export function LiveSoftware({ software }: { software: LiveSoftwareData }) {
  const { components, contract, quotas, groups } = software;
  const kind =
    components === null
      ? KIND_LABELS[software.kind]
      : `Paket mit ${components} ${components === 1 ? "Bestandteil" : "Bestandteilen"}`;
  return (
    <>
      <div className="live-software-top">
        <span>{software.description || kind}</span>
        <span className={STATUS_PILLS[software.status]}>
          {STATUS_LABELS[software.status]}
          {software.retired_on && ` seit ${day.format(localDate(software.retired_on))}`}
        </span>
      </div>
      <dl className="live-facts">
        {software.description && <Fact name="Art">{kind}</Fact>}
        {software.partner && <Fact name="Hersteller">{software.partner}</Fact>}
        {software.version && <Fact name="Version">{software.version}</Fact>}
        {software.roles.map((entry) => (
          <RoleFact key={entry.role} {...entry} />
        ))}
        {contract && <ContractFacts contract={contract} />}
      </dl>
      {quotas.length > 0 && (
        <>
          <p className="live-group">Lizenzen</p>
          <ul className="live-quotas" aria-label="Lizenzen">
            {quotas.slice(0, LINES).map((quota) => (
              <QuotaItem key={quota.id} quota={quota} />
            ))}
          </ul>
          <More hidden={quotas.length - LINES} />
        </>
      )}
      {groups.length > 0 && (
        <>
          <p className="live-group">
            Entra-Gruppen <span>{syncedText(groups)}</span>
          </p>
          <LiveTable heads={["Gruppe", "Zweck", "Mitglieder"]} label="Entra-Gruppen">
            {groups.slice(0, LINES).map((group) => (
              <GroupRow key={group.oid + group.purpose + group.quota} group={group} />
            ))}
          </LiveTable>
          <More hidden={groups.length - LINES} />
        </>
      )}
    </>
  );
}
