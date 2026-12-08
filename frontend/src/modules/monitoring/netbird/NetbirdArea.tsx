import { Link } from "../../../components/Link";
import { MONITORING_NETBIRD_SCOPE_PATH } from "../../../navigation";
import { AreaPicker, useAreaChoice, type AreaChoices } from "../AreaPicker";
import { fetchNbMyAreas } from "./api";

/* NetBird-Bereiche (spec.md 8b, „NetBird-Bereiche“): Auswahl oben auf den Seiten von NetBird. */

export function useNetbirdArea() {
  return useAreaChoice(fetchNbMyAreas, "werkbank.netbird.bereich");
}

export function NbAreaPicker({
  choice,
}: {
  choice: { me: AreaChoices | null; area: string; setArea: (next: string) => void };
}) {
  // Wer in einem Bereich bestätigt (ohne Verwaltung), pflegt ihn selbst
  const confirm = choice.me?.admin
    ? []
    : (choice.me?.areas ?? []).filter((a) => a.own && a.role === "bestaetigen");
  const target = confirm.find((a) => String(a.id) === choice.area) ?? confirm[0];
  return (
    <>
      <AreaPicker
        me={choice.me}
        area={choice.area}
        onChange={choice.setArea}
        term="netbird.bereich"
        foreignNote="Peers stehen dort nur mit Namen."
      />
      {target && (
        <p className="small mon-area-scope-link no-print">
          <Link to={`${MONITORING_NETBIRD_SCOPE_PATH}?bereich=${target.id}`}>
            Bereich „{target.name}“ pflegen
          </Link>{" "}
          – Gruppen und Präfixe, die du bestätigst.
        </p>
      )}
    </>
  );
}

/** Peers eines fremden Bereichs: nur die Namen. */
export function ForeignPeers({ names }: { names: string[] }) {
  return (
    <section className="panel" aria-labelledby="nb-foreign-peers">
      <div className="panel-head">
        <h2 id="nb-foreign-peers">Peers im Bereich</h2>
        <span className="small">
          {names.length === 1 ? "1 Peer" : `${names.length} Peers`}, nur mit Namen
        </span>
      </div>
      {names.length === 0 ? (
        <p className="empty detail-body">Keine Peers in diesem Bereich.</p>
      ) : (
        <ul className="detail-body nb-name-list">
          {names.map((name) => (
            <li key={name}>{name}</li>
          ))}
        </ul>
      )}
    </section>
  );
}
