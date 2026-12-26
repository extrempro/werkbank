import type { ReactNode } from "react";
import { Icon, type IconName } from "../../components/Icon";

/* Kleine Teile, die mehrere Live-Bausteine brauchen. */

export const day = new Intl.DateTimeFormat("de-DE", { dateStyle: "medium" });

/** Reines Datum (JJJJ-MM-TT) ohne Verschiebung durch die Zeitzone. */
export function localDate(iso: string): Date {
  return new Date(`${iso.slice(0, 10)}T00:00:00`);
}

export function LiveTable({
  heads,
  label,
  children,
}: {
  heads: string[];
  label: string;
  children: ReactNode;
}) {
  return (
    <table className="live-table" aria-label={label}>
      <thead>
        <tr>
          {heads.map((head) => (
            <th key={head} scope="col">
              {head}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>{children}</tbody>
    </table>
  );
}

export function LiveEmpty({ icon, text }: { icon: IconName; text: string }) {
  return (
    <p className="doku-frame-empty">
      <Icon name={icon} />
      <span>{text}</span>
    </p>
  );
}
