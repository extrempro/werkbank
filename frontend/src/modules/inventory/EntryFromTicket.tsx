import { useEffect, useState } from "react";
import { fetchEntries, type Entry, type EntrySummary } from "./entriesApi";
import { EntryCreateDialog, WithEntryOptions } from "./EntryDialogs";

/** „Eintritt anlegen“ als Fenster über dem Ticket, mit dem Ticket schon verknüpft. */
export function EntryFromTicket({
  ticket,
  onSaved,
  onFail,
  onClose,
}: {
  ticket: number;
  onSaved: (entry: Entry) => void;
  onFail: (text: string) => void;
  onClose: () => void;
}) {
  const [open, setOpen] = useState<EntrySummary[]>([]);
  useEffect(() => {
    let active = true;
    // Nur für den Hinweis auf doppelte Namen; der Server prüft es beim Speichern selbst
    fetchEntries().then(
      ({ entries }) => active && setOpen(entries.filter((entry) => entry.state === "offen")),
      () => undefined,
    );
    return () => {
      active = false;
    };
  }, []);
  return (
    <WithEntryOptions onFail={onFail}>
      {(options) => (
        <EntryCreateDialog
          options={options}
          open={open}
          ticket={ticket}
          onClose={onClose}
          onSaved={onSaved}
        />
      )}
    </WithEntryOptions>
  );
}
