import { useEffect, useState, type ReactNode } from "react";
import { Feedback } from "../../components/Feedback";
import { InfoTip } from "../../components/InfoTip";
import { Link } from "../../components/Link";
import { Loading } from "../../components/Loading";
import { usePageMessage } from "../../components/nextMessage";
import { Tabs, tabIds } from "../../components/Tabs";
import { RACK_DEVICES_PATH } from "../../navigation";
import { useSearchParam, useKept } from "../../router";
import { replaceParams } from "../monitoring/fortigate/params";
import { fetchCables, fetchRuns, type Cables, type Run } from "./api";
import { RunForm } from "./CableForms";
import { CablesTab, cableTexts } from "./CablesTab";
import { textMatch } from "./GroupedList";
import { nextName, RunsTab, runTexts } from "./RunsTab";

type Tab = "patch" | "fest";
type Loaded = Cables & { runs: Run[]; can_create: boolean };

const load = async (): Promise<Loaded> => {
  const [cables, runs] = await Promise.all([fetchCables(), fetchRuns()]);
  return { ...cables, ...runs };
};

/** IT-Bestand › Racks › Kabel: alle Patchkabel und die festen Leitungen zwischen Patchfeldern. */
export function CablesPage() {
  const [data, setData] = useState<Loaded | null>(null);
  const [failed, setFailed] = useState(false);
  const [round, setRound] = useState(0);
  const [message, setMessage] = usePageMessage();
  // Beide Reiter teilen sich die Suche: Man muss nicht wissen, wo etwas steht
  const [text, setText] = useKept(
    "suche",
    new URLSearchParams(window.location.search).get("q") ?? "",
  );
  const search = [text, setText] as const;
  const tab: Tab = useSearchParam("reiter") === "fest" ? "fest" : "patch";
  const selected = useSearchParam("auswahl");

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
      reiter: id === "fest" ? id : "",
      auswahl: "",
      ansicht: "",
      sortierung: "",
      gruppe: "",
    });
  const found = textMatch(text);
  const count = <T,>(rows: readonly T[], textsOf: (row: T) => Parameters<typeof found>[0]) =>
    text.trim() ? rows.filter((row) => found(textsOf(row))).length : rows.length;
  const panel = (id: Tab, note: ReactNode, content: ReactNode) => (
    <div
      id={tabIds("kabel", id).panel}
      role="tabpanel"
      aria-labelledby={tabIds("kabel", id).tab}
      className="tab-panel cables-panel"
      hidden={tab !== id}
      tabIndex={0}
    >
      {tab === id && (
        <>
          <p className="cables-note">{note}</p>
          {content}
        </>
      )}
    </div>
  );

  return (
    <div className="page page-wide">
      <header className="page-head project-head">
        <div>
          <p className="module-label">IT-Bestand · Racks &amp; Kabel</p>
          <h1>Kabel</h1>
          <p className="page-sub">
            Alle Verbindungen zwischen den Rack-Geräten. Die Suche findet Patchkabel und feste
            Leitungen; an jedem Reiter steht, wie viele passen.
          </p>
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
      {data && (
        <>
          <Tabs<Tab>
            label="Kabel"
            prefix="kabel"
            tabs={[
              {
                id: "patch",
                label: `Patchkabel (${count(data.cables, (row) => cableTexts(row, data.rooms))})`,
              },
              { id: "fest", label: `Feste Leitungen (${count(data.runs, runTexts)})` },
            ]}
            value={tab}
            onChange={change}
          />
          {panel(
            "patch",
            <>
              <strong>Patchkabel</strong> steckst du in einem Raum von Anschluss zu Anschluss, z. B.
              vom Switch zum Patchfeld. Neue verbindest du am Gerät unter{" "}
              <Link to={RACK_DEVICES_PATH}>Rack-Geräte</Link>.
            </>,
            <CablesTab
              data={data}
              round={round}
              search={search}
              selected={Number(selected)}
              onMessage={setMessage}
              onReload={reload}
            />,
          )}
          {panel(
            "fest",
            <>
              <strong>Feste Leitungen</strong> sind verlegt und bleiben liegen: von Patchfeld zu
              Patchfeld, meist zwischen zwei Räumen. <InfoTip term="racks.strecke" />
            </>,
            <RunsTab
              runs={data.runs}
              areas={data}
              search={search}
              onMessage={setMessage}
              onReload={reload}
            />,
          )}
        </>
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
      <Feedback message={message} onClose={() => setMessage(null)} />
    </div>
  );
}
