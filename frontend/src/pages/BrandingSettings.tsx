import { useId, useState, type FormEvent } from "react";
import { Segmented, Field } from "../components/Field";
import {
  errorText,
  putJson,
  removeBrandingImage,
  saveBranding,
  uploadBrandingImage,
  type BrandingImageKind,
} from "../api";
import { ConfirmButton } from "../components/ConfirmDialog";
import { setBranding, useBranding, type Branding } from "../branding";
import { COLOR_THEME_LABELS, COLOR_THEMES, isColorTheme, type ColorTheme } from "../colorTheme";
import {
  ImageProblem,
  INPUT_TYPES,
  prepareImage,
  type Prepared,
  type ResizeMode,
  type Size,
} from "../imageResize";
import { Feedback } from "../components/Feedback";
import { FileDrop } from "../components/FileDrop";
import { InfoTip } from "../components/InfoTip";

type Message = { kind: "status" | "alert"; text: string };

const DEFAULT_ACCENT = "#1f57c3";

interface ImageSlot {
  kind: BrandingImageKind;
  title: string;
  hint: string;
  preview: "hell" | "dunkel";
  url: (branding: Branding) => string | null;
}

const SLOTS: ImageSlot[] = [
  {
    kind: "logo-hell",
    title: "Logo für hellen Hintergrund",
    hint: "Erscheint auf der Anmeldeseite in der hellen Darstellung.",
    preview: "hell",
    url: (branding) => branding.logo_light_url,
  },
  {
    kind: "logo-dunkel",
    title: "Logo für dunklen Hintergrund",
    hint: "Erscheint oben links in der Kopfzeile und auf der Anmeldeseite in der dunklen Darstellung. Auf dem Handy ist dort wenig Platz; ein eher quadratisches Logo bleibt gut erkennbar.",
    preview: "dunkel",
    url: (branding) => branding.logo_dark_url,
  },
  {
    kind: "logo-mail",
    title: "Logo für Mails",
    hint: "Steht oben in allen Mails der Werkbank (Tickets, Benachrichtigungen, Verleih). Nur PNG, weil viele Mailprogramme WebP nicht zeigen; andere Formate wandelt die Werkbank um. Ohne eigenes Bild nimmt sie das Logo für hellen Hintergrund, wenn es ein PNG ist, sonst steht nur der Name.",
    preview: "hell",
    url: (branding) => branding.logo_mail_url ?? null,
  },
  {
    kind: "favicon",
    title: "Favicon",
    hint: "Das kleine Bild im Browser-Tab. Ein nicht quadratisches Bild setzt die Werkbank mittig in ein Quadrat.",
    preview: "hell",
    url: (branding) => branding.favicon_url,
  },
];

const ACCEPT = INPUT_TYPES.join(",");

function sizeText(size: Size): string {
  return `${size.width} × ${size.height} Pixel`;
}

/** Sagt, was mit dem Bild geschehen ist, damit niemand über ein verändertes Bild stolpert. */
function savedText(title: string, prepared: Prepared): string {
  if (!prepared.changed || !prepared.before || !prepared.after) {
    return `${title}: gespeichert.`;
  }
  const same =
    prepared.before.width === prepared.after.width &&
    prepared.before.height === prepared.after.height;
  return same
    ? `${title}: gespeichert (in PNG umgewandelt).`
    : `${title}: gespeichert. Das Bild wurde von ${sizeText(prepared.before)} auf ${sizeText(prepared.after)} angepasst.`;
}

/** Verwaltung › Allgemein: Name, Akzentfarbe, Logos, Favicon und Fußzeile der Mails. */
export function BrandingSettings() {
  const branding = useBranding();
  const [name, setName] = useState(branding.app_name);
  const [showName, setShowName] = useState(branding.show_name);
  const [ownAccent, setOwnAccent] = useState(branding.accent !== null);
  const [accent, setAccent] = useState(branding.accent ?? DEFAULT_ACCENT);
  const [footer, setFooter] = useState(branding.mail_footer ?? "");
  const [privacy, setPrivacy] = useState(branding.privacy_url ?? "");
  const [message, setMessage] = useState<Message | null>(null);
  const [mailMessage, setMailMessage] = useState<Message | null>(null);
  const [imageMessage, setImageMessage] = useState<Message | null>(null);
  const [busy, setBusy] = useState(false);
  const [mode, setMode] = useState<ResizeMode>("auto");
  const modeHint = useId();
  const accentHint = useId();
  const maxKb = Math.floor(branding.max_image_bytes / 1024);

  const onSave = (event: FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setMessage(null);
    saveBranding({ app_name: name.trim(), accent: ownAccent ? accent : null, show_name: showName })
      .then((result) => {
        setBranding(result);
        setName(result.app_name);
        setMessage({ kind: "status", text: "Name und Farbe sind gespeichert." });
      })
      .catch((error: unknown) => {
        setMessage({
          kind: "alert",
          text: errorText(error, "Die Angaben konnten nicht gespeichert werden. Bitte prüf sie."),
        });
      })
      .finally(() => setBusy(false));
  };

  const onSaveMail = (event: FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setMailMessage(null);
    saveBranding({
      app_name: branding.app_name,
      accent: branding.accent,
      show_name: branding.show_name,
      mail_footer: footer.trim(),
      privacy_url: privacy.trim(),
    })
      .then((result) => {
        setBranding(result);
        setFooter(result.mail_footer ?? "");
        setPrivacy(result.privacy_url ?? "");
        setMailMessage({ kind: "status", text: "Fußzeile und Datenschutz-Link sind gespeichert." });
      })
      .catch((error: unknown) => {
        setMailMessage({
          kind: "alert",
          text: errorText(error, "Die Angaben konnten nicht gespeichert werden. Bitte prüf sie."),
        });
      })
      .finally(() => setBusy(false));
  };

  const onFile = (slot: ImageSlot, file: File) => {
    if (!INPUT_TYPES.includes(file.type)) {
      setImageMessage({ kind: "alert", text: "Erlaubt sind PNG-, WebP- und JPEG-Dateien." });
      return;
    }
    setBusy(true);
    setImageMessage(null);
    const kind = slot.kind === "favicon" ? "favicon" : "logo";
    prepareImage(file, kind, mode, branding.max_image_bytes, slot.kind === "logo-mail")
      .then((prepared) => {
        if (prepared.bytes > branding.max_image_bytes) {
          throw new ImageProblem(`Die Datei ist zu groß (höchstens ${maxKb} KB).`);
        }
        return uploadBrandingImage(slot.kind, prepared.base64).then((result) => {
          setBranding(result);
          setImageMessage({ kind: "status", text: savedText(slot.title, prepared) });
        });
      })
      .catch((error: unknown) => {
        setImageMessage({
          kind: "alert",
          text:
            error instanceof ImageProblem
              ? error.message
              : errorText(error, "Das Bild konnte nicht gespeichert werden."),
        });
      })
      .finally(() => setBusy(false));
  };

  const onRemove = (slot: ImageSlot) => {
    setBusy(true);
    setImageMessage(null);
    return removeBrandingImage(slot.kind)
      .then((result) => {
        setBranding(result);
        setImageMessage({ kind: "status", text: `${slot.title}: entfernt.` });
      })
      .catch((error: unknown) => {
        setImageMessage({
          kind: "alert",
          text: errorText(error, "Das Bild konnte nicht entfernt werden."),
        });
      })
      .finally(() => setBusy(false));
  };

  return (
    <section className="panel" aria-labelledby="branding-titel">
      <div className="panel-head">
        <h3 id="branding-titel">Branding</h3>
        <span className="small">Name, Farbe, Logo, Mails</span>
      </div>
      <form className="detail-body settings-form" onSubmit={onSave}>
        <p className="small">
          Name und Bilder erscheinen auch auf der Anmeldeseite und sind damit ohne Anmeldung
          sichtbar.
        </p>
        <div className="form-grid">
          <Field
            label="Name der Anwendung"
            hint={
              <>
                Steht in der Kopfzeile, im Browser-Tab und auf der Anmeldeseite. Leer lassen für
                „Werkbank“.
              </>
            }
          >
            {(control) => (
              <input
                {...control}
                type="text"
                value={name}
                maxLength={40}
                autoComplete="off"
                onChange={(event) => setName(event.target.value)}
              />
            )}
          </Field>
        </div>
        <label className="check-label">
          <input
            type="checkbox"
            className="check"
            checked={showName}
            onChange={(event) => setShowName(event.target.checked)}
          />
          Name neben dem Logo anzeigen
        </label>
        <label className="check-label">
          <input
            type="checkbox"
            className="check"
            checked={ownAccent}
            onChange={(event) => setOwnAccent(event.target.checked)}
          />
          Eigene Akzentfarbe verwenden
        </label>
        {ownAccent && (
          <div className="color-row">
            <label>
              Akzentfarbe
              <input
                type="color"
                value={accent}
                aria-describedby={accentHint}
                onChange={(event) => setAccent(event.target.value.toLowerCase())}
              />
            </label>
            <span className="mono small">{accent}</span>
          </div>
        )}
        <p className="small" id={accentHint}>
          Die Farbe gilt für Knöpfe, Links und Hervorhebungen im Farbtheme „Werkbank“; die anderen
          Themes bringen ihre eigenen Farben mit. Damit alles lesbar bleibt, dunkelt die Werkbank
          sie bei Bedarf ab oder hellt sie auf, getrennt für hell und dunkel.
        </p>
        <div className="actions">
          <button type="submit" className="button button-primary" disabled={busy}>
            Name und Farbe speichern
          </button>
        </div>
        <Feedback message={message} onClose={() => setMessage(null)} />
      </form>

      <ColorThemeSettings />

      <form className="detail-body settings-form" onSubmit={onSaveMail}>
        <h4 className="sub-head">Mails</h4>
        <p className="small">
          Gilt für alle Mails der Werkbank: Tickets, Weiterleitungen, Benachrichtigungen und
          Verleih. Name, Farbe und Logo kommen von oben.
        </p>
        <Field
          label="Fußzeile (freiwillig)"
          hint={<>Steht klein unten in jeder Mail, zum Beispiel Name und Anschrift. Nur Text.</>}
        >
          {(control) => (
            <textarea
              {...control}
              rows={3}
              value={footer}
              maxLength={1000}
              onChange={(event) => setFooter(event.target.value)}
            />
          )}
        </Field>
        <Field
          label="Link zur Datenschutzerklärung (freiwillig)"
          hint={<>Nur https. Leer lassen: In den Mails steht kein Datenschutz-Link.</>}
        >
          {(control) => (
            <input
              {...control}
              type="url"
              value={privacy}
              maxLength={500}
              placeholder="https://example.com/datenschutz"
              onChange={(event) => setPrivacy(event.target.value)}
            />
          )}
        </Field>
        <div className="actions">
          <button type="submit" className="button button-primary" disabled={busy}>
            Fußzeile und Link speichern
          </button>
        </div>
        <Feedback message={mailMessage} onClose={() => setMailMessage(null)} />
      </form>

      <div className="detail-body settings-form">
        <Segmented
          label="Größe beim Hochladen"
          value={mode}
          options={[
            { value: "auto", label: "Automatisch anpassen (empfohlen)" },
            { value: "original", label: "Original behalten" },
          ]}
          onChange={setMode}
        />
        <p className="small" id={modeHint}>
          Automatisch: Zu große Bilder verkleinert die Werkbank vor dem Hochladen (Logos auf
          höchstens 800 Pixel, Favicons auf 256 Pixel im Quadrat). Vergrößert wird nie. Original:
          Das Bild bleibt, wie es ist, und muss selbst passen.
        </p>
        <div className="branding-images">
          {SLOTS.map((slot) => {
            const url = slot.url(branding);
            return (
              <fieldset className="branding-image" key={slot.kind}>
                <legend>{slot.title}</legend>
                <div className={`branding-preview branding-preview-${slot.preview}`}>
                  {url ? <img src={url} alt="" /> : <span>Kein eigenes Bild</span>}
                </div>
                <p className="small">{slot.hint}</p>
                <FileDrop
                  label={
                    <>
                      {url ? "Bild ersetzen" : "Bild hochladen"}
                      <span className="visually-hidden"> – {slot.title}</span>
                    </>
                  }
                  hint="PNG, WebP oder JPEG"
                  accept={ACCEPT}
                  disabled={busy}
                  onFile={(file) => onFile(slot, file)}
                />
                {url && (
                  <div className="actions">
                    <ConfirmButton
                      className="button button-secondary"
                      disabled={busy}
                      confirm={{
                        title: `${slot.title} entfernen?`,
                        text: "Das Bild wird gelöscht. Du kannst jederzeit ein neues hochladen.",
                        action: "Entfernen",
                      }}
                      onConfirm={() => onRemove(slot)}
                    >
                      Entfernen <span className="visually-hidden">– {slot.title}</span>
                    </ConfirmButton>
                  </div>
                )}
              </fieldset>
            );
          })}
        </div>
        <p className="small">
          PNG, WebP oder JPEG (JPEG wird in PNG umgewandelt). Gespeichert werden höchstens {maxKb}{" "}
          KB je Bild. Ohne eigenes Bild erscheint das Zeichen der Werkbank.
        </p>
        {imageMessage && (
          <p
            role={imageMessage.kind}
            className={imageMessage.kind === "alert" ? "hint-box hint-bad" : "hint-box"}
          >
            {imageMessage.text}
          </p>
        )}
      </div>
    </section>
  );
}

/** Farbthemes: Standard für alle und ob jede Person selbst wählen darf. */
function ColorThemeSettings() {
  const branding = useBranding();
  const [standard, setStandard] = useState<ColorTheme>(
    isColorTheme(branding.color_theme) ? branding.color_theme : "werkbank",
  );
  const [choice, setChoice] = useState(branding.color_theme_choice !== false);
  const [message, setMessage] = useState<Message | null>(null);
  const [busy, setBusy] = useState(false);

  const onSave = (event: FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setMessage(null);
    putJson<{ default: string; choice: boolean }>("/api/admin/branding/themes", {
      default: standard,
      choice,
    })
      .then((result) => {
        setBranding({
          ...branding,
          color_theme: result.default,
          color_theme_choice: result.choice,
        });
        setMessage({ kind: "status", text: "Die Farbthemes sind gespeichert." });
      })
      .catch((error: unknown) => {
        setMessage({
          kind: "alert",
          text: errorText(error, "Die Farbthemes konnten nicht gespeichert werden."),
        });
      })
      .finally(() => setBusy(false));
  };

  return (
    <form className="detail-body settings-form" onSubmit={onSave}>
      <h4 className="sub-head">
        Farbthemes <InfoTip term="konto.farbthemes" />
      </h4>
      <div className="form-grid">
        <Field
          label="Standard für alle"
          hint="Gilt für alle, die nichts gewählt haben, und für die Anmeldeseite."
        >
          {(control) => (
            <select
              {...control}
              value={standard}
              onChange={(event) => setStandard(event.target.value as ColorTheme)}
            >
              {COLOR_THEMES.map((theme) => (
                <option key={theme} value={theme}>
                  {COLOR_THEME_LABELS[theme]}
                </option>
              ))}
            </select>
          )}
        </Field>
      </div>
      <label className="check-label">
        <input
          type="checkbox"
          className="check"
          checked={choice}
          onChange={(event) => setChoice(event.target.checked)}
        />
        Jede Person darf ihr Farbtheme selbst wählen
      </label>
      <p className="small">
        {choice
          ? "Unter Konto › Darstellung sieht jede Person die fünf Farbthemes."
          : "Die Auswahl ist ausgeblendet; alle sehen den Standard. Hell und Dunkel bleiben wählbar."}
      </p>
      <div className="actions">
        <button type="submit" className="button button-primary" disabled={busy}>
          Farbthemes speichern
        </button>
      </div>
      <Feedback message={message} onClose={() => setMessage(null)} />
    </form>
  );
}
