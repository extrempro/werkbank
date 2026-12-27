import { MONITORING_ZABBIX_PATH } from "../../../navigation";
import { AreaScopePage, type AreaScopeConfig } from "../AreaScopePage";
import { fetchMyAreas, fetchZbxScope, updateZbxScope, type ZbxScope } from "./api";

/* IT-Monitoring › Zabbix › Bereich pflegen (spec.md 8b, „Monitoring-Bereiche“): Wer im Bereich
   „Pflegen“ hat, ändert dessen Hostgruppen und Präfixe (gemeinsame Seite `AreaScopePage`). */

const adapt = (scope: ZbxScope) => ({
  ...scope,
  catalog: scope.catalog.map((group) => ({ ...group, count: group.hosts })),
});

const ZABBIX_SCOPE: AreaScopeConfig = {
  idPrefix: "zbx-scope",
  moduleLabel: "IT-Monitoring · Zabbix",
  backTo: MONITORING_ZABBIX_PATH,
  backLabel: "Zabbix",
  term: "monitoring.bereich_pflegen",
  prefixTerm: "monitoring.bereich_praefix",
  group: { one: "Hostgruppe", many: "Hostgruppen", all: "Alle Hostgruppen" },
  object: { one: "Host", many: "Hosts" },
  prefixPlaceholder: "z. B. Team-",
  whoMaintains:
    "Du pflegst keinen Bereich. Den Umfang pflegt, wer im Bereich „Pflegen“ hat, oder im IT-Monitoring die Stufe „Verwalten“.",
  canMaintain: (area) => area.maintain === true,
  fetchMe: fetchMyAreas,
  fetchScope: (id) => fetchZbxScope(id).then(adapt),
  updateScope: (id, body) =>
    updateZbxScope(id, { groups: body.groups, prefixes: body.prefixes }).then(adapt),
};

export function ZabbixScopePage() {
  return <AreaScopePage config={ZABBIX_SCOPE} />;
}
