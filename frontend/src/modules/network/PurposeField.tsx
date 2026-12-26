import { useCallback, useRef } from "react";
import { ComboField, type ComboItem } from "../../components/ComboField";
import { fetchPurposes } from "./subnetsApi";

const HITS = 8;

/** Zweck einer Adresse: freier Text mit Vorschlägen aus den schon verwendeten. */
export function PurposeField({
  value,
  onChange,
  label = "Zweck (freiwillig)",
}: {
  value: string;
  onChange: (value: string) => void;
  label?: string;
}) {
  // Einmal je Maske laden, danach nur noch eingrenzen
  const known = useRef<Promise<string[]> | null>(null);
  const search = useCallback(async (query: string) => {
    const needle = query.trim().toLocaleLowerCase("de");
    known.current ??= fetchPurposes().catch((problem: unknown) => {
      known.current = null;
      throw problem;
    });
    const hits = (await known.current).filter((entry) =>
      entry.toLocaleLowerCase("de").includes(needle),
    );
    return {
      items: hits.slice(0, HITS).map((entry) => ({ id: entry, label: entry, detail: "" })),
      total: hits.length,
    };
  }, []);
  return (
    <div className="field-wide">
      <ComboField<ComboItem>
        label={label}
        value={null}
        onChange={(item) => item && onChange(item.label)}
        search={search}
        freeText={{ text: value, onText: onChange, maxLength: 60 }}
        unit="Zwecke"
        hint="Wofür die Adresse da ist, z. B. „Verwaltung“ oder „Backup“. Schreib frei oder wähl einen Vorschlag."
        nothingFound={(query) => (query.trim() ? "Neuer Zweck." : "Noch keine Zwecke eingetragen.")}
      />
    </div>
  );
}
