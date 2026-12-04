import { levelName, type BadgeStyle } from "./badges";
import { BadgeView } from "./BadgeView";
import { GLYPHS, SHOWCASE_MAX, type LevelRef } from "./api";

/**
 * Glasvitrine der Erfolge: Schrank mit Lichtleiste, Glasböden mit je drei Plätzen, jede
 * Auszeichnung auf einem Sockel im Lichtkegel, darunter ein Schild mit Name und Stufe.
 *
 * - `onSelect` gesetzt (eigene Vitrine): Plätze sind Knöpfe, leere Plätze stehen als „Frei“
 *   dabei, immer zwei Böden.
 * - ohne `onSelect` (Profil): nur die gefüllten Plätze, so viele Böden wie nötig, ohne Bedienung.
 *
 * Gestaltung nur über Klassen in styles.css (`vitrine-…`); Abzeichen im Stil der Person, die
 * schaut.
 */
export function GlassShowcase({
  items,
  style,
  owner,
  size = "gross",
  selected = null,
  onSelect,
}: {
  items: readonly LevelRef[];
  style: BadgeStyle;
  /** Gravur im Sockel, z. B. „Ina Beispiel · Gesamtstufe 87“ */
  owner: string;
  size?: "gross" | "klein";
  /** gewählter Platz (0–5) */
  selected?: number | null;
  onSelect?: (place: number) => void;
}) {
  const places = onSelect ? SHOWCASE_MAX : Math.max(3, Math.ceil(items.length / 3) * 3);
  const slots = Array.from({ length: places }, (_, place) => items[place] ?? null).filter(
    (item, place) => onSelect || item !== null || place < 3,
  );
  const shelves: (LevelRef | null)[][] = [];
  for (let start = 0; start < slots.length; start += 3) {
    shelves.push(slots.slice(start, start + 3));
  }
  const badge = size === "gross" ? 76 : 54;
  return (
    <div className={`vitrine vitrine-${size}`}>
      <div className="vitrine-kranz" aria-hidden="true" />
      <div className="vitrine-licht" aria-hidden="true" />
      <div className="vitrine-korpus">
        {shelves.map((shelf, row) => (
          <ul key={row} className="plain vitrine-boden" aria-label={`Boden ${row + 1}`}>
            {shelf.map((item, column) => {
              const place = row * 3 + column;
              const inner = (
                <>
                  <span className="vitrine-figur" aria-hidden="true">
                    {item ? (
                      <BadgeView
                        style={style}
                        level={item.level}
                        size={badge}
                        glyph={GLYPHS[item.id]}
                      />
                    ) : (
                      <span className="vitrine-leer">Frei</span>
                    )}
                  </span>
                  <span className="vitrine-sockel" aria-hidden="true" />
                  {item ? (
                    <span className="vitrine-schild">
                      {/* Trennzeichen in der fett gesetzten Zeile, damit der Name des Knopfs
                          „Platz 1: Chronist, Holz I“ lautet */}
                      <strong>
                        {onSelect && <span className="vitrine-zeichen">Platz {place + 1}: </span>}
                        {item.name}
                        <span className="vitrine-zeichen">,</span>
                      </strong>
                      {levelName(style, item.level)}
                    </span>
                  ) : (
                    <span className="vitrine-schild vitrine-schild-frei">
                      <strong>
                        Platz {place + 1}
                        <span className="vitrine-zeichen">:</span>
                      </strong>
                      frei
                    </span>
                  )}
                </>
              );
              const classes = [
                "vitrine-platz",
                item ? "" : "vitrine-platz-frei",
                selected === place ? "vitrine-platz-gewaehlt" : "",
              ]
                .filter(Boolean)
                .join(" ");
              if (!item && !onSelect) {
                // Im Profil bleiben leere Plätze dunkel, ohne Schild
                return <li key={place} className="vitrine-platz vitrine-platz-frei" />;
              }
              return (
                <li key={place} className={classes}>
                  {onSelect ? (
                    <button
                      type="button"
                      className="vitrine-knopf"
                      aria-pressed={selected === place}
                      onClick={() => onSelect(place)}
                    >
                      {inner}
                    </button>
                  ) : (
                    inner
                  )}
                </li>
              );
            })}
          </ul>
        ))}
        <span className="vitrine-glas" aria-hidden="true" />
      </div>
      <div className="vitrine-fuss">
        <span className="vitrine-gravur">{owner}</span>
      </div>
    </div>
  );
}
