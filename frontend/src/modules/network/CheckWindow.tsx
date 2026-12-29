import { useEffect, useRef, useState, type ReactNode } from "react";
import { formatDateTime } from "../../api";
import { CopyButton } from "../../components/CopyButton";
import { Field } from "../../components/Field";
import { InfoTip } from "../../components/InfoTip";
import { Link } from "../../components/Link";
import { PersonName } from "../../components/PersonName";
import { ReviewDialog, WindowActions, type ReviewChoice } from "../../components/ReviewDialog";
import type { ReviewSelection } from "../../components/ReviewSheet";
import type { DnsRow } from "./checkApi";
import {
  careText,
  dnsTtlText,
  isExact,
  isIdle,
  isOpen,
  kindOf,
  KINDS,
  seconds,
  sentence,
  ttlText,
  ttlValid,
  zoneValues,
} from "./checkRows";
import { FullButton, LongText } from "./LongValue";
import { isLong, linesOf, type Line } from "./valueDiff";

/* DNS-Abgleich: einen Eintrag im Fenster ansehen und entscheiden. Nach dem Übernehmen bleibt das
   Fenster stehen und zeigt, was sich geändert hat (design.md, „Prüfen und entscheiden“). */

/** Gerade in diesem Fenster entschieden */
export interface Settled {
  kind: "uebernommen" | "gelassen";
  /** Der Eintrag, wie er vorher war */
  before: DnsRow;
  /** Eingetragene TTL */
  ttl: number | null;
  text: string;
  /** Der nächste Abgleich ist vorgezogen */
  recheck: boolean;
}

const whereOf = (row: DnsRow) => (row.source === "intern" ? "Auf den DNS-Servern" : "Öffentlich");

const Present = () => <span>steht da</span>;
const Absent = () => <span className="small">fehlt</span>;

/** Was nach dem Übernehmen aus einem Wert wird */
function After({ row, line }: { row: DnsRow; line: Line }) {
  if (row.public.length === 0) {
    return <b className="dns-gone">nicht aktiv</b>;
  }
  if (line.side === "zone") {
    return isIdle(row) ? <>bleibt nicht aktiv</> : <b className="dns-gone">fällt weg</b>;
  }
  if (line.side === "dns") {
    return <b className="dns-added">kommt dazu</b>;
  }
  return isIdle(row) ? <b className="dns-added">wird aktiv</b> : <>bleibt</>;
}

/** Vergleich: in der Zone, im DNS und nach dem Übernehmen */
function Compare({ row, ttl }: { row: DnsRow; ttl: number | null }) {
  const [full, setFull] = useState(false);
  const lines = linesOf(row);
  const where = whereOf(row);
  const after = Boolean(row.can_adopt);
  const line = (
    value: ReactNode,
    zone: ReactNode,
    dns: ReactNode,
    next: ReactNode,
    key: string,
  ) => (
    <div role="row" key={key}>
      <span role="cell">{value}</span>
      <span role="cell" data-label="In der Zone">
        {zone}
      </span>
      <span role="cell" data-label={where}>
        {dns}
      </span>
      {after && (
        <span role="cell" data-label="Danach">
          {next}
        </span>
      )}
    </div>
  );
  return (
    <>
      <FullButton lines={lines} full={full} onChange={setFull} />
      <div
        className="dns-compare"
        data-danach={after ? "" : undefined}
        data-lang={isLong(row) ? "" : undefined}
        role="table"
        aria-label="Vergleich"
      >
        <div role="row" className="dns-compare-head">
          <span role="columnheader">Wert</span>
          <span role="columnheader">In der Zone</span>
          <span role="columnheader">{where}</span>
          {after && <span role="columnheader">Nach dem Übernehmen</span>}
        </div>
        {row.cname &&
          line(
            <>
              <small>CNAME</small> <code>{row.cname}</code>
            </>,
            <Absent />,
            <Present />,
            row.fqdn === row.zone ? "–" : <b className="dns-added">kommt dazu</b>,
            "cname",
          )}
        {lines.map((entry, index) =>
          line(
            <span data-seite={entry.side}>
              <LongText line={entry} full={full} />
            </span>,
            entry.side === "dns" ? <Absent /> : isIdle(row) ? "nicht aktiv" : <Present />,
            row.status === "fehler" ? (
              <span className="small">keine Antwort</span>
            ) : entry.side === "zone" ? (
              <Absent />
            ) : (
              <Present />
            ),
            <After row={row} line={entry} />,
            `wert-${index}`,
          ),
        )}
        {row.public_ttl != null &&
          row.zone_ttl != null &&
          line(
            "TTL",
            seconds(row.zone_ttl),
            dnsTtlText(row, row.public_ttl),
            <b className="dns-added">{ttl === null ? "bitte angeben" : seconds(ttl)}</b>,
            "ttl",
          )}
        {row.second &&
          line(
            <>
              <small>Zweiter Server</small>{" "}
              {row.second.length > 0 ? <code>{row.second.join(", ")}</code> : "kein Eintrag"}
            </>,
            "–",
            "antwortet anders",
            "–",
            "zweiter",
          )}
      </div>
    </>
  );
}

/** Weg für den Fall, dass die Zone recht hat: Angaben zum Kopieren */
function FixInDns({ row }: { row: DnsRow }) {
  return (
    <details className="budget-more dns-more">
      <summary>Die Zone stimmt, das DNS ist falsch?</summary>
      <div className="budget-more-body">
        <p>
          Dann ändere den Eintrag {row.source === "intern" ? "auf dem DNS-Server" : "beim Anbieter"}
          . Die Werkbank kann das nicht selbst. Beim nächsten Abgleich ist die Abweichung weg.
        </p>
        <ul className="review-copy">
          <li>
            Name: <code>{row.fqdn}</code> <CopyButton value={row.fqdn} label="Namen kopieren" />
          </li>
          <li>Typ: {row.type}</li>
          {zoneValues(row).map((value, index) => (
            <li key={index}>
              Wert: <code>{value}</code> <CopyButton value={value} label="Wert kopieren" />
            </li>
          ))}
          {row.zone_ttl != null && <li>TTL: {seconds(row.zone_ttl)}</li>}
        </ul>
      </div>
    </details>
  );
}

/** „Der öffentliche Stand gilt“: neue TTL und der Knopf */
function AdoptForm({
  row,
  ttl,
  onTtl,
  busy,
  onAdopt,
}: {
  row: DnsRow;
  ttl: string;
  onTtl: (value: string) => void;
  busy: boolean;
  onAdopt: (ttl: number | null) => void;
}) {
  const valid = ttlValid(row, ttl);
  const measured = row.public_ttl;
  return (
    <div className="settings-form">
      {measured != null && isExact(row) && (
        <p>
          Neue TTL: <strong>{ttlText(measured)}</strong>, direkt vom zuständigen Nameserver{" "}
          <code>{row.ttl_server}</code> gelesen.
        </p>
      )}
      {measured != null && !isExact(row) && (
        <Field
          label="Neue TTL in Sekunden"
          info={<InfoTip term="netz.ttl_geschaetzt" />}
          hint={`Geschätzt, denn der zuständige Nameserver hat sie nicht genannt. Gemessen sind ${seconds(measured)}, das kann die Restzeit aus einem Zwischenspeicher sein. Vorgeschlagen ist ${ttlText(row.suggested_ttl ?? measured)}. Vergleich ihn mit dem Anbieter.`}
          error={valid ? undefined : `Gib eine ganze Zahl ab ${measured} an.`}
        >
          {(control) => (
            <input
              {...control}
              type="number"
              inputMode="numeric"
              min={measured}
              value={ttl}
              onChange={(event) => onTtl(event.target.value)}
            />
          )}
        </Field>
      )}
      <p className="form-effect">
        Was sich ändert, zeigt der Vergleich. Nach dem Übernehmen prüft der Abgleich den Eintrag
        neu. {careText(row)}
      </p>
      <WindowActions>
        <button
          type="button"
          className="button button-primary"
          disabled={busy || !valid}
          onClick={() => onAdopt(measured == null ? null : Number(ttl))}
        >
          In die Zone übernehmen
        </button>
      </WindowActions>
    </div>
  );
}

/** Nach der Entscheidung: was gilt, und mit einem Klick weiter */
function SettledPart({
  settled,
  checked,
  differs,
  next,
}: {
  settled: Settled;
  checked: boolean;
  differs: boolean;
  next: { row: DnsRow; open: () => void } | null;
}) {
  const go = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    // Nach dem Fokus auf der Überschrift: Mit Enter geht es gleich weiter
    const timer = window.setTimeout(() => go.current?.focus(), 60);
    return () => window.clearTimeout(timer);
  }, []);
  const state = !settled.recheck
    ? "Der Abgleich ist ausgeschaltet. Geprüft wird erst, wenn er wieder läuft."
    : !checked
      ? "Der Abgleich prüft den Eintrag gerade neu. Du musst nicht warten, das Ergebnis steht auch über der Liste."
      : differs
        ? "Der Abgleich hat den Eintrag neu geprüft: Er weicht wieder ab."
        : "Der Abgleich hat den Eintrag neu geprüft: Zone und DNS stimmen überein.";
  return (
    <div className="dns-settled">
      <p className="hint-box" role="status">
        {settled.text}
      </p>
      {settled.kind === "uebernommen" && <p role="status">{state}</p>}
      {!next && <p>Das war der letzte offene Eintrag dieser Liste.</p>}
      <WindowActions>
        {next && (
          <button ref={go} type="button" className="button button-primary" onClick={next.open}>
            Weiter zu {next.row.fqdn} {next.row.type}
          </button>
        )}
      </WindowActions>
    </div>
  );
}

export function CheckWindow({
  row,
  settled,
  review,
  next,
  canEdit,
  busy,
  onAdopt,
  onKeep,
  onReopen,
}: {
  row: DnsRow;
  settled: Settled | undefined;
  review: ReviewSelection<DnsRow>;
  /** Nächster offener Eintrag der Liste */
  next: { row: DnsRow; open: () => void } | null;
  canEdit: boolean;
  busy: boolean;
  onAdopt: (row: DnsRow, ttl: number | null) => void;
  onKeep: (row: DnsRow, reason: string) => void;
  onReopen: (row: DnsRow) => void;
}) {
  // Nur die eigene Eingabe merken: Kommt bei offenem Fenster ein neuer Lauf, gilt dessen Vorschlag
  const [typed, setTyped] = useState<string | null>(null);
  const ttl = typed ?? String(row.suggested_ttl ?? row.public_ttl ?? "");
  const adopted = settled?.kind === "uebernommen";
  const care = careText(row);
  const open = isOpen(row);
  const common = {
    label: `DNS-Eintrag: ${row.fqdn} (${row.type})`,
    title: (
      <>
        <code>{row.fqdn}</code> {row.type}
      </>
    ),
    position: review.position,
    total: review.total,
    onPrev: review.prev,
    onNext: review.next,
    onClose: review.close,
    busy,
    facts: (
      <>
        <div>
          <dt>Zone</dt>
          <dd>{row.link ? <Link to={row.link}>{row.zone}</Link> : <code>{row.zone}</code>}</dd>
        </div>
        {care && (
          <div>
            <dt>Achtung</dt>
            <dd>{care}</dd>
          </div>
        )}
      </>
    ),
  };

  if (settled) {
    // Nach dem Übernehmen zeigt der Vergleich weiter, was vorher war und was jetzt gilt
    const checked = row.status !== "uebernommen";
    const [pill, text] = !adopted
      ? ["pill pill-neutral", "bewusst so gelassen"]
      : !checked
        ? ["pill pill-info", "übernommen, wird geprüft"]
        : open
          ? ["pill pill-bad", "weicht wieder ab"]
          : ["pill pill-ok", "geprüft, stimmt"];
    return (
      <ReviewDialog
        {...common}
        question="Entschieden"
        summary={sentence(settled.before)}
        badges={<span className={pill}>{text}</span>}
        decide={<SettledPart settled={settled} checked={checked} differs={open} next={next} />}
      >
        {adopted && <Compare row={settled.before} ttl={settled.ttl} />}
      </ReviewDialog>
    );
  }

  const kind = kindOf(row);
  const choices: ReviewChoice[] =
    canEdit && row.can_adopt && !row.accepted
      ? [
          {
            value: "dns",
            label:
              row.source === "intern"
                ? "Der Stand der DNS-Server gilt"
                : "Der öffentliche Stand gilt",
            hint:
              kind === "ttl"
                ? "Die Zone bekommt die neue TTL."
                : kind === "fehlt"
                  ? "Der Eintrag in der Zone wird „nicht aktiv“."
                  : "Die Zone bekommt die Werte aus dem DNS.",
            body: (
              <AdoptForm
                row={row}
                ttl={ttl}
                onTtl={setTyped}
                busy={busy}
                onAdopt={(value) => onAdopt(row, value)}
              />
            ),
          },
        ]
      : [];
  const other = row.notes.filter((note) => !note.startsWith("TTL "));
  return (
    <ReviewDialog
      {...common}
      badges={
        open ? (
          <>
            <span className={KINDS[kind].pill}>{KINDS[kind].label}</span>
            {row.new && <span className="pill pill-todo">neu</span>}
          </>
        ) : row.accepted ? undefined : row.status === "uebernommen" ? (
          <span className="pill pill-info">wird geprüft</span>
        ) : (
          <span className="pill pill-ok">in Ordnung</span>
        )
      }
      summary={
        open || row.accepted
          ? sentence(row)
          : row.status === "uebernommen"
            ? "Der Stand aus dem DNS ist in die Zone übernommen. Der nächste Abgleich prüft ihn."
            : row.status === "inaktiv"
              ? "Der Eintrag ist nicht aktiv und steht wie erwartet nicht im DNS."
              : "Zone und DNS stimmen überein."
      }
      choices={choices}
      keep={
        open || row.accepted
          ? {
              accepted: Boolean(row.accepted),
              reason: row.accepted_reason ?? "",
              by: row.accepted_by ? (
                <PersonName oid={row.accepted_by_oid ?? null} name={row.accepted_by} />
              ) : (
                ""
              ),
              at: row.accepted_at ? formatDateTime(row.accepted_at) : "",
              canEdit,
              busy,
              hint: "Zum Beispiel: absichtlich anders, Umzug geplant.",
              effect:
                "Der Eintrag zählt nicht mehr als Abweichung und meldet sich nicht in der Glocke. Ändern sich Status oder Werte, ist er wieder offen.",
              onAccept: (reason) => onKeep(row, reason),
              onReopen: () => onReopen(row),
            }
          : undefined
      }
    >
      {canEdit && open && !row.can_adopt && (
        <p className="hint-box">
          <strong>Übernehmen geht hier nicht.</strong>{" "}
          {row.adopt_blocked ??
            "Ohne Antwort aus dem DNS gibt es keinen Stand, den die Werkbank übernehmen könnte."}
        </p>
      )}
      <Compare row={row} ttl={ttlValid(row, ttl) && ttl ? Number(ttl) : null} />
      {other.map((note) => (
        <p key={note} className="small">
          {note}
        </p>
      ))}
      {open && row.can_adopt && <FixInDns row={row} />}
    </ReviewDialog>
  );
}
