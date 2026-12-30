import { useId, useRef, useState } from "react";
import { InfoTip } from "../../components/InfoTip";
import type { Plug } from "./api";
import { formOf } from "./plugs";
import { PortDrawing, PortFormChoice } from "./PortForms";

/** Steckerform einer Zeile unter „Anschlüsse“: Zeichnung und Name, die Auswahl klappt darunter auf */
export function PlugField({
  kind,
  plug,
  info,
  onChange,
}: {
  kind: "strom" | "lwl";
  plug: Plug;
  /** Info-Symbol nur an der ersten Gruppe mit Steckerform */
  info: boolean;
  onChange: (plug: Plug) => void;
}) {
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const id = useId();
  const form = plug ? formOf({ kind, plug }) : undefined;
  const pick = (next: Plug) => {
    onChange(next);
    setOpen(false);
    // Die Auswahl verschwindet, der Fokus kehrt auf den Knopf zurück
    button.current?.focus();
  };
  return (
    <div className="field plug-field" data-open={open || undefined}>
      <span className="field-info-head">
        <span className="field-label" id={`${id}-label`}>
          Steckerform
        </span>
        {info && <InfoTip term="racks.steckerform" />}
      </span>
      <button
        ref={button}
        type="button"
        id={id}
        className="plug-button"
        aria-expanded={open}
        aria-labelledby={`${id}-label ${id}`}
        onClick={() => setOpen(!open)}
      >
        {form ? (
          <>
            <PortDrawing art={form.key} />
            <span>
              {form.name} <small>{form.short}</small>
            </span>
          </>
        ) : (
          "ohne Angabe"
        )}
      </button>
      {open && (
        <div className="plug-choice">
          <PortFormChoice kind={kind} value={form?.key} onPick={(next) => pick(next.plug)} />
          <button type="button" className="button button-ghost" onClick={() => pick("")}>
            Andere Form oder unbekannt
          </button>
        </div>
      )}
    </div>
  );
}
