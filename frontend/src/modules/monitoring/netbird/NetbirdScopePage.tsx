import { MONITORING_NETBIRD_PATH } from "../../../navigation";
import { AreaScopePage, type AreaScopeConfig } from "../AreaScopePage";
import { fetchNbMyAreas, fetchNbScope, updateNbScope, type NbScope } from "./api";

/* IT-Monitoring › NetBird › Bereich pflegen (spec.md 8b, „NetBird-Bereiche“): Wer im Bereich
   bestätigt, pflegt dessen Gruppen und Präfixe (gemeinsame Seite `AreaScopePage`). */

const adapt = (scope: NbScope) => ({
  ...scope,
  catalog: scope.catalog.map((group) => ({ ...group, count: group.peers })),
});

const NETBIRD_SCOPE: AreaScopeConfig = {
  idPrefix: "nb-scope",
  moduleLabel: "IT-Monitoring · NetBird",
  backTo: MONITORING_NETBIRD_PATH,
  backLabel: "NetBird",
  term: "netbird.bereich_pflegen",
  prefixTerm: "netbird.bereich_praefix",
  group: { one: "Gruppe", many: "Gruppen", all: "Alle Gruppen" },
  object: { one: "Peer", many: "Peers" },
  prefixPlaceholder: "z. B. grp-team-",
  whoMaintains:
    "Du bestätigst in keinem Bereich. Den Umfang pflegt, wer im Bereich „Bestätigen“ hat, oder die NetBird-Verwaltung.",
  canMaintain: (area) => area.role === "bestaetigen",
  fetchMe: fetchNbMyAreas,
  fetchScope: (id) => fetchNbScope(id).then(adapt),
  updateScope: (id, body) =>
    updateNbScope(id, { ...body, policy_prefixes: body.policy_prefixes ?? [] }).then(adapt),
  policies: {
    term: "netbird.bereich_policy_praefix",
    note: "Policies, deren Name so beginnt, gehören zum Bereich und werden auf Änderungen überwacht. Policies, die eine Gruppe des Bereichs nutzen, gehören ohnehin dazu.",
    placeholder: "z. B. pol-team-",
  },
};

export function NetbirdScopePage() {
  return <AreaScopePage config={NETBIRD_SCOPE} />;
}
