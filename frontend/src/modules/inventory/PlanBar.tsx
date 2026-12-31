import { DropButton } from "../../components/DropButton";
import { Segmented } from "../../components/Field";
import { Icon } from "../../components/Icon";
import { InfoTip } from "../../components/InfoTip";
import { ROOM_SHOW_OPTIONS, type RoomShow } from "./api";

/** Etwas auf dem Grundriss, das sich aus- und einblenden lässt */
export interface PlanSwitch {
  key: string;
  label: string;
  on: boolean;
  onChange: (on: boolean) => void;
}

/**
 * Bedienung über dem Grundriss, in einer Zeile mit den Knöpfen zum Vergrößern: welche Räume, und
 * unter „Anzeigen“, was darauf steht. Ist etwas ausgeblendet, sagt es der Knopf („1 aus“).
 */
export function PlanBar({
  show,
  onShow,
  switches,
}: {
  show: RoomShow;
  onShow: (show: RoomShow) => void;
  switches: readonly PlanSwitch[];
}) {
  const off = switches.filter((entry) => !entry.on).length;
  return (
    <>
      <span className="plan-bar-show">
        <Segmented<RoomShow>
          compact
          label="Räume zeigen"
          value={show}
          options={ROOM_SHOW_OPTIONS}
          onChange={onShow}
        />
        <InfoTip term="bestand.raeume_zeigen" />
      </span>
      {switches.length > 0 && (
        <DropButton
          name={off > 0 ? `Anzeigen, ${off} aus` : "Anzeigen"}
          label={
            <>
              Anzeigen
              {off > 0 && <span className="plan-bar-off">{off} aus</span>}
              <Icon name="pfeil-unten" small />
            </>
          }
        >
          {() => (
            <div className="plan-switches">
              {switches.map((entry) => (
                <label key={entry.key} className="check-label">
                  <input
                    type="checkbox"
                    checked={entry.on}
                    onChange={(event) => entry.onChange(event.target.checked)}
                  />
                  {entry.label}
                </label>
              ))}
            </div>
          )}
        </DropButton>
      )}
    </>
  );
}
