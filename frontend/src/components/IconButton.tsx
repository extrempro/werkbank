import type { ButtonHTMLAttributes } from "react";
import { Icon, type IconName } from "./Icon";

/** „plain“: ohne eigenes Aussehen, für Knöpfe mit eigener Gestaltung (z. B. das Feld der Suche). */
export type IconButtonVariant = "secondary" | "ghost" | "danger" | "primary" | "plain";

const VARIANT_CLASSES: Record<IconButtonVariant, string> = {
  secondary: "button button-secondary icon-button",
  ghost: "icon-button icon-button-ghost",
  danger: "button button-danger icon-button",
  primary: "button button-primary icon-button",
  plain: "icon-button",
};

/**
 * Knopf nur mit Symbol (design.md, „Symbole auf Knöpfen“). Die Beschriftung ist Pflicht: Sie wird
 * zum `aria-label` und zum Tooltip (`title`, abweichend z. B. mit Taste: „Detail schließen (Esc)“).
 * Das Symbol selbst ist schmückend. Mindestens 44 px mit dem Finger, `small` (32 px) nur in dichten
 * Zeilen am PC.
 *
 *   <IconButton icon="schliessen" label="Detail schließen" title="Detail schließen (Esc)" onClick={…} />
 */
export function IconButton({
  icon,
  label,
  variant = "secondary",
  small = false,
  className,
  title,
  type = "button",
  ...button
}: Omit<ButtonHTMLAttributes<HTMLButtonElement>, "children" | "aria-label"> & {
  icon: IconName;
  label: string;
  variant?: IconButtonVariant;
  small?: boolean;
}) {
  const classes = [VARIANT_CLASSES[variant], small ? "icon-button-small" : "", className ?? ""]
    .filter(Boolean)
    .join(" ");
  return (
    <button {...button} type={type} className={classes} aria-label={label} title={title ?? label}>
      <Icon name={icon} />
    </button>
  );
}
