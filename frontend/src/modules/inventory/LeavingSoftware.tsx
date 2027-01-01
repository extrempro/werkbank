/**
 * Personenwechsel an einer Stelle: welche Software-Zugänge die bisherige Person hat.
 *
 * Nur ein Hinweis: Zugänge gehören der Person, nicht der Stelle, und ändern sich hier nicht. Läuft
 * ein Austritt, klärt der sie; dann liefert der Server nichts.
 */
import { useEffect, useState } from "react";
import { postJson } from "../../api";
import { InfoTip } from "../../components/InfoTip";
import { PersonName } from "../../components/PersonName";
import { ShowMore, useShowMore } from "../../components/ShowMore";
import { softwarePath } from "../software/api";
import type { SoftwareUse } from "./api";
import type { DeviceSource } from "./PersonDevices";

interface PersonSoftware {
  person_oid: string;
  person_name: string;
  software: SoftwareUse[];
  /** Ohne Leserecht auf Software: nur, dass es Zugänge gibt */
  hidden: boolean;
}

const STEP = 5;

export function LeavingSoftware({ source }: { source: DeviceSource | null }) {
  const key = source?.ids.length ? `${source.area}|${source.ids.join(",")}` : "";
  const [state, setState] = useState<{ key: string; people: PersonSoftware[] | null }>({
    key: "",
    people: [],
  });
  const [run, setRun] = useState(0);
  const paging = useShowMore(STEP, key);
  useEffect(() => {
    if (!key) {
      return;
    }
    const [area, ids = ""] = key.split("|");
    let active = true;
    postJson<PersonSoftware[]>(
      "/api/inventory/exits/leaving/software",
      { area, ids: ids.split(",").map(Number) },
      { quiet: true },
    ).then(
      (people) => active && setState({ key, people }),
      () => active && setState({ key, people: null }),
    );
    return () => {
      active = false;
    };
  }, [key, run]);

  if (!key || state.key !== key || state.people?.length === 0) {
    return null;
  }
  if (state.people === null) {
    return (
      <div role="status" className="hint-box field-wide">
        <p>
          Ob die bisherige Person Software-Zugänge hat, ließ sich nicht prüfen. Der Wechsel geht
          trotzdem.
        </p>
        <button
          type="button"
          className="button button-secondary"
          onClick={() => setRun((value) => value + 1)}
        >
          Erneut versuchen
        </button>
      </div>
    );
  }
  const { people } = state;
  return (
    <section className="hint-box field-wide leaving-software" aria-label="Software-Zugänge">
      <p>
        <strong>Software-Zugänge prüfen</strong> <InfoTip term="stellenplan.wechsel-software" />
      </p>
      <p>Zugänge gehören der Person und bleiben beim Wechsel, wie sie sind.</p>
      <ul>
        {people.slice(0, paging.limit).map((person) => (
          <li key={person.person_oid}>
            <PersonName oid={person.person_oid} name={person.person_name} link={false} />
            {person.hidden ? (
              <span>
                hat Software-Zugänge. Welche, siehst du ohne Leserecht für Software nicht; bitte
                jemanden mit Zugang, sie zu prüfen.
              </span>
            ) : (
              <ul>
                {person.software.map((entry) => (
                  <li key={entry.quota_id}>
                    <a
                      href={softwarePath(entry.id, "nutzer")}
                      target="_blank"
                      rel="noreferrer noopener"
                    >
                      {entry.name}
                      <span className="visually-hidden"> (neuer Tab)</span>
                    </a>{" "}
                    <span className="small">
                      {[
                        entry.quota_name,
                        entry.follows && "ändert sich nur über die Gruppe in Entra",
                      ]
                        .filter(Boolean)
                        .join(" · ")}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </li>
        ))}
      </ul>
      <ShowMore
        shown={Math.min(paging.limit, people.length)}
        total={people.length}
        onMore={paging.more}
        onAll={paging.all}
      />
    </section>
  );
}
