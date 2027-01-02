import { useEffect, useState, type FormEvent } from "react";
import { errorText } from "../../api";
import { FileDrop } from "../../components/FileDrop";
import { MenuButton } from "../../components/MenuButton";
import { Field } from "../../components/Field";
import { InfoTip } from "../../components/InfoTip";
import { Link } from "../../components/Link";
import { SOFTWARE_PATH } from "../../navigation";
import { navigate } from "../../router";
import { EVIDENCE_ACCEPT, FILE_MAX_MB, formatDay } from "../projects/api";
import {
  clearDay,
  deleteSoftware,
  fetchCredentials,
  fetchRetireCheck,
  fetchSoftwareList,
  reactivateSoftware,
  retireSoftware,
  softwarePath,
  uploadSoftwareEvidence,
  type Credential,
  type RetireCheck,
  type Software,
  type SoftwareSummary,
} from "./api";
import { Dialog } from "./parts";

type SetMessage = (message: { kind: "status" | "alert"; text: string }) => void;

function today(): string {
  return new Date().toISOString().slice(0, 10);
}

function RetireDialog({
  software,
  check,
  onClose,
  onDone,
}: {
  software: Software;
  check: RetireCheck;
  onClose: () => void;
  onDone: (next: Software, text: string) => void;
}) {
  const [choices, setChoices] = useState<SoftwareSummary[]>([]);
  const [successor, setSuccessor] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [fileError, setFileError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let active = true;
    fetchSoftwareList().then(
      (rows) =>
        active &&
        setChoices(rows.filter((row) => row.id !== software.id && row.status !== "ausser_betrieb")),
      () => undefined,
    );
    return () => {
      active = false;
    };
  }, [software.id]);

  const onSubmit = async (event: FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const next = await retireSoftware(software.id, {
        replaced_by_id: successor ? Number(successor) : null,
        retired_on: today(),
      });
      let text = `${software.name} ist außer Betrieb.`;
      if (file) {
        try {
          await uploadSoftwareEvidence(software.id, file, {
            kind: "kuendigung",
            title: file.name.replace(/\.[^.]+$/, "").slice(0, 160) || "Nachweis",
            happened_on: today(),
            partner_id: null,
            note: "",
          });
          text += " Der Nachweis liegt unter „Nachweise“.";
        } catch (problem) {
          text += ` Der Nachweis ließ sich nicht hochladen: ${errorText(problem, "unbekannter Fehler")}`;
        }
      }
      onDone(
        { ...next, counts: { ...next.counts, evidence: next.counts.evidence + (file ? 1 : 0) } },
        text,
      );
    } catch (problem) {
      setError(errorText(problem, "Die Software ließ sich nicht außer Betrieb nehmen."));
      setBusy(false);
    }
  };

  return (
    <Dialog id="sw-ausser-titel" title={`${software.name} außer Betrieb nehmen?`} onClose={onClose}>
      <form className="feedback-body settings-form" onSubmit={(e) => void onSubmit(e)} noValidate>
        <p>
          Die Software verschwindet aus der Liste, wird in Tickets nicht mehr vorgeschlagen und ist
          bei Tickets und Doku nicht mehr wählbar. Bestehende Verknüpfungen bleiben.
        </p>
        {check.open_points.length > 0 && (
          <div className="hint-box">
            <p>
              <strong>Noch offen</strong>
            </p>
            <ul>
              {check.open_points.map((point) => (
                <li key={point}>{point}</li>
              ))}
            </ul>
            <p className="small">Die Werkbank kündigt nichts und ändert nichts in Entra.</p>
          </div>
        )}
        <Field
          label="Abgelöst durch (freiwillig)"
          hint="Bei Tickets und Doku zur alten Software steht dann ein Hinweis auf die neue."
        >
          {(control) => (
            <select {...control} value={successor} onChange={(e) => setSuccessor(e.target.value)}>
              <option value="">keine Nachfolge</option>
              {choices.map((choice) => (
                <option key={choice.id} value={choice.id}>
                  {choice.name}
                </option>
              ))}
            </select>
          )}
        </Field>
        <div>
          <p className="small">
            <strong>Nachweis anhängen (freiwillig)</strong>
          </p>
          <FileDrop
            label={`z. B. die Kündigungsbestätigung: PDF, Mail (.eml, .msg), PNG oder JPG, bis ${FILE_MAX_MB} MB`}
            accept={EVIDENCE_ACCEPT}
            file={file}
            error={fileError}
            disabled={busy}
            onFile={(chosen) => {
              if (chosen.size > FILE_MAX_MB * 1024 * 1024) {
                setFile(null);
                setFileError(`Die Datei ist größer als ${FILE_MAX_MB} MB.`);
                return;
              }
              setFileError(null);
              setFile(chosen);
            }}
            onClear={() => setFile(null)}
          />
        </div>
        <p className="small">
          Die Nutzerlisten bleiben 12 Monate erhalten und werden am {formatDay(clearDay(today()))}{" "}
          geleert; danach bleibt nur die Zahl.
        </p>
        {error && (
          <p role="alert" className="hint-box hint-bad">
            {error}
          </p>
        )}
        <div className="confirm-actions">
          <button type="button" className="button button-secondary" onClick={onClose}>
            Abbrechen
          </button>
          <button type="submit" className="button button-primary" disabled={busy}>
            Außer Betrieb nehmen
          </button>
        </div>
      </form>
    </Dialog>
  );
}

function DeleteDialog({
  software,
  check,
  onClose,
  onRetire,
  setMessage,
}: {
  software: Software;
  check: RetireCheck;
  onClose: () => void;
  onRetire: () => void;
  setMessage: SetMessage;
}) {
  const [busy, setBusy] = useState(false);
  const blocked = check.delete_blockers.length > 0;
  return (
    <Dialog
      id="sw-loeschen-titel"
      title={blocked ? "Löschen nicht möglich" : `${software.name} löschen?`}
      onClose={onClose}
    >
      <div className="feedback-body settings-form">
        {blocked ? (
          <>
            <p>
              {software.name} ist noch verknüpft. Löschen geht nur bei Software, die mit nichts
              verknüpft ist, zum Beispiel nach einem Fehleintrag.
            </p>
            <ul>
              {check.delete_blockers.map((blocker) => (
                <li key={blocker}>{blocker}</li>
              ))}
            </ul>
            <p className="small">
              Wird die Software nicht mehr genutzt, nimm sie außer Betrieb. Dann bleiben Tickets und
              Doku nachvollziehbar.
            </p>
          </>
        ) : (
          <p>
            Die Software wird mit Kontingenten, Nutzerlisten, Gruppen und Nachweisen endgültig
            gelöscht.
          </p>
        )}
        <div className="confirm-actions">
          <button type="button" className="button button-secondary" onClick={onClose}>
            {blocked ? "Schließen" : "Abbrechen"}
          </button>
          {blocked && software.status !== "ausser_betrieb" && (
            <button type="button" className="button button-primary" onClick={onRetire}>
              Außer Betrieb nehmen
            </button>
          )}
          {!blocked && (
            <button
              type="button"
              className="button button-danger"
              disabled={busy}
              onClick={() => {
                setBusy(true);
                deleteSoftware(software.id).then(
                  () => navigate(SOFTWARE_PATH),
                  (problem: unknown) => {
                    setBusy(false);
                    setMessage({
                      kind: "alert",
                      text: errorText(problem, "Die Software ließ sich nicht löschen."),
                    });
                    onClose();
                  },
                );
              }}
            >
              Endgültig löschen
            </button>
          )}
        </div>
      </div>
    </Dialog>
  );
}

/** Knöpfe „Außer Betrieb nehmen“ / „Wieder in Betrieb nehmen“ und „Löschen“ (nur Verwalten). */
export function LifecycleActions({
  software,
  onChange,
  setMessage,
}: {
  software: Software;
  onChange: (next: Software) => void;
  setMessage: SetMessage;
}) {
  const [open, setOpen] = useState<"retire" | "delete" | null>(null);
  const [check, setCheck] = useState<RetireCheck | null>(null);
  if (!software.can_manage) {
    return null;
  }
  const start = (what: "retire" | "delete") => {
    fetchRetireCheck(software.id).then(
      (result) => {
        setCheck(result);
        setOpen(what);
      },
      (problem: unknown) =>
        setMessage({ kind: "alert", text: errorText(problem, "Das ließ sich nicht prüfen.") }),
    );
  };
  const retired = software.status === "ausser_betrieb";
  return (
    <div className="actions">
      {!retired && (
        <button type="button" className="button button-secondary" onClick={() => start("retire")}>
          Außer Betrieb nehmen
        </button>
      )}
      <MenuButton
        actions={[{ label: "Software löschen", icon: "loeschen", run: () => start("delete") }]}
      />
      {open === "retire" && check && (
        <RetireDialog
          software={software}
          check={check}
          onClose={() => setOpen(null)}
          onDone={(next, text) => {
            setOpen(null);
            onChange(next);
            setMessage({ kind: "status", text });
          }}
        />
      )}
      {open === "delete" && check && (
        <DeleteDialog
          software={software}
          check={check}
          onClose={() => setOpen(null)}
          onRetire={() => setOpen("retire")}
          setMessage={setMessage}
        />
      )}
    </div>
  );
}

/** Hinweis bei Software außer Betrieb: seit wann, Nachfolge, Leeren der Listen. */
export function RetiredBanner({
  software,
  onChange,
  setMessage,
}: {
  software: Software;
  onChange: (next: Software) => void;
  setMessage: SetMessage;
}) {
  if (software.status !== "ausser_betrieb" || !software.retired_on) {
    return null;
  }
  return (
    <div className="hint-box software-retired" role="note">
      <p>
        <strong>Außer Betrieb seit {formatDay(software.retired_on)}</strong>
        {software.retired_by_name && ` · von ${software.retired_by_name}`}
      </p>
      <p>
        {software.replaced_by ? (
          <>
            Abgelöst durch{" "}
            <Link to={softwarePath(software.replaced_by.id)}>{software.replaced_by.name}</Link>
            .{" "}
          </>
        ) : null}
        Die Software wird nicht mehr vorgeschlagen, der Abgleich mit Entra ist angehalten.{" "}
        {software.users_cleared_at
          ? `Die Nutzerlisten sind geleert (zuletzt ${software.users_cleared_count ?? 0} Personen).`
          : `Die Nutzerlisten werden am ${formatDay(clearDay(software.retired_on))} geleert; danach bleibt nur die Zahl.`}
        <InfoTip term="software.ausser-betrieb" />
      </p>
      {software.can_manage && !software.users_cleared_at && (
        <button
          type="button"
          className="button button-secondary"
          onClick={() =>
            reactivateSoftware(software.id).then(
              (next) => {
                onChange(next);
                setMessage({ kind: "status", text: `${software.name} ist wieder in Betrieb.` });
              },
              (problem: unknown) =>
                setMessage({ kind: "alert", text: errorText(problem, "Das ging nicht.") }),
            )
          }
        >
          Wieder in Betrieb nehmen
        </button>
      )}
    </div>
  );
}

const LEVEL_PILLS: Record<string, string> = {
  abgelaufen: "pill pill-bad",
  dringend: "pill pill-bad",
  warnung: "pill pill-todo",
  hinweis: "pill pill-todo",
  ok: "pill pill-ok",
};

function credentialText(item: Credential): string {
  if (item.days_left === null) {
    return "ohne Ablaufdatum";
  }
  if (item.days_left < 0) {
    return "abgelaufen";
  }
  return item.days_left === 0 ? "läuft heute ab" : `in ${item.days_left} Tagen`;
}

/** Unternehmens-App in Entra: Zertifikate und Secrets aus der Tenant-Überwachung (App-ID). */
export interface CredentialList {
  app_id: string;
  can_open: boolean;
  items: Credential[];
}

/** Zertifikate und Secrets der Unternehmens-App; null, solange sie nicht geladen sind. */
export function useCredentials(software: Software): CredentialList | null {
  const [data, setData] = useState<CredentialList | null>(null);
  useEffect(() => {
    let active = true;
    fetchCredentials(software.id).then(
      (result) => active && setData(result),
      () => active && setData(null),
    );
    return () => {
      active = false;
    };
  }, [software.id, software.entra_app_id]);
  return data;
}

export function CredentialsPanel({ data }: { data: CredentialList }) {
  return (
    <section aria-labelledby="sw-zertifikate">
      <h3 id="sw-zertifikate">
        Unternehmens-App in Entra <InfoTip term="software.zertifikate" />
      </h3>
      {!data.app_id ? (
        <p className="small">
          Trag in der Übersicht unter „Angaben“ die App-ID ein. Dann zeigt die Werkbank hier die
          Zertifikate und Secrets der Unternehmens-App.
        </p>
      ) : data.items.length === 0 ? (
        <p className="small">
          Zur App-ID gibt es in der Tenant-Überwachung keine Zertifikate oder Secrets.
        </p>
      ) : (
        <ul className="software-credentials">
          {data.items.map((item) => (
            <li key={item.id}>
              <strong>
                {item.kind === "zertifikat"
                  ? item.owner_kind === "sso"
                    ? "SAML-Signaturzertifikat"
                    : "Zertifikat"
                  : "Client-Secret"}
              </strong>
              {item.name && <span className="small"> ({item.name})</span>}{" "}
              <span className={LEVEL_PILLS[item.level] ?? "pill"}>{credentialText(item)}</span>
              {item.expires_at && (
                <span className="small">
                  {" "}
                  · gültig bis {new Date(item.expires_at).toLocaleDateString("de-DE")}
                </span>
              )}
            </li>
          ))}
        </ul>
      )}
      <p className="small">
        Aus der Tenant-Überwachung (Zertifikate und Secrets), zugeordnet über die App-ID. Die
        Werkbank meldet Abläufe mit dem dort eingestellten Vorlauf.
        {data.can_open && (
          <>
            {" "}
            <Link to="/m365/zugangsdaten">Dort öffnen</Link>
          </>
        )}
      </p>
    </section>
  );
}
