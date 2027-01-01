import type { TypeLook } from "../../components/TypeTag";
import type { SubjectKind } from "./api";

/** Marke je Art, in Liste und Blatt gleich */
export const SUBJECT_LOOK: Record<SubjectKind, TypeLook> = {
  software: { icon: "software", color: "blau" },
  laufwerk: { icon: "ordner", color: "orange" },
  team: { icon: "benutzer", color: "violett" },
};
