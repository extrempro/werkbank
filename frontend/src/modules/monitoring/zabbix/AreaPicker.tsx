import { useAreaChoice } from "../AreaPicker";
import { fetchMyAreas } from "./api";

/* Monitoring-Bereiche in Zabbix (spec.md 8b, „Monitoring-Bereiche“): Auswahl oben in Übersicht,
   Hosts, Wartungen und Berichten. */

export { AreaPicker, AreaSelect, ForeignAreaNote } from "../AreaPicker";

export function useMonitoringArea() {
  return useAreaChoice(fetchMyAreas, "werkbank.zabbix.bereich");
}
