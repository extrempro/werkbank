import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { errorText, formatDateTime } from "../../api";
import { ComboField, type ComboItem } from "../../components/ComboField";
import { ConfirmButton } from "../../components/ConfirmDialog";
import { DetailSheet, type SheetPaging } from "../../components/DetailSheet";
import { Feedback, type FeedbackMessage } from "../../components/Feedback";
import {
  ErrorSummary,
  Field,
  problemFor,
  RequiredNote,
  Segmented,
  type Problem,
} from "../../components/Field";
import { FormDialog } from "../../components/FormDialog";
import { InfoTip } from "../../components/InfoTip";
import { Loading } from "../../components/Loading";
import { rowLink } from "../../components/rowLink";
import { setLeaveGuard, useSearchParam } from "../../router";
import { replaceParams } from "../monitoring/fortigate/params";
import {
  createPackage,
  deletePackage,
  fetchPackages,
  refreshPackages,
  searchGroups,
  updatePackage,
  PACKAGE_KIND_LABELS,
  type GroupHit,
  type Package,
  type PackageKind,
} from "./api";
import {
  LicensingHead,
  LicensingReadOnlyNote,
  PlannedSplitLines,
  ServiceList,
  serviceSummary,
  useCanEditLicensing,
} from "./shared";

interface GroupItem extends ComboItem {
  group: GroupHit;
}

function groupItem(group: GroupHit): GroupItem {
  return {
    id: group.oid,
    label: group.name,
    detail: [
      group.sku_names.length ? group.sku_names.join(", ") : "vergibt keine Lizenz",
      group.used ? "schon ein Paket" : "",
      group.software?.length ? "hängt an einer Software" : "",
    ]
      .filter(Boolean)
      .join(" · "),
    group,
  };
}

function PackageForm({
  pack,
  onSaved,
  onCancel,
}: {
  /** null: neues Paket */
  pack: Package | null;
  onSaved: (saved: Package, created: boolean) => void;
  onCancel: () => void;
}) {
  const [group, setGroup] = useState<GroupItem | null>(null);
  const [name, setName] = useState(pack?.name ?? "");
  const [note, setNote] = useState(pack?.note ?? "");
  const [kind, setKind] = useState<PackageKind>(pack?.kind ?? "basis");
  const [problems, setProblems] = useState<Problem[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const search = useCallback(
    (query: string) =>
      searchGroups(query.trim()).then((hits) => ({
        items: hits.map(groupItem),
        total: hits.length,
      })),
    [],
  );

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const found: Problem[] = [];
    if (!pack && !group) {
      found.push({ id: "lz-gruppe", label: "Lizenzgruppe", text: "Wähl die Gruppe aus Entra." });
    }
    if (!name.trim()) {
      found.push({ id: "lz-paketname", label: "Name", text: "Gib dem Paket einen Namen." });
    }
    setProblems(found);
    if (found.length) {
      return;
    }
    const body = { name: name.trim(), note: note.trim(), kind, sort: pack?.sort ?? 0 };
    setBusy(true);
    setError(null);
    (pack
      ? updatePackage(pack.id, body)
      : createPackage({ ...body, group_oid: group?.group.oid ?? "" })
    ).then(
      (saved) => {
        setLeaveGuard(null);
        onSaved(saved, pack === null);
      },
      (problem: unknown) => {
        setBusy(false);
        setError(errorText(problem, "Das Paket konnte nicht gespeichert werden."));
      },
    );
  };

  const dirty =
    group !== null ||
    name !== (pack?.name ?? "") ||
    note !== (pack?.note ?? "") ||
    kind !== (pack?.kind ?? "basis");

  return (
    <FormDialog
      narrow
      title={pack ? `${pack.name} bearbeiten` : "Paket anlegen"}
      sub={
        pack
          ? `Gruppe in Entra: ${pack.group_name}`
          : "Ein Paket ist eine Lizenzgruppe in Entra mit ihrer Lizenz und ihren Diensten."
      }
      dirty={dirty}
      busy={busy}
      error={error}
      onSubmit={submit}
      onClose={onCancel}
      actions={
        <button type="submit" className="button button-primary" disabled={busy}>
          {pack ? "Änderungen speichern" : "Paket anlegen"}
        </button>
      }
    >
      <RequiredNote />
      <ErrorSummary problems={problems} />
      <div className="form-grid">
        {!pack && (
          <ComboField<GroupItem>
            label="Lizenzgruppe in Entra"
            id="lz-gruppe"
            required
            minLength={2}
            placeholder="Name der Gruppe"
            hint="Gruppen, die eine Lizenz vergeben, stehen oben."
            error={problemFor(problems, "lz-gruppe")}
            search={search}
            nothingFound={(query) => `Keine Gruppe in Entra gefunden für „${query}“.`}
            value={group}
            onChange={(item) => {
              setGroup(item);
              if (item && !name.trim()) {
                setName(item.group.name);
              }
            }}
          />
        )}
        <Field
          label="Name"
          id="lz-paketname"
          required
          hint="Kurz, z. B. „E3 eingeschränkt“."
          error={problemFor(problems, "lz-paketname")}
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
        <Segmented<PackageKind>
          label="Art"
          info={<InfoTip term="lizenzen.paket-art" />}
          wide
          value={kind}
          options={[
            { value: "basis", label: "Basispaket, z. B. E3 oder F3" },
            { value: "zusatz", label: "Zusatzpaket, z. B. Entra ID P2" },
          ]}
          onChange={setKind}
          hint="Eine Stelle plant höchstens ein Basispaket und beliebig viele Zusatzpakete."
        />
        <Field label="Notiz" wide>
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
      </div>
      {group?.group.used && <p className="hint-box hint-bad">Diese Gruppe ist schon ein Paket.</p>}
      {!!group?.group.software?.length && (
        <p role="status" className="hint-box hint-warn">
          Diese Gruppe ist schon Lizenzgruppe{" "}
          {group.group.software.some(Boolean)
            ? `bei ${group.group.software.map((entry) => `„${entry}“`).join(", ")}`
            : "bei einer Software"}
          . Microsoft-Lizenzen führst du hier. Nimm die Gruppe dann bei der Software heraus, sonst
          gibt es zwei Listen und zwei Abgleiche.
        </p>
      )}
      <p className="form-effect">
        <strong>Wirkt auf:</strong> nur die Anzeige und Planung in der Werkbank. Gruppe, Lizenz und
        Dienste änderst du in Entra.
      </p>
    </FormDialog>
  );
}

function stellen(count: number): string {
  return count === 1 ? "1 Stelle" : `${count} Stellen`;
}

/** Was beim Löschen eines Pakets passiert, getrennt nach Stellen, Kontingenten und Konten. */
export function deleteText(pack: Package): string {
  const { other_packages: keep, quota_names: quotas, accounts } = pack.use;
  // In einer Übergabezeit zählt eine Stelle doppelt, verlieren kann sie das Paket nur einmal
  const positions = pack.use.positions - (pack.use.handovers ?? 0);
  const parts: string[] = [];
  if (positions > 0) {
    parts.push(
      `${stellen(positions)} ${positions === 1 ? "verliert" : "verlieren"} dieses Paket aus der Planung.`,
    );
    if (keep === positions) {
      parts.push(
        positions === 1 ? "Sie behält ihre anderen Pakete." : "Alle behalten ihre anderen Pakete.",
      );
    } else if (keep > 0) {
      parts.push(
        `${keep} davon ${keep === 1 ? "behält" : "behalten"} andere Pakete, ${positions - keep} ${positions - keep === 1 ? "plant" : "planen"} danach keine Lizenz mehr.`,
      );
    } else {
      parts.push(`${positions === 1 ? "Sie plant" : "Sie planen"} danach keine Lizenz mehr.`);
    }
  }
  if (quotas.length > 0) {
    parts.push(
      `Ohne Paket ${quotas.length === 1 ? "steht danach das Kontingent" : "stehen danach die Kontingente"} ${quotas.join(", ")}.`,
    );
  }
  if (accounts > 0) {
    parts.push(
      `${accounts === 1 ? "1 Konto ohne Stelle braucht" : `${accounts} Konten ohne Stelle brauchen`} eine neue Wahl.`,
    );
  }
  return [...parts, "Die Gruppe in Entra bleibt unverändert."].join(" ");
}

/** Ein Paket zum Ansehen, als Blatt von rechts. */
function PackageSheet({
  pack,
  canEdit,
  paging,
  onClose,
  onEdit,
  onDeleted,
  onMessage,
}: {
  pack: Package;
  canEdit: boolean;
  paging: SheetPaging;
  onClose: () => void;
  onEdit: () => void;
  onDeleted: () => void;
  onMessage: (message: FeedbackMessage) => void;
}) {
  const heading = useRef<HTMLHeadingElement>(null);
  // Beim Öffnen und Blättern auf die Überschrift, damit Vorleseprogramme den Wechsel melden
  useEffect(() => heading.current?.focus(), [pack.id]);
  return (
    <DetailSheet
      label={`Paket ${pack.name}`}
      onClose={onClose}
      paging={paging}
      foot={
        canEdit ? (
          <>
            <button type="button" className="button button-primary" onClick={onEdit}>
              Paket bearbeiten
            </button>
            <ConfirmButton
              className="button button-secondary button-danger detail-sheet-foot-end"
              confirm={{
                title: `Paket ${pack.name} löschen?`,
                text: deleteText(pack),
                action: "Löschen",
                danger: true,
              }}
              onConfirm={() =>
                deletePackage(pack.id).then(onDeleted, (problem: unknown) =>
                  onMessage({
                    kind: "alert",
                    text: errorText(problem, "Das Paket ließ sich nicht löschen."),
                  }),
                )
              }
            >
              Paket löschen
            </ConfirmButton>
          </>
        ) : undefined
      }
    >
      <div className="lz-sheet">
        <header>
          <h2 ref={heading} tabIndex={-1}>
            {pack.name}
          </h2>
          <p>
            <span className="pill pill-neutral">{PACKAGE_KIND_LABELS[pack.kind]}</span>
          </p>
        </header>
        {pack.fetch_error && <p className="hint-box hint-bad">{pack.fetch_error}</p>}
        <dl className="lz-numbers">
          <div>
            <dt>Geplant</dt>
            <dd className="kpi-number">{pack.planned}</dd>
          </div>
          <div>
            <dt>In der Gruppe</dt>
            <dd className="kpi-number">{pack.members ?? "–"}</dd>
          </div>
        </dl>
        <dl className="lz-lines">
          <dt>Lizenz</dt>
          <dd>{pack.sku_name || "–"}</dd>
          <dt>Gruppe in Entra</dt>
          <dd>{pack.group_name}</dd>
          <dt>Aus Entra gelesen</dt>
          <dd>{pack.fetched_at ? formatDateTime(pack.fetched_at) : "noch nicht"}</dd>
          {pack.note && (
            <>
              <dt>Notiz</dt>
              <dd>{pack.note}</dd>
            </>
          )}
        </dl>
        <PlannedSplitLines split={pack.use} />
        <section aria-labelledby="lz-paket-dienste">
          <h3 id="lz-paket-dienste">
            Dienste <InfoTip term="lizenzen.dienste" />
          </h3>
          <ServiceList services={pack.services} />
        </section>
      </div>
    </DetailSheet>
  );
}

/** M365 › Lizenzverwaltung › Pakete: Lizenzgruppen aus Entra. */
export function PackagesPage() {
  const canEdit = useCanEditLicensing();
  const [packages, setPackages] = useState<Package[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [editing, setEditing] = useState<Package | "neu" | null>(null);
  const [message, setMessage] = useState<FeedbackMessage | null>(null);
  const [refreshing, setRefreshing] = useState(false);

  useEffect(() => {
    let active = true;
    fetchPackages()
      .then((packs) => {
        if (active) {
          setPackages(packs);
        }
      })
      .catch(() => active && setFailed(true));
    return () => {
      active = false;
    };
  }, []);

  const rows = packages ?? [];
  const selected = Number(useSearchParam("auswahl")) || null;
  const index = rows.findIndex((pack) => pack.id === selected);
  const current = rows[index];
  // Zurück im Browser bei offener Maske: Sie gehört zum gewählten Paket und geht mit zu
  if (editing !== null && editing !== "neu" && editing.id !== selected) {
    setEditing(null);
  }
  const open = (id: number | null) => replaceParams({ auswahl: id === null ? "" : String(id) });
  const step = (by: number) => {
    const next = rows[index + by];
    return next ? () => open(next.id) : null;
  };

  const refresh = () => {
    setRefreshing(true);
    refreshPackages()
      .then((packs) => {
        setPackages(packs);
        setMessage({ kind: "status", text: "Die Pakete sind neu aus Entra gelesen." });
      })
      .catch((problem: unknown) =>
        setMessage({
          kind: "alert",
          text: errorText(problem, "Die Pakete konnten nicht gelesen werden."),
        }),
      )
      .finally(() => setRefreshing(false));
  };

  return (
    <div className="page page-wide">
      <LicensingHead
        title="Pakete"
        sub="Ein Paket ist eine Lizenzgruppe in Entra mit ihrer Lizenz und den eingeschalteten Diensten. Die Werkbank liest nur und ändert nichts in Entra."
        actions={
          canEdit && packages ? (
            <>
              <button
                type="button"
                className="button button-primary"
                onClick={() => {
                  setMessage(null);
                  setEditing("neu");
                }}
              >
                Paket anlegen
              </button>
              {packages.length > 0 && (
                <button
                  type="button"
                  className="button button-secondary"
                  disabled={refreshing}
                  onClick={refresh}
                >
                  {refreshing ? "Wird gelesen …" : "Aus Entra neu lesen"}
                </button>
              )}
            </>
          ) : undefined
        }
      />
      {failed && (
        <p role="alert" className="panel panel-empty">
          Die Pakete konnten nicht geladen werden.
        </p>
      )}
      {!failed && !packages && <Loading page />}
      <LicensingReadOnlyNote />
      {packages && packages.length === 0 && (
        <p className="panel panel-empty">
          Es gibt noch kein Paket. Leg für jede Lizenzgruppe in Entra ein Paket an.
        </p>
      )}
      {packages && packages.length > 0 && (
        <div
          className="table-wrap table-sticky card-wrap"
          tabIndex={0}
          role="region"
          aria-label="Pakete"
        >
          <table className="table-cards">
            <caption className="visually-hidden">Lizenzpakete</caption>
            <thead>
              <tr>
                <th scope="col">
                  Paket <InfoTip term="lizenzen.paket" />
                </th>
                <th scope="col">Lizenz</th>
                <th scope="col">
                  Dienste <InfoTip term="lizenzen.dienste" />
                </th>
                <th scope="col" className="number">
                  In der Gruppe
                </th>
                <th scope="col" className="number">
                  Geplant
                </th>
              </tr>
            </thead>
            <tbody>
              {packages.map((pack) => (
                <tr key={pack.id} {...rowLink({ onOpen: () => open(pack.id) })}>
                  <th scope="row">
                    <button
                      type="button"
                      className="button-link link-title row-title"
                      onClick={() => open(pack.id)}
                    >
                      {pack.name}
                    </button>
                    <span className="small tenant-part">
                      <span
                        className={pack.kind === "basis" ? "pill pill-neutral" : "pill pill-ok"}
                      >
                        {PACKAGE_KIND_LABELS[pack.kind]}
                      </span>
                    </span>
                    <span className="small budget-muted tenant-part">{pack.group_name}</span>
                    {pack.note && <span className="small tenant-part">{pack.note}</span>}
                    {pack.fetch_error && (
                      <span className="small tenant-part">
                        <span className="pill pill-bad">Hinweis</span> {pack.fetch_error}
                      </span>
                    )}
                  </th>
                  <td data-label="Lizenz">{pack.sku_name || "–"}</td>
                  <td data-label="Dienste">{serviceSummary(pack.services)}</td>
                  <td data-label="In der Gruppe" className="number">
                    {pack.members ?? "–"}
                    {pack.fetched_at && (
                      <span className="small budget-muted tenant-part">
                        Stand {formatDateTime(pack.fetched_at)}
                      </span>
                    )}
                  </td>
                  <td data-label="Geplant" className="number">
                    {pack.planned}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {current && (
        <PackageSheet
          key={`blatt-${current.id}`}
          pack={current}
          canEdit={canEdit}
          paging={{
            position: index + 1,
            total: rows.length,
            onPrev: step(-1),
            onNext: step(1),
          }}
          onClose={() => open(null)}
          onEdit={() => {
            setMessage(null);
            setEditing(current);
          }}
          onDeleted={() => {
            open(null);
            setPackages((entries) => (entries ?? []).filter((entry) => entry.id !== current.id));
            setMessage({ kind: "status", text: `${current.name} ist gelöscht.` });
          }}
          onMessage={setMessage}
        />
      )}
      {canEdit && editing !== null && (
        <PackageForm
          key={editing === "neu" ? "neu" : `maske-${editing.id}`}
          pack={editing === "neu" ? null : editing}
          onCancel={() => setEditing(null)}
          onSaved={(saved, created) => {
            setPackages((entries) =>
              [...(entries ?? []).filter((entry) => entry.id !== saved.id), saved].sort(
                (left, right) => left.sort - right.sort || left.name.localeCompare(right.name),
              ),
            );
            setEditing(null);
            setMessage({
              kind: "status",
              text: created
                ? `Das Paket ${saved.name} ist angelegt.`
                : `${saved.name} ist gespeichert.`,
            });
          }}
        />
      )}
      <Feedback message={message} onClose={() => setMessage(null)} />
    </div>
  );
}
