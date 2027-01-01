import { useEffect, useRef, type ComponentProps, type ReactNode } from "react";
import { CopyButton } from "./CopyButton";
import { DetailSheet, type SheetPaging } from "./DetailSheet";
import { HeadCard, HeadFacts, HeadFigure, HeadFigures } from "./HeadCard";

/** Blättern über die Zeilen in der Reihenfolge, in der sie in der Liste stehen */
export function sheetPaging<T>(
  rows: readonly T[],
  isCurrent: (row: T) => boolean,
  open: (row: T) => void,
): SheetPaging {
  const at = rows.findIndex(isCurrent);
  const step = (row: T | undefined) => (at >= 0 && row !== undefined ? () => open(row) : null);
  return {
    position: at + 1,
    total: rows.length,
    onPrev: step(rows[at - 1]),
    onNext: step(rows[at + 1]),
  };
}

type CardProps = Pick<ComponentProps<typeof HeadCard>, "icon" | "sign" | "sub" | "more">;

export interface EntryCardProps extends CardProps {
  title: string;
  /** Der Name ist eine Adresse, ein Pfad oder Ähnliches: mit Kopieren */
  copy?: string;
  /** Kennzahlen; leere entfallen */
  figures?: readonly ({ label: string; value: ReactNode } | null | false)[];
  /** Angaben im grauen Band */
  facts?: ComponentProps<typeof HeadFacts>;
}

/** Kopf als Karte in einem Blatt. Beim Öffnen und Blättern steht der Fokus auf dem Namen, damit
 * Vorleseprogramme den Wechsel melden; dafür braucht die Karte je Eintrag einen eigenen `key`. */
export function EntryCard({ title, copy, figures = [], facts, ...card }: EntryCardProps) {
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => heading.current?.focus(), []);
  const shown = figures.filter((figure) => figure !== null && figure !== false);
  return (
    <HeadCard
      {...card}
      title={
        <>
          <h2 ref={heading} tabIndex={-1} className="dns-wrap">
            {title}
          </h2>
          {copy && <CopyButton value={copy} label="Kopieren" />}
        </>
      }
    >
      {shown.length > 0 && (
        <HeadFigures>
          {shown.map((figure) => (
            <HeadFigure key={figure.label} label={figure.label}>
              {figure.value}
            </HeadFigure>
          ))}
        </HeadFigures>
      )}
      {facts && <HeadFacts {...facts} />}
    </HeadCard>
  );
}

/**
 * Blatt zu einem Eintrag einer Liste (docs/design.md, „Details im Blatt“): Kopf als Karte, was zu
 * klären ist, dann die Abschnitte; oben Blättern, unten die Aktionen.
 */
export function EntrySheet({
  id,
  label,
  onClose,
  paging,
  tools,
  foot,
  hints = [],
  children,
  ...card
}: EntryCardProps & {
  /** Gehört zum Eintrag: Aufgeklapptes und Geladenes wechselt beim Blättern mit */
  id: string | number;
  label: string;
  onClose: () => void;
  paging: SheetPaging;
  tools?: ReactNode;
  foot?: ReactNode;
  /** Was zu klären ist, je Eintrag ein Satz */
  hints?: readonly { key: string; text: ReactNode }[];
  children?: ReactNode;
}) {
  return (
    <DetailSheet label={label} onClose={onClose} paging={paging} tools={tools} foot={foot}>
      <div className="detail-body ap-sheet entry-sheet" key={id}>
        <EntryCard {...card} />
        {hints.length > 0 && (
          <div className="hint-box hint-warn">
            <p className="hint-title">Zu klären</p>
            {hints.map((hint) => (
              <p key={hint.key}>{hint.text}</p>
            ))}
          </div>
        )}
        {children}
      </div>
    </DetailSheet>
  );
}
