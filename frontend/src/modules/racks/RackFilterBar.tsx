import type { ReactNode } from "react";
import { Segmented } from "../../components/Field";
import { FilterBar } from "../../components/FilterBar";
import { InfoTip } from "../../components/InfoTip";
import { PickField } from "../../components/PickFilter";
import type { RacksData } from "./api";
import { racks } from "./parts";
import { SPACES, type PageView, type RackFilter } from "./rackFilter";
import { roomCount } from "./RoomPicker";

/** Suche und Filter über beiden Ansichten der Seite „Racks“ */
export function RackFilterBar({
  data,
  filter,
  fields,
  changed = false,
  onReset,
}: {
  data: RacksData;
  filter: RackFilter;
  /** Sortieren und Gruppieren, nur in der Tabelle */
  fields?: ReactNode;
  /** Sortierung oder Gruppierung weicht von der Vorgabe ab */
  changed?: boolean;
  onReset?: () => void;
}) {
  const sites = [...new Map(data.rooms.map((room) => [room.site_id, room.site]))].map(
    ([id, name]) => ({ value: String(id), label: name }),
  );
  const active = [filter.site, filter.area, filter.need || ""].filter((value) => value !== "");
  return (
    <FilterBar<string>
      search={{
        label: "Suchen",
        value: filter.search,
        placeholder: "Raum, Rack oder Gerät …",
        onChange: filter.setSearch,
      }}
      status={{
        label: "Anzeigen",
        value: filter.status,
        onChange: filter.setStatus,
        options: filter.statuses,
      }}
      extra={fields}
      moreActive={active.length}
      more={
        <>
          <PickField
            label="Platz für"
            all="egal"
            value={filter.need ? String(filter.need) : ""}
            options={SPACES.map((units) => ({
              value: String(units),
              label: `${units} HE am Stück`,
            }))}
            onChange={filter.setSpace}
          />
          <PickField
            label="Standort"
            value={filter.site}
            options={sites}
            onChange={filter.setSite}
          />
          {(filter.areas.length > 0 || filter.area !== "") && (
            <PickField
              label="Bereich"
              value={filter.area}
              options={filter.areas}
              onChange={filter.setArea}
            />
          )}
        </>
      }
      onReset={
        filter.filtered || changed
          ? () => {
              filter.reset();
              onReset?.();
            }
          : undefined
      }
    />
  );
}

/** Umschalter der Ansichten, daneben die Zahl der Treffer */
export function RackViews({
  data,
  filter,
  view,
  onView,
}: {
  data: RacksData;
  filter: RackFilter;
  view: PageView;
  onView: (view: PageView) => void;
}) {
  const { filtered, hits, rooms, need } = filter;
  const all = view === "racks" ? data.racks.length : data.rooms.length;
  const shown = view === "racks" ? hits.length : rooms.length;
  const found =
    view === "racks"
      ? all === 1
        ? "1 Rack"
        : `${all} Racks`
      : filtered && all !== 1
        ? `${all} Räumen`
        : roomCount(all);
  return (
    <div className="rack-views">
      <Segmented<PageView>
        compact
        label="Ansicht"
        value={view}
        options={[
          { value: "raeume", label: "Übersicht" },
          { value: "racks", label: "Tabelle" },
        ]}
        onChange={onView}
      />
      <p role="status" className="small budget-muted">
        {filtered ? `${shown} von ${found}` : found}
        {view === "raeume" && `, ${racks(hits.length)}`}
      </p>
      {need > 0 && (
        <p className="small rack-legend">
          {view === "raeume" && <span className="mini-gap-sample" aria-hidden="true" />}
          {view === "raeume" ? "Grün: hier passt es" : "Nur Racks, in die es passt"}{" "}
          <InfoTip term="racks.platz" />
        </p>
      )}
    </div>
  );
}
