import { useEffect, useState, type FormEvent, type ReactNode } from "react";
import { errorText } from "../../api";
import { ColorChoice } from "../../components/ColorChoice";
import { CreateActions, CreatedNote } from "../../components/CreateActions";
import {
  ErrorSummary,
  Field,
  problemFor,
  RequiredNote,
  type Problem,
} from "../../components/Field";
import { FormDialog } from "../../components/FormDialog";
import { Loading } from "../../components/Loading";
import { useDirty } from "../../components/useDirty";
import { PALETTE_OPTIONS, paletteColor, type PaletteColor } from "../../palette";
import { setLeaveGuard } from "../../router";
import {
  onlyDepartment,
  PlaceFields,
  placementOf,
  placeOf,
  placeProblems,
  type PlaceOptions,
  type PlaceState,
} from "./PlaceFields";
import { keptOf, type Chosen } from "./ownArea";
import {
  applyFoundVlans,
  createVlan,
  fetchFoundVlans,
  updateVlan,
  vlanOf,
  type FoundVlan,
  type VlanOrigin,
  type Vlan,
  type VlanChoice,
} from "./vlansApi";

export const vlans = (count: number) => (count === 1 ? "1 VLAN" : `${count} VLANs`);

/** Ein VLAN trägt nur eine Abteilung, keine Stelle wie manche älteren Netze. */
function vlanPlace(vlan: Vlan | null, options: PlaceOptions): PlaceState {
  return placeOf(vlan && { ...vlan, responsible: onlyDepartment(vlan.department) }, options);
}

// --- Ein VLAN -------------------------------------------------------------------------------

/** Beim Anlegen darf die Farbe offen bleiben */
const COLORS_NEW = [
  { value: "" as const, label: "Automatisch", className: "auswahl-automatisch" },
  ...PALETTE_OPTIONS,
];

/** VLAN anlegen oder ändern (im Fenster). */
export function VlanForm({
  vlan,
  options,
  start,
  sub,
  notice = null,
  kept = null,
  allowNext = false,
  guard = false,
  onSaved,
  onCancel,
  onDelete,
}: {
  vlan: Vlan | null;
  options: PlaceOptions;
  /** Vorgabe beim Anlegen, z. B. vom Netz, für das es gebraucht wird */
  start?: PlaceState & { name: string };
  sub?: ReactNode;
  /** Rückmeldung zum eben angelegten VLAN */
  notice?: string | null;
  /** Bereich und Abteilung des eben angelegten Eintrags */
  kept?: Chosen | null;
  /** „Anlegen und nächstes eintragen“ anbieten */
  allowNext?: boolean;
  /** In der Maske dahinter steht noch Ungespeichertes */
  guard?: boolean;
  /** next: Die Maske bleibt für das nächste VLAN offen. */
  onSaved: (vlan: VlanChoice, next: boolean, kept: Chosen) => void;
  onCancel: () => void;
  onDelete?: () => void;
}) {
  const [number, setNumber] = useState(vlan ? String(vlan.number) : "");
  const [name, setName] = useState(vlan?.name ?? start?.name ?? "");
  const [color, setColor] = useState<PaletteColor | "">(vlan ? paletteColor(vlan.color) : "");
  const [note, setNote] = useState(vlan?.note ?? "");
  const [place, setPlace] = useState<PlaceState>(() =>
    start
      ? {
          area: start.area,
          site: start.site,
          department: start.department,
          ownDepartment: start.ownDepartment,
          former: null,
        }
      : { ...vlanPlace(vlan, options), ...kept },
  );
  const [problems, setProblems] = useState<Problem[]>([]);
  const [failure, setFailure] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const dirty = useDirty([number, name, color, note, JSON.stringify(place)]);

  const save = (next: boolean) => {
    const value = vlanOf(number);
    const found: Problem[] = [];
    if (!value) {
      found.push({
        id: "vlan-nummer",
        label: "Nummer",
        text: "Trag eine Zahl von 1 bis 4094 ein.",
      });
    }
    if (name.trim() === "") {
      found.push({ id: "vlan-name", label: "Name", text: "Gib dem VLAN einen Namen." });
    }
    found.push(...placeProblems(place, options, "vlan"));
    setProblems(found);
    if (found.length > 0 || !value) {
      return;
    }
    const input = {
      number: value,
      name: name.trim(),
      color: color || null,
      note,
      ...placementOf(place),
    };
    setBusy(true);
    setFailure(null);
    (vlan ? updateVlan(vlan.id, input) : createVlan(input))
      .then(({ id }) => {
        setLeaveGuard(null);
        onSaved(
          { id, number: value, name: input.name, site_id: input.site_id },
          next,
          keptOf(place),
        );
      })
      .catch((problem: unknown) => {
        setFailure(errorText(problem, "Das VLAN ließ sich nicht speichern."));
        setBusy(false);
      });
  };

  return (
    <FormDialog
      title={vlan ? `VLAN ${vlan.number} bearbeiten` : "VLAN anlegen"}
      sub={sub}
      dirty={dirty}
      guard={guard}
      busy={busy}
      error={failure}
      onClose={onCancel}
      onSubmit={(event) => {
        event.preventDefault();
        save(false);
      }}
      actions={
        !vlan && allowNext ? (
          <CreateActions
            label="VLAN anlegen"
            nextLabel="Anlegen und nächstes eintragen"
            busy={busy}
            onNext={() => save(true)}
          />
        ) : (
          <>
            <button type="submit" className="button button-primary" disabled={busy}>
              {vlan ? "Änderungen speichern" : "VLAN anlegen"}
            </button>
            {onDelete && (
              <button
                type="button"
                className="button button-secondary button-danger"
                disabled={busy}
                onClick={onDelete}
              >
                VLAN löschen
              </button>
            )}
          </>
        )
      }
    >
      <CreatedNote text={notice} />
      <RequiredNote />
      <ErrorSummary problems={problems} />
      <div className="form-grid">
        <Field
          label="Nummer"
          id="vlan-nummer"
          required
          hint="1 bis 4094."
          error={problemFor(problems, "vlan-nummer")}
        >
          {(control) => (
            <input
              {...control}
              type="text"
              inputMode="numeric"
              value={number}
              maxLength={4}
              autoComplete="off"
              onChange={(event) => setNumber(event.target.value)}
            />
          )}
        </Field>
        <Field
          label="Name"
          id="vlan-name"
          required
          hint="Wofür das VLAN da ist, z. B. „Telefone“."
          error={problemFor(problems, "vlan-name")}
        >
          {(control) => (
            <input
              {...control}
              type="text"
              value={name}
              maxLength={120}
              autoComplete="off"
              onChange={(event) => setName(event.target.value)}
            />
          )}
        </Field>
      </div>
      <PlaceFields
        kind="vlan"
        place={place}
        options={options}
        problems={problems}
        onChange={setPlace}
      />
      <ColorChoice<PaletteColor | "">
        legend="Farbe"
        value={color}
        options={vlan ? PALETTE_OPTIONS : COLORS_NEW}
        onChange={setColor}
        hint="Daran findest du das VLAN an den Anschlüssen der Switches wieder. Die Nummer steht immer dabei."
      />
      <Field label="Notiz (freiwillig)" wide>
        {(control) => (
          <textarea
            {...control}
            rows={3}
            value={note}
            maxLength={2000}
            onChange={(event) => setNote(event.target.value)}
          />
        )}
      </Field>
    </FormDialog>
  );
}

// --- Aus der Firewall oder von den Switches ---------------------------------------------------

const ORIGINS: Record<
  VlanOrigin,
  { title: string; sub: string; action: string; failed: string; none: string; all: string }
> = {
  firewall: {
    title: "VLANs aus der Firewall übernehmen",
    sub: "Aus dem letzten FortiGate-Abruf, auch VLANs ohne eigenes Netz.",
    action: "übernehmen",
    failed: "Die VLANs der Firewall konnten nicht geladen werden.",
    none: "Der letzte Abruf enthält kein VLAN.",
    all: "Alle VLANs der Firewall sind hier schon eingetragen.",
  },
  switches: {
    title: "VLANs der Switches anlegen",
    sub: "Gelesen, aber noch nicht in der Liste. Gib ihnen Namen, dann lassen sich die Anschlüsse übernehmen.",
    action: "anlegen",
    failed: "Die gelesenen VLANs konnten nicht geladen werden.",
    none: "Kein Switch meldet ein VLAN.",
    all: "Alle gelesenen VLANs sind hier schon eingetragen.",
  },
};

/** Gibt es die Nummer dort schon? Ohne Standort soll das VLAN überall gelten. */
function taken(vlan: FoundVlan, site: string): boolean {
  return (
    vlan.everywhere || (site === "" ? vlan.sites.length > 0 : vlan.sites.includes(Number(site)))
  );
}

/** Gefundene VLANs anlegen: wohin, dann wählen und Namen prüfen. */
export function FoundVlans({
  origin,
  options,
  start = [],
  site = null,
  onDone,
  onCancel,
}: {
  origin: VlanOrigin;
  options: PlaceOptions;
  /** Nummern, die schon angehakt sind */
  start?: number[];
  /** Standort, der schon gewählt ist */
  site?: number | null;
  onDone: (count: number) => void;
  onCancel: () => void;
}) {
  const [found, setFound] = useState<FoundVlan[] | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [picked, setPicked] = useState<number[]>(start);
  const [names, setNames] = useState<Record<number, string>>({});
  const [place, setPlace] = useState(() => ({
    ...placeOf(null, options),
    ...(site !== null && { site: String(site) }),
  }));
  const [problems, setProblems] = useState<Problem[]>([]);
  const [failure, setFailure] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let active = true;
    fetchFoundVlans(origin).then(
      (rows) => active && setFound(rows),
      (problem: unknown) => active && setFailed(errorText(problem, ORIGINS[origin].failed)),
    );
    return () => {
      active = false;
    };
  }, [origin]);

  const open = (found ?? []).filter((vlan) => !taken(vlan, place.site));
  const known = (found ?? []).filter((vlan) => taken(vlan, place.site));
  // Nach einem Wechsel des Standorts zählt nur, was dort noch fehlt
  const chosen = open.filter((vlan) => picked.includes(vlan.number));
  const nameOf = (vlan: FoundVlan) => names[vlan.number] ?? vlan.name;

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const missing = [
      ...placeProblems(place, options, "vlan"),
      ...chosen
        .filter((vlan) => nameOf(vlan).trim() === "")
        .map((vlan) => ({
          id: `fw-vlan-${vlan.number}`,
          label: `VLAN ${vlan.number}`,
          text: "Der Name fehlt.",
        })),
    ];
    setProblems(missing);
    if (missing.length > 0 || chosen.length === 0) {
      return;
    }
    setBusy(true);
    setFailure(null);
    applyFoundVlans(
      origin,
      chosen.map((vlan) => ({ number: vlan.number, name: nameOf(vlan).trim() })),
      placementOf(place),
    ).then(
      ({ count }) => {
        setLeaveGuard(null);
        onDone(count);
      },
      (problem: unknown) => {
        setFailure(errorText(problem, "Die VLANs ließen sich nicht übernehmen."));
        setBusy(false);
      },
    );
  };

  return (
    <FormDialog
      title={ORIGINS[origin].title}
      sub={ORIGINS[origin].sub}
      wide
      dirty={chosen.length > 0}
      busy={busy}
      error={failure ?? failed}
      onClose={onCancel}
      onSubmit={submit}
      actions={
        <button
          type="submit"
          className="button button-primary"
          disabled={chosen.length === 0 || busy}
        >
          {[chosen.length > 0 && vlans(chosen.length), ORIGINS[origin].action]
            .filter(Boolean)
            .join(" ")}
        </button>
      }
    >
      <ErrorSummary problems={problems} />
      <PlaceFields
        kind="vlan"
        place={place}
        options={options}
        problems={problems}
        onChange={setPlace}
      />
      <section className="field-wide" aria-labelledby="fw-vlans">
        <h3 id="fw-vlans">VLANs</h3>
        {!found && !failed && <Loading />}
        {found && open.length === 0 && (
          <p className="small">{found.length === 0 ? ORIGINS[origin].none : ORIGINS[origin].all}</p>
        )}
        {open.length > 0 && (
          <>
            <p>
              <button
                type="button"
                className="button button-ghost"
                onClick={() =>
                  setPicked(chosen.length < open.length ? open.map((vlan) => vlan.number) : [])
                }
              >
                {chosen.length < open.length ? `Alle ${open.length} wählen` : "Auswahl aufheben"}
              </button>
            </p>
            <ul className="net-fw-list">
              {open.map((vlan) => (
                <li key={vlan.number}>
                  <label className="check-label">
                    <input
                      type="checkbox"
                      className="check"
                      checked={picked.includes(vlan.number)}
                      onChange={(event) =>
                        setPicked((current) =>
                          event.target.checked
                            ? [...current, vlan.number]
                            : current.filter((entry) => entry !== vlan.number),
                        )
                      }
                    />
                    <span>
                      VLAN {vlan.number}
                      <span className="small budget-muted net-fw-source">
                        {vlan.sources.slice(0, 3).join(", ")}
                        {vlan.sources.length > 3 && ` + ${vlan.sources.length - 3} weitere`}
                      </span>
                    </span>
                  </label>
                  {picked.includes(vlan.number) && (
                    <Field
                      label="Name"
                      id={`fw-vlan-${vlan.number}`}
                      required
                      wide
                      error={problemFor(problems, `fw-vlan-${vlan.number}`)}
                    >
                      {(control) => (
                        <input
                          {...control}
                          type="text"
                          value={nameOf(vlan)}
                          maxLength={120}
                          onChange={(event) =>
                            setNames((current) => ({
                              ...current,
                              [vlan.number]: event.target.value,
                            }))
                          }
                        />
                      )}
                    </Field>
                  )}
                </li>
              ))}
            </ul>
          </>
        )}
        {known.length > 0 && (
          <p className="small budget-muted">
            {place.site ? "An diesem Standort" : "Überall oder an einem Standort"} schon
            eingetragen: {known.map((vlan) => vlan.number).join(", ")}.
          </p>
        )}
      </section>
    </FormDialog>
  );
}
