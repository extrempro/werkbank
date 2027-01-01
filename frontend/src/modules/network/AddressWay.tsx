import { useState, type ReactNode } from "react";
import { Icon, type IconName } from "../../components/Icon";
import { InfoTip } from "../../components/InfoTip";
import { Link } from "../../components/Link";
import { kindSign } from "../inventory/devices";
import { deviceIcon } from "../racks/kindIcons";
import type { Behind, BehindDevice } from "./behindApi";
import type { IpDns } from "./ipsApi";

/* Weg einer Adresse vom Namen bis zum Gerät (docs/design.md, „Details im Blatt“): Stationen mit
   Symbol und Linie. Was fehlt, ist gestrichelt und sagt, warum. */

export type OnLink = (behind: Behind, device: BehindDevice) => void;

/** So viele Namen sofort; einer mehr lohnt keinen Knopf */
const NAMES_MAX = 4;

export const signOf = (device: BehindDevice): IconName =>
  device.source === "rack" ? deviceIcon(device.kind) : kindSign(device.kind);

const joined = (...parts: (string | false | undefined)[]) => parts.filter(Boolean).join(" · ");

export function WayStop({
  icon,
  label,
  info,
  open = false,
  here = false,
  children,
}: {
  icon: IconName;
  label: string;
  info?: ReactNode;
  /** Nichts eingetragen oder gefunden */
  open?: boolean;
  /** Die Adresse, um die es im Blatt geht */
  here?: boolean;
  children: ReactNode;
}) {
  return (
    <li data-leer={open ? "" : undefined} data-hier={here ? "" : undefined}>
      <span className="kind-tile">
        <Icon name={icon} />
      </span>
      <div>
        <div className="addr-way-label">
          {label}
          {info}
        </div>
        {children}
      </div>
    </li>
  );
}

export function NamesStop({ dns }: { dns: IpDns }) {
  const [all, setAll] = useState(false);
  const rows = [
    ...dns.names.map((name) => ({ name, via: false })),
    ...dns.via_cname.map((name) => ({ name, via: true })),
  ];
  const limit = all || rows.length === NAMES_MAX + 1 ? rows.length : NAMES_MAX;
  return (
    <WayStop icon="link" label="Namen im DNS" open={rows.length === 0}>
      {rows.length === 0 ? (
        <span className="budget-muted">Kein Name zeigt hierher</span>
      ) : (
        <ul className="addr-way-names">
          {rows.slice(0, limit).map(({ name, via }) => (
            <li key={`${name}${via}`}>
              <span className="mono dns-wrap">{name}</span>
              {via && <span className="small budget-muted">über CNAME</span>}
            </li>
          ))}
        </ul>
      )}
      {rows.length > limit && (
        <button
          type="button"
          className="button button-ghost button-dense"
          onClick={() => setAll(true)}
        >
          Weitere {rows.length - limit} zeigen
        </button>
      )}
    </WayStop>
  );
}

function Reverse({ dns }: { dns: IpDns }) {
  if (dns.ptr.length > 0) {
    return (
      <>
        <span className="mono dns-wrap">{dns.ptr.join(", ")}</span>
        {dns.ptr.some((name) => dns.names.includes(name)) && (
          <span className="pill pill-ok">passt</span>
        )}
      </>
    );
  }
  if (!dns.reverse_zone) {
    return <span className="budget-muted">Zone nicht in der Werkbank</span>;
  }
  return dns.names.length > 0 ? (
    <span className="pill pill-todo">fehlt</span>
  ) : (
    <span className="budget-muted">kein Eintrag</span>
  );
}

/** Die Adresse selbst, mit ihrem Reverse-Eintrag */
export function HereStop({
  address,
  dns,
  children,
}: {
  address: string;
  dns: IpDns;
  children?: ReactNode;
}) {
  return (
    <WayStop icon="netzwerk" label="Diese Adresse" here>
      <strong className="mono dns-wrap">{address}</strong>
      <div className="addr-way-line">
        <span className="budget-muted">
          Reverse (PTR) <InfoTip term="netz.ptr" />
        </span>
        <Reverse dns={dns} />
      </div>
      {children}
    </WayStop>
  );
}

export function DeviceText({ device, lead = "" }: { device: BehindDevice; lead?: string }) {
  const port = device.port && `Anschluss ${device.port}`;
  const management = device.management && "Verwaltungsadresse";
  return (
    <>
      <div className="small budget-muted">
        {joined(lead, device.kind_text, device.model, device.place)}
      </div>
      {(port || management) && <div className="small budget-muted">{joined(port, management)}</div>}
    </>
  );
}

/** Ende des Wegs: das Gerät, ein Vorschlag mit „Verknüpfen“ oder warum keins dasteht */
export function DeviceStop({
  label,
  behind,
  target,
  onLink,
  children,
}: {
  label: string;
  behind: Behind;
  /** Eingetragenes Ziel einer öffentlichen Adresse */
  target?: string;
  onLink: OnLink;
  children?: ReactNode;
}) {
  const { device, hint, state } = behind;
  const net = behind.way[0];
  const place = target && (
    <div className="addr-way-line">
      <span className="mono dns-wrap">{target}</span>
      {net?.link && (
        <Link to={net.link} className="small">
          {net.label || "im Netz ansehen"}
        </Link>
      )}
    </div>
  );
  if (device) {
    return (
      <WayStop icon={signOf(device)} label={label}>
        <strong>
          <Link to={device.link}>{device.name}</Link>
        </strong>
        {place}
        <DeviceText device={device} />
        {children}
      </WayStop>
    );
  }
  if (hint) {
    return (
      <WayStop icon={signOf(hint)} label={label} open>
        <strong>{hint.name}?</strong>
        {place}
        <DeviceText device={hint} lead="Heißt genauso, ist aber nicht verknüpft" />
        {behind.can_link && (
          <button
            type="button"
            className="button button-secondary button-dense"
            aria-label={`${hint.name} mit ${behind.address} verknüpfen`}
            onClick={() => onLink(behind, hint)}
          >
            Verknüpfen
          </button>
        )}
        {children}
      </WayStop>
    );
  }
  const hidden = state === "verdeckt";
  const missing = {
    frei: "Adresse nicht eingetragen",
    fremd: "liegt in keinem unserer Netze",
    // Nur am internen Ziel: sonst ist es der Name, der schon im Kopf des Blatts steht
    ohne: joined(
      "kein Gerät verknüpft",
      net && behind.entry && `eingetragen als „${behind.entry}“`,
    ),
  };
  return (
    <WayStop icon="geraet" label={label} open={!target && !hidden}>
      {place}
      {hidden ? (
        !children && (
          <span className="small budget-muted">Gerät verknüpft, sichtbar mit Leserecht</span>
        )
      ) : (
        <span className="small budget-muted">
          {state === "frei" || state === "fremd" ? missing[state] : missing.ohne}
        </span>
      )}
      {children}
    </WayStop>
  );
}
