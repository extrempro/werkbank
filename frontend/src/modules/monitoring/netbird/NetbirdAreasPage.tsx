import { AreasAdminPage, type AreaAdminConfig } from "../AreasAdminPage";
import { createNbArea, deleteNbArea, fetchNbAreasAdmin, updateNbArea } from "./api";

/* IT-Monitoring › NetBird › Bereiche (spec.md 8b, „NetBird-Bereiche“): Bereiche aus Gruppen in
   NetBird und wer sie sieht oder darin bestätigt. Nur für die Stufe „Verwalten“ in NetBird. */

const NETBIRD_AREAS: AreaAdminConfig = {
  idPrefix: "nb-area",
  moduleLabel: "IT-Monitoring · NetBird",
  sub: "Gruppen aus NetBird zu Bereichen bündeln und festlegen, wer welchen Bereich sieht und wer dort Änderungen bestätigt.",
  term: "netbird.bereich",
  prefixTerm: "netbird.bereich_praefix",
  policies: {
    term: "netbird.bereich_policy_praefix",
    note: "Policies, deren Name so beginnt, gehören zum Bereich und werden auf Änderungen überwacht. Policies, die eine Gruppe des Bereichs nutzen, gehören ohnehin dazu.",
  },
  group: { one: "Gruppe", many: "Gruppen", all: "Alle Gruppen" },
  object: { one: "Peer", many: "Peers" },
  roles: [
    { value: "lesen", label: "Lesen" },
    { value: "bestaetigen", label: "Bestätigen" },
  ],
  groupsNote:
    "Gewählte Gruppen und alle Gruppen über Präfixe überwacht die Werkbank auch auf Änderungen (Gruppen & Policies), ebenso jede Policy, die eine davon nutzt. „Alle Gruppen“ macht keine Gruppe zusätzlich überwacht.",
  rolesHelp:
    "Lesen: Übersicht, Peers, Netze & Dienste, Richtlinien und Änderungen des Bereichs. Bestätigen: zusätzlich Änderungen an Gruppen und Policies des Bereichs bestätigen; nur dann gibt es Meldungen dazu. „Andere Bereiche einsehen“ zeigt die übrigen Bereiche nur lesend, Peers dort nur mit Namen. Die Stufe „Verwalten“ sieht und bestätigt immer alles.",
  grantHint:
    "Die Freigabe wirkt nur, wenn die Person oder das Profil in NetBird mindestens die Stufe „Nutzen“ hat.",
  emptyText:
    "Noch keine Bereiche. Solange es keinen gibt, sieht jede Person mit Zugriff auf NetBird alle Peers, und bestätigen darf die Stufe „Verwalten“. Sobald du den ersten Bereich anlegst, sehen Personen ohne die Stufe „Verwalten“ nur noch ihre Bereiche.",
  deleteText:
    "Wer nur über diesen Bereich berechtigt ist, sieht dessen Peers danach nicht mehr und kann dort nicht mehr bestätigen.",
  lastDeleteText:
    "Es ist der letzte Bereich. Danach sieht wieder jede Person mit Zugriff auf NetBird alle Peers.",
  load: fetchNbAreasAdmin,
  create: createNbArea,
  update: updateNbArea,
  remove: deleteNbArea,
};

export function NetbirdAreasPage() {
  return <AreasAdminPage config={NETBIRD_AREAS} />;
}
