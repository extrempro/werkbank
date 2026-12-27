import { AreasAdminPage, type AdminAreas, type AreaAdminConfig } from "../AreasAdminPage";
import {
  createArea,
  deleteArea,
  fetchAreasAdmin,
  SEVERITIES,
  updateArea,
  type AreaInput,
  type AreasAdmin,
} from "./api";

/* IT-Monitoring › Zabbix › Bereiche (spec.md 8b, „Monitoring-Bereiche“): Bereiche aus
   Hostgruppen, wer sie sieht und wer bei neuen Warnungen benachrichtigt wird. Nur für
   Personen mit der Stufe „Verwalten“ im IT-Monitoring. */

function adapt(data: AreasAdmin): AdminAreas {
  return {
    ...data,
    areas: data.areas.map((area) => ({ ...area, count: area.hosts })),
    groups: data.groups.map((group) => ({ ...group, count: group.hosts })),
    unassigned: data.unassigned.map((group) => ({ ...group, count: group.hosts })),
  };
}

const ZABBIX_AREAS: AreaAdminConfig = {
  idPrefix: "zbx-area",
  moduleLabel: "IT-Monitoring · Zabbix",
  sub: "Hostgruppen zu Bereichen bündeln, festlegen, wer welchen Bereich sieht, und Benachrichtigungen je Bereich.",
  term: "monitoring.bereich",
  prefixTerm: "monitoring.bereich_praefix",
  group: { one: "Hostgruppe", many: "Hostgruppen", all: "Alle Hostgruppen" },
  object: { one: "Host", many: "Hosts" },
  roles: [
    { value: "lesen", label: "Lesen" },
    { value: "berichte", label: "Nur Berichte" },
    { value: "pflegen", label: "Pflegen" },
  ],
  rolesHelp:
    "Lesen: Übersicht, Hosts, Warnungen und Berichte. Nur Berichte: nur die Berichte des Bereichs. Pflegen: wie Lesen und dazu die Hostgruppen und Präfixe des Bereichs ändern, ohne andere Bereiche zu treffen. „Andere Bereiche einsehen“ erlaubt zusätzlich, alle übrigen Bereiche lesend anzusehen. Die Stufe „Verwalten“ sieht immer alles.",
  grantHint:
    "Die Freigabe wirkt nur, wenn die Person oder das Profil im IT-Monitoring mindestens die Stufe „Nutzen“ hat.",
  emptyText:
    "Noch keine Bereiche. Solange es keinen gibt, sieht jede Person mit Zugriff auf das Monitoring alle Hosts. Sobald du den ersten Bereich anlegst, sehen Personen ohne die Stufe „Verwalten“ nur noch die Bereiche, für die sie berechtigt sind.",
  deleteText:
    "Wer nur über diesen Bereich berechtigt ist, sieht dessen Hosts danach nicht mehr. Benachrichtigungen des Bereichs enden.",
  lastDeleteText:
    "Es ist der letzte Bereich. Danach sieht wieder jede Person mit Zugriff auf das Monitoring alle Hosts.",
  severities: SEVERITIES,
  load: () => fetchAreasAdmin().then(adapt),
  create: (body) => createArea(body as AreaInput).then(adapt),
  update: (id, body) => updateArea(id, body as AreaInput).then(adapt),
  remove: (id) => deleteArea(id).then(adapt),
};

export function MonitoringAreasPage() {
  return <AreasAdminPage config={ZABBIX_AREAS} />;
}
