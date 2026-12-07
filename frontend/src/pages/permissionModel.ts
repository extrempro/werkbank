/* Berechtigungsprofile (spec.md 6.1a): Rechenregeln wie im Backend (core/profiles.py).
   Je Bereich gilt die höchste Stufe aus den Profilen einer Person; eine Abweichung geht vor,
   auch wenn sie niedriger ist. */

export interface PermissionProfile {
  id: number;
  name: string;
  description: string;
  levels: Record<string, number>;
  member_count: number;
}

export interface PermissionOverride {
  level: number;
  reason: string;
}

/** Anzahl der Farbtöne für Profile (CSS `.perm-tone-0` … `.perm-tone-5`). */
export const PROFILE_TONES = 6;

/** Farbton eines Profils: fest nach Reihenfolge der Profile (nach Name sortiert). */
export function profileTone(profiles: PermissionProfile[], id: number): number {
  const index = profiles.findIndex((profile) => profile.id === id);
  return (index < 0 ? 0 : index) % PROFILE_TONES;
}

/** Höchste Stufe je Bereich aus den gewählten Profilen. */
export function baselineOf(
  profiles: PermissionProfile[],
  ids: readonly number[],
): Record<string, number> {
  const result: Record<string, number> = {};
  for (const profile of profiles) {
    if (!ids.includes(profile.id)) {
      continue;
    }
    for (const [key, level] of Object.entries(profile.levels)) {
      if (level > (result[key] ?? 0)) {
        result[key] = level;
      }
    }
  }
  return result;
}

export type Origin =
  | {
      kind: "profile";
      /** Profile, die genau diese Stufe liefern */
      from: PermissionProfile[];
      /** Weitere Profile mit niedrigerer Stufe in diesem Bereich („auch Lesen über …“) */
      also: { profile: PermissionProfile; level: number }[];
    }
  | { kind: "override"; base: number; lower: boolean }
  | { kind: "none" };

/** Woher die (gewünschte) Stufe eines Bereichs kommt. */
export function originOf(
  key: string,
  level: number,
  profiles: PermissionProfile[],
  ids: readonly number[],
): Origin {
  const own = profiles.filter((profile) => ids.includes(profile.id));
  const base = baselineOf(own, ids)[key] ?? 0;
  if (level !== base) {
    return { kind: "override", base, lower: level < base };
  }
  if (level === 0) {
    return { kind: "none" };
  }
  return {
    kind: "profile",
    from: own.filter((profile) => (profile.levels[key] ?? 0) === level),
    also: own
      .filter((profile) => {
        const other = profile.levels[key] ?? 0;
        return other > 0 && other < level;
      })
      .map((profile) => ({ profile, level: profile.levels[key] ?? 0 })),
  };
}

/** Abweichungen, die sich aus gewünschten Stufen und Profilen ergeben (wie beim Speichern). */
export function overridesFor(
  levels: Record<string, number>,
  base: Record<string, number>,
  areaKeys: readonly string[],
): string[] {
  return areaKeys.filter((key) => (levels[key] ?? 0) !== (base[key] ?? 0));
}

/** Bereiche nach Abschnitten, in der Reihenfolge der Abschnitte. */
export function groupBySection<T extends { section: string }>(
  areas: T[],
  sections: readonly string[],
): { section: string; areas: T[] }[] {
  const names = [...sections, ...areas.map((area) => area.section)].filter(
    (name, index, all) => all.indexOf(name) === index,
  );
  return names
    .map((section) => ({ section, areas: areas.filter((area) => area.section === section) }))
    .filter((group) => group.areas.length > 0);
}
