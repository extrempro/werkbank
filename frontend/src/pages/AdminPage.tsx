import { useEffect, useRef, useState } from "react";
import { ApiError, fetchAdminSettings, stepUpLoginUrl, type AdminSettings } from "../api";
import { useLeaveGuard } from "../components/LeaveGuard";
import { Loading } from "../components/Loading";
import { SectionIndex } from "../components/SectionIndex";
import { useDirtyForms } from "../components/useDirtyForms";
import { AiSettings } from "./AiSettings";
import { BackupSettings } from "./BackupSettings";
import { BrandingSettings } from "./BrandingSettings";
import { CollectorCheckPanel } from "./CollectorCheck";
import { GeneralSettings } from "./GeneralSettings";
import { LenovoSettings } from "./LenovoSettings";
import { NinjaSettings } from "./NinjaSettings";
import { Permissions } from "./Permissions";

/** Seiten im Bereich Verwaltung (das Audit-Log hat eine eigene Seite). */
export type AdminSection =
  "allgemein" | "berechtigungen" | "mail-teams" | "verbindungen" | "datensicherung";

const SECTIONS: Record<AdminSection, { title: string; path: string }> = {
  allgemein: { title: "Allgemein", path: "/verwaltung" },
  berechtigungen: { title: "Berechtigungen", path: "/verwaltung/berechtigungen" },
  "mail-teams": { title: "Mail & Teams", path: "/verwaltung/mail-teams" },
  verbindungen: { title: "Verbindungen", path: "/verwaltung/verbindungen" },
  datensicherung: { title: "Datensicherung", path: "/verwaltung/datensicherung" },
};

export function AdminPage({ section = "allgemein" }: { section?: AdminSection }) {
  const [general, setGeneral] = useState<AdminSettings | null>(null);
  const [status, setStatus] = useState<"loading" | "ready" | "stepup" | "forbidden" | "error">(
    "loading",
  );

  useEffect(() => {
    let active = true;
    fetchAdminSettings()
      .then((result) => {
        if (active && result && typeof result === "object" && "smtp" in result) {
          setGeneral(result);
          setStatus("ready");
        } else if (active) {
          setStatus("error");
        }
      })
      .catch((error: unknown) => {
        if (active) {
          if (error instanceof ApiError && error.stepUpRequired) {
            setStatus("stepup");
          } else if (error instanceof ApiError && error.status === 403) {
            setStatus("forbidden");
          } else {
            setStatus("error");
          }
        }
      });
    return () => {
      active = false;
    };
  }, []);

  const ready = status === "ready" && general !== null;
  // Sammelseiten: Sprungliste mit Stand und Rückfrage bei ungespeicherten Änderungen
  const content = useRef<HTMLDivElement>(null);
  const unsaved = useDirtyForms(content);
  const leaveDialog = useLeaveGuard(
    unsaved.length > 0,
    `Nicht gespeichert: ${unsaved.join(", ")}. Diese Änderungen gehen verloren.`,
  );
  const collected = section !== "berechtigungen";

  return (
    <div className="page">
      <header className="page-head">
        <p className="module-label">Verwaltung</p>
        <h1>{SECTIONS[section].title}</h1>
      </header>

      {status === "loading" && <Loading page />}
      {status === "stepup" && (
        <div role="status">
          <p>
            Zur Sicherheit öffnet sich die Verwaltung nur kurz nach einer Anmeldung. Bitte melde
            dich erneut an.
          </p>
          <p>
            <a className="button button-primary" href={stepUpLoginUrl(SECTIONS[section].path)}>
              Erneut anmelden
            </a>
          </p>
        </div>
      )}
      {status === "forbidden" && <p>Keine Berechtigung. Die Verwaltung sehen nur Admins.</p>}
      {status === "error" && <p role="alert">Die Verwaltung konnte nicht geladen werden.</p>}

      {ready && collected && <SectionIndex container={content} unsaved={unsaved} />}
      <div ref={content}>
        {ready && section === "allgemein" && (
          <div className="admin-section">
            <BrandingSettings />
            <GeneralSettings
              settings={general}
              onChange={setGeneral}
              parts={["aufbewahrung", "ablauf"]}
            />
          </div>
        )}
        {ready && section === "mail-teams" && (
          <div className="admin-section">
            <GeneralSettings
              settings={general}
              onChange={setGeneral}
              parts={["smtp", "teams", "push"]}
            />
          </div>
        )}
        {ready && section === "verbindungen" && (
          <div className="admin-section">
            <CollectorCheckPanel />
            {general.ai && <AiSettings ai={general.ai} onChange={setGeneral} />}
            <GeneralSettings
              settings={general}
              onChange={setGeneral}
              parts={["netbox", "zabbix", "internet"]}
            />
            <NinjaSettings />
            <LenovoSettings />
          </div>
        )}

        {ready && section === "datensicherung" && (
          <div className="admin-section">
            <BackupSettings />
          </div>
        )}
      </div>

      {ready && section === "berechtigungen" && <Permissions />}
      {leaveDialog}
    </div>
  );
}
