import { useState } from "react";
import { useConfirm } from "../../components/ConfirmDialog";
import { ComboField } from "../../components/ComboField";
import { problemFor, RequiredNote } from "../../components/Field";
import type { FeedbackMessage } from "../../components/Feedback";
import { InfoTip } from "../../components/InfoTip";
import { Link } from "../../components/Link";
import { NameList } from "../../components/NameList";
import { useDirty } from "../../components/useDirty";
import { errorText } from "../../api";
import { NETZ_SUBNETS_PATH } from "../../navigation";
import { PortSelect } from "../network/DeviceLinkField";
import { PurposeField } from "../network/PurposeField";
import { ipPath } from "../network/ipsApi";
import { subnetPath } from "../network/subnetsApi";
import {
  devicePath,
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

/** Adresse zuordnen oder Zweck, Anschluss und Verwaltungsadresse ändern (im Fenster). */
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
  const [picked, setPicked] = useState<AddressItem | null>(null);
  const [purpose, setPurpose] = useState(entry?.purpose ?? "");
  const [port, setPort] = useState(entry?.port_id ? String(entry.port_id) : "");
  const [management, setManagement] = useState(entry?.management ?? false);
  const address = entry?.address ?? picked?.label ?? "";
  const kind = entry?.kind ?? picked?.kind ?? null;
  const state = useSave(() =>
    onSaved(entry ? `${address} ist gespeichert.` : `${address} ist zugeordnet.`),
  );
  const dirty = useDirty([picked?.id ?? "", purpose, port, String(management)]);
  const current = detail.addresses.find((item) => item.management && item !== entry);
  const missing = {
    id: "geraet-adresse",
    label: "Adresse",
    text: picked?.taken
      ? `Die Adresse gehört schon zu ${picked.taken}. Löse sie zuerst dort.`
      : "Wähl eine Adresse aus.",
  };
  return (
    <EditDialog
      title={entry ? `Adresse ${entry.address}` : `Adresse zu ${detail.device.name}`}
      narrow
      dirty={dirty}
      state={state}
      action={entry ? undefined : "Zuordnen"}
      onSubmit={() => {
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
      {!entry && (
        <>
          <RequiredNote />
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
                <>
                  Zur Wahl steht, was schon eingetragen ist. Neue Adressen vergibst du unter{" "}
                  <Link to={NETZ_SUBNETS_PATH}>IP-Adressen</Link>.
                </>
              }
              error={problemFor(state.problems, "geraet-adresse")}
              nothingFound={() => "Keine eingetragene Adresse gefunden."}
            />
          </div>
        </>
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
