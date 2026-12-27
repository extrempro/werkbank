import { Link } from "../../components/Link";
import { devicePath, type SupplyRoute, type WayStop } from "./api";
import { portTitle } from "./parts";
import { Stations } from "./WayStations";

/** Dose und Eingang derselben Leiste sind eine Station: die Dose, dazu ihr Eingang */
export function foldRoute(stops: readonly WayStop[]): {
  shown: WayStop[];
  through: Map<number, WayStop>;
} {
  const shown: WayStop[] = [];
  const through = new Map<number, WayStop>();
  for (const stop of stops) {
    const last = shown.at(-1);
    if (last && !stop.via) {
      through.set(last.port_id, stop);
    } else {
      shown.push(stop);
    }
  }
  return { shown, through };
}

/** Warum der Weg nicht an einer USV endet, und was zu tun ist */
function RouteEnd({ route }: { route: SupplyRoute }) {
  const last = route.stops.at(-1);
  if (!last || route.end === "usv") {
    return null;
  }
  if (route.end === "mehr") {
    return <p className="small">Der Weg ist noch länger, gezeigt ist nur ein Teil.</p>;
  }
  const text = {
    offen: `Am Eingang von ${last.device} steckt noch kein Kabel. Darum endet der Weg hier.`,
    unklar: `Welcher Anschluss von ${last.device} der Eingang ist, ist nicht eingetragen. Darum endet der Weg hier.`,
    kreis: "Die Stromkabel laufen im Kreis. Prüf an den Leisten, was Eingang und was Ausgang ist.",
  }[route.end];
  return (
    <p className="hint-box way-open">
      <span>{text}</span>
      <Link to={devicePath(last.device_id)} className="button button-secondary">
        {last.device} öffnen
      </Link>
    </p>
  );
}

/** Stromweg vom Gerät über die Leisten bis zur USV; mehrere, wenn eine Leiste mehrere Eingänge hat */
export function SupplyWays({
  routes,
  current,
  stopPath,
}: {
  routes: readonly SupplyRoute[];
  current: number;
  stopPath: (stop: WayStop) => string;
}) {
  return routes.map((route, index) => {
    const { shown, through } = foldRoute(route.stops);
    const [first] = shown;
    const last = shown.at(-1);
    return (
      <div key={route.stops.map((stop) => stop.port_id).join()} className="supply-way">
        {first && last && (
          <p>
            {routes.length > 1 && <strong>Weg {index + 1}: </strong>}
            Von {portTitle(first.device, first.port)} bis {portTitle(last.device, last.port)}.
          </p>
        )}
        <Stations stops={shown} through={through} current={current} stopPath={stopPath} />
        <RouteEnd route={route} />
      </div>
    );
  });
}
