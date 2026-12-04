import { useEffect, useState } from "react";
import { loginUrl } from "../api";
import { headerLogo, surfaceLogo, useBranding } from "../branding";
import { BrandMark } from "../components/Brand";
import { Icon, type IconName } from "../components/Icon";
import { useTheme } from "../theme";
import { LoginArt } from "./LoginArt";

interface LoginPageProps {
  /** Die Sitzung ist abgelaufen, während die Werkbank offen war. */
  expired?: boolean;
}

/** Leiste unten links: was die Werkbank bündelt, rein dekorativ. */
const AREA_ICONS: IconName[] = ["tickets", "geraet", "lizenzen", "monitoring", "budget", "m365"];

/** Nach dem Abmelden leitet der Server auf `/?abgemeldet=1` um. */
function isLoggedOutUrl(): boolean {
  return new URLSearchParams(window.location.search).get("abgemeldet") === "1";
}

/** Den Hinweis aus der Adresse nehmen, damit ein Neuladen ihn nicht wieder zeigt. */
function dropLoggedOutParam() {
  const params = new URLSearchParams(window.location.search);
  if (!params.has("abgemeldet")) {
    return;
  }
  params.delete("abgemeldet");
  const rest = params.toString();
  window.history.replaceState(
    null,
    "",
    `${window.location.pathname}${rest ? `?${rest}` : ""}${window.location.hash}`,
  );
}

export function LoginPage({ expired = false }: LoginPageProps) {
  const branding = useBranding();
  const theme = useTheme();
  // Beim ersten Anzeigen lesen; danach ist der Hinweis aus der Adresse entfernt.
  const [loggedOut] = useState(() => !expired && isLoggedOutUrl());
  useEffect(dropLoggedOutParam, []);

  let heading = "Anmelden";
  let button = "Mit Microsoft anmelden";
  if (expired) {
    heading = "Erneut anmelden";
  } else if (loggedOut) {
    heading = "Du bist abgemeldet";
    button = "Wieder anmelden";
  }

  return (
    <div className="login">
      {/* Rein dekorativ: Name und Bereiche stehen auch rechts bzw. in der App. */}
      <div className="login-aside" aria-hidden="true">
        <div className="login-aside-brand">
          <BrandMark logoUrl={headerLogo(branding)} />
          <span>{branding.app_name}</span>
        </div>
        <div className="login-art-wrap">
          <LoginArt />
        </div>
        <ul className="login-areas">
          {AREA_ICONS.map((name) => (
            <li key={name}>
              <Icon name={name} />
            </li>
          ))}
        </ul>
      </div>
      <main className="login-main">
        <div className="login-card">
          <div className="login-title">
            <span className="login-title-mark">
              <BrandMark logoUrl={surfaceLogo(branding, theme)} size="large" />
            </span>
            <div>
              <h1>{branding.app_name}</h1>
              <p className="login-sub">Arbeitswerkzeug der IT</p>
            </div>
          </div>
          <h2>{heading}</h2>
          {expired && (
            <p className="login-note login-note-warn" role="alert">
              <strong>Deine Sitzung ist abgelaufen.</strong> Melde dich erneut an, dann geht es auf
              derselben Seite weiter.
            </p>
          )}
          {loggedOut && (
            <p className="login-note login-note-ok" role="status">
              <strong>Deine Sitzung in der Werkbank ist beendet.</strong> Bei Microsoft bist du
              weiterhin angemeldet. An einem gemeinsam genutzten Gerät meldest du dich dort auch ab.
            </p>
          )}
          {!expired && !loggedOut && (
            <p className="login-text">Melde dich mit deinem Firmenkonto an.</p>
          )}
          <a
            className="login-button"
            href={expired ? loginUrl(window.location.pathname) : "/auth/login"}
          >
            <svg
              width="20"
              height="20"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2.2"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <path d="M14 4h4a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-4" />
              <path d="M10 16l4-4-4-4" />
              <path d="M14 12H4" />
            </svg>
            {button}
          </a>
          <p className="login-hint">
            Du wirst zur Anmeldung von Microsoft Entra ID weitergeleitet und danach automatisch
            zurückgebracht. Die Werkbank sieht dein Passwort nie.
          </p>
        </div>
        <p className="login-foot">Zugang nur für Mitarbeitende mit Freigabe.</p>
      </main>
    </div>
  );
}
