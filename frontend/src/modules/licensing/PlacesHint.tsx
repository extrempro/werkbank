import { useEffect, useState } from "react";
import { fetchPersonPlaces, type PersonPlaces } from "./api";

/** Aufzählung mit „und“ vor dem letzten Eintrag. */
function joined(names: readonly string[]): string {
  return new Intl.ListFormat("de", { type: "conjunction" }).format(names);
}

/**
 * Warnung beim Zuordnen: Die Person hat schon eine Stelle oder einen Platz in einem Kontingent
 * und würde doppelt als geplant zählen. Speichern bleibt möglich; ließ sich der Stand nicht
 * lesen, fehlt nur die Warnung.
 */
export function PlacesHint({
  person,
  positionId = null,
  quotaId = null,
}: {
  person: { oid: string; name: string } | null;
  /** Die gerade bearbeitete Stelle zählt nicht */
  positionId?: number | null;
  /** Das Kontingent, dem die Person gerade zugeordnet wird, zählt nicht */
  quotaId?: number | null;
}) {
  const oid = person?.oid ?? null;
  const [found, setFound] = useState<{ oid: string; places: PersonPlaces } | null>(null);
  useEffect(() => {
    if (!oid) {
      return;
    }
    let active = true;
    fetchPersonPlaces(oid).then(
      (places) => active && setFound({ oid, places }),
      () => active && setFound(null),
    );
    return () => {
      active = false;
    };
  }, [oid]);

  if (!person || found?.oid !== person.oid) {
    return null;
  }
  const names = [
    ...found.places.positions
      .filter((row) => row.id !== positionId)
      .map((row) => `auf der Stelle ${row.name}`),
    ...found.places.quotas
      .filter((row) => row.id !== quotaId)
      .map((row) => `im Kontingent ${row.name}`),
  ];
  if (names.length === 0) {
    return null;
  }
  return (
    <p className="hint-box hint-warn" role="status">
      <strong>{person.name} ist schon zugeordnet:</strong> {joined(names)}. Speicherst du trotzdem,
      zählt die Person doppelt als geplant und steht unter „Zu klären“.
    </p>
  );
}
