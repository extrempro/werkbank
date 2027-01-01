import { PHONE_QUERY, useMediaQuery } from "../../components/FilterBar";
import { Icon } from "../../components/Icon";
import { PickField } from "../../components/PickFilter";
import { paletteClass } from "../../palette";
import { artOfRecord, ARTS, lookOfRecord, type RecordLook } from "./recordArt";
import type { MailKind } from "./recordText";

/** Typ eines DNS-Eintrags mit Symbol und Farbe (docs/design.md, „DNS-Typen“) */
export function RecordTypeTag({ record }: { record: RecordLook }) {
  const { mail, name, icon, color } = lookOfRecord(record);
  return (
    <span className="record-tag-row">
      <span className={`record-tag ${paletteClass(color)}`}>
        <Icon name={icon} small />
        {name}
      </span>
      {mail && <span className="small budget-muted">TXT</span>}
    </span>
  );
}

const SENTENCES: Record<MailKind, string> = {
  SPF: "Wer Mails senden darf",
  DMARC: "Umgang mit gefälschten Mails",
  DKIM: "Schlüssel für die Unterschrift",
};

/** Wert in der Liste: Vorrang bei MX abgesetzt, lange Texte auf einer Zeile (ganz im Blatt) */
export function RecordValue({ record }: { record: RecordLook }) {
  const { mail } = lookOfRecord(record);
  if (mail) {
    return (
      <>
        <span className="record-sentence">{SENTENCES[mail]}</span>
        <span className="record-short">{record.value}</span>
      </>
    );
  }
  const [rank, host] = record.value.trim().split(/\s+/);
  if (record.type === "MX" && host) {
    return (
      <span className="record-mx">
        <span className="record-rank">
          <span className="visually-hidden">Vorrang </span>
          {rank}
        </span>{" "}
        {host}
      </span>
    );
  }
  return record.type === "TXT" ? (
    <span className="record-short">{record.value}</span>
  ) : (
    record.value
  );
}

/** Filter nach Art und zugleich Legende; zeigt nur, was es in der Zone gibt */
export function ArtBar({
  records,
  value,
  onChange,
}: {
  records: readonly RecordLook[];
  /** leer: alle */
  value: string;
  onChange: (value: string) => void;
}) {
  const phone = useMediaQuery(PHONE_QUERY);
  const arts = ARTS.map((art) => ({
    ...art,
    count: records.filter((record) => artOfRecord(record) === art.key).length,
  })).filter((art) => art.count > 0 || art.key === value);
  if (arts.length < 2 && value === "") {
    return null;
  }
  if (phone) {
    return (
      <div className="site-bar">
        <PickField
          label="Art"
          all={`alle (${records.length})`}
          value={value}
          options={arts.map((art) => ({ value: art.key, label: `${art.label} (${art.count})` }))}
          onChange={onChange}
        />
      </div>
    );
  }
  return (
    <div className="site-bar" role="group" aria-label="Art">
      <span className="site-bar-label" aria-hidden="true">
        Art
      </span>
      <button
        type="button"
        className="site-pick"
        aria-pressed={value === ""}
        onClick={() => onChange("")}
      >
        Alle <span className="site-count">{records.length}</span>
      </button>
      {arts.map((art) => (
        <button
          key={art.key}
          type="button"
          title={art.types}
          className={`site-pick ${paletteClass(art.color)}`}
          aria-pressed={value === art.key}
          onClick={() => onChange(value === art.key ? "" : art.key)}
        >
          <Icon name={art.icon} />
          {art.label} <span className="site-count">{art.count}</span>
        </button>
      ))}
    </div>
  );
}
