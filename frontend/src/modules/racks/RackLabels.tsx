import type { Medium } from "./api";
import { isLong, showNames, TAIL, useNamesShown } from "./rackNames";

export function NamesToggle() {
  const shown = useNamesShown();
  return (
    <button
      type="button"
      className="chip chip-filter"
      aria-pressed={shown}
      onClick={() => showNames(!shown)}
    >
      Namen
    </button>
  );
}

/** Name am Gerät; wird es eng, kürzt styles.css den vorderen Teil und das Ende bleibt */
export function RackName({ name }: { name: string }) {
  return isLong(name) ? (
    <span className="rack-device-name rack-name-long" title={name}>
      {/* In zwei Teilen vorgelesen stünde mitten im Namen eine Pause */}
      <span className="visually-hidden">{name}</span>
      <span aria-hidden="true">{name.slice(0, -TAIL)}</span>
      <span aria-hidden="true">{name.slice(-TAIL)}</span>
    </span>
  ) : (
    <span className="rack-device-name">{name}</span>
  );
}

const TEXTS: Record<Medium, { long: string; short: string }> = {
  kupfer: { long: "Kupfer", short: "CU" },
  lwl: { long: "LWL", short: "LWL" },
};

/** RJ45-Buchse oder Faserpaar: Die Form sagt es auch ohne Farbe */
function MediumIcon({ medium }: { medium: Medium }) {
  return (
    <svg viewBox="0 0 16 12" width="16" height="12" aria-hidden="true">
      {medium === "kupfer" ? (
        <path
          d="M2 1h12v8h-3v2H5V9H2zM5 1v3M7 1v3M9 1v3M11 1v3"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.5"
        />
      ) : (
        [4, 12].map((x) => (
          <g key={x}>
            <circle cx={x} cy="6" r="2.9" fill="none" stroke="currentColor" strokeWidth="1.6" />
            <circle cx={x} cy="6" r="1" fill="currentColor" />
          </g>
        ))
      )}
    </svg>
  );
}

/** Schilder am Patchfeld; im schmalen Rack mit langen Namen nur das Kürzel (styles.css) */
export function MediaTags({ media }: { media: readonly Medium[] }) {
  return (
    media.length > 0 && (
      <span className="rack-media">
        {media.map((medium) => (
          <span key={medium} className="rack-medium" data-art={medium}>
            <MediumIcon medium={medium} />
            <span className="rack-medium-long">{TEXTS[medium].long}</span>
            <span className="rack-medium-short" aria-hidden="true">
              {TEXTS[medium].short}
            </span>
          </span>
        ))}
      </span>
    )
  );
}
