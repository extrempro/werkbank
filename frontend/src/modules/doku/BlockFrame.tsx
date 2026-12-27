import type { ReactNode } from "react";
import { useConfirm } from "../../components/ConfirmDialog";
import { Icon, type IconName } from "../../components/Icon";
import { IconButton } from "../../components/IconButton";

/**
 * Gemeinsamer Rahmen der Bausteine in der Dokumentation (design.md, „Bausteine in der Doku“):
 * Kopf mit Symbol, Titel und Auswahl, beim Bearbeiten rechts die Knöpfe des Bausteins; darunter
 * der Inhalt und, wo sinnvoll, ein Fuß.
 */
export function BlockFrame({
  icon,
  title,
  detail,
  label,
  tools,
  foot,
  children,
}: {
  icon: IconName;
  title: string;
  /** Was der Baustein zeigt, z. B. „Beispielbereich · offen“ */
  detail?: string;
  /** Name für Screenreader; ohne Angabe ohne eigene Region (der Inhalt bringt sie mit) */
  label?: string;
  tools?: ReactNode;
  foot?: ReactNode;
  children: ReactNode;
}) {
  const Box = label ? "section" : "div";
  return (
    <Box className="doku-frame" aria-label={label} contentEditable={false}>
      <div className="doku-frame-head">
        <span className="doku-frame-symbol">
          <Icon name={icon} />
        </span>
        <div className="doku-frame-title">
          <strong>{title}</strong>
          {detail && <span>{detail}</span>}
        </div>
        {tools}
      </div>
      {children}
      {foot && <div className="doku-frame-foot">{foot}</div>}
    </Box>
  );
}

/** Baustein entfernen, mit Bestätigung; der Dialog gehört neben den Knopf. */
export function useRemoveBlock(name: string, onRemove: () => void): [() => void, ReactNode] {
  const [ask, dialog] = useConfirm();
  const remove = () =>
    ask(
      {
        title: `„${name}“ entfernen?`,
        text: "Der Baustein verschwindet aus der Seite. Mit „Rückgängig“ holst du ihn zurück.",
        action: "Entfernen",
      },
      onRemove,
    );
  return [remove, dialog];
}

/** Knöpfe im Kopf beim Bearbeiten: einstellen und entfernen (mit Bestätigung). */
export function BlockTools({
  name,
  onSettings,
  onRemove,
}: {
  name: string;
  onSettings?: () => void;
  onRemove: () => void;
}) {
  const [remove, dialog] = useRemoveBlock(name, onRemove);
  return (
    <div className="doku-frame-tools">
      {onSettings && (
        <IconButton
          icon="einstellungen"
          label={`${name} einstellen`}
          variant="ghost"
          small
          onClick={onSettings}
        />
      )}
      <IconButton
        icon="loeschen"
        label={`${name} entfernen`}
        variant="ghost"
        small
        onClick={remove}
      />
      {dialog}
    </div>
  );
}
