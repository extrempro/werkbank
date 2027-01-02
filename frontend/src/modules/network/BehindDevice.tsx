import type { ReactNode } from "react";
import { Icon } from "../../components/Icon";
import { Link } from "../../components/Link";
import { kindSign } from "../inventory/devices";
import { deviceIcon } from "../racks/kindIcons";
import { deviceTitle, groupText, type Behind, type BehindDevice } from "./behindApi";

/* Gerät hinter einer Adresse oder einem DNS-Eintrag, überall gleich (docs/design.md, „Geräte
   hinter Adressen“): Symbol der Art, Name, darunter Art und Ort. */

type OnLink = (behind: Behind, device: BehindDevice) => void;

const EMPTY: Record<"verdeckt" | "ohne" | "frei" | "fremd", string> = {
  verdeckt: "verknüpft, nicht sichtbar",
  ohne: "kein Gerät",
  frei: "Adresse nicht eingetragen",
  fremd: "nicht bei uns",
};

const joined = (...parts: (string | false)[]) => parts.filter(Boolean).join(" · ");

/** Art und Ort. Bei einer gemeinsamen Adresse zählt kein einzelner Ort. */
const whereOf = (device: BehindDevice) =>
  joined(
    groupText(device),
    !device.group && device.kind_text,
    !device.group?.shared && device.place,
  );

function Tile({ device }: { device: BehindDevice }) {
  return (
    <span className="kind-tile">
      <Icon name={device.source === "rack" ? deviceIcon(device.kind) : kindSign(device.kind)} />
    </span>
  );
}

/** Nur das Gerät, ohne Link, z. B. in einem Fenster mit Eingaben */
export function DeviceTag({ device }: { device: BehindDevice }) {
  return (
    <span className="device-mark">
      <Tile device={device} />
      <span className="device-mark-text">
        <strong>{deviceTitle(device)}</strong>
        <span className="cell-sub">{whereOf(device)}</span>
      </span>
    </span>
  );
}

function LinkButton({
  behind,
  device,
  onLink,
}: {
  behind: Behind;
  device: BehindDevice;
  onLink?: OnLink;
}) {
  return onLink && behind.can_link ? (
    <button
      type="button"
      className="button button-secondary button-dense"
      aria-label={`${device.name} mit ${behind.address} verknüpfen`}
      onClick={() => onLink(behind, device)}
    >
      Verknüpfen
    </button>
  ) : null;
}

/** In Tabellen */
export function DeviceMark({
  behind,
  sub,
  onLink,
}: {
  behind: Behind | null;
  /** Statt Art und Ort unter dem Namen */
  sub?: ReactNode;
  onLink?: OnLink;
}) {
  if (!behind) {
    return <span className="budget-muted">–</span>;
  }
  const { device, hint } = behind;
  if (device) {
    return (
      <span className="device-mark">
        <Tile device={device} />
        <span className="device-mark-text">
          <Link to={device.link} className="link-title">
            {deviceTitle(device)}
          </Link>
          <span className="cell-sub">{sub ?? whereOf(device)}</span>
          {behind.more > 0 && (
            <span className="cell-sub">
              und {behind.more} {behind.more === 1 ? "weiteres Gerät" : "weitere Geräte"}
            </span>
          )}
        </span>
      </span>
    );
  }
  if (hint) {
    return (
      <span className="device-mark" data-vorschlag="">
        <Tile device={hint} />
        <span className="device-mark-text">
          {hint.name}?<span className="cell-sub">gleicher Name, nicht verknüpft</span>
        </span>
        <LinkButton behind={behind} device={hint} onLink={onLink} />
      </span>
    );
  }
  return (
    <span className="budget-muted">
      {behind.state === "geraet" ? "–" : EMPTY[behind.state]}
      {sub && <span className="cell-sub">{sub}</span>}
    </span>
  );
}

function NoDevice({ behind }: { behind: Behind }) {
  const { title, text } = {
    geraet: { title: "", text: "" },
    verdeckt: {
      title: "Ein Gerät ist verknüpft",
      text: "Welches, siehst du mit Leserecht für „Racks & Kabel“ oder den IT-Bestand.",
    },
    ohne: {
      title: "Kein Gerät verknüpft",
      text: behind.entry && `Die Adresse ist als „${behind.entry}“ eingetragen.`,
    },
    frei: { title: "Adresse nicht eingetragen", text: "" },
    fremd: { title: "Nicht bei uns", text: "Die Adresse liegt in keinem unserer Netze." },
  }[behind.state];
  return (
    <div>
      <strong>{title}</strong>
      {text && <div className="small budget-muted">{text}</div>}
    </div>
  );
}

/** Im Blatt: das Gerät und der Weg dorthin, ab `start` */
export function DeviceCard({
  behind,
  start,
  onLink,
}: {
  behind: Behind;
  start?: string;
  onLink?: OnLink;
}) {
  const { device, hint } = behind;
  const shown = device ?? hint;
  const way = [...(start ? [{ label: "", text: start, link: null }] : []), ...behind.way];
  return (
    <div className="device-card" data-vorschlag={!device && hint ? "" : undefined}>
      {way.length > 1 && (
        <ol className="device-way" aria-label="Weg zum Gerät">
          {way.map((step) => (
            <li key={step.text}>
              <span className="mono dns-wrap">
                {step.link ? <Link to={step.link}>{step.text}</Link> : step.text}
              </span>
              {step.label && <span className="small budget-muted">{step.label}</span>}
            </li>
          ))}
        </ol>
      )}
      {shown ? (
        <div className="device-mark">
          <Tile device={shown} />
          <div className="device-mark-text">
            {device ? (
              <Link to={device.link} className="link-title">
                {deviceTitle(device)}
              </Link>
            ) : (
              <strong>{shown.name}?</strong>
            )}
            {shown.group && <div className="small">{groupText(shown)}</div>}
            <div className="small">{joined(shown.kind_text, shown.model)}</div>
            {shown.place && <div className="small">{shown.place}</div>}
            {(shown.port || shown.management) && (
              <div className="small budget-muted">
                {joined(
                  shown.port && `Anschluss ${shown.port}`,
                  shown.management && "Verwaltungsadresse",
                )}
              </div>
            )}
          </div>
        </div>
      ) : (
        <NoDevice behind={behind} />
      )}
      {behind.more > 0 && (
        <p className="small">
          Der Name zeigt auf mehrere Adressen. Dahinter{" "}
          {behind.more === 1 ? "steht noch ein Gerät" : `stehen noch ${behind.more} Geräte`}.
        </p>
      )}
      {!device && hint && (
        <div className="device-ask">
          <p className="small">Das Gerät heißt genauso, ist aber nicht verknüpft.</p>
          <LinkButton behind={behind} device={hint} onLink={onLink} />
        </div>
      )}
    </div>
  );
}
