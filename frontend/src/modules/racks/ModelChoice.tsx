import { useEffect, useState } from "react";
import { errorText } from "../../api";
import type { Problem } from "../../components/Field";
import { FixedChoice, ListChoice } from "../../components/ListChoice";
import {
  previewModel,
  type Catalog,
  type Device,
  type DeviceDetail,
  type ModelChange,
  type RackModel,
} from "./api";
import { heText } from "./layout";
import { hasVlans } from "./portVlans";
import { Loading } from "../../components/Loading";

/** Modell eines vorhandenen Geräts, wie es gerade im Fenster steht */
export interface ModelDraft {
  /** Kennung als Text; leer: keins gewählt */
  id: string;
  /** Auch Art, Höhe, Tiefe und Anschlüsse des Modells übernehmen */
  take: boolean;
}

const byName = (models: readonly RackModel[], name: string) =>
  models.find((entry) => entry.name.toLowerCase() === name.toLowerCase()) ??
  models.find((entry) => entry.old_names.includes(name.toLowerCase()));

/** Das Gerät kennt nur den Namen seines Modells. */
export const modelOf = (device: Device, catalog: Catalog): ModelDraft => ({
  id: String(byName(catalog.models, device.model)?.id ?? ""),
  take: false,
});

/** Vorschau des Servers zum gewählten Modell; eine veraltete Antwort zählt nicht. */
export function useModelChange(device: number, model: string) {
  const [answer, setAnswer] = useState<{
    model: string;
    change: ModelChange | null;
    failure: string;
  } | null>(null);
  useEffect(() => {
    if (!model) {
      return;
    }
    let active = true;
    previewModel(device, Number(model)).then(
      (change) => active && setAnswer({ model, change, failure: "" }),
      (problem: unknown) =>
        active &&
        setAnswer({
          model,
          change: null,
          failure: errorText(problem, "Die Vorschau ließ sich nicht laden."),
        }),
    );
    return () => {
      active = false;
    };
  }, [device, model]);
  return answer?.model === model ? answer : null;
}

type Preview = ReturnType<typeof useModelChange>;

export function modelChangeProblems(draft: ModelDraft, preview: Preview): Problem[] {
  if (!draft.take) {
    return [];
  }
  const text = preview
    ? preview.failure || preview.change?.problem
    : "Die Vorschau lädt noch. Versuch es gleich noch einmal.";
  return text ? [{ id: "geraet-modell", label: "Modell", text }] : [];
}

/** Ohne Wahl bleibt nur ein Name, zu dem es kein Rack-Modell gibt; sonst hat das Gerät keins mehr. */
export function modelChangeInput(
  draft: ModelDraft,
  preview: Preview,
  { model }: Device,
  { models }: Catalog,
) {
  const change = draft.take ? preview?.change : null;
  return {
    model: draft.id || byName(models, model) ? "" : model,
    model_id: draft.id ? Number(draft.id) : null,
    model_ports: change?.same === false,
    preview: change?.token ?? "",
  };
}

/** Höhe steht als Text da, wie sie im Fenster eingetragen ist */
export interface SizeDraft {
  units: string;
  half: boolean;
}

const sizeText = ({ units, half }: SizeDraft) => `${units} HE, ${half ? "halbe" : "ganze"} Tiefe`;

/** Modell wählen und entscheiden, ob das Gerät auch dessen Größe und Anschlüsse bekommt. */
export function ModelChoice({
  detail,
  catalog,
  draft,
  preview,
  size,
  error,
  onChange,
}: {
  detail: DeviceDetail;
  catalog: Catalog;
  draft: ModelDraft;
  preview: Preview;
  /** Was gerade im Fenster steht */
  size: SizeDraft;
  error: string | null;
  onChange: (draft: ModelDraft) => void;
}) {
  const { device } = detail;
  const known = byName(catalog.models, device.model);
  const unknown = device.model !== "" && !known;
  const chosen = catalog.models.find((entry) => String(entry.id) === draft.id);
  const differs =
    chosen !== undefined &&
    (chosen.kind !== device.kind ||
      chosen.units !== device.units ||
      chosen.half_depth !== device.half_depth ||
      preview?.change?.same === false);
  return (
    <>
      <ListChoice
        id="geraet-modell"
        label="Modell (freiwillig)"
        hint={
          unknown
            ? `Bisher steht hier „${device.model}“, dazu gibt es kein Rack-Modell. Ohne Wahl bleibt der Name so.`
            : undefined
        }
        error={error}
        unit="Modelle"
        placeholder="Modell oder Art …"
        none={unknown ? `„${device.model}“ behalten` : "Kein Modell"}
        options={catalog.models.map((entry) => ({
          id: entry.id,
          label: entry.name,
          detail: [`${entry.kind_text}, ${heText(entry.units)} HE`, entry.ports_text]
            .filter(Boolean)
            .join(" · "),
        }))}
        value={draft.id}
        onChange={(id) => onChange({ id, take: id !== "" && id !== String(known?.id) })}
      />
      {chosen && (draft.take || differs) && (
        <FixedChoice<"alles" | "name">
          label="Vom Modell übernehmen"
          wide
          value={draft.take ? "alles" : "name"}
          options={[
            { value: "alles", label: "Größe und Anschlüsse" },
            { value: "name", label: "nur den Namen" },
          ]}
          hint={
            draft.take
              ? "Art, Höhe, Tiefe und Anschlüsse werden wie am Modell."
              : "Größe oder Anschlüsse sind an diesem Gerät anders als am Modell. Sie bleiben so."
          }
          onChange={(value) => onChange({ ...draft, take: value === "alles" })}
        />
      )}
      {chosen && draft.take && (
        <Changes detail={detail} model={chosen} size={size} change={preview?.change ?? null} />
      )}
    </>
  );
}

const nameOf = (prefix: string) => (prefix ? `„${prefix}“` : "ohne Bezeichnung");

function Changes({
  detail,
  model,
  size,
  change,
}: {
  detail: DeviceDetail;
  model: RackModel;
  size: SizeDraft;
  change: ModelChange | null;
}) {
  const { device } = detail;
  if (!change) {
    return <Loading text="Vorschau wird geladen …" className="field-wide" />;
  }
  const gone = detail.ports
    .flatMap((group) => group.ports)
    .filter((port) => change.gone.includes(port.id));
  const labels = gone.filter((port) => port.label !== "").length;
  const vlans = gone.filter(hasVlans).length;
  const addresses = detail.addresses.filter(
    ({ port_id }) => port_id !== null && change.gone.includes(port_id),
  ).length;
  const cut = [
    ...change.cuts.map((text) => `Kabel ${text}`),
    ...change.access_points.map((name) => `Access Point ${name}`),
  ];
  const lost = [
    labels > 0 && `${labels === 1 ? "eine Beschriftung" : `${labels} Beschriftungen`}`,
    vlans > 0 && `die VLANs an ${vlans === 1 ? "einem Anschluss" : `${vlans} Anschlüssen`}`,
  ].filter(Boolean);
  const sizes = [
    sizeText({ units: heText(device.units), half: device.half_depth }),
    sizeText(size),
  ];
  return (
    <div className="field-wide model-change" role="status">
      <div className="hint-box">
        <ul>
          <li>
            Größe:{" "}
            {sizes[0] === sizes[1] ? `bleibt ${sizes[0]}` : `${sizes[0]}, danach ${sizes[1]}`}
          </li>
          <li>
            Anschlüsse:{" "}
            {model.ports.length === 0
              ? "bleiben, am Modell sind keine hinterlegt"
              : change.same
                ? "bleiben, sie passen schon"
                : `${change.ports_before || "keine"}, danach ${change.ports_after || "keine"}`}
          </li>
          {change.renamed.map(({ before, after }) => (
            <li key={before}>
              Anschlüsse {nameOf(before)} heißen danach {nameOf(after)}. Kabel und Beschriftungen
              bleiben.
            </li>
          ))}
        </ul>
      </div>
      {[change.problem, change.kind_problem].filter(Boolean).map((text) => (
        <p key={text} className="hint-box hint-warn">
          {text}
        </p>
      ))}
      {cut.length > 0 && (
        <div className="hint-box hint-warn">
          <p>
            {cut.length === 1
              ? "Das wird getrennt:"
              : `${cut.length} Verbindungen werden getrennt:`}
          </p>
          <ul>
            {cut.map((text) => (
              <li key={text}>{text}</li>
            ))}
          </ul>
        </div>
      )}
      {lost.length > 0 && (
        <p className="hint-box hint-warn">Außerdem fällt weg: {lost.join(" und ")}.</p>
      )}
      {addresses > 0 && (
        <p className="hint-box hint-warn">
          {addresses === 1 ? "Eine IP-Adresse bleibt" : `${addresses} IP-Adressen bleiben`} am
          Gerät, aber ohne Anschluss.
        </p>
      )}
      {!detail.can_see_addresses && gone.length > 0 && (
        <p className="hint-box hint-warn">
          {gone.length === 1 ? "Ein Anschluss fällt" : `${gone.length} Anschlüsse fallen`} weg. Ob
          dort VLANs oder IP-Adressen eingetragen sind, siehst du nur mit dem Recht „Netz“.
        </p>
      )}
    </div>
  );
}
