import { DeptTag } from "../../components/DeptTag";
import { Fragment, useCallback, useEffect, useState, type FormEvent } from "react";
import { errorText } from "../../api";
import { ComboField, type ComboItem } from "../../components/ComboField";
import { useConfirm } from "../../components/ConfirmDialog";
import { Feedback, type FeedbackMessage } from "../../components/Feedback";
import {
  ErrorSummary,
  Field,
  problemFor,
  RequiredNote,
  type Problem,
} from "../../components/Field";
import { FormDialog } from "../../components/FormDialog";
import { Icon } from "../../components/Icon";
import { IconButton } from "../../components/IconButton";
import { InfoTip } from "../../components/InfoTip";
import { Link } from "../../components/Link";
import { ListChoice } from "../../components/ListChoice";
import { Loading } from "../../components/Loading";
import { PersonName } from "../../components/PersonName";
import { rowLink } from "../../components/rowLink";
import { useDirty } from "../../components/useDirty";
import {
  NETZ_SUBNETS_PATH,
  NETZ_VLANS_PATH,
  RACK_DEVICES_PATH,
  RACKS_PATH,
} from "../../navigation";
import { setLeaveGuard, useSearchParam } from "../../router";
import { replaceParams } from "../monitoring/fortigate/params";
import { netze } from "./SubnetForms";
import { vlans } from "./VlanForms";
import {
  createNetArea,
  deleteNetArea,
  fetchNetAreas,
  updateNetArea,
  type NetArea,
  type NetAreaGrant,
  type NetAreasData,
} from "./subnetsApi";

interface Target extends ComboItem {
  id: string;
}

const racks = (count: number) => (count === 1 ? "1 Rack" : `${count} Racks`);
const devices = (count: number) => (count === 1 ? "1 Gerät" : `${count} Geräte`);
const uebergeordnete = (count: number) =>
  count === 1 ? "1 übergeordnetes Netz" : `${count} übergeordnete Netze`;
const accessPoints = (count: number) => (count === 1 ? "1 Access Point" : `${count} Access Points`);

/** Einträge ohne Bereich: Jede Zahl führt zur Liste, die nur sie zeigt. */
function UnassignedLinks({ data, openRacks }: { data: NetAreasData; openRacks: boolean }) {
  const lists = [
    { path: NETZ_SUBNETS_PATH, count: data.unassigned, text: netze, open: true },
    {
      path: NETZ_SUBNETS_PATH,
      // Nur in dieser Ansicht stehen sie in der Liste
      view: "&gruppe=uebergeordnet",
      count: data.unassigned_parents,
      text: uebergeordnete,
      open: true,
    },
    { path: NETZ_VLANS_PATH, count: data.unassigned_vlans, text: vlans, open: true },
    { path: RACKS_PATH, count: data.unassigned_racks, text: racks, open: openRacks },
    { path: RACK_DEVICES_PATH, count: data.unassigned_devices, text: devices, open: openRacks },
  ].filter(({ count }) => count > 0);
  return lists.map(({ path, view = "", count, text, open }, index) => (
    <Fragment key={`${path}-${index}`}>
      {index > 0 && ", "}
      {open ? <Link to={`${path}?ansicht=ohne-bereich${view}`}>{text(count)}</Link> : text(count)}
    </Fragment>
  ));
}

const keyOf = (grant: NetAreaGrant) =>
  grant.kind === "person" ? `u:${grant.user_id}` : `p:${grant.profile_id}`;

function GrantName({ grant, link }: { grant: NetAreaGrant; link: boolean }) {
  return (
    <>
      {grant.kind === "person" ? (
        <PersonName name={grant.name} oid={grant.oid} link={link} />
      ) : (
        `Profil ${grant.name}`
      )}
      {!grant.effective && (
        <div className="small">ohne Recht „Netz“ oder „Racks &amp; Kabel“, wirkt nicht</div>
      )}
    </>
  );
}

function AreaForm({
  area,
  data,
  onSaved,
  onCancel,
  onDelete,
}: {
  area: NetArea | null;
  data: NetAreasData;
  onSaved: (data: NetAreasData, text: string) => void;
  onCancel: () => void;
  onDelete?: () => void;
}) {
  const [name, setName] = useState(area?.name ?? "");
  const [note, setNote] = useState(area?.note ?? "");
  const [grants, setGrants] = useState<NetAreaGrant[]>(area?.grants ?? []);
  const before = String(area?.department?.id ?? "");
  const [department, setDepartment] = useState(before);
  const [problems, setProblems] = useState<Problem[]>([]);
  const [failure, setFailure] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const dirty = useDirty([name, note, department, grants.map(keyOf)]);
  const first = !area && data.areas.length === 0;

  const search = useCallback(
    (query: string) => {
      const needle = query.trim().toLocaleLowerCase("de");
      const all: Target[] = [
        ...data.profiles.map((entry) => ({
          id: `p:${entry.id}`,
          label: entry.name,
          detail: "Profil",
        })),
        ...data.people.map((entry) => ({
          id: `u:${entry.id}`,
          label: entry.name,
          detail: "Person",
        })),
      ];
      const hits = all.filter((item) => item.label.toLocaleLowerCase("de").includes(needle));
      return Promise.resolve({ items: hits.slice(0, 20), total: hits.length });
    },
    [data],
  );
  const add = (item: Target | null) => {
    if (!item) {
      return;
    }
    const id = item.id.slice(2);
    const person = item.id.startsWith("u:")
      ? data.people.find((entry) => entry.id === id)
      : undefined;
    setGrants((current) => [
      ...current,
      {
        kind: person ? "person" : "profil",
        user_id: person ? id : null,
        oid: person?.oid ?? null,
        profile_id: person ? null : Number(id),
        name: item.label,
        effective: true,
      },
    ]);
  };

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const found: Problem[] =
      name.trim() === ""
        ? [{ id: "bereich-name", label: "Name", text: "Gib dem Bereich einen Namen." }]
        : [];
    setProblems(found);
    if (found.length > 0) {
      return;
    }
    const input = {
      name: name.trim(),
      note: note.trim(),
      department_id: department ? Number(department) : null,
      grants: grants.map((grant) => ({ user_id: grant.user_id, profile_id: grant.profile_id })),
    };
    setBusy(true);
    setFailure(null);
    (area ? updateNetArea(area.id, input) : createNetArea(input)).then(
      (result) => {
        setLeaveGuard(null);
        onSaved(result, `Der Bereich „${input.name}“ ist ${area ? "gespeichert" : "angelegt"}.`);
      },
      (problem: unknown) => {
        setFailure(errorText(problem, "Der Bereich ließ sich nicht speichern."));
        setBusy(false);
      },
    );
  };

  return (
    <FormDialog
      title={area ? `Bereich „${area.name}“ bearbeiten` : "Bereich anlegen"}
      narrow
      dirty={dirty}
      busy={busy}
      error={failure}
      onClose={onCancel}
      onSubmit={submit}
      actions={
        <>
          <button type="submit" className="button button-primary" disabled={busy}>
            {area ? "Änderungen speichern" : "Bereich anlegen"}
          </button>
          {onDelete && (
            <button
              type="button"
              className="button button-secondary button-danger"
              disabled={busy}
              onClick={onDelete}
            >
              Bereich löschen
            </button>
          )}
        </>
      }
    >
      {first && (
        <p className="hint-box hint-warn field-wide">
          Das ist der erste Bereich. Danach ändert jemand mit „Pflegen“ interne Netze, VLANs, Racks
          und Geräte nur noch in Bereichen, die für ihn oder sie freigegeben sind. Einträge ohne
          Bereich pflegt dann nur, wer „Verwalten“ hat, und beim Anlegen und Bearbeiten ist der
          Bereich Pflicht.
        </p>
      )}
      <RequiredNote />
      <ErrorSummary problems={problems} />
      <Field
        label="Name"
        id="bereich-name"
        required
        wide
        hint="Meist eine Abteilung, z. B. „Haustechnik“."
        error={problemFor(problems, "bereich-name")}
      >
        {(control) => (
          <input
            {...control}
            type="text"
            value={name}
            maxLength={80}
            onChange={(event) => setName(event.target.value)}
          />
        )}
      </Field>
      <Field label="Notiz (freiwillig)" wide>
        {(control) => (
          <input
            {...control}
            type="text"
            value={note}
            maxLength={300}
            onChange={(event) => setNote(event.target.value)}
          />
        )}
      </Field>
      {data.departments.length > 0 && (
        <ListChoice
          id="bereich-abteilung"
          label="Zuständige Abteilung (freiwillig)"
          none="keine Abteilung"
          hint={
            area && department !== before
              ? "Gilt für neue Einträge. Was schon im Bereich steht, behält seine Abteilung."
              : "Ist unter „Zuständig“ vorausgewählt, wenn jemand in diesem Bereich etwas anlegt oder importiert. Rechte entstehen daraus nicht."
          }
          unit="Abteilungen"
          placeholder="Name der Abteilung …"
          options={data.departments.map((entry) => ({ id: entry.id, label: entry.name }))}
          value={department}
          onChange={setDepartment}
        />
      )}
      <section className="field-wide" aria-labelledby="bereich-wer">
        <h3 id="bereich-wer">Wer den Bereich pflegt</h3>
        {grants.length > 0 && (
          <ul className="net-grants">
            {grants.map((grant) => (
              <li key={keyOf(grant)}>
                <div>
                  <GrantName grant={grant} link={false} />
                </div>
                <IconButton
                  icon="schliessen"
                  variant="ghost"
                  small
                  label={`${grant.name} entfernen`}
                  onClick={() =>
                    setGrants((current) => current.filter((item) => keyOf(item) !== keyOf(grant)))
                  }
                />
              </li>
            ))}
          </ul>
        )}
        <ComboField<Target>
          label="Person oder Profil hinzufügen"
          value={null}
          onChange={add}
          search={search}
          exclude={grants.map(keyOf)}
          placeholder="Name …"
          hint="Braucht dazu das Recht „Netz“ oder „Racks & Kabel“, „Lesen“ genügt. Bei einem Profil pflegen alle, die es haben."
          nothingFound={() => "Kein Profil und keine Person gefunden."}
        />
      </section>
    </FormDialog>
  );
}

/** IT-Bestand › Verwaltung › Pflegebereiche: wer welche Netze, Racks und Geräte pflegt (nur „Verwalten“). */
export function NetAreasPage({
  openRacks = true,
}: {
  /** Darf die Person Racks und Geräte öffnen? Bereiche pflegt auch, wer nur „Netz“ hat */
  openRacks?: boolean;
}) {
  const [data, setData] = useState<NetAreasData | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [message, setMessage] = useState<FeedbackMessage | null>(null);
  const [ask, confirmDialog] = useConfirm();
  const selected = useSearchParam("auswahl");

  useEffect(() => {
    let active = true;
    fetchNetAreas().then(
      (result) => active && setData(result),
      (problem: unknown) =>
        active && setFailed(errorText(problem, "Die Bereiche konnten nicht geladen werden.")),
    );
    return () => {
      active = false;
    };
  }, []);

  const open = (value: string) => replaceParams({ auswahl: value });
  const close = () => replaceParams({ auswahl: "" });
  const area = data?.areas.find((entry) => String(entry.id) === selected) ?? null;
  const done = (result: NetAreasData, text: string) => {
    setData(result);
    close();
    setMessage({ kind: "status", text });
  };
  const remove = (entry: NetArea) =>
    ask(
      {
        title: `Bereich „${entry.name}“ löschen?`,
        text:
          data?.areas.length === 1
            ? "Es ist der letzte Bereich. Danach pflegt wieder jede Person mit „Pflegen“ alle internen Netze, VLANs, Racks und Geräte."
            : "Wer nur darüber etwas pflegen durfte, kann es danach nicht mehr.",
        action: "Löschen",
        danger: true,
      },
      () =>
        deleteNetArea(entry.id).then(
          (result) => {
            setLeaveGuard(null);
            done(result, `Der Bereich „${entry.name}“ ist gelöscht.`);
          },
          (problem: unknown) =>
            setMessage({
              kind: "alert",
              text: errorText(problem, "Der Bereich ließ sich nicht löschen."),
            }),
        ),
    );

  return (
    <div className="page page-wide">
      <header className="page-head project-head">
        <div>
          <p className="module-label">IT-Bestand · Verwaltung</p>
          <h1>Pflegebereiche</h1>
          <p className="page-sub">
            Wer welche internen Netze, VLANs, Racks und Geräte pflegt. Lesen dürfen alle mit dem
            Recht „Netz“ jedes Netz und VLAN und mit „Racks &amp; Kabel“ jedes Rack.{" "}
            <InfoTip term="netz.bereich" />
          </p>
        </div>
        {data && (
          <button
            type="button"
            className="button button-primary with-icon"
            onClick={() => open("neu")}
          >
            <Icon name="plus" small />
            Bereich anlegen
          </button>
        )}
      </header>
      {failed && (
        <p role="alert" className="panel panel-empty">
          {failed}
        </p>
      )}
      {!data && !failed && <Loading page />}
      {data && data.areas.length === 0 && (
        <p className="panel panel-empty">
          Noch kein Bereich. Solange das so ist, pflegt jede Person mit „Pflegen“ alle internen
          Netze, VLANs, Racks und Geräte.
        </p>
      )}
      {data &&
        data.areas.length > 0 &&
        data.unassigned +
          data.unassigned_parents +
          data.unassigned_vlans +
          data.unassigned_racks +
          data.unassigned_devices >
          0 && (
          <p className="hint-box hint-warn">
            Zu keinem Bereich gehören: <UnassignedLinks data={data} openRacks={openRacks} />.
            Pflegen kann sie nur, wer „Verwalten“ hat, und beim nächsten Bearbeiten ist der Bereich
            Pflicht. In der Liste ordnest du mehrere auf einmal zu: ankreuzen, „Bearbeiten“,
            „Bereich“.
          </p>
        )}
      {data && data.areas.length > 0 && (
        <>
          <p role="status" className="small budget-muted">
            {data.areas.length === 1 ? "1 Bereich" : `${data.areas.length} Bereiche`}
          </p>
          <div className="table-wrap card-wrap table-sticky">
            <table className="table-cards">
              <caption className="visually-hidden">Bereiche</caption>
              <thead>
                <tr>
                  <th scope="col">Bereich</th>
                  <th scope="col">Zuständige Abteilung</th>
                  <th scope="col">Darin</th>
                  <th scope="col">Pflegen dürfen</th>
                </tr>
              </thead>
              <tbody>
                {data.areas.map((entry) => (
                  <tr key={entry.id} {...rowLink({ onOpen: () => open(String(entry.id)) })}>
                    <th scope="row">
                      <button
                        type="button"
                        className="button-link link-title row-title dns-wrap"
                        onClick={() => open(String(entry.id))}
                      >
                        {entry.name}
                      </button>
                      {entry.note && <div className="cell-sub">{entry.note}</div>}
                    </th>
                    <td data-label="Zuständige Abteilung">
                      <DeptTag department={entry.department} none="keine" />
                    </td>
                    <td data-label="Darin">
                      {netze(entry.subnets)}, {vlans(entry.vlans)}
                      <div className="cell-sub">
                        {entry.parents > 0 && `${uebergeordnete(entry.parents)}, `}
                        {racks(entry.racks)}, {devices(entry.devices)}
                        {entry.access_points > 0 && `, ${accessPoints(entry.access_points)}`}
                      </div>
                    </td>
                    <td data-label="Pflegen dürfen">
                      {entry.grants.length === 0 ? (
                        <span className="budget-muted">nur „Verwalten“</span>
                      ) : (
                        <ul className="net-grants-cell">
                          {entry.grants.slice(0, 3).map((grant) => (
                            <li key={keyOf(grant)}>
                              <GrantName grant={grant} link={false} />
                            </li>
                          ))}
                          {entry.grants.length > 3 && (
                            <li className="small">+ {entry.grants.length - 3} weitere</li>
                          )}
                        </ul>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
      {data && (selected === "neu" || area) && (
        <AreaForm
          key={selected}
          area={area}
          data={data}
          onCancel={close}
          onSaved={done}
          onDelete={area ? () => remove(area) : undefined}
        />
      )}
      {confirmDialog}
      <Feedback message={message} onClose={() => setMessage(null)} />
    </div>
  );
}
