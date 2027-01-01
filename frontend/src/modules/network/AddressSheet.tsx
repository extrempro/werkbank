import { useEffect, useRef, type ComponentProps, type ReactNode } from "react";
import { CopyButton } from "../../components/CopyButton";
import { DetailSheet, type SheetPaging } from "../../components/DetailSheet";
import { HeadCard, HeadFacts } from "../../components/HeadCard";
import { Icon, type IconName } from "../../components/Icon";
import { AddressHistory } from "./AddressHistory";

/* Blatt einer Adresse, öffentlich oder in einem Netz: Kopf als Karte, was zu klären ist, der Weg,
   Notiz und Verlauf (docs/design.md, „Details im Blatt“). */

export interface SheetActions {
  onEdit: () => void;
  onRelease: () => void;
  onClose: () => void;
}

/** Hinweise des Servers; auch im Fenster „Adresse eintragen“ */
export function AddressHints({ hints }: { hints: readonly string[] }) {
  return hints.length === 0 ? null : (
    <div className="hint-box hint-warn">
      <p className="hint-title">Zu klären</p>
      {hints.map((hint) => (
        <p key={hint}>{hint}</p>
      ))}
    </div>
  );
}

export function AddressSheet({
  address,
  icon,
  title,
  sub,
  facts,
  entry,
  hints,
  canEdit,
  round,
  paging,
  onEdit,
  onRelease,
  onClose,
  children,
}: SheetActions & {
  address: string;
  icon: IconName;
  /** Wofür die Adresse da ist */
  title: string;
  sub: string;
  /** Zugehörigkeit, Standort und Zuständige im Band des Kopfs */
  facts: Omit<ComponentProps<typeof HeadFacts>, "changed" | "note">;
  /** null: nicht eingetragen */
  entry: {
    note: string;
    updated_at: string;
    updated_by: string;
    updated_by_oid: string | null;
  } | null;
  hints: readonly string[];
  canEdit: boolean;
  /** Steigt mit jedem Neuladen, dann lädt auch der Verlauf neu */
  round: number;
  paging: SheetPaging;
  children: ReactNode;
}) {
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => heading.current?.focus(), [address]);
  return (
    <DetailSheet
      label={`Adresse ${address}`}
      onClose={onClose}
      paging={paging}
      foot={
        entry &&
        canEdit && (
          <>
            <button type="button" className="button button-primary with-icon" onClick={onEdit}>
              <Icon name="bearbeiten" small />
              Bearbeiten
            </button>
            <div className="detail-sheet-foot-end">
              <button
                type="button"
                className="button button-secondary button-danger"
                onClick={onRelease}
              >
                Adresse freigeben
              </button>
            </div>
          </>
        )
      }
    >
      {/* key: Aufgeklapptes und Geladenes gehört zur Adresse, nicht zum Blatt */}
      <div className="detail-body ap-sheet addr-sheet" key={address}>
        <HeadCard
          icon={icon}
          title={
            <>
              <h2 ref={heading} tabIndex={-1} className="mono dns-wrap">
                {address}
              </h2>
              <CopyButton value={address} label="Adresse kopieren" />
            </>
          }
          sub={
            <>
              {title}
              {sub && <span className="budget-muted"> · {sub}</span>}
            </>
          }
        >
          <HeadFacts {...facts} changed={entry ?? undefined} />
        </HeadCard>
        <AddressHints hints={hints} />
        {children}
        {entry?.note && (
          <section aria-labelledby="adresse-notiz">
            <h3 id="adresse-notiz">Notiz</h3>
            <p className="ap-note dns-wrap">{entry.note}</p>
          </section>
        )}
        <AddressHistory key={round} address={address} />
      </div>
    </DetailSheet>
  );
}
