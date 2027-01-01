import { useEffect, useState, type ReactNode } from "react";
import { Feedback, type FeedbackMessage } from "../../components/Feedback";
import { FiltersFolded, useFilterFold } from "../../components/filterFold";
import { FilterFoldButton } from "../../components/FilterFoldButton";
import { InfoTip } from "../../components/InfoTip";
import { Loading } from "../../components/Loading";
import { usePageMessage } from "../../components/nextMessage";
import { Tabs, tabIds } from "../../components/Tabs";
import { useSearchParam, useKept } from "../../router";
import { replaceParams } from "../monitoring/fortigate/params";
import { fetchCables, fetchRuns, type Cables, type Run } from "./api";
import { RunForm } from "./CableForms";
import { CablesTab, cableTexts } from "./CablesTab";
import { connectionTexts } from "./connections";
import { ConnectionSheet } from "./ConnectionSheet";
import { ConnectionsTab } from "./ConnectionsTab";
import { textMatch } from "./GroupedList";
import { nextName, RunsTab, runTexts } from "./RunsTab";

type Tab = "wege" | "fest" | "liste";
type Loaded = Cables & { runs: Run[]; can_create: boolean };

const load = async (): Promise<Loaded> => {
  const [cables, runs] = await Promise.all([fetchCables(), fetchRuns()]);
  return { ...cables, ...runs };
};

/** Worauf die Suche passt, je Reiter */
function hitsOf(data: Loaded, search: string): Record<Tab, number> {
  const found = textMatch(search);
  return {
    wege: data.connections.filter((row) => found(connectionTexts(row, data.rooms))).length,
    fest: data.runs.filter((row) => found(runTexts(row))).length,
    liste: data.cables.filter((row) => found(cableTexts(row, data.rooms))).length,
  };
}

/** Ein Satz zum Reiter unter der Überschrift */
const NOTES: Record<Tab, ReactNode> = {
  wege: (
    <>
      Jede Zeile ist ein Weg vom Anschluss bis zum Ziel. Neue Kabel verbindest du am Gerät.{" "}
      <InfoTip term="racks.verbindung" />
    </>
  ),
  fest: (
    <>
      Fest verlegt, von Patchfeld zu Patchfeld. Ein Klick auf eine belegte Nummer zeigt die
      Verbindung. <InfoTip term="racks.strecke" />
    </>
  ),
  liste: "Jedes Patchkabel für sich: was darauf steht und wo es steckt.",
};

/** Die Verbindung hinter einer belegten Nummer, über den festen Leitungen */
function LineSheet({
  data,
  port,
  round,
  onMessage,
  onReload,
}: {
  data: Loaded;
  port: number;
  round: number;
  onMessage: (message: FeedbackMessage) => void;
  onReload: () => void;
}) {
  const connection = data.connections.find((row) =>
    row.stops.some((stop) => stop.port_id === port),
  );
  return connection ? (
    <ConnectionSheet
      connection={connection}
      cables={data.cables}
      round={round}
      paging={{ position: 0, total: 0, onPrev: null, onNext: null }}
      onChanged={(text) => {
        onMessage({ kind: "status", text });
        onReload();
      }}
      onClose={() => replaceParams({ weg: "" })}
    />
  ) : (
    <p role="alert" className="panel panel-empty">
      Diese Verbindung gibt es nicht mehr.
    </p>
  );
}

/** Ohne Reiter in der Adresse meint `auswahl` ein Patchkabel: So führen ältere Links weiter */
const tabOf = (reiter: string, selected: string): Tab =>
  reiter === "fest" || reiter === "liste" ? reiter : Number(selected) > 0 ? "liste" : "wege";

/** IT-Bestand › Racks › Kabel: Verbindungen von Ende zu Ende, feste Leitungen, alle Patchkabel. */
export function CablesPage() {
  const [data, setData] = useState<Loaded | null>(null);
  const [failed, setFailed] = useState(false);
  const [round, setRound] = useState(0);
  const [message, setMessage] = usePageMessage();
  const [folded, toggleFilters] = useFilterFold("werkbank-kabel-filter-ansicht");
  // Beide Reiter teilen sich die Suche: Man muss nicht wissen, wo etwas steht
  const [text, setText] = useKept(
    "suche",
    new URLSearchParams(window.location.search).get("q") ?? "",
  );
  const search = [text, setText] as const;
  const selected = useSearchParam("auswahl");
  const tab = tabOf(useSearchParam("reiter"), selected);
  const shownWay = Number(useSearchParam("weg"));

  useEffect(() => {
    let active = true;
    load().then(
      (result) => {
        if (active) {
          setData(result);
          setFailed(false);
        }
      },
      () => active && setFailed(true),
    );
    return () => {
      active = false;
    };
  }, [round]);

  // In die Adresse, damit die Suche nach dem Weg zum Gerät und zurück noch dasteht; erst nach
  // einer Pause, denn Safari erlaubt nur wenige Änderungen der Adresse kurz nacheinander
  useEffect(() => {
    const timer = window.setTimeout(() => {
      const url = new URL(window.location.href);
      if (text) {
        url.searchParams.set("q", text);
      } else {
        url.searchParams.delete("q");
      }
      if (url.href !== window.location.href) {
        // Kein eigener Schritt für „Zurück“
        window.history.replaceState(window.history.state, "", url);
      }
    }, 400);
    return () => window.clearTimeout(timer);
  }, [text]);

  const reload = () => setRound((current) => current + 1);
  const close = () => replaceParams({ auswahl: "" });
  // Auswahl, Sortierung und Gruppen gelten nur für den Reiter, in dem sie gewählt sind
  const change = (id: Tab) =>
    replaceParams({
      reiter: id === "wege" ? "" : id,
      auswahl: "",
      weg: "",
      raum: "",
      ansicht: "",
      sortierung: "",
      gruppe: "",
    });
  const hits = data && hitsOf(data, text);
  const panel = (id: Tab, content: ReactNode) => (
    <div
      id={tabIds("kabel", id).panel}
      role="tabpanel"
      aria-labelledby={tabIds("kabel", id).tab}
      className="tab-panel cables-panel"
      hidden={tab !== id}
      tabIndex={0}
    >
      {tab === id && content}
    </div>
  );

  return (
    <div className="page page-wide cables-page">
      <header className="page-head project-head">
        <div>
          <p className="module-label">IT-Bestand · Racks &amp; Kabel</p>
          <h1>Kabel</h1>
          <p className="page-sub">{NOTES[tab]}</p>
        </div>
        {tab === "fest" && data?.can_create && (
          <button
            type="button"
            className="button button-primary"
            onClick={() => replaceParams({ auswahl: "neu" })}
          >
            Feste Leitung anlegen
          </button>
        )}
      </header>
      {failed && (
        <p role="alert" className="panel panel-empty">
          Die Kabel konnten nicht geladen werden.
        </p>
      )}
      {!failed && !data && <Loading page />}
      {data && hits && (
        <FiltersFolded value={folded}>
          <div className="tabs-row">
            <Tabs<Tab>
              label="Kabel"
              prefix="kabel"
              tabs={[
                { id: "wege", label: `Verbindungen (${hits.wege})` },
                { id: "fest", label: `Feste Leitungen (${hits.fest})` },
                { id: "liste", label: `Kabelliste (${hits.liste})` },
              ]}
              value={tab}
              onChange={change}
            />
            <FilterFoldButton folded={folded} onToggle={toggleFilters} />
          </div>
          {panel(
            "wege",
            <ConnectionsTab
              data={data}
              round={round}
              search={search}
              selected={shownWay}
              onMessage={setMessage}
              onReload={reload}
            />,
          )}
          {panel(
            "fest",
            <RunsTab
              runs={data.runs}
              data={data}
              search={search}
              onMessage={setMessage}
              onReload={reload}
            />,
          )}
          {panel(
            "liste",
            <CablesTab
              data={data}
              round={round}
              search={search}
              selected={Number(selected)}
              onMessage={setMessage}
              onReload={reload}
            />,
          )}
        </FiltersFolded>
      )}
      {tab === "fest" && data?.can_create && selected === "neu" && (
        <RunForm
          suggestion={nextName(data.runs)}
          onCancel={close}
          onSaved={() => {
            close();
            setMessage({ kind: "status", text: "Die feste Leitung ist angelegt." });
            reload();
          }}
        />
      )}
      {tab === "fest" && shownWay > 0 && data && (
        <LineSheet
          data={data}
          port={shownWay}
          round={round}
          onMessage={setMessage}
          onReload={reload}
        />
      )}
      <Feedback message={message} onClose={() => setMessage(null)} />
    </div>
  );
}
