import { useCallback, useEffect, useRef, useState } from "react";
import { getJson, postJson } from "../api";
import { NEWS_PATH } from "../navigation";
import { navigate } from "../router";
import { slidesFor, WHATS_NEW, type WhatsNewRelease } from "../whats-new";
import { RELEASES } from "../release-notes";
import { Icon } from "./Icon";
import { useModal } from "./nav/useModal";
import { WhatsNewArtwork } from "./WhatsNewArt";

/** „Was ist neu“: Folien zum letzten großen Release mit Grafik und Erläuterung. */
export function WhatsNewDialog({
  release,
  roles,
  onDone,
  onLater,
}: {
  release: WhatsNewRelease;
  roles: readonly string[];
  /** „Fertig“, Schließen oder ein Link */
  onDone: () => void;
  /** „Später“ (nur nach der Anmeldung angeboten) */
  onLater?: () => void;
}) {
  const slides = slidesFor(release, roles);
  const [index, setIndex] = useState(0);
  const [replay, setReplay] = useState(0);
  const box = useRef<HTMLDivElement>(null);
  const next = useRef<HTMLButtonElement>(null);
  useModal(box, true, onDone, next);
  const slide = slides[index];
  if (!slide) {
    return null;
  }
  const last = index === slides.length - 1;
  const go = (to: number) => {
    setIndex(Math.max(0, Math.min(slides.length - 1, to)));
    setReplay(0);
  };
  const date = RELEASES.find((entry) => entry.version === release.version)?.date;
  return (
    <div className="confirm-backdrop wn-backdrop">
      <div
        ref={box}
        className="wn-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="wn-titel"
        onKeyDown={(event) => {
          if (event.target instanceof HTMLElement && event.target.closest("a, button")) {
            return;
          }
          if (event.key === "ArrowRight") {
            go(index + 1);
          } else if (event.key === "ArrowLeft") {
            go(index - 1);
          }
        }}
      >
        <div className="wn-head">
          <div>
            <p className="small">
              Neu in Version {release.version.replace(/\.0$/, "")}
              {date ? ` · ${new Date(`${date}T00:00:00`).toLocaleDateString("de-DE")}` : ""}
            </p>
            <h2 id="wn-titel">Was ist neu in der Werkbank?</h2>
          </div>
          <button type="button" className="sheet-close" aria-label="Schließen" onClick={onDone}>
            <Icon name="schliessen" />
          </button>
        </div>
        <section
          className="wn-slide"
          aria-roledescription="Folie"
          aria-label={`${index + 1} von ${slides.length}: ${slide.title}`}
        >
          <div className="wn-art-box">
            <div key={`${index}-${replay}`} className="wn-anim">
              <WhatsNewArtwork art={slide.art} label={`Grafik: ${slide.title}`} />
            </div>
            <button
              type="button"
              className="wn-replay"
              onClick={() => setReplay((value) => value + 1)}
            >
              <Icon name="wiederholen" small />
              Noch einmal
            </button>
          </div>
          <p className="wn-area">{slide.area}</p>
          <h3>{slide.title}</h3>
          <p>{slide.text}</p>
          {slide.link && (
            <p>
              <a
                href={slide.link.to}
                onClick={(event) => {
                  event.preventDefault();
                  onDone();
                  navigate(slide.link!.to);
                }}
              >
                {slide.link.label}
                <Icon name="pfeil-rechts" small />
              </a>
            </p>
          )}
        </section>
        {slides.length > 1 && (
          <div className="wn-dots">
            {slides.map((entry, position) => (
              <button
                key={entry.title}
                type="button"
                className={position === index ? "wn-dot wn-dot-on" : "wn-dot"}
                aria-label={`Folie ${position + 1} von ${slides.length}: ${entry.title}`}
                aria-current={position === index ? "step" : undefined}
                onClick={() => go(position)}
              />
            ))}
          </div>
        )}
        <div className="wn-actions">
          {onLater && (
            <button type="button" className="button button-secondary" onClick={onLater}>
              Später
            </button>
          )}
          <a
            href={NEWS_PATH}
            className="wn-all"
            onClick={(event) => {
              event.preventDefault();
              onDone();
              navigate(NEWS_PATH);
            }}
          >
            Alle Neuigkeiten
          </a>
          {index > 0 && (
            <button type="button" className="button button-secondary" onClick={() => go(index - 1)}>
              Zurück
            </button>
          )}
          <button
            ref={next}
            type="button"
            className="button button-primary"
            onClick={() => (last ? onDone() : go(index + 1))}
          >
            {last ? "Fertig" : "Weiter"}
          </button>
        </div>
      </div>
    </div>
  );
}

/** Nach der Anmeldung: Fenster zeigen, wenn der Server sagt, dass es dran ist. */
export function WhatsNewAfterLogin({
  enabled,
  roles,
  release = WHATS_NEW,
}: {
  enabled: boolean;
  roles: readonly string[];
  /** Für Tests; sonst die Folien aus whats-new.ts */
  release?: WhatsNewRelease;
}) {
  const [open, setOpen] = useState(false);
  const version = release.version;
  // Erst, wenn die Version mit diesen Folien auch läuft (steht in den Neuigkeiten)
  const released = RELEASES.some((entry) => entry.version === version);
  const visible = slidesFor(release, roles).length > 0;
  useEffect(() => {
    if (!enabled || !released || !visible) {
      return;
    }
    let active = true;
    getJson<{ show: boolean }>(`/api/whats-new?version=${encodeURIComponent(version)}`).then(
      (state) => active && state.show && setOpen(true),
      () => undefined,
    );
    return () => {
      active = false;
    };
  }, [enabled, released, visible, version]);
  const finish = useCallback(
    (what: "seen" | "later") => {
      setOpen(false);
      postJson(`/api/whats-new/${what}`, { version }, { quiet: true }).catch(() => undefined);
    },
    [version],
  );
  if (!open) {
    return null;
  }
  return (
    <WhatsNewDialog
      release={release}
      roles={roles}
      onDone={() => finish("seen")}
      onLater={() => finish("later")}
    />
  );
}
