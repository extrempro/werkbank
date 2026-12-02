import { useState } from "react";
import { initials } from "../user";

interface AvatarProps {
  name: string;
  /** Adresse des Profilbilds; ohne Bild erscheinen die Initialen. */
  url?: string | null;
  /** Objekt-ID aus Entra: Bild über `/api/personen/<oid>/bild`, Farbe der Initialen fest je Person */
  oid?: string | null;
  size?: "tiny" | "small" | "large";
}

/** Adresse des Profilbilds über die Objekt-ID (der Server antwortet ohne Bild mit 404). */
export function avatarUrlFor(oid: string): string {
  return `/api/personen/${encodeURIComponent(oid)}/bild`;
}

/** Eine von sechs Farben je Person, aus der Objekt-ID (sonst dem Namen) berechnet. */
export function avatarTone(key: string): number {
  let hash = 0;
  for (const char of key) {
    hash = (hash * 31 + char.charCodeAt(0)) >>> 0;
  }
  return hash % 6;
}

const SIZES = { tiny: "avatar avatar-tiny", small: "avatar", large: "avatar avatar-large" };

/**
 * Profilbild einer Person, sonst ihre Initialen. Rein schmückend: Der Name steht daneben.
 * Die Initialen liegen darunter, bis das Bild geladen ist; fehlt es, bleiben sie stehen.
 */
export function Avatar({ name, url, oid, size = "small" }: AvatarProps) {
  const source = url ?? (oid ? avatarUrlFor(oid) : null);
  const [failed, setFailed] = useState<string | null>(null);
  const tone = avatarTone(oid || name);
  return (
    <span className={`${SIZES[size]} avatar-tone-${tone}`} aria-hidden="true">
      {initials(name)}
      {source && failed !== source && (
        <img
          src={source}
          alt=""
          decoding="async"
          loading="lazy"
          onError={() => setFailed(source)}
        />
      )}
    </span>
  );
}
