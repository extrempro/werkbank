import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { errorText, formatDateTime } from "../../api";
import { Field } from "../../components/Field";
import { IconButton } from "../../components/IconButton";
import { NameList } from "../../components/NameList";
import { useModal } from "../../components/nav/useModal";
import { ScriptBlock } from "../../components/ScriptBlock";
import { fetchVlanCommands, type SwitchVlansDetail, type VlanCommands } from "./vlanCheckApi";

type Commands = NonNullable<VlanCommands["commands"]>;

const SYSTEMS: Record<Commands["family"], string> = { "aos-cx": "AOS-CX", "aos-s": "AOS-S" };
const MINUTES = [5, 10, 20, 30];

/** Im Hinweis „VLAN am Switch noch nicht eingestellt“: der Knopf zu den Befehlen oder der Grund,
 *  warum es keine gibt. Lädt neu, sobald die Seite einen neuen Stand vom Switch hat. */
export function CommandsOffer({ read }: { read: SwitchVlansDetail }) {
  const [data, setData] = useState<VlanCommands | null>(null);
  const [failed, setFailed] = useState("");
  const [open, setOpen] = useState(false);
  useEffect(() => {
    let active = true;
    fetchVlanCommands(read.id).then(
      (next) => {
        if (active) {
          setData(next);
          setFailed("");
        }
      },
      (problem: unknown) =>
        active && setFailed(errorText(problem, "Die Befehle konnten nicht geladen werden.")),
    );
    return () => {
      active = false;
    };
  }, [read]);
  if (failed) {
    return <p>{failed}</p>;
  }
  if (!data) {
    return null;
  }
  if (!data.commands) {
    return (
      <p>
        <strong>Noch keine Befehle zum Umstellen.</strong> {data.problem}
      </p>
    );
  }
  return (
    <div className="actions vlan-commands-offer">
      <button type="button" className="button button-secondary" onClick={() => setOpen(true)}>
        Befehle anzeigen
      </button>
      {open && (
        <CommandsDialog
          name={read.stack?.name ?? read.name}
          commands={data.commands}
          onClose={() => setOpen(false)}
        />
      )}
    </div>
  );
}

/** Die Schritte zum Umstellen. Die Werkbank zeigt sie nur, ausgeführt werden sie am Switch. */
export function CommandsDialog({
  name,
  commands,
  onClose,
}: {
  name: string;
  commands: Commands;
  onClose: () => void;
}) {
  const box = useRef<HTMLDivElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const titleId = useId();
  useModal(box, true, onClose, heading);
  const [checked, setChecked] = useState(false);
  const system = SYSTEMS[commands.family];
  const block = (lines: string[], label: string) => (
    <ScriptBlock script={lines.join("\n")} language={system} label={label} />
  );
  return createPortal(
    <div
      className="form-dialog-backdrop"
      onMouseDown={(event) => event.target === event.currentTarget && onClose()}
    >
      <div
        ref={box}
        className="form-dialog vlan-commands"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
      >
        <div className="form-dialog-head">
          <div>
            <h2 id={titleId} ref={heading} tabIndex={-1}>
              {name} auf VLAN {commands.vlan} umstellen
            </h2>
            <p className="small">
              {commands.model && `${commands.model}, `}
              {system}
              {commands.stack && ", Stack"}. VLANs gelesen am {formatDateTime(commands.read_at)}.
            </p>
          </div>
          <IconButton
            icon="schliessen"
            label="Fenster schließen"
            title="Fenster schließen (Esc)"
            onClick={onClose}
          />
        </div>
        <div className="form-dialog-form">
          <div className="form-dialog-body">
            <p>Du führst die Befehle selbst am Switch aus. Die Werkbank schickt nichts dorthin.</p>
            <ol className="vlan-commands-steps">
              <li>
                <h3>Vorher prüfen</h3>
                {block(commands.check, "Befehle zum Prüfen")}
                <Checks commands={commands} />
                <label className="check-label">
                  <input
                    type="checkbox"
                    checked={checked}
                    onChange={(event) => setChecked(event.target.checked)}
                  />
                  <span>Der Uplink stimmt, und mein Management-VLAN ist dort getaggt</span>
                </label>
                {!checked && <p className="small">Danach erscheinen die Befehle zum Umstellen.</p>}
              </li>
              {checked && (
                <>
                  <li>
                    <WayBack commands={commands} block={block} />
                  </li>
                  <li>
                    <h3>Umstellen</h3>
                    <p>Der Uplink kommt zuletzt. Bis dahin sind die Geräte kurz ohne Netz.</p>
                    {block(commands.change, "Befehle zum Umstellen")}
                    <p className="small">
                      {commands.count === 1 ? "1 Anschluss" : `${commands.count} Anschlüsse`}.{" "}
                      {commands.family === "aos-cx" ? (
                        <>
                          Hinter <code>vlan trunk allowed</code> stehen alle VLANs des Anschlusses,
                          auch das untagged. Fehlt eines, kommt es nicht mehr durch.
                        </>
                      ) : (
                        "Ein Anschluss verlässt VLAN 1 von selbst, sobald er im neuen VLAN untagged ist. Getaggte VLANs bleiben unberührt."
                      )}
                    </p>
                  </li>
                  <li>
                    <h3>Testen, dann behalten</h3>
                    <p>
                      Prüf an einem PC, einem Telefon und einem Access Point, ob das Netz da ist.{" "}
                      {commands.timer
                        ? "Dann die Rücknahme abschalten und speichern:"
                        : "Dann speichern:"}
                    </p>
                    {block(commands.keep, "Befehle zum Behalten")}
                    <p className="small">
                      Beim nächsten Lesen sieht die Werkbank das neue VLAN, und der Hinweis am
                      Switch verschwindet. Kopier dir vorher die Befehle für den Rückweg, falls du
                      sie später noch brauchst.
                    </p>
                  </li>
                </>
              )}
            </ol>
            <details>
              <summary>Später doch zurück zu VLAN 1</summary>
              <p>
                {commands.family === "aos-cx"
                  ? "Zurück zum Stand aus Schritt 1. Alles, was du seitdem geändert hast, geht verloren."
                  : "Das neue VLAN bleibt angelegt, stört aber nicht."}
              </p>
              {block(commands.back, "Befehle für den Rückweg")}
            </details>
          </div>
          <div className="form-dialog-foot">
            <div className="actions">
              <button type="button" className="button button-secondary" onClick={onClose}>
                Schließen
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>,
    document.body,
  );
}

/** Worauf man in den Ausgaben aus Schritt 1 achtet */
function Checks({ commands }: { commands: Commands }) {
  const cx = commands.family === "aos-cx";
  return (
    <ul>
      <li>
        <strong>Uplink:</strong> <code>{commands.uplink}</code> zu {commands.uplink_to} muss der Weg
        nach oben sein. Kabel, die nicht eingetragen sind, kennt die Werkbank nicht. Führt noch ein
        anderer Anschluss nach oben, brich hier ab.
        {commands.switches.length > 0 && (
          <>
            {" "}
            Das gilt auch für diese Kabel zu anderen Switches:
            <NameList names={commands.switches} open={false} label="Kabel zu anderen Switches" />
          </>
        )}
      </li>
      <li>
        <strong>Management:</strong> Am Uplink bleiben getaggt: {commands.tagged.join(", ")}. Dein
        Management-VLAN muss dabei sein, sonst sperrst du dich aus.
      </li>
      {commands.bundle && (
        <li>
          <strong>Bündel:</strong> {commands.bundle_ports.join(" und ")} bilden{" "}
          <code>{commands.bundle}</code>. Das VLAN hängt am Bündel, deshalb fehlen sie in der Liste
          der Anschlüsse. Stimmt das nicht mehr, brich hier ab.
          {!cx && " Leg jetzt auch kein neues Trk an: Es landet immer in VLAN 1."}
        </li>
      )}
      {cx ? (
        <li>
          <strong>Alle VLANs erlaubt:</strong> Steht am Uplink <code>vlan trunk allowed all</code>,
          lass in Schritt 3 die Zeilen mit <code>vlan trunk allowed</code> weg. Sonst gilt danach
          nur noch die Liste.
        </li>
      ) : (
        <li>
          <strong>Nicht Gespeichertes:</strong> Meldet der erste Befehl Änderungen, klär sie zuerst
          und sichere mit <code>write memory</code>.
          {commands.timer && " Der Neustart aus Schritt 2 würde sie verwerfen."}
        </li>
      )}
      <li>
        <strong>Einstellungen an VLAN 1:</strong> DHCP-Snooping, IGMP und Ähnliches ziehen nicht mit
        um. Richte sie für das neue VLAN selbst ein.
      </li>
      {commands.was_tagged.length > 0 && (
        <li>
          <strong>Schon getaggt:</strong> Hier kommt das neue VLAN bisher getaggt an, danach ohne
          Kennzeichnung. Prüf, ob das Gerät am anderen Ende damit zurechtkommt, z. B. das WLAN eines
          Access Points.
          <NameList
            names={commands.was_tagged}
            open={false}
            label="Anschlüsse, an denen das neue VLAN schon getaggt ist"
          />
        </li>
      )}
      {commands.default_tagged.length > 0 && (
        <li>
          <strong>VLAN 1 getaggt:</strong> Diese Anschlüsse geben VLAN 1 getaggt weiter. Was
          dahinter VLAN 1 nutzt, ist nach dem Umstellen ohne Netz.
          <NameList
            names={commands.default_tagged}
            open={false}
            label="Anschlüsse mit VLAN 1 getaggt"
          />
        </li>
      )}
      {commands.others.length > 0 && (
        <li>
          <strong>Andere VLANs:</strong> Diese Anschlüsse bleiben, wie sie sind. Vergibt RADIUS ihr
          VLAN, steht darunter vielleicht noch VLAN 1.
          <NameList
            names={commands.others}
            open={false}
            label="Anschlüsse mit einem anderen VLAN"
          />
        </li>
      )}
      {cx && <li>Der letzte Befehl legt einen Stand an, zu dem du zurück kannst.</li>}
    </ul>
  );
}

/** Schritt 2: Was passiert, wenn man sich aussperrt? */
function WayBack({
  commands,
  block,
}: {
  commands: Commands;
  block: (lines: string[], label: string) => ReactNode;
}) {
  const [minutes, setMinutes] = useState(10);
  if (!commands.timer) {
    return (
      <>
        <h3>Keine automatische Rücknahme</h3>
        <p className="hint-box hint-warn">
          In einem Stack startet der geplante Neustart nur den Commander neu, die Änderung bliebe
          bestehen. Halte deshalb einen Zugang über die Konsole bereit. Die Befehle für den Rückweg
          stehen ganz unten.
        </p>
      </>
    );
  }
  const cx = commands.family === "aos-cx";
  return (
    <>
      <h3>Automatische Rücknahme starten</h3>
      <p>
        {cx
          ? "Bestätigst du nicht rechtzeitig, stellt der Switch den alten Stand ohne Neustart wieder her."
          : "Brichst du den Neustart nicht rechtzeitig ab, startet der Switch neu und lädt den gespeicherten Stand."}
      </p>
      <Field label="Rücknahme nach" className="narrow">
        {(control) => (
          <select
            {...control}
            value={minutes}
            onChange={(event) => setMinutes(Number(event.target.value))}
          >
            {MINUTES.map((value) => (
              <option key={value} value={value}>
                {value} Minuten
              </option>
            ))}
          </select>
        )}
      </Field>
      {block([`${commands.timer} ${minutes}`], "Befehl für die Rücknahme")}
      {cx ? (
        <p className="small">
          Vor AOS-CX 10.06 kann die Rücknahme ausbleiben, wenn die Verbindung abbricht. Die Version
          zeigt <code>show version</code>.
        </p>
      ) : (
        <p className="hint-box hint-warn">
          Der Neustart trennt alle Geräte am Switch für einige Minuten, auch Telefone und Access
          Points mit Strom vom Switch. Speichere vor Schritt 4 nichts, sonst wirkt die Rücknahme
          nicht.
        </p>
      )}
    </>
  );
}
