import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { Icon } from "../../components/Icon";
import { SearchField } from "../../components/SearchField";
import {
  searchHardware,
  type Catalog,
  type Device,
  type HardwareItem,
  type RackModel,
  type RackView,
} from "./api";
import { freeUnits, heText, type Size } from "./layout";

/** Was in das Rack kommt; „bestand“ ist ein Gerät aus dem IT-Bestand, das hier noch fehlt. */
export type Choice =
  | { kind: "geraet"; device: Device }
  | { kind: "bestand"; item: HardwareItem }
  | { kind: "modell"; model: RackModel }
  /** neues Modell mit diesem Namen */
  | { kind: "neu"; name: string };

export type Way = "vorhanden" | "neu";
export const wayOf = (choice: Choice): Way =>
  choice.kind === "geraet" || choice.kind === "bestand" ? "vorhanden" : "neu";

/** Ohne Suche zeigt jeder Kasten nur so viele, der Rest klappt auf */
const SHOWN = 4;
const SEARCH_MIN = 2;
const SEARCH_WAIT = 250;

/** Mit Maus und Tastatur gleich weitertippen; am Handy verdeckte die Tastatur sonst die Liste */
export const finePointer = () => window.matchMedia?.("(pointer: fine)").matches ?? false;

export const sizeText = (entry: { kind_text: string; units: number }) =>
  `${entry.kind_text}, ${heText(entry.units)} HE`;

interface Stock {
  query: string;
  items: HardwareItem[];
  failed: boolean;
}

/** Freie Geräte aus dem IT-Bestand; null, solange die Antwort auf diese Eingabe fehlt */
function useStock(query: string): Stock | null {
  const [found, setFound] = useState<Stock>({ query: "", items: [], failed: false });
  const wanted = query.length >= SEARCH_MIN ? query : "";
  useEffect(() => {
    if (!wanted) {
      return;
    }
    let active = true;
    const timer = window.setTimeout(() => {
      searchHardware(wanted).then(
        ({ items }) => active && setFound({ query: wanted, items, failed: false }),
        () => active && setFound({ query: wanted, items: [], failed: true }),
      );
    }, SEARCH_WAIT);
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [wanted]);
  if (!wanted) {
    return { query: "", items: [], failed: false };
  }
  return found.query === wanted ? found : null;
}

/** Vorhandenes und Neues sind verschiedene Wege: je eine Farbe, ein Symbol und eine Überschrift */
function WayBox({
  way,
  title,
  text,
  action,
  children,
}: {
  way: Way;
  title: string;
  text: string;
  action?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section className="place-way" data-weg={way} aria-label={title}>
      <header>
        <Icon name={way === "vorhanden" ? "rack" : "plus"} />
        <div>
          <h3>{title}</h3>
          <p className="small">{text}</p>
        </div>
        {action}
      </header>
      {children}
    </section>
  );
}

interface Hit {
  key: string;
  label: string;
  detail: string;
  fits: boolean;
  choice: Choice;
}

function Hits({
  title,
  hits,
  all,
  rack,
  one,
  many,
  onChoose,
}: {
  title?: string;
  hits: Hit[];
  /** Alle zeigen, z. B. bei einer Suche */
  all: boolean;
  /** Name des Racks */
  rack: string;
  one: string;
  many: string;
  onChoose: (choice: Choice) => void;
}) {
  const [open, setOpen] = useState(false);
  const list = useRef<HTMLUListElement>(null);
  const shown = all || open ? hits : hits.slice(0, SHOWN);
  const rest = hits.length - shown.length;
  const showAll = () => {
    setOpen(true);
    // Der Knopf verschwindet: weiter beim ersten Eintrag, der dazukam
    window.setTimeout(() => {
      const next = `li:nth-child(n + ${SHOWN + 1}) button:enabled`;
      (list.current?.querySelector<HTMLElement>(next) ?? list.current)?.focus();
    });
  };
  return (
    <>
      {title && <h4>{title}</h4>}
      <ul ref={list} tabIndex={-1}>
        {shown.map((hit) => (
          <li key={hit.key}>
            <button
              type="button"
              className="place-hit"
              disabled={!hit.fits}
              onClick={() => onChoose(hit.choice)}
            >
              <strong>{hit.label}</strong>
              <span className="small">
                {[hit.detail, !hit.fits && `passt nicht in Rack ${rack}`]
                  .filter(Boolean)
                  .join(" · ")}
              </span>
            </button>
          </li>
        ))}
      </ul>
      {rest > 0 && (
        <button type="button" className="button button-ghost button-dense" onClick={showAll}>
          {rest === 1 ? `1 weiteres ${one} anzeigen` : `Weitere ${rest} ${many} anzeigen`}
        </button>
      )}
    </>
  );
}

/** Senkrechte Leisten brauchen keine Höheneinheit und passen auch in ein volles Rack */
const fitsIn = (view: RackView | null, entry: (Size & { kind: string }) | undefined) =>
  !view ||
  !entry ||
  entry.kind === "leiste" ||
  (["vorn", "hinten"] as const).some(
    (side) => freeUnits(view.rack.units, view.devices, entry, side).length > 0,
  );

/** Treffer zur Eingabe; Modelle, von denen es schon viele Geräte gibt, stehen vorn. */
function hitsFor(query: string, devices: Device[], catalog: Catalog, view: RackView | null) {
  const words = query.toLocaleLowerCase("de").split(/\s+/);
  const match = (...texts: string[]) => {
    const text = texts.join(" ").toLocaleLowerCase("de");
    return words.every((word) => text.includes(word));
  };
  const used = new Map<string, number>();
  for (const { model } of devices) {
    used.set(model, (used.get(model) ?? 0) + 1);
  }
  const loose = devices
    .filter((entry) => !entry.place && !entry.standing && entry.can_edit)
    .filter((entry) =>
      match(
        entry.name,
        entry.kind_text,
        entry.model,
        entry.serial,
        entry.shared ? "gemeinsam" : "",
      ),
    )
    .map((device): Hit => ({
      key: `geraet-${device.id}`,
      label: device.name,
      detail: [
        device.shared && "gemeinsam",
        sizeText(device),
        device.model,
        device.serial && `Seriennummer ${device.serial}`,
      ]
        .filter(Boolean)
        .join(" · "),
      fits: fitsIn(view, device),
      choice: { kind: "geraet", device },
    }));
  const models = catalog.models
    .filter((entry) => match(entry.name, entry.kind_text))
    .sort((a, b) => (used.get(b.name) ?? 0) - (used.get(a.name) ?? 0))
    .map((model): Hit => ({
      key: `modell-${model.id}`,
      label: model.name,
      detail: [sizeText(model), model.ports_text].filter(Boolean).join(" · "),
      fits: fitsIn(view, model),
      choice: { kind: "modell", model },
    }));
  return { loose, models };
}

const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
/** So viele liefert der Server höchstens aus dem IT-Bestand */
const STOCK_MAX = 20;

/** Ein Suchfeld für alles, was in das Rack kommen kann, darunter die beiden Wege. */
export function PlaceSearch({
  devices,
  catalog,
  view,
  rack,
  text,
  onText,
  onChoose,
}: {
  devices: Device[];
  catalog: Catalog;
  view: RackView | null;
  /** Name des Racks */
  rack: string;
  /** Suchtext; bleibt bei „Andere Wahl“ stehen */
  text: string;
  onText: (text: string) => void;
  onChoose: (choice: Choice) => void;
}) {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    // Nach dem Fenster, das beim Öffnen seine Überschrift anwählt
    const timer = window.setTimeout(() => {
      if (finePointer()) {
        box.current?.querySelector("input")?.focus();
      } else if (document.activeElement === document.body) {
        box.current?.focus();
      }
    });
    return () => window.clearTimeout(timer);
  }, []);
  const query = text.trim();
  const { loose, models } = hitsFor(query, devices, catalog, view);
  const answer = useStock(query);
  const stock = (answer?.items ?? []).map((item): Hit => ({
    key: `bestand-${item.id}`,
    label: item.label,
    detail: item.detail ?? "",
    fits: fitsIn(
      view,
      catalog.models.find((model) => model.id === item.model_id),
    ),
    choice: { kind: "bestand", item },
  }));
  const fresh = () => onChoose({ kind: "neu", name: query });
  const onKey = (event: KeyboardEvent) => {
    if (event.key !== "Enter" || !(event.target instanceof HTMLInputElement)) {
      return;
    }
    // Enter nimmt den ersten Treffer, statt die Maske abzusenden
    event.preventDefault();
    const first = [...loose, ...stock, ...models].find((hit) => hit.fits);
    if (!query || (!answer && loose.length === 0)) {
      return;
    }
    if (first) {
      onChoose(first.choice);
    } else if (models.length === 0 && loose.length + stock.length === 0) {
      fresh();
    }
  };
  const shared = { all: query !== "", rack, onChoose };
  return (
    <div className="place-search" ref={box} tabIndex={-1} onKeyDown={onKey}>
      <SearchField
        noPanel
        label="Was kommt hier rein?"
        id="platz-suche"
        placeholder="Name, Modell, Art oder Seriennummer …"
        value={text}
        onChange={onText}
      />
      <p className="small" role="status">
        {answer
          ? `${count(loose.length + stock.length, "vorhandenes Gerät", "vorhandene Geräte")}, ${count(models.length, "Modell", "Modelle")}`
          : "Wird gesucht …"}
      </p>
      <WayBox
        way="vorhanden"
        title="Vorhandenes Gerät einbauen"
        text="Gibt es schon, sitzt aber noch in keinem Rack."
      >
        {loose.length > 0 && (
          <Hits title="Geräte ohne Rack" one="Gerät" many="Geräte" hits={loose} {...shared} />
        )}
        {stock.length > 0 && (
          <Hits title="Aus dem IT-Bestand" one="Gerät" many="Geräte" hits={stock} {...shared} />
        )}
        {stock.length >= STOCK_MAX && (
          <p className="small">
            Aus dem IT-Bestand stehen hier höchstens {STOCK_MAX}. Tipp mehr ein, um sie
            einzugrenzen.
          </p>
        )}
        {answer?.failed && (
          <p className="small" role="alert">
            Der IT-Bestand ließ sich nicht durchsuchen.
          </p>
        )}
        {!query && loose.length === 0 && (
          <p className="small">Es gibt kein Gerät ohne Rack, das du bearbeiten darfst.</p>
        )}
        {!query && <p className="small">Geräte aus dem IT-Bestand findest du über die Suche.</p>}
        {query && !answer && <p className="small">IT-Bestand wird durchsucht …</p>}
        {query && answer && !answer.failed && loose.length + stock.length === 0 && (
          <p className="small">Kein vorhandenes Gerät zu „{query}“.</p>
        )}
      </WayBox>
      <WayBox
        way="neu"
        title="Neues Gerät anlegen"
        text="Größe und Anschlüsse kommen vom Modell."
        action={
          models.length > 0 && (
            <button type="button" className="button button-secondary with-icon" onClick={fresh}>
              <Icon name="plus" />
              Neues Modell
            </button>
          )
        }
      >
        {models.length > 0 ? (
          <Hits one="Modell" many="Modelle" hits={models} {...shared} />
        ) : (
          <>
            <p>{query ? `Kein Modell zu „${query}“.` : "Es gibt noch kein Modell."}</p>
            <button type="button" className="button button-primary with-icon" onClick={fresh}>
              <Icon name="plus" />
              {query ? `Modell „${query}“ anlegen` : "Modell anlegen"}
            </button>
          </>
        )}
      </WayBox>
    </div>
  );
}
