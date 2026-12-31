import { useEffect, useState, type ReactNode } from "react";
import { Feedback, type FeedbackMessage } from "../../components/Feedback";
import { InfoTip } from "../../components/InfoTip";
import { Loading } from "../../components/Loading";
import { Tabs, tabIds } from "../../components/Tabs";
import { useSearchParam } from "../../router";
import { replaceParams } from "../monitoring/fortigate/params";
import { fetchExchange, type Exchange } from "./api";
import { ExportPanel } from "./ExportPanel";
import { ImportPanel, NetboxMissing } from "./ImportPanel";

type Tab = "export" | "import";

/** IT-Bestand › Import und Export: Listen aus Netz und Racks als CSV, in beide Richtungen. */
export function ExchangePage() {
  const [data, setData] = useState<Exchange | null>(null);
  const [failed, setFailed] = useState(false);
  const [message, setMessage] = useState<FeedbackMessage | null>(null);
  const chosen: Tab = useSearchParam("reiter") === "import" ? "import" : "export";

  useEffect(() => {
    let active = true;
    fetchExchange().then(
      (result) => active && setData(result),
      () => active && setFailed(true),
    );
    return () => {
      active = false;
    };
  }, []);

  const panel = (id: Tab, content: ReactNode) => (
    <div
      id={tabIds("austausch", id).panel}
      role="tabpanel"
      aria-labelledby={tabIds("austausch", id).tab}
      className="tab-panel"
      hidden={chosen !== id}
      tabIndex={0}
    >
      {content}
    </div>
  );

  return (
    <div className="page page-wide">
      <header className="page-head">
        <p className="module-label">IT-Bestand · Verwaltung</p>
        <h1>
          Import und Export <InfoTip term="austausch.kennung" />
        </h1>
        <p className="page-sub">
          Netze, VLANs, DNS-Zonen, Racks und Kabel als CSV-Dateien herunterladen, bearbeiten und
          wieder einlesen.
        </p>
      </header>
      {failed && (
        <p role="alert" className="panel panel-empty">
          Die Seite konnte nicht geladen werden.
        </p>
      )}
      {!failed && !data && <Loading page />}
      {data && (
        <>
          <Tabs<Tab>
            label="Import und Export"
            prefix="austausch"
            tabs={[
              { id: "export", label: "Exportieren" },
              { id: "import", label: "Importieren" },
            ]}
            value={chosen}
            onChange={(id) => replaceParams({ reiter: id === "import" ? id : "" })}
          />
          {panel("export", <ExportPanel data={data} onMessage={setMessage} />)}
          {panel(
            "import",
            data.tables.some((table) => table.can_import) ? (
              <ImportPanel data={data} onMessage={setMessage} />
            ) : (
              <div className="panel panel-empty">
                <p>
                  Importieren kann, wer hier etwas pflegt. Du darfst die Listen lesen und
                  exportieren.
                </p>
                <NetboxMissing reason={data.netbox_missing} />
              </div>
            ),
          )}
        </>
      )}
      <Feedback message={message} onClose={() => setMessage(null)} />
    </div>
  );
}
