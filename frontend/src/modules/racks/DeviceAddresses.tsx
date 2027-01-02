import { useEffect, useState } from "react";
import { useConfirm } from "../../components/ConfirmDialog";
import { ComboField } from "../../components/ComboField";
import { Field, problemFor, RequiredNote, Segmented } from "../../components/Field";
import type { FeedbackMessage } from "../../components/Feedback";
import { InfoTip } from "../../components/InfoTip";
import { Link } from "../../components/Link";
import { ListChoice } from "../../components/ListChoice";
import { Loading } from "../../components/Loading";
import { NameList } from "../../components/NameList";
import { useDirty } from "../../components/useDirty";
import { errorText } from "../../api";
import { NETZ_SUBNETS_PATH } from "../../navigation";
import { PortSelect } from "../network/DeviceLinkField";
import { PurposeField } from "../network/PurposeField";
import { ipPath } from "../network/ipsApi";
import { fetchSubnets, subnetPath, type Subnet } from "../network/subnetsApi";
import {
  devicePath,
  giveAddress,
  linkAddress,
  searchAddresses,
  unlinkAddress,
  type AddressItem,
  type DeviceAddress,
  type DeviceDetail,
} from "./api";
import { EditDialog, useSave } from "./DeviceForms";

const addressPath = (entry: DeviceAddress) =>
  entry.kind === "intern" ? subnetPath(entry.net_id, entry.address) : ipPath(entry.id);

/** Kennung in der Adresszeile: `adresse-intern-5`; `adresse-neu` öffnet die leere Maske */
const keyOf = (entry: DeviceAddress) => `adresse-${entry.kind}-${entry.id}`;

/** Alle IP-Adressen eines Geräts mit Zweck, Anschluss und den Namen aus den DNS-Zonen. */
export function DeviceAddresses({
  detail,
  selected,
  onOpen,
  onClose,
  onSaved,
  onMessage,
}: {
  detail: DeviceDetail;
  /** Was die Adresszeile gerade öffnet */
  selected: string;
  onOpen: (key: string) => void;
  onClose: () => void;
  onSaved: (text: string) => void;
  onMessage: (message: FeedbackMessage) => void;
}) {
  const [ask, confirmDialog] = useConfirm();
  const { device, addresses } = detail;
  const canEdit = device.can_edit;
  const release = (entry: DeviceAddress) =>
    ask(
      {
        title: `${entry.address} lösen?`,
        text: `Die Adresse gehört dann nicht mehr zu ${device.name}. Unter „IP-Adressen“ bleibt sie eingetragen.`,
        action: "Lösen",
      },
      () =>
        unlinkAddress(device.id, entry.kind, entry.id).then(
          () => onSaved(`${entry.address} ist gelöst.`),
          (problem: unknown) =>
            onMessage({
              kind: "alert",
              text: errorText(problem, "Die Adresse ließ sich nicht lösen."),
            }),
        ),
    );
  // Einen Stack erreicht man über eine Adresse; eingetragen ist sie am Master
  const master = detail.stack?.members.find((member) => member.master);
  // Beim Cluster hängen sie am ersten Knoten, damit ein Failover nichts ändert
  const shared = detail.cluster?.nodes[0];
  const editing = addresses.find((entry) => keyOf(entry) === selected) ?? null;
  return (
    <section aria-labelledby="geraet-adressen">
      <div className="rack-head">
        <h2 id="geraet-adressen">IP-Adressen</h2>
        {canEdit && detail.has_addresses && (
          <button
            type="button"
            className="button button-secondary"
            onClick={() => onOpen("adresse-neu")}
          >
            Adresse zuordnen
          </button>
        )}
      </div>
      {addresses.length === 0 ? (
        <p>Diesem Gerät ist keine IP-Adresse zugeordnet.</p>
      ) : (
        <div className="table-wrap card-wrap table-adapt">
          <table className="table-cards">
            <caption className="visually-hidden">IP-Adressen von {device.name}</caption>
            <thead>
              <tr>
                <th scope="col">Adresse</th>
                <th scope="col">Zweck</th>
                <th scope="col">Anschluss</th>
                <th scope="col">Namen im DNS</th>
                {canEdit && <th scope="col">Aktionen</th>}
              </tr>
            </thead>
            <tbody>
              {addresses.map((entry) => (
                <tr key={keyOf(entry)}>
                  <th scope="row">
                    <Link to={addressPath(entry)} className="mono dns-wrap">
                      {entry.address}
                    </Link>
                    {entry.name && <div className="cell-sub dns-wrap">{entry.name}</div>}
                    {entry.management && (
                      <div>
                        <span className="pill">Verwaltungsadresse</span>
                      </div>
                    )}
                    {entry.kind === "oeffentlich" && (
                      <div>
                        <span className="pill">öffentlich</span>
                      </div>
                    )}
                    {!entry.linked && !entry.management && (
                      <div className="cell-sub">über den IT-Bestand verknüpft</div>
                    )}
                  </th>
                  <td data-label="Zweck" className="dns-wrap col-words">
                    {entry.purpose || <span className="budget-muted">–</span>}
                  </td>
                  <td data-label="Anschluss">
                    {entry.port || <span className="budget-muted">–</span>}
                  </td>
                  <td data-label="Namen im DNS" className="dns-wrap">
                    <NameList
                      names={[...entry.names, ...entry.reverse.map((name) => `${name} (Reverse)`)]}
                      open={false}
                      label={`Namen von ${entry.address}`}
                    />
                  </td>
                  {canEdit && (
                    <td data-label="Aktionen">
                      <div className="row-actions">
                        <button
                          type="button"
                          className="button button-secondary button-dense"
                          aria-label={`${entry.address} ändern`}
                          onClick={() => onOpen(keyOf(entry))}
                        >
                          Ändern
                        </button>
                        {(entry.linked || entry.management) && (
                          <button
                            type="button"
                            className="button button-secondary button-dense"
                            aria-label={`${entry.address} lösen`}
                            onClick={() => release(entry)}
                          >
                            Lösen
                          </button>
                        )}
                      </div>
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {master && master.device_id !== device.id && (
        <p className="small">
          Die gemeinsame Adresse des Stacks gehört an den Master{" "}
          <Link to={devicePath(master.device_id)}>{master.name}</Link>
          {master.address && `: ${master.address}`}.
        </p>
      )}
      {shared && (
        <p className="small">
          Die gemeinsamen Adressen des Clusters {detail.cluster?.name} stehen{" "}
          {shared.device_id === device.id ? (
            "hier, auch wenn gerade der andere Knoten arbeitet"
          ) : (
            <>
              an <Link to={devicePath(shared.device_id)}>{shared.name}</Link>
            </>
          )}
          .
        </p>
      )}
      {addresses.length > 0 && (
        <p className="small">
          Die Namen kommen aus den DNS-Zonen der Werkbank. <InfoTip term="racks.adressen" />
        </p>
      )}
      {canEdit && (editing || (selected === "adresse-neu" && detail.has_addresses)) && (
        <AddressLinkForm
          key={selected}
          detail={detail}
          entry={editing}
          onSaved={onSaved}
          onCancel={onClose}
        />
      )}
      {confirmDialog}
    </section>
  );
}

type Mode = "neu" | "vorhanden";
const MODES = [
  { value: "neu", label: "Neue vergeben" },
  { value: "vorhanden", label: "Schon eingetragene" },
] as const;

/** Netze, in denen ich vergeben darf, die am Standort des Geräts zuerst */
export function netsFor(subnets: readonly Subnet[], detail: DeviceDetail) {
  const site = (detail.device.place ?? detail.device.standing)?.room.site_id;
  const here = (net: Subnet) => site !== undefined && net.site?.id === site;
  const nets = subnets
    .filter((net) => net.can_edit)
    .sort((left, right) => Number(here(right)) - Number(here(left)));
  // Vorgeschlagen wird das Netz einer Adresse, die es schon hat, sonst das einzige am Standort
  const known = nets.find((net) =>
    detail.addresses.some((entry) => entry.kind === "intern" && entry.net_id === net.id),
  );
  const local = nets.filter(here);
  const only = local.length === 1 ? local[0] : nets.length === 1 ? nets[0] : undefined;
  return { nets, suggested: known ?? only ?? null };
}

/** Adresse vergeben, zuordnen oder Zweck, Anschluss und Verwaltungsadresse ändern (im Fenster). */
function AddressLinkForm({
  detail,
  entry,
  onSaved,
  onCancel,
}: {
  detail: DeviceDetail;
  entry: DeviceAddress | null;
  onSaved: (text: string) => void;
  onCancel: () => void;
}) {
  const [round, setRound] = useState(0);
  const [netsFailed, setNetsFailed] = useState(false);
  /** null: wird geladen */
  const [subnets, setSubnets] = useState<Subnet[] | null>(entry ? [] : null);
  const [wanted, setWanted] = useState<Mode | null>(null);
  /** null: das vorgeschlagene Netz bzw. die nächste freie Adresse */
  const [netId, setNetId] = useState<string | null>(null);
  const [typed, setTyped] = useState<string | null>(null);
  const isNew = entry === null;
  useEffect(() => {
    if (!isNew) {
      return;
    }
    let active = true;
    // Klappt es nicht, lässt sich weiter eine eingetragene zuordnen
    fetchSubnets().then(
      (data) => active && setSubnets(data.subnets),
      () => {
        if (active) {
          setNetsFailed(true);
          setSubnets((known) => known ?? []);
        }
      },
    );
    return () => {
      active = false;
    };
  }, [isNew, round]);
  const { nets, suggested } = netsFor(subnets ?? [], detail);
  const mode: Mode = nets.length > 0 ? (wanted ?? "neu") : "vorhanden";
  const giving = isNew && mode === "neu";
  const net = netId === null ? suggested : (nets.find((row) => String(row.id) === netId) ?? null);
  const fresh = typed ?? net?.next_free ?? "";
  const [picked, setPicked] = useState<AddressItem | null>(null);
  const [purpose, setPurpose] = useState(entry?.purpose ?? "");
  const [port, setPort] = useState(entry?.port_id ? String(entry.port_id) : "");
  const [management, setManagement] = useState(entry?.management ?? false);
  const address = entry?.address ?? (giving ? fresh.trim() : (picked?.label ?? ""));
  const kind = entry?.kind ?? (giving ? "intern" : (picked?.kind ?? null));
  const state = useSave(() =>
    onSaved(
      entry
        ? `${address} ist gespeichert.`
        : giving
          ? `${address} ist vergeben und zugeordnet.`
          : `${address} ist zugeordnet.`,
    ),
  );
  const dirty = useDirty([picked?.id ?? "", netId, typed, purpose, port, String(management)]);
  const current = detail.addresses.find((item) => item.management && item !== entry);
  const missing = {
    id: "geraet-adresse",
    label: "Adresse",
    text: picked?.taken
      ? `Die Adresse gehört schon zu ${picked.taken}. Löse sie zuerst dort.`
      : "Wähl eine Adresse aus.",
  };
  const give = () =>
    state.save(
      [
        ...(net ? [] : [{ id: "geraet-netz", label: "Netz", text: "Wähl ein Netz aus." }]),
        ...(net && !fresh.trim()
          ? [{ id: "geraet-adresse-neu", label: "Neue Adresse", text: "Trag eine Adresse ein." }]
          : []),
      ],
      () =>
        giveAddress(detail.device.id, {
          subnet_id: net?.id ?? 0,
          address: fresh.trim(),
          port_id: port ? Number(port) : null,
          purpose: purpose.trim(),
          management,
        }).catch((problem: unknown) => {
          // Vielleicht war jemand schneller: die nächste freie neu holen
          setRound((current) => current + 1);
          throw problem;
        }),
    );
  return (
    <EditDialog
      title={entry ? `Adresse ${entry.address}` : `Adresse zu ${detail.device.name}`}
      narrow
      dirty={dirty}
      state={state}
      action={entry ? undefined : giving ? "Vergeben und zuordnen" : "Zuordnen"}
      onSubmit={() => {
        if (giving) {
          give();
          return;
        }
        const id = entry?.id ?? picked?.address_id;
        state.save(id && kind && !picked?.taken ? [] : [missing], () =>
          linkAddress(detail.device.id, kind ?? "intern", id ?? 0, {
            port_id: port ? Number(port) : null,
            purpose: kind === "intern" ? purpose.trim() : null,
            management: kind === "intern" && management,
          }),
        );
      }}
      onCancel={onCancel}
    >
      {isNew && !subnets && <Loading />}
      {isNew && subnets && <RequiredNote />}
      {isNew && nets.length > 0 && (
        <Segmented
          label="Welche Adresse?"
          wide
          value={mode}
          options={MODES}
          onChange={(value) => {
            setWanted(value);
            // Was schon eingetippt ist, bleibt
            if (value === "vorhanden" && picked?.kind === "intern" && !purpose) {
              setPurpose(picked.purpose);
            }
          }}
        />
      )}
      {giving && subnets && (
        <>
          <ListChoice
            id="geraet-netz"
            label="Netz"
            required
            unit="Netze"
            value={net ? String(net.id) : ""}
            options={nets.map((row) => ({
              id: row.id,
              label: row.name ? `${row.cidr} · ${row.name}` : row.cidr,
              detail: [row.site?.name, `${row.free} frei`].filter(Boolean).join(", "),
            }))}
            onChange={(value) => {
              setNetId(value);
              setTyped(null);
            }}
            error={problemFor(state.problems, "geraet-netz")}
          />
          {net && (
            <Field
              id="geraet-adresse-neu"
              label="Neue Adresse"
              required
              hint={
                net.next_free
                  ? `${net.next_free} ist die nächste freie. Sie heißt dann wie das Gerät: ${detail.device.name}.`
                  : "In diesem Netz ist außerhalb des DHCP-Bereichs nichts mehr frei."
              }
              error={problemFor(state.problems, "geraet-adresse-neu")}
            >
              {(control) => (
                <input
                  {...control}
                  type="text"
                  autoComplete="off"
                  maxLength={60}
                  value={fresh}
                  onChange={(event) => setTyped(event.target.value)}
                />
              )}
            </Field>
          )}
        </>
      )}
      {isNew && !giving && subnets && (
        <div className="field-wide">
          <ComboField<AddressItem>
            id="geraet-adresse"
            label="Adresse"
            required
            value={picked}
            onChange={(item) => {
              setPicked(item);
              setPurpose(item?.kind === "intern" ? item.purpose : "");
            }}
            search={searchAddresses}
            minLength={2}
            placeholder="Adresse oder Name …"
            hint={
              netsFailed && nets.length === 0 ? (
                "Deine Netze ließen sich nicht laden. Zur Wahl steht, was schon eingetragen ist; für eine neue Adresse öffne das Fenster noch einmal."
              ) : nets.length > 0 ? (
                "Zur Wahl steht, was unter „IP-Adressen“ schon eingetragen ist."
              ) : (
                <>
                  Zur Wahl steht, was schon eingetragen ist. Neue Adressen vergibt, wer das Netz
                  unter <Link to={NETZ_SUBNETS_PATH}>IP-Adressen</Link> pflegt.
                </>
              )
            }
            error={problemFor(state.problems, "geraet-adresse")}
            nothingFound={() => "Keine eingetragene Adresse gefunden."}
          />
        </div>
      )}
      {kind === "oeffentlich" ? (
        <p className="small field-wide">
          Den Zweck einer öffentlichen Adresse trägst du unter „Öffentliche IPs“ ein.
        </p>
      ) : (
        <PurposeField value={purpose} onChange={setPurpose} />
      )}
      <PortSelect ports={detail.ports} value={port} onChange={setPort} />
      {kind !== "oeffentlich" && (
        <label className="check-label field-wide">
          <input
            type="checkbox"
            className="check"
            checked={management}
            onChange={(event) => setManagement(event.target.checked)}
          />
          <span>
            Verwaltungsadresse des Geräts
            {management && current && (
              <span className="small"> (bisher {current.address}, die bleibt zugeordnet)</span>
            )}
          </span>
        </label>
      )}
    </EditDialog>
  );
}
