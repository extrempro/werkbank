import { useEffect, useState } from "react";
import { ApiError, getJson } from "../api";
import { Avatar } from "../components/Avatar";
import { Link } from "../components/Link";
import { ACCOUNT_PATH } from "../components/nav/AccountMenu";
import {
  fetchAchievements,
  fetchPeek,
  GLYPHS,
  type Peek,
} from "../modules/tickets/achievements/api";
import { levelName, type BadgeStyle } from "../modules/tickets/achievements/badges";
import { BadgeView } from "../modules/tickets/achievements/BadgeView";
import { AreaTag } from "../modules/tickets/AreaTag";

interface Profile {
  oid: string;
  name: string;
  upn: string;
  mail: string;
  department: string;
  job_title: string;
  phone: string;
  enabled: boolean | null;
  from_entra: boolean;
  werkbank_user: boolean;
  avatar_url: string | null;
  me: boolean;
}

interface PersonTickets {
  areas: { id: number; name: string; color: string; role: string; open: number }[];
}

export const fetchProfile = (oid: string): Promise<Profile> =>
  getJson(`/api/personen/${encodeURIComponent(oid)}`);

/** Gemeinsame Ticket-Bereiche; null, wenn es keinen gibt (der Server sagt dann 404). */
const fetchPersonTickets = (oid: string): Promise<PersonTickets | null> =>
  getJson<PersonTickets>(`/api/tickets/personen/${encodeURIComponent(oid)}`).catch(() => null);

/** Profilseite einer Person (design.md „Personen anzeigen“), erreichbar über jeden Namen. */
export function PersonPage({ oid, tickets }: { oid: string; tickets: boolean }) {
  const [profile, setProfile] = useState<Profile | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const [work, setWork] = useState<PersonTickets | null>(null);
  const [showcase, setShowcase] = useState<{ peek: Peek; style: BadgeStyle } | null>(null);

  useEffect(() => {
    // Neue Person: Layout setzt die Seite über `key` neu auf, daher kein Zurücksetzen hier
    let active = true;
    fetchProfile(oid).then(
      (data) => {
        if (active) {
          setProfile(data);
          document.title = `${data.name} – Werkbank`;
        }
      },
      (problem: unknown) =>
        active &&
        setFailed(
          problem instanceof ApiError && problem.status === 404
            ? "Diese Person gibt es nicht."
            : "Das Profil konnte nicht geladen werden.",
        ),
    );
    if (tickets) {
      fetchPersonTickets(oid).then((data) => active && setWork(data));
      Promise.all([
        fetchPeek(oid).catch(() => null),
        fetchAchievements().then(
          (mine) => mine.style,
          () => "wappen" as BadgeStyle,
        ),
      ]).then(([peek, style]) => active && peek && setShowcase({ peek, style }));
    }
    return () => {
      active = false;
    };
  }, [oid, tickets]);

  if (failed) {
    return (
      <div className="page">
        <header className="page-head">
          <h1>Person</h1>
        </header>
        <p role="alert" className="panel panel-empty">
          {failed}
        </p>
      </div>
    );
  }
  if (!profile) {
    return (
      <div className="page">
        <p role="status">Wird geladen …</p>
      </div>
    );
  }
  const role = [profile.job_title, profile.department].filter(Boolean).join(" · ");
  return (
    <div className="page">
      <header className="page-head person-profile-head">
        <Avatar name={profile.name} oid={profile.oid} url={profile.avatar_url} size="large" />
        <div>
          <h1>{profile.name}</h1>
          {role && <p className="page-sub">{role}</p>}
          {profile.enabled === false && <span className="pill pill-bad">Konto deaktiviert</span>}
        </div>
      </header>

      <section className="panel" aria-labelledby="person-kontakt">
        <div className="panel-head">
          <h2 id="person-kontakt">Kontakt</h2>
          <span className="small">aus Microsoft Entra ID</span>
        </div>
        <div className="detail-body">
          {!profile.from_entra && (
            <p className="small">
              Entra ist gerade nicht erreichbar oder kennt die Person nicht; es fehlen Abteilung,
              Funktion und Telefon.
            </p>
          )}
          <dl className="person-facts">
            <div>
              <dt>E-Mail</dt>
              <dd>{profile.mail ? <a href={`mailto:${profile.mail}`}>{profile.mail}</a> : "–"}</dd>
            </div>
            <div>
              <dt>Telefon</dt>
              <dd>
                {profile.phone ? (
                  <a href={`tel:${profile.phone.replace(/[^\d+]/g, "")}`}>{profile.phone}</a>
                ) : (
                  "–"
                )}
              </dd>
            </div>
            <div>
              <dt>Abteilung</dt>
              <dd>{profile.department || "–"}</dd>
            </div>
            <div>
              <dt>Funktion</dt>
              <dd>{profile.job_title || "–"}</dd>
            </div>
            {profile.upn && profile.upn !== profile.mail && (
              <div>
                <dt>Anmeldename</dt>
                <dd>{profile.upn}</dd>
              </div>
            )}
          </dl>
          {profile.me && (
            <p className="small">
              Das ist dein Profil. Deine Einstellungen findest du unter{" "}
              <Link to={ACCOUNT_PATH}>Konto</Link>.
            </p>
          )}
        </div>
      </section>

      {work && work.areas.length > 0 && (
        <section className="panel" aria-labelledby="person-tickets">
          <div className="panel-head">
            <h2 id="person-tickets">Tickets</h2>
            <span className="small">nur gemeinsame Bereiche</span>
          </div>
          <ul className="rows">
            {work.areas.map((area) => (
              <li key={area.id}>
                <span className="row-main">
                  <AreaTag name={area.name} color={area.color} />
                  <span className="small">{area.role}</span>
                </span>
                <span className="small">
                  {area.open === 0
                    ? "keine offenen Tickets"
                    : `${area.open} offene${area.open === 1 ? "s Ticket" : " Tickets"}`}
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}

      {showcase && (
        <section className="panel" aria-labelledby="person-vitrine">
          <div className="panel-head">
            <h2 id="person-vitrine">Vitrine</h2>
            <span className="small">Gesamtstufe {showcase.peek.total}</span>
          </div>
          <div className="detail-body">
            {showcase.peek.showcase.length === 0 ? (
              <p className="small">Die Vitrine ist leer.</p>
            ) : (
              <ul className="plain erfolg-peek">
                {showcase.peek.showcase.map((item) => (
                  <li key={item.id}>
                    <BadgeView
                      style={showcase.style}
                      level={item.level}
                      size={52}
                      glyph={GLYPHS[item.id]}
                    />
                    <span>
                      {item.name} · {levelName(showcase.style, item.level)}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </section>
      )}
    </div>
  );
}
