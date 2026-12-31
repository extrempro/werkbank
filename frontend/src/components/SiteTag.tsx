import { Icon } from "./Icon";
// Schlichte Fassung; die farbige Marke kommt mit den Farben der Standorte
export function SiteTag({
  site,
  none = "ohne Standort",
  small = false,
}: {
  site: { name: string } | null;
  none?: string;
  small?: boolean;
}) {
  return (
    <span className={`site-tag${small ? " is-small" : ""}`}>
      {site && <Icon name="ort-standort" small />}
      <span>{site?.name ?? none}</span>
    </span>
  );
}
