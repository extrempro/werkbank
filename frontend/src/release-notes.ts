/**
 * Neuigkeiten für die Menschen, die mit der Werkbank arbeiten (Seite „Neuigkeiten“).
 *
 * Hier steht nur, was man in der Anwendung bemerkt: neue Funktionen, geänderte Bedienung,
 * behobene Fehler. Technische Änderungen am Repository (CI, Abhängigkeiten, Dokumentation,
 * Tests) gehören ausschließlich in CHANGELOG.md.
 *
 * Neueste Version zuerst. Die oberste Version muss zu `version` in package.json passen.
 */

/**
 * Bild zu einem Abschnitt (geänderte Bedienung, neue Seite): Screenshot aus der Testumgebung
 * mit erfundenen Daten, WebP in src/assets/neuigkeiten, höchstens 150 KB.
 */
export interface ReleaseImage {
  /** Dateiname in src/assets/neuigkeiten, z. B. „0.253.0-zurueck-nachher.webp“ */
  file: string;
  /** Was das Bild zeigt (Pflicht, für Screenreader) */
  alt: string;
  /** z. B. „Vorher“ oder „Nachher“ */
  label?: string;
  caption?: string;
}

export interface ReleaseSection {
  /** Bereich der Anwendung, z. B. „Evergreen“. */
  area: string;
  entries: string[];
  /** Bilder, bei geänderter Bedienung Vorher und Nachher */
  images?: readonly ReleaseImage[];
}

export interface Release {
  version: string;
  /** Datum der Veröffentlichung, JJJJ-MM-TT. */
  date: string;
  summary: string;
  sections: ReleaseSection[];
}

export const RELEASES: readonly Release[] = [
  {
    version: "0.498.0",
    date: "2027-01-02",
    summary: "Deine zuletzt verwendeten Abteilungen stehen in der Auswahl oben.",
    sections: [
      {
        area: "IT-Bestand",
        entries: [
          "Neu: Wählst du eine Abteilung, stehen die drei zuletzt von dir gewählten oben, die neueste zuerst. Das gilt in allen Masken, zum Beispiel bei Netzen, VLANs, Racks, Infrastruktur, DNS-Zonen und Stellen, und auf allen deinen Geräten.",
          "Bis vier Abteilungen bleibt es bei den Karten, auf denen du alle auf einmal siehst.",
          "Geändert: Bei mehreren Stellen wählst du zuerst „Abteilung setzen“ oder „Abteilung entfernen“.",
        ],
        images: [
          {
            file: "0.498.0-abteilung-vorher.webp",
            label: "Vorher",
            alt: "Auswahl der Abteilung mit allen Abteilungen nach dem Alphabet",
          },
          {
            file: "0.498.0-abteilung-nachher.webp",
            label: "Nachher",
            alt: "Auswahl der Abteilung, oben „Zuletzt verwendet“ mit drei Abteilungen, darunter „Weitere Abteilungen“",
          },
        ],
      },
      {
        area: "Lizenzverwaltung",
        entries: [
          "Geändert: Die Abteilung wählst du bei Stellen, Kontingenten und in der Zusammenführung jetzt wie im IT-Bestand, mit Karten oder Suche statt mit einer Ausklappliste. Bei mehreren Stellen ist „Abteilung entfernen“ ein eigener Punkt.",
        ],
      },
    ],
  },
  {
    version: "0.496.0",
    date: "2027-01-02",
    summary:
      "Cluster und Stacks stehen zusammen, in der Liste „Infrastruktur“ und bei den IP-Adressen.",
    sections: [
      {
        area: "IT-Bestand",
        entries: [
          "Neu: In der Liste „Infrastruktur“ stehen die FortiGates eines HA-Clusters als Block zusammen, wie die Switches eines Stacks. Mit „Im Cluster“ filterst du danach. Am Gerät wechselst du oben zum anderen Knoten.",
          "Geändert: Bei genutzten IP-Adressen steht eine gemeinsame Adresse jetzt am Cluster oder Stack und ist schon ausgewählt, wenn er sicher erkannt ist. Hat ein Knoten eine eigene Adresse, bleibt sie an ihm.",
          "Damit ein Cluster erkannt wird, muss bei jedem Knoten die Seriennummer eingetragen sein.",
        ],
        images: [
          {
            file: "0.496.0-cluster-vorher.webp",
            label: "Vorher",
            alt: "Liste „Infrastruktur“, in der die zwei Firewalls eines Clusters als einzelne Zeilen stehen",
          },
          {
            file: "0.496.0-cluster-nachher.webp",
            label: "Nachher",
            alt: "Liste „Infrastruktur“ mit einem Block „fw-01 / fw-02“, darunter die zwei Firewalls des Clusters",
          },
          {
            file: "0.496.0-adressen-nachher.webp",
            alt: "Fenster „Genutzte Adressen übernehmen“ mit dem Cluster als Gerät und dem Zusatz „gemeinsame Adresse“",
          },
        ],
      },
    ],
  },
  {
    version: "0.495.2",
    date: "2027-01-02",
    summary: "Rechte für Hosts aus Zabbix gelten jetzt überall gleich.",
    sections: [
      {
        area: "IT-Bestand",
        entries: [
          "Verbessert: Bei VLANs an Switches, im Netzplan und bei genutzten IP-Adressen gelten für Hosts aus Zabbix dieselben Rechte wie im IT-Monitoring.",
        ],
      },
    ],
  },
  {
    version: "0.495.1",
    date: "2027-01-02",
    summary: "Kleine Verbesserung bei der Sicherheit der IP-Adressen.",
    sections: [
      {
        area: "IT-Bestand",
        entries: [
          "Die Rechte beim Speichern einer IP-Adresse und in ihrem Verlauf werden einheitlicher geprüft. Für dich ändert sich an der Bedienung nichts.",
        ],
      },
    ],
  },
  {
    version: "0.495.0",
    date: "2027-01-02",
    summary: "Geräte lassen sich frei auf dem Grundriss platzieren, in Räumen und auf Fluren.",
    sections: [
      {
        area: "IT-Bestand",
        entries: [
          "Unter „Standorte“ zeichnest du mit „Geräte setzen“ ein, wo Drucker, Displays oder ein kleiner Switch stehen. Dafür brauchst du das Recht, das Gerät zu bearbeiten.",
          "Tippst du auf ein Gerät im Grundriss, siehst du, was es ist, und kannst es verschieben. Ein anderer Raum wird auch am Gerät eingetragen, „Rückgängig“ nimmt es zurück.",
          "Am Raum stehen alle Geräte, die dort direkt stehen, in einer Liste.",
          "Unter „Anzeigen“ blendest du die Geräte aus. PC und Monitor an einem Arbeitsplatz gehören weiter zu dessen Punkt.",
        ],
        images: [
          {
            file: "0.495.0-geraete.webp",
            alt: "Grundriss mit Flur und Büros: Eckige dunkle Symbole zeigen Displays, einen Drucker und einen Switch an ihrer Stelle, ein Display ist gewählt.",
          },
          {
            file: "0.495.0-setzen.webp",
            alt: "Geräte setzen: Ein Drucker ist gewählt, ein Hinweis bittet, auf seine Stelle im Grundriss zu tippen.",
          },
        ],
      },
    ],
  },
  {
    version: "0.494.0",
    date: "2027-01-02",
    summary: "Die Seite „Rack-Geräte“ heißt jetzt „Infrastruktur“.",
    sections: [
      {
        area: "IT-Bestand",
        entries: [
          "Unter „Racks & Kabel“ heißt „Rack-Geräte“ jetzt „Infrastruktur“. Dort stehen Switches, Firewalls, Server und alles andere, was den Betrieb trägt, im Rack oder frei im Raum.",
          "Was Menschen nutzen, zum Beispiel Notebooks und Monitore, steht weiter unter „Hardware“.",
          "An deinen Einträgen, Links und angehefteten Seiten ändert sich nichts. Suchst du nach „Rack-Geräte“, findest du die Seite weiterhin.",
        ],
        images: [
          {
            file: "0.494.0-infrastruktur-vorher.webp",
            label: "Vorher",
            alt: "Menü im IT-Bestand: Unter „Racks & Kabel“ steht „Rack-Geräte“, so heißt auch die Seite daneben.",
          },
          {
            file: "0.494.0-infrastruktur-nachher.webp",
            label: "Nachher",
            alt: "Dasselbe Menü: An derselben Stelle steht „Infrastruktur“, so heißt auch die Seite daneben.",
          },
        ],
      },
    ],
  },
  {
    version: "0.493.0",
    date: "2027-01-02",
    summary: "Flure haben im Grundriss eine eigene Farbe, und Räume lassen sich freier zeichnen.",
    sections: [
      {
        area: "IT-Bestand",
        entries: [
          "Unter „Standorte“ gibt es die neue Art „Flur“. Flure sind gelbbraun mit gestricheltem Rand und stehen in der Raumliste in einem eigenen Abschnitt.",
          "Einen Gang, den du schon eingezeichnet hast, stellst du am Raum unter „Art des Raums“ auf „Flur“ um. Das geht, wenn du Standorte verwalten darfst.",
        ],
        images: [
          {
            file: "0.493.0-flur-vorher.webp",
            label: "Vorher",
            alt: "Grundriss mit einem Serverraum, fünf Büros und einem Gang in T-Form: Der Gang ist blau wie die Büros.",
          },
          {
            file: "0.493.0-flur-nachher.webp",
            label: "Nachher",
            alt: "Derselbe Grundriss: Der Flur ist gelbbraun mit gestricheltem Rand, und die Legende nennt ihn.",
          },
        ],
      },
      {
        area: "IT-Bestand",
        entries: [
          "Beim Bearbeiten der Räume macht „Rechteck anbauen“ aus einem geraden Raum ein T oder L. „Rechteck ausschneiden“ nimmt ein Stück weg, etwa für eine Nische.",
          "„Rechtwinklig“ hält beim Zeichnen alle Seiten gerade. Der kleine Punkt auf einer Wand verschiebt dann die ganze Wand. Für schräge Wände schaltest du es aus.",
          "Ein Raum darf bis zu 60 Ecken haben, bisher waren es 24.",
          "Behoben: Bei langen, schmalen Räumen wurde der Grundriss beim Auswählen kleiner statt größer.",
        ],
        images: [
          {
            file: "0.493.0-anbauen.webp",
            alt: "Räume bearbeiten: An den Flur wird unten ein Rechteck angebaut, es rastet an den Wänden der Büros ein.",
          },
        ],
      },
    ],
  },
  {
    version: "0.492.0",
    date: "2027-01-02",
    summary:
      "Genutzte IP-Adressen trägst du jetzt mit ihrem Gerät gesammelt ein, statt alles abzutippen.",
    sections: [
      {
        area: "IT-Bestand",
        entries: [
          "Nennt Zabbix, eine FortiGate oder das DNS eine Adresse, die nicht eingetragen ist, sucht die Werkbank Name und Gerät dazu. „Ansehen und übernehmen“ am Netz oder über allen Netzen trägt alles auf einmal ein.",
          "Zu jeder Adresse steht, warum es dieses Gerät ist. Ist es sicher erkannt, ist die Adresse schon ausgewählt. Bei gleichen Namen entscheidest du selbst.",
          "Ist eine Adresse schon eingetragen und nur ihr Gerät fehlt, kommt das Gerät dazu.",
          "Auch „Adresse vergeben“ füllt Name und Gerät vor, wenn die Werkbank sie kennt.",
        ],
        images: [
          {
            file: "0.492.0-genutzt-vorher.webp",
            label: "Vorher",
            alt: "Ein Netz mit dem Kasten „Nicht eingetragen, aber genutzt“: nur die Adressen, dahinter überall „im Monitoring“, ohne Gerät.",
          },
          {
            file: "0.492.0-genutzt-nachher.webp",
            label: "Nachher",
            alt: "Das Fenster „Genutzte Adressen übernehmen“: je Adresse ein Name, das Gerät mit Ort und der Grund; sicher erkannte sind schon angehakt.",
          },
        ],
      },
    ],
  },
  {
    version: "0.491.0",
    date: "2027-01-02",
    summary:
      "Software, Partner und die übrigen Einzelheiten haben jetzt denselben Kopf: das Wichtigste steht oben auf einen Blick.",
    sections: [
      {
        area: "IT-Bestand",
        entries: [
          "Auf der Seite einer Software stehen vergebene Lizenzen, Bezahlung, Zuständige, Kundennummer und Notiz gleich oben. „Software löschen“ findest du hinter „…“.",
          "Access Points, DNS-Einträge, Verbindungen und Patchkabel zeigen oben Ort, Stand und Notiz. Endet ein Weg im Leeren oder fehlt ein VLAN, steht das unter „Zu klären“.",
        ],
        images: [
          {
            file: "0.491.0-software-vorher.webp",
            label: "Vorher",
            alt: "Seite einer Software mit Name, Status und Knöpfen, darunter die Reiter.",
          },
          {
            file: "0.491.0-software-nachher.webp",
            label: "Nachher",
            alt: "Dieselbe Software mit Kopf als Karte: Lizenzen, Bezahlung, Zuständige, Kundennummer und Notiz.",
          },
        ],
      },
      {
        area: "IT-Budget",
        entries: [
          "Ein Partner zeigt oben, wie viele Verträge und Rechnungen es gibt und was die laufenden Verträge im Jahr kosten. Die Kundennummer kopierst du mit einem Klick, „Partner löschen“ steht hinter „…“.",
        ],
        images: [
          {
            file: "0.491.0-partner.webp",
            alt: "Kopf eines Partners mit Zahl der Verträge, laufenden Kosten im Jahr, Rolle, Kundennummer und Notiz.",
          },
        ],
      },
      {
        area: "Microsoft 365",
        entries: [
          "Stellen, Kontingente und Pakete der Lizenzverwaltung zeigen Abteilung, Belegung und Notiz oben im Blatt. Was zu klären ist, steht direkt darunter.",
        ],
      },
    ],
  },
  {
    version: "0.490.0",
    date: "2027-01-02",
    summary:
      "Peers, Hosts, FortiGate und Rack-Modelle öffnen Einzelheiten rechts über der Liste, die Tabelle bleibt dabei breit.",
    sections: [
      {
        area: "IT-Monitoring",
        entries: [
          "Ein Klick auf einen Peer, einen Host, ein Objekt oder eine Policy öffnet die Einzelheiten rechts. Mit „Vorige“ und „Nächste“ gehst du zum nächsten Eintrag, ohne zurück zur Liste zu müssen.",
          "Was zu klären ist, steht oben: offene Probleme eines Hosts, Hinweise zu einem Peer, Befunde einer Policy.",
          "Eine Policy zeigt ihren Weg von der Quelle über Dienst und NAT zum Ziel. Suche und Filter über den Policies kannst du einklappen.",
        ],
        images: [
          {
            file: "0.490.0-policy-vorher.webp",
            label: "Vorher",
            alt: "Einzelheiten einer Policy mit Quelle und Ziel nebeneinander und einer Liste der Einstellungen.",
          },
          {
            file: "0.490.0-policy-nachher.webp",
            label: "Nachher",
            alt: "Dieselbe Policy mit Kopf als Karte, Befunden unter „Zu klären“ und dem Weg als drei Stationen.",
          },
        ],
      },
      {
        area: "IT-Bestand",
        entries: [
          "Ein Klick auf ein Rack-Modell zeigt es erst einmal an: Größe, Anschlüsse als kleine Zeichnung und wie viele Geräte es nutzen. Geändert wird es mit „Bearbeiten“.",
          "Rack-Geräte erkennst du an Symbol und Farbe ihrer Art. Suche und Filter kannst du einklappen.",
        ],
        images: [
          {
            file: "0.490.0-modell.webp",
            alt: "Blatt zu einem Switch-Modell mit Höhe, Zahl der Anschlüsse und gezeichneten Buchsen je Seite.",
          },
        ],
      },
    ],
  },
  {
    version: "0.489.0",
    date: "2027-01-01",
    summary:
      "Zuständigkeiten, Verträge, Jahresplanung und Konten sind übersichtlicher: Die Liste beginnt weiter oben, Einzelheiten öffnen sich rechts.",
    sections: [
      {
        area: "IT-Budget",
        entries: [
          "Ein Klick auf einen Vertrag öffnet ihn rechts über der Liste: oben Kosten, Partner und Notiz, darunter die Laufzeit als Linie mit dem letzten Tag zum Kündigen. Mit „Vorige“ und „Nächste“ gehst du zum nächsten Vertrag.",
          "Soll und Ist aller laufenden Verträge stehen jetzt direkt über der Tabelle, die großen Kacheln entfallen.",
          "In der Jahresplanung siehst du je Budgetposten Schritt für Schritt, wie sich der Plan ergibt. „Abweichend planen“ öffnet ein eigenes Fenster, der Excel-Export steht hinter „…“.",
          "Konten zeigen Plan, Ist und Hochrechnung als Balken untereinander.",
        ],
        images: [
          {
            file: "0.489.0-vertrag-vorher.webp",
            label: "Vorher",
            alt: "Liste der Verträge mit vier großen Kacheln; der gewählte Vertrag steht als schmale Spalte neben der Tabelle.",
          },
          {
            file: "0.489.0-vertrag-nachher.webp",
            label: "Nachher",
            alt: "Der Vertrag liegt als Blatt rechts über der Liste, mit Kosten im Kopf und der Laufzeit als Linie.",
          },
        ],
      },
      {
        area: "IT-Bestand",
        entries: [
          "Zuständigkeiten zeigen zuerst, wer zuständig ist, nach Rollen geordnet. Vorgesehene Rollen, in denen noch niemand steht, sind gestrichelt.",
          "„Zuständige eintragen“, „Rolle ändern“ und „Bearbeiten“ öffnen ein eigenes Fenster. „Team eintragen“ und „Rollen“ stehen oben hinter „…“.",
          "Software, Laufwerke und Teams erkennst du in der Liste an Symbol und Farbe.",
        ],
        images: [
          {
            file: "0.489.0-zustaendig.webp",
            alt: "Blatt zu einem Laufwerk mit den Zuständigen je Rolle und dem Knopf „Zuständige eintragen“.",
          },
        ],
      },
    ],
  },
  {
    version: "0.488.0",
    date: "2027-01-01",
    summary: "Seiten der Dokumentation können jetzt auf eine Abteilung verweisen.",
    sections: [
      {
        area: "Dokumentation",
        entries: [
          "Über „/“ und „Verweis“ kannst du jetzt auch eine Abteilung einfügen. Du findest sie über den Namen oder das Kürzel.",
        ],
      },
      {
        area: "IT-Bestand",
        entries: [
          "Abteilungen: Verweisen Doku-Seiten auf eine Abteilung, stehen sie dort im letzten Reiter und als Zeile im Überblick. Du siehst nur Seiten, die du lesen darfst.",
        ],
      },
    ],
  },
  {
    version: "0.487.0",
    date: "2027-01-01",
    summary: "Die Details einer IP-Adresse zeigen jetzt den ganzen Weg vom Namen bis zum Gerät.",
    sections: [
      {
        area: "IT-Bestand",
        entries: [
          "Öffentliche IPs: Öffnest du eine Adresse, siehst du als Weg gezeichnet, welche Namen auf sie zeigen, was die Firewall damit macht und welches Gerät dahinter steht.",
          "Adressen in einem Netz haben dieselben Details, mit dem Weg bis zum Gerät.",
          "Mit „Vorige“ und „Nächste“ blätterst du durch die Liste, ohne die Details zu schließen. „Bearbeiten“ und „Adresse freigeben“ stehen immer unten.",
          "Jeder Block zeigt oben die nächste freie Adresse zum Kopieren, dazu Provider, letzte Änderung und die Notiz. Am Handy steht ein Teil davon hinter „Mehr“.",
        ],
        images: [
          {
            file: "0.487.0-blatt-vorher.webp",
            label: "Vorher",
            alt: "Details einer öffentlichen Adresse: eine lange Liste mit Zweck, Dienst, Ziel, Namen, Firewall und Notiz untereinander, die Knöpfe mittendrin.",
          },
          {
            file: "0.487.0-blatt-nachher.webp",
            label: "Nachher",
            alt: "Dieselbe Adresse: oben eine Karte mit Zuständigen und Block, darunter der Weg von den Namen über Adresse und Firewall bis zum Ziel, mit Symbolen und Linie verbunden.",
          },
          {
            file: "0.487.0-block.webp",
            label: "Block",
            alt: "Kopf eines Blocks: Belegung als Balken, nächste freie Adresse mit Knopf zum Kopieren, darunter Zuständige, Provider, letzte Änderung und Notiz.",
          },
        ],
      },
    ],
  },
  {
    version: "0.486.0",
    date: "2027-01-01",
    summary: "Zuständig für Konten ohne Stelle und M365-Einstellungen ist jetzt eine Stelle.",
    sections: [
      {
        area: "Microsoft 365",
        entries: [
          "Bei „Konten ohne Stelle“ wählst du unter „Zuständig“ eine Stelle statt einer Person. Angezeigt wird, wer sie gerade besetzt.",
          "Auch „Verantwortlich“ bei den M365-Einstellungen ist jetzt eine Stelle statt eines freien Textes.",
          "Wechselt die Person, bleibt die Zuständigkeit bei der Stelle. Du musst nichts nachtragen.",
          "Passte ein bisheriger Eintrag eindeutig zu einer Stelle, ist er schon umgestellt. Alle anderen bleiben stehen, bis du eine Stelle wählst oder sie entfernst.",
        ],
        images: [
          {
            file: "0.486.0-konto-vorher.webp",
            label: "Vorher",
            alt: "Fenster eines Kontos ohne Stelle: Unter „Zuständig“ wird eine Person gesucht.",
          },
          {
            file: "0.486.0-konto-nachher.webp",
            label: "Nachher",
            alt: "Dasselbe Fenster: Unter „Zuständige Stelle“ werden Stellen mit ihrer Person vorgeschlagen.",
          },
        ],
      },
      {
        area: "IT-Bestand",
        entries: [
          "Die Seiten einer Stelle und einer Abteilung nennen unter „Zuständig für“ auch diese Konten und Einstellungen, wenn du sie sehen darfst.",
        ],
      },
    ],
  },
  {
    version: "0.485.0",
    date: "2027-01-01",
    summary: "An der Stelle siehst du jetzt auch Zuständigkeiten, Software und Leihgeräte.",
    sections: [
      {
        area: "IT-Bestand",
        entries: [
          "Die Seite einer Stelle zeigt, für welche Software, Laufwerke und Teams sie zuständig ist.",
          "Darunter stehen die Software der Person und Geräte, die sie ausgeliehen oder vorgemerkt hat.",
          "Wechselt die Person einer Stelle, weist dich die Werkbank auf ihre Software-Zugänge hin, mit Link zur Nutzerliste. Sie ändert daran nichts, du prüfst sie selbst.",
          "Behoben: In der Liste der Software fehlte unter „Zuständig“, wer über eine Stelle eingetragen ist.",
        ],
        images: [
          {
            file: "0.485.0-stelle-vorher.webp",
            label: "Vorher",
            alt: "Seite einer Stelle: Geräte und Lizenz links, rechts nur der Standort.",
          },
          {
            file: "0.485.0-stelle-nachher.webp",
            label: "Nachher",
            alt: "Seite einer Stelle: rechts stehen jetzt „Zuständig für“ mit Laufwerk und Software, „Software der Person“ und „Verleih an die Person“.",
          },
          {
            file: "0.485.0-wechsel.webp",
            label: "Hinweis beim Wechsel",
            alt: "Bearbeiten einer Stelle: Unter den Geräten der bisherigen Person steht der Hinweis „Software-Zugänge prüfen“ mit zwei Programmen.",
          },
        ],
      },
    ],
  },
  {
    version: "0.484.0",
    date: "2027-01-01",
    summary: "DNS-Zonen und öffentliche IP-Blöcke haben jetzt eine zuständige Abteilung.",
    sections: [
      {
        area: "IT-Bestand",
        entries: [
          "An jeder DNS-Zone und jedem öffentlichen IP-Block steht, welche Abteilung zuständig ist. Du siehst sie in der Liste und im Kopf.",
          "Beim Anlegen und Bearbeiten ist die Abteilung Pflicht, sobald es Abteilungen gibt. Was schon eingetragen ist, bleibt ohne, bis es jemand bearbeitet.",
          "„Ohne Abteilung“ zeigt, was noch fehlt. DNS-Zonen kreuzt du in der Liste an und ordnest sie zusammen zu. Bei den öffentlichen IPs geht das über „…“ und „Abteilung für mehrere Blöcke“.",
          "Beide Listen kannst du nach einer Abteilung filtern, die DNS-Zonen auch nach Abteilung gruppieren.",
          "Die Seite einer Abteilung nennt unter „Zuständig für“ jetzt auch ihre DNS-Zonen und öffentlichen IP-Blöcke.",
          "Beim Import gilt die gewählte Abteilung auch für neue DNS-Zonen und öffentliche IP-Blöcke.",
        ],
        images: [
          {
            file: "0.484.0-dns-zonen-vorher.webp",
            label: "Vorher",
            alt: "Liste der DNS-Zonen mit Name, Zahl der Einträge und Stand, ohne Angabe, wer zuständig ist.",
          },
          {
            file: "0.484.0-dns-zonen-nachher.webp",
            label: "Nachher",
            alt: "Dieselbe Liste mit Kästchen zum Auswählen, Spalte „Zuständig“ mit farbiger Marke der Abteilung und den Filtern „Abteilung“ und „Ohne Abteilung“.",
          },
          {
            file: "0.484.0-abteilung-zustaendig.webp",
            label: "Seite einer Abteilung",
            alt: "Reiter „Zuständig für“ einer Abteilung mit ihren DNS-Zonen und öffentlichen IP-Blöcken.",
          },
        ],
      },
    ],
  },
  {
    version: "0.483.0",
    date: "2027-01-01",
    summary:
      "Standort, Zuständige und Notiz stehen jetzt auf allen Detailseiten im IT-Bestand am selben Platz.",
    sections: [
      {
        area: "IT-Bestand",
        entries: [
          "Netze, VLANs, DNS-Zonen, Rack-Geräte, feste Leitungen, Hardware, Arbeitsplätze, Stellen und Abteilungen haben oben alle denselben Kopf.",
          "Ganz oben stehen Symbol, Name und Knöpfe, darunter das, was du nachschlägst, zum Beispiel die nächste freie Adresse. Im grauen Band stehen, soweit es sie gibt, Standort, Zuständige, Bereich, letzte Änderung und Notiz.",
          "„Löschen“ steht bei übergeordneten Netzen, VLANs und festen Leitungen jetzt hinter „…“, ebenso „Liste einfügen“ bei einem Netz.",
          "Eine feste Leitung siehst du als Linie zwischen ihren beiden Enden, in der Farbe ihrer Kabelart.",
          "Am Rack-Gerät zeigt ein Balken, wie viele Anschlüsse belegt sind. Raum, Rolle und Zuständige stehen nur noch im Kopf, nicht mehr bei den „Geräteinfos“.",
        ],
        images: [
          {
            file: "0.483.0-kopf-vorher.webp",
            label: "Vorher",
            alt: "Seite einer festen Leitung: Von, Nach und „Zuletzt geändert“ stehen als Text nebeneinander, darüber Knöpfe zum Bearbeiten und Löschen.",
          },
          {
            file: "0.483.0-kopf-nachher.webp",
            label: "Nachher",
            alt: "Dieselbe Seite: In einem Kasten verbindet eine gelbe Doppellinie die beiden Enden, unten im grauen Band stehen Standort, Messung und letzte Änderung.",
          },
          {
            file: "0.483.0-kopf-netz.webp",
            label: "Netz",
            alt: "Seite eines Netzes mit demselben Kopf: Belegung, nächste freie Adresse und VLAN, darunter Standort, zuständige Abteilung und Bereich im grauen Band.",
          },
        ],
      },
    ],
  },
  {
    version: "0.482.0",
    date: "2027-01-01",
    summary: "Jede Abteilung hat eine eigene Seite: was sie nutzt und wofür sie zuständig ist.",
    sections: [
      {
        area: "IT-Bestand",
        entries: [
          "Im Menü gibt es unter „Stellen & Plätze“ den neuen Punkt „Abteilungen“. Ein Klick auf eine Abteilung zeigt ihre Stellen, Arbeitsplätze, Geräte und Lizenzen, und für welche Netze, Racks, Software, Laufwerke und Teams sie zuständig ist.",
          "Eintragen musst du nichts, die Seite stellt zusammen, was schon in der Werkbank steht. Was du sonst nicht sehen darfst, fehlt auch hier.",
          "Software, Laufwerke und Teams zählen zur Abteilung, wenn bei „Zuständigkeiten“ eine ihrer Stellen eingetragen ist. Direkt eingetragene Personen gehören zu keiner Abteilung.",
          "Stellen, Arbeitsplätze, IP-Adressen, VLANs, Racks, Rack-Geräte und Zuständigkeiten kannst du jetzt nach Abteilung filtern.",
        ],
        images: [
          {
            file: "0.482.0-abteilungen-liste.webp",
            label: "Alle Abteilungen",
            alt: "Liste der Abteilungen mit Stellen, Arbeitsplätzen, Geräten nach Art und dem, wofür sie zuständig sind.",
          },
          {
            file: "0.482.0-abteilungen-seite.webp",
            label: "Seite einer Abteilung",
            alt: "Seite der Abteilung IT mit Reitern; der Überblick zeigt je Thema eine Zeile mit der Zahl.",
          },
        ],
      },
      {
        area: "Tickets",
        entries: [
          "Hast du Zugang zu den Tickets, zeigt die Seite einer Abteilung auch die offenen Tickets der Personen auf ihren Stellen.",
          "Auf der Seite einer Stelle und eines Arbeitsplatzes erscheinen die Tickets jetzt zuverlässig. Bisher fehlten sie dort.",
        ],
      },
    ],
  },
  {
    version: "0.481.1",
    date: "2027-01-01",
    summary: "Der Abgleich mit der Personalliste kommt jetzt mit langen Kostenstellen zurecht.",
    sections: [
      {
        area: "IT-Bestand und Lizenzverwaltung",
        entries: [
          "Der Abgleich bricht nicht mehr ab, wenn eine Kostenstelle mehr als 80 Zeichen hat oder mehrere gleich beginnen. Gekürzte Namen bekommen bei gleichem Anfang eine Zahl, zum Beispiel „(2)“.",
          "Die Werkbank merkt sich, welche lange Kostenstelle zu welcher Abteilung gehört. Gibt es schon eine Abteilung mit dem gekürzten Namen, schlägt sie diese vor, und du entscheidest.",
        ],
      },
    ],
  },
  {
    version: "0.481.0",
    date: "2027-01-01",
    summary: "In der Hardware-Liste siehst du jetzt, welche Abteilung ein Gerät nutzt.",
    sections: [
      {
        area: "IT-Bestand",
        entries: [
          "Die Hardware-Liste hat gleich hinter dem Gerät die Spalte „Abteilung“. Du kannst danach filtern, sortieren, gruppieren und suchen, auch im Excel-Export steht sie.",
          "Eintragen musst du nichts: Die Werkbank nimmt die Abteilung der Stelle, des Arbeitsplatzes oder des Racks. Bei verliehenen Geräten zählt die Stelle der Person.",
          "„ohne Abteilung“ heißt: Jemand nutzt das Gerät, aber an der Stelle, am Arbeitsplatz oder am Rack fehlt die Abteilung. Freie Geräte haben einen Strich, auch wenn sie in einem Raum stehen.",
          "Die Statistik zählt Geräte an Pool-Arbeitsplätzen, verliehene Geräte und Geräte im Rack jetzt bei ihrer Abteilung. Die Zahlen können deshalb anders aussehen als bisher.",
        ],
        images: [
          {
            file: "0.481.0-hardware-abteilung-vorher.webp",
            label: "Vorher",
            alt: "Hardware-Liste mit den Spalten Gerät, Bei wem, Standort, Nummern und Garantie bis, ohne Abteilung.",
          },
          {
            file: "0.481.0-hardware-abteilung-nachher.webp",
            label: "Nachher",
            alt: "Dieselbe Liste: Hinter dem Gerät steht die Abteilung als farbige Marke, am geteilten Arbeitsplatz zwei, beim freien Gerät ein Strich.",
          },
        ],
      },
    ],
  },
  {
    version: "0.480.0",
    date: "2027-01-01",
    summary:
      "An LWL-Leitungen siehst du jetzt, welche Geschwindigkeit voraussichtlich möglich ist.",
    sections: [
      {
        area: "IT-Bestand",
        entries: [
          "Die Seite einer festen LWL-Leitung zeigt „Was die Leitung schafft“: von 1 bis 100 Gbit/s, geschätzt aus Prüfprotokoll und Fasertyp. Dazu steht, welche Module zur Faser passen.",
          "Darunter steht, welche Nummern noch frei sind, was du reparieren solltest und wann nur ein anderes Kabel hilft. Wie gerechnet wird, klappst du auf.",
          "Klickst du unter „Kabel“ auf eine Verbindung, gilt die Einschätzung für den ganzen Weg samt Patchkabeln.",
          "Im Reiter „Feste Leitungen“ filterst du mit „Schafft voraussichtlich“ nach der Geschwindigkeit. Auch der Excel-Export nennt sie.",
        ],
        images: [
          {
            file: "0.480.0-leitung-schafft.webp",
            label: "Feste Leitung",
            alt: "Seite einer festen Leitung mit Multimode OM4: je Geschwindigkeit eine Karte, bis 25 Gbit/s „voraussichtlich“, 40 und 100 Gbit/s „nur mit anderen Modulen“, darunter die freien Nummern.",
          },
        ],
      },
    ],
  },
  {
    version: "0.479.0",
    date: "2027-01-01",
    summary:
      "Die farbige Abteilung mit Kürzel steht jetzt auch bei Software, Eintritten, Austritten, Lizenzen und Tickets.",
    sections: [
      {
        area: "IT-Bestand",
        entries: [
          "Software: „Kosten je Abteilung“ und die Personen an einem Kontingent zeigen die Abteilung in ihrer Farbe.",
          "Eintritte haben eine eigene Spalte „Abteilung“. Auch beim Austritt erkennst du an der Stelle sofort, welche Abteilung es betrifft.",
        ],
        images: [
          {
            file: "0.479.0-kosten-vorher.webp",
            label: "Vorher",
            alt: "Software, Kosten je Abteilung: Die Abteilungen stehen als einfacher Text in der ersten Spalte.",
          },
          {
            file: "0.479.0-kosten-nachher.webp",
            label: "Nachher",
            alt: "Dieselbe Tabelle: Jede Abteilung steht als farbige Marke mit Kürzel da.",
          },
        ],
      },
      {
        area: "Lizenzverwaltung",
        entries: [
          "Übersicht, Vorgänge und Abgleich mit Entra zeigen die Abteilung als farbige Marke. Die Vorgänge haben dafür eine eigene Spalte, nach der du sortieren kannst.",
        ],
      },
      {
        area: "Tickets und Dokumentation",
        entries: [
          "Am Ticket steht neben der Stelle des Melders die Abteilung als Marke, in der Dokumentation auf der Karte eines Rack-Geräts.",
        ],
      },
    ],
  },
  {
    version: "0.478.0",
    date: "2027-01-01",
    summary: "Die zuständige Abteilung erkennst du jetzt überall an ihrer Farbe und ihrem Kürzel.",
    sections: [
      {
        area: "IT-Bestand",
        entries: [
          "Abteilungen stehen bei Netzen, VLANs, Racks, Rack-Geräten, Stellen und Arbeitsplätzen als farbige Marke mit Kürzel da.",
          "In den Listen steht die Abteilung gleich hinter dem Namen. Bei den Stellen hat sie eine eigene Spalte, nach der du sortieren kannst.",
          "Gruppierst du nach Abteilung, steht sie nur noch einmal über der Gruppe.",
          "Farbe und Kürzel hat die Werkbank für alle Abteilungen schon vergeben. Ändern kannst du sie unter „Stammdaten“, „Abteilungen“ mit „Bearbeiten“.",
        ],
        images: [
          {
            file: "0.478.0-abteilung-vorher.webp",
            label: "Vorher",
            alt: "Liste der VLANs: Die zuständige Abteilung steht klein und grau unter dem Namen, hinter dem Bereich.",
          },
          {
            file: "0.478.0-abteilung-nachher.webp",
            label: "Nachher",
            alt: "Dieselbe Liste: In einer eigenen Spalte hinter dem Namen steht die Abteilung als farbige Marke mit Kürzel.",
          },
          {
            file: "0.478.0-stammdaten.webp",
            label: "Stammdaten",
            alt: "Abteilung in den Stammdaten bearbeiten: Name, Kürzel und acht Farben zur Auswahl, darunter die Vorschau der Marke.",
          },
        ],
      },
      {
        area: "Lizenzverwaltung",
        entries: ["Auch bei Stellen und Kontingenten steht die Abteilung als farbige Marke."],
      },
    ],
  },
  {
    version: "0.477.0",
    date: "2027-01-01",
    summary: "Bei DNS-Einträgen und IP-Adressen siehst du jetzt, welches Gerät dahintersteht.",
    sections: [
      {
        area: "IT-Bestand",
        entries: [
          "DNS-Zonen, IP-Adressen und Öffentliche IPs zeigen das Gerät mit Symbol, Art und Ort. Bei DNS findet die Werkbank es über die Adresse, und im Blatt steht der ganze Weg. In Zonen und Netzen suchst, filterst und gruppierst du auch danach.",
          "Heißt eine Adresse genau wie ein Gerät, ist aber nicht verknüpft, schlägt die Werkbank es vor. Du verknüpfst es mit einem Klick, auch mehrere auf einmal.",
          "DNS-Typen haben jetzt Symbol und Farbe: Adressen, Verweise, Mail, Server und Dienste. Mit der Leiste „Art“ zeigst du nur eine davon. SPF, DKIM und DMARC erkennst du am Namen.",
          "Die Seite einer DNS-Zone ist oben viel kürzer, und die Filter lassen sich einklappen. „Zone bearbeiten“ und die Zonendatei stehen jetzt hinter „…“.",
          "Oben am Netz stehen Belegung und nächste freie Adresse groß, die Adresse kopierst du mit einem Klick.",
        ],
        images: [
          {
            file: "0.477.0-dns-geraete.webp",
            label: "DNS-Zone",
            alt: "Einträge einer DNS-Zone mit farbigen Typen, darüber die Leiste „Art“, und einer Spalte „Gerät“ mit Symbol, Name, Art und Ort.",
          },
          {
            file: "0.477.0-netz.webp",
            label: "Netz",
            alt: "Seite eines Netzes: oben ein Kasten mit Belegung und nächster freier Adresse, darunter die Adressen mit ihren Geräten und einem Vorschlag zum Verknüpfen.",
          },
        ],
      },
    ],
  },
  {
    version: "0.476.0",
    date: "2027-01-01",
    summary: "Prüfprotokolle von LWL-Leitungen liest die Werkbank jetzt selbst aus.",
    sections: [
      {
        area: "IT-Bestand",
        entries: [
          "Lädst du ein Prüfprotokoll als PDF hoch, füllt die Werkbank Datum, Messfirma, Ergebnis und Messwerte aus. Du prüfst die Angaben und speicherst mit „Hochladen“.",
          "Gelesen werden Protokolle von EXFO, Fluke und AFL, bei Yokogawa und HP nur das Datum. Alles andere trägst du wie bisher selbst ein.",
          "An der Leitung stehen Länge und Dämpfung je Nummer, unter „Messwerte je Faser“ jede Faser. Ist nur eine durchgefallen, hat auch nur ihre Nummer Mängel.",
          "„Auffällig“ zeigt Fasern, die viel stärker dämpfen oder eine andere Länge haben als die übrigen.",
        ],
        images: [
          {
            file: "0.476.0-protokoll-lesen.webp",
            label: "Hochladen",
            alt: "Fenster zum Hochladen: Aus dem Protokoll sind 24 Fasern gelesen, Datum und Messfirma sind ausgefüllt, darunter die Zuordnung zu den Nummern 1 bis 12 und die Messwerte mit einer auffälligen Faser.",
          },
          {
            file: "0.476.0-messwerte.webp",
            label: "An der Leitung",
            alt: "Prüfprotokoll an einer festen Leitung: 24 Fasern bestanden, eine davon auffällig, mit Länge und Dämpfung bei 1310 und 1550 Nanometern.",
          },
        ],
      },
    ],
  },
  {
    version: "0.475.0",
    date: "2027-01-01",
    summary:
      "Kabel haben jetzt überall dieselben Farben, und bei LWL erkennst du Singlemode und Multimode auf einen Blick.",
    sections: [
      {
        area: "IT-Bestand",
        entries: [
          "Neue Kabelfarben auf der Seite „Kabel“, in der Kabelansicht eines Raums und in 3D: Singlemode ist gelb, Multimode türkis, LWL ohne Angabe blass türkis und Strom grau. Kupfer bleibt blau.",
          "In der Kabelansicht und in 3D kannst du Singlemode und Multimode einzeln ausblenden. Am Kabel und in der Liste der Anschlüsse steht der Fasertyp auch als Text.",
          "Holst du Kabel aus NetBox, kommt der Fasertyp mit, wenn er dort eingetragen ist.",
          "Hängt ein Gerät ohne Rack direkt per LWL am Netz, gibst du den Fasertyp gleich beim Uplink an.",
          "Die Suche ganz oben findet LWL-Kabel und feste Leitungen auch nach ihrem Fasertyp, zum Beispiel mit „OM4“.",
        ],
        images: [
          {
            file: "0.475.0-kabelfarben-vorher.webp",
            label: "Vorher",
            alt: "Seite „Kabel“ mit vier LWL-Verbindungen eines Switches, alle in derselben Farbe.",
          },
          {
            file: "0.475.0-kabelfarben-nachher.webp",
            label: "Nachher",
            alt: "Dieselben Verbindungen: Singlemode in Gelb, Multimode in Türkis und eine ohne Angabe in blassem Türkis, jeweils als doppelter Strich.",
          },
          {
            file: "0.475.0-kabelansicht.webp",
            label: "Kabelansicht",
            alt: "Zwei Racks mit dem gewählten Gerät SW-1: Kupferkabel blau, Singlemode gelb, Multimode türkis und Strom grau; rechts die Anschlüsse mit Fasertyp.",
          },
        ],
      },
    ],
  },
  {
    version: "0.474.0",
    date: "2027-01-01",
    summary:
      "An feste Leitungen kannst du jetzt Prüfprotokolle hängen, und bei LWL steht, ob es Singlemode oder Multimode ist.",
    sections: [
      {
        area: "IT-Bestand",
        entries: [
          "Prüfprotokolle: Öffne unter „Kabel“, Reiter „Feste Leitungen“, eine Leitung und lade den Messbericht als PDF oder Bild hoch, für die ganze Leitung oder einzelne Nummern.",
          "Die Liste der festen Leitungen zeigt, wann zuletzt geprüft wurde. „Nicht ganz geprüft“ und „Mit Mängeln“ filtern danach.",
          "LWL-Patchkabel und feste LWL-Leitungen haben jetzt einen Fasertyp, zum Beispiel Singlemode OS2 oder Multimode OM4. Treffen sich beide auf einem Weg, bekommst du einen Hinweis.",
          "Den Fasertyp mehrerer fester Leitungen änderst du auf einmal: auswählen, dann „Bearbeiten“.",
          "Am Kabel heißt „Bezeichnung ändern“ jetzt „Kabel bearbeiten“.",
        ],
        images: [
          {
            file: "0.474.0-pruefprotokolle.webp",
            label: "Prüfprotokolle",
            alt: "Seite einer festen Leitung mit zwei Prüfprotokollen: Datum, Ergebnis „bestanden“ oder „mit Mängeln“, betroffene Nummern und Knöpfe zum Ansehen und Herunterladen.",
          },
          {
            file: "0.474.0-fasertyp.webp",
            label: "Feste Leitungen",
            alt: "Reiter „Feste Leitungen“: eine Leitung mit Fasertyp Singlemode OS2, darunter das Datum der letzten Prüfung und die Nummern 1 bis 12.",
          },
        ],
      },
    ],
  },
  {
    version: "0.473.1",
    date: "2027-01-01",
    summary: "Aus der Topologie lassen sich mehrere Geräte nacheinander anlegen.",
    sections: [
      {
        area: "IT-Bestand",
        entries: [
          "Legst du aus der Topologie heraus ein Gerät an, öffnet „Anlegen und nächstes eintragen“ jetzt ein leeres Fenster für das nächste Gerät. Bisher blieb es gesperrt stehen.",
        ],
      },
    ],
  },
  {
    version: "0.473.0",
    date: "2027-01-01",
    summary:
      "Auf der Seite „Kabel“ siehst du jetzt ganze Verbindungen, vom Anschluss bis zum Ziel.",
    sections: [
      {
        area: "IT-Bestand",
        entries: [
          "„Kabel“ beginnt mit dem neuen Reiter „Verbindungen“: je Zeile ein ganzer Weg, gezeichnet vom Anschluss bis zum Ziel. Wege, die an einem Patchfeld ohne Ziel enden, findest du mit „Ziel offen“.",
          "„Feste Leitungen“ zeigt beide Räume und jede Nummer. Ein Klick auf eine belegte Nummer öffnet die Verbindung.",
          "Die Patchkabel stehen jetzt unter „Kabelliste“, mit der Bezeichnung vorn und dem Gerät, zu dem der Weg führt.",
          "An beiden Enden steht der Stecker mit Zeichnung, zum Beispiel RJ45, LC oder E2000. Auch die Suche findet ihn.",
          "Kupfer, LWL und Strom haben eigene Symbole und Striche. Am Handy sind alle drei Reiter als Karten aufgebaut.",
          "Mit „Filter einklappen“ verschwindet der Kasten mit Suche und Filtern, und die Liste bekommt mehr Platz.",
          "Gruppiert nach Gerät fehlten bisher Kabel, bei denen das Gerät am zweiten Ende hing. Bei Geräten ohne Rack blieb außerdem eine Angabe halb leer. Beides stimmt jetzt.",
        ],
        images: [
          {
            file: "0.473.0-kabel-vorher.webp",
            label: "Vorher",
            alt: "Seite „Kabel“ als Tabelle: Jedes Patchkabel hat eine eigene Zeile mit „Von“, „Nach“ und „Weiter nach“.",
          },
          {
            file: "0.473.0-kabel-nachher.webp",
            label: "Nachher",
            alt: "Reiter „Verbindungen“: je Anschluss eines Switches eine Linie über zwei Patchfelder bis zum Gerät am anderen Ende, mit Steckern an beiden Enden.",
          },
          {
            file: "0.473.0-feste-leitungen.webp",
            label: "Feste Leitungen",
            alt: "Feste Leitung zwischen zwei Räumen: links und rechts Raum, Patchfeld und Stecker, dazwischen die Nummern 1 bis 24, belegte gefüllt.",
          },
        ],
      },
    ],
  },
  {
    version: "0.472.3",
    date: "2027-01-01",
    summary: "Ein Switch mit falscher Art fällt jetzt in der Topologie auf.",
    sections: [
      {
        area: "IT-Bestand",
        entries: [
          "Legst du ein neues Modell für ein Rack-Gerät an, wählst du die Art jetzt selbst. Bisher war „Server“ vorgewählt, und so wurde ein Switch leicht als Server angelegt. Er fehlte dann in der Topologie.",
          "Meldet ein Switch ein Gerät, das es mit diesem Namen schon gibt, nur mit einer anderen Art, steht das jetzt am Punkt, mit Link zum Gerät. Dort stellst du die Art um.",
          "Legst du ein Gerät aus der Topologie heraus an und nimmst ein neues Modell, ist „Switch“ schon gewählt.",
        ],
        images: [
          {
            file: "0.472.3-art-vorher.webp",
            label: "Vorher",
            alt: "Fenster zu einem Punkt: Ein Gerät meldet sich und ist angeblich nicht eingetragen.",
          },
          {
            file: "0.472.3-art-nachher.webp",
            label: "Nachher",
            alt: "Dasselbe Fenster: Ein Gerät mit diesem Namen gibt es, aber als Server, mit der Möglichkeit „Art am Gerät ändern“.",
          },
        ],
      },
    ],
  },
  {
    version: "0.472.2",
    date: "2027-01-01",
    summary: "Fotos kleiner Switches werden jetzt richtig zugeschnitten.",
    sections: [
      {
        area: "IT-Bestand",
        entries: [
          "Am Modell erkennt die Werkbank jetzt auch Geräte, die schmaler als ein Rack sind, zum Beispiel einen Switch mit acht Anschlüssen. Bisher blieb davon manchmal nur ein kleines Stück übrig.",
          "Netzwerkanschlüsse im Schatten hält sie seltener für LWL.",
          "Ist sie sich beim Zuschnitt nicht sicher und hat nur ein Teil erkannt, beginnt der Rahmen jetzt um das ganze Gerät.",
        ],
      },
    ],
  },
  {
    version: "0.472.1",
    date: "2026-12-31",
    summary: "Geräte im Raum lassen sich ohne Uplink speichern.",
    sections: [
      {
        area: "IT-Bestand",
        entries: [
          "Stellst du ein Gerät ohne Rack in einen Raum, ist der Uplink jetzt freiwillig: „Später eintragen“ ist vorgewählt. Einen Anschluss brauchst du erst, wenn du „Über ein Patchfeld“ oder „Direkt an ein Gerät“ wählst.",
          "„Uplink eintragen“ schlägt jetzt immer einen freien Anschluss vor, auch wenn am Switch schon etwas anderes steckt.",
        ],
      },
    ],
  },
  {
    version: "0.472.0",
    date: "2026-12-31",
    summary: "Kleine Switches im Büro brauchen kein Rack mehr: Gib ihnen einfach einen Raum.",
    sections: [
      {
        area: "IT-Bestand",
        entries: [
          "Rack-Geräte dürfen jetzt ohne Rack in einem Raum sein, zum Beispiel ein kleiner Switch im Büro. Wähl beim Anlegen oder unter „Platz ändern“ „Im Raum, ohne Rack“ und den Raum. Auf Wunsch schreibst du dazu, wo im Raum es zu finden ist.",
          "Der Uplink geht über ein Patchfeld im Technikraum oder direkt an ein anderes Gerät am selben Standort. Im Büro brauchst du dafür kein Patchfeld.",
          "Fehlt an so einem Switch der Uplink oder vorn am Patchfeld noch ein Kabel, sagt das ein Hinweis auf seiner Seite. In der Liste findest du beides mit dem Filter „Uplink fehlt“.",
          "Im Netzplan steht das Gerät in seinem Raum. Räume ohne Rack haben einen gestrichelten Rahmen.",
          "„Umsetzen“ heißt jetzt „Platz ändern“. Zum Ausbauen wählst du dort „Noch offen“ und dann „Ausbauen“.",
        ],
        images: [
          {
            file: "0.472.0-platz-vorher.webp",
            label: "Vorher",
            alt: "Fenster „Umsetzen“: Ein Gerät ließ sich nur in ein Rack setzen.",
          },
          {
            file: "0.472.0-platz-nachher.webp",
            label: "Nachher",
            alt: "Fenster „Platz ändern“ mit „Im Raum, ohne Rack“: Raum, Stelle im Raum und Uplink über ein Patchfeld.",
          },
        ],
      },
    ],
  },
  {
    version: "0.471.0",
    date: "2026-12-31",
    summary: "Die Werkbank sagt dir, wenn ein Switch in Wirklichkeit ein Stack ist.",
    sections: [
      {
        area: "IT-Bestand",
        entries: [
          "Meldet ein Switch mehrere Mitglieder, steht in der Werkbank aber nur als ein Gerät, siehst du oben auf seiner Seite „Sieht nach einem Stack aus“. Mit „Stack zuordnen“ verbindest du ihn mit den anderen.",
          "Legst du einen Stack an, gelten die gelesenen VLANs von selbst für alle seine Switches. Du musst die Quelle nicht mehr neu wählen.",
          "Im Fenster mit den Befehlen zum Umstellen steht bei jedem Stack „Stack“ dabei. Bei AOS-S bietet es dort keinen geplanten Neustart mehr an, weil der die Änderung nicht zurücknimmt.",
        ],
        images: [
          {
            file: "0.471.0-stack-hinweis.webp",
            alt: "Hinweis „Sieht nach einem Stack aus“ auf der Seite eines Switches mit dem Knopf „Stack zuordnen“.",
          },
        ],
      },
    ],
  },
  {
    version: "0.470.1",
    date: "2026-12-31",
    summary: "Seiten öffnen wieder immer oben.",
    sections: [
      {
        area: "Überall",
        entries: [
          "Öffnest du etwas aus einer langen Liste, zum Beispiel einen Switch, beginnt die Seite jetzt immer oben. Bisher stand sie manchmal weiter unten.",
          "„Zurück“ bringt dich wieder an die Stelle in der Liste, an der du warst.",
        ],
      },
    ],
  },
  {
    version: "0.470.0",
    date: "2026-12-31",
    summary:
      "Steht ein Switch von Aruba noch in VLAN 1, bekommst du die Befehle zum Umstellen gezeigt.",
    sections: [
      {
        area: "IT-Bestand",
        entries: [
          "Im Hinweis „VLAN am Switch noch nicht eingestellt“ gibt es jetzt „Befehle anzeigen“. Das Fenster führt dich in vier Schritten durch das Umstellen, passend zu AOS-CX oder AOS-S. Ausführen musst du die Befehle selbst, die Werkbank schickt nichts an den Switch.",
          "Zuerst bestätigst du den Uplink und dein Management-VLAN. Danach startest du eine automatische Rücknahme, falls etwas schiefgeht, und der Uplink kommt zuletzt dran. Der Weg zurück zu VLAN 1 steht ganz unten.",
          "Ist der Uplink gebündelt, stellst du das Bündel als Ganzes um.",
          "Ist etwas nicht eindeutig, zum Beispiel das Modell, siehst du statt der Befehle den Grund. Den Knopf bekommt, wer den Switch pflegt.",
        ],
        images: [
          {
            file: "0.470.0-befehle-vorher.webp",
            label: "Vorher",
            alt: "Hinweis „VLAN am Switch noch nicht eingestellt“ ohne Knopf.",
          },
          {
            file: "0.470.0-befehle-nachher.webp",
            label: "Nachher",
            alt: "Derselbe Hinweis mit dem Knopf „Befehle anzeigen“.",
          },
          {
            file: "0.470.0-befehle-fenster.webp",
            label: "Fenster",
            alt: "Fenster mit den Schritten „Automatische Rücknahme starten“ und „Umstellen“, jeweils mit Befehlen zum Kopieren.",
          },
        ],
      },
    ],
  },
  {
    version: "0.469.0",
    date: "2026-12-31",
    summary:
      "Steht ein Switch noch in VLAN 1, siehst du, in welchem VLAN die Geräte wirklich sind.",
    sections: [
      {
        area: "IT-Bestand",
        entries: [
          "Manche Switches führen alles in VLAN 1, und erst der Switch darüber steckt es in das richtige VLAN. Am Anschluss steht jetzt zum Beispiel „VLAN 1, über Uplink 20 Clients“ mit einem kleinen Pfeil. Bisher galt jeder dieser Anschlüsse als Abweichung.",
          "Oben am Switch steht einmal, dass das VLAN dort noch nicht eingestellt ist, mit Uplink und betroffenen Anschlüssen. Stellst du es am Switch ein, verschwindet der Hinweis von selbst.",
          "Unter „Rack-Geräte“ findest du diese Switches mit dem Filter „VLAN noch nicht eingestellt“.",
          "Damit das klappt, muss das Kabel zum Switch darüber eingetragen sein. Fehlt es, steht „Uplink unklar“ da, und die eingetragenen VLANs bleiben, wie sie sind.",
        ],
        images: [
          {
            file: "0.469.0-uplink-vorher.webp",
            label: "Vorher",
            alt: "Seite eines Switches mit einem Kasten, nach dem 21 Anschlüsse anders eingestellt sind als eingetragen.",
          },
          {
            file: "0.469.0-uplink-nachher.webp",
            label: "Nachher",
            alt: "Dieselbe Seite mit dem Hinweis „VLAN am Switch noch nicht eingestellt“, dem Uplink und den betroffenen Anschlüssen.",
          },
          {
            file: "0.469.0-uplink-anschluss.webp",
            label: "Am Anschluss",
            alt: "Anschluss 3 mit „VLAN 1, über Uplink 20 Clients“ und dem Weg zum VLAN; die Kacheln tragen einen kleinen Pfeil nach oben.",
          },
        ],
      },
    ],
  },
  {
    version: "0.468.0",
    date: "2026-12-31",
    summary: "PCs und Notebooks stehen überall mit ihrem Hostnamen da, das Modell darunter.",
    sections: [
      {
        area: "IT-Bestand",
        entries: [
          "PCs und Notebooks heißen jetzt nach ihrem Hostnamen: in den Listen, auf ihrer Seite, in der Suche, in Tickets und bei Stellen und Arbeitsplätzen. Das Modell steht darunter.",
          "Ist kein Hostname eingetragen, bleibt die Bezeichnung. Monitore, Docks und andere Geräte heißen wie bisher.",
          "Bei Ausgabe, Rückgabe und Verleih stehen Hostname und Modell zusammen. Die Suche findet dort jetzt auch den Hostnamen.",
          "Bekommt ein Gerät in NinjaOne einen neuen Hostnamen, heißt es nach dem nächsten Abgleich auch hier so. Ältere Einträge im Verlauf behalten den alten Namen.",
        ],
        images: [
          {
            file: "0.468.0-hardware-vorher.webp",
            label: "Vorher",
            alt: "Liste „Hardware“: Zwei PCs und ein Notebook stehen mit Hersteller und Modell da, der Hostname klein darunter.",
          },
          {
            file: "0.468.0-hardware-nachher.webp",
            label: "Nachher",
            alt: "Dieselbe Liste: Zwei Notebooks und ein PC stehen mit ihrem Hostnamen da, das Modell klein darunter. Ein Monitor heißt wie bisher.",
          },
        ],
      },
    ],
  },
  {
    version: "0.467.0",
    date: "2026-12-31",
    summary:
      "Gelesene VLANs stehen auf Wunsch von selbst am Anschluss, Änderungen findest du im Verlauf.",
    sections: [
      {
        area: "IT-Bestand",
        entries: [
          "Du kannst jeden Switch darauf umstellen, dass seine gelesenen VLANs von selbst an den Anschlüssen stehen. Übernehmen musst du dort dann nichts mehr. Eine Vorschau zeigt vorher, was sich ändert.",
          "Ändert sich ein VLAN am Switch, steht das im Verlauf des Geräts als „vom Switch gelesen“, mit altem und neuem Wert.",
          "Wichtige Anschlüsse hältst du fest. Sie bleiben, wie sie sind, und du bekommst eine Meldung, wenn der Switch dort anders eingestellt ist.",
          "Vergibt RADIUS an einem Anschluss das VLAN, trägst du das ein. Du siehst dann das zuletzt gelesene, und der Verlauf bleibt kurz.",
          "Ein VLAN, das es in der Werkbank noch nicht gibt, steht mit seiner Nummer am Anschluss. Mit „Anlegen“ bekommt es einen Namen.",
          "Zum Umstellen klickst du auf der Seite des Switches auf „Von selbst übernehmen“. Bis dahin bleibt alles, wie es ist.",
        ],
        images: [
          {
            file: "0.467.0-vlans-vorher.webp",
            label: "Vorher",
            alt: "Seite eines Switches mit einem Kasten, in dem vier abweichende Anschlüsse einzeln zu klären sind.",
          },
          {
            file: "0.467.0-vlans-nachher.webp",
            label: "Nachher",
            alt: "Dieselbe Seite nach dem Umstellen: Nur ein festgehaltener Anschluss ist zu klären, die übrigen zeigen die gelesenen VLANs, vier davon mit einem R für RADIUS.",
          },
          {
            file: "0.467.0-vlans-umstellen.webp",
            label: "Vorschau",
            alt: "Seite „VLANs vom Switch übernehmen“ mit der Auswahl der Switches und je Anschluss der Wahl zwischen „Vom Switch nehmen“ und „Festhalten“.",
          },
          {
            file: "0.467.0-vlans-verlauf.webp",
            label: "Verlauf",
            alt: "Verlauf eines Switches mit Einträgen „vom Switch gelesen“, je Anschluss alter und neuer Wert und die Zeit der Änderung.",
          },
        ],
      },
    ],
  },
  {
    version: "0.466.0",
    date: "2026-12-31",
    summary:
      "Die Seite „Racks“ ist kürzer und übersichtlicher, wenn viele Räume nur ein Rack haben.",
    sections: [
      {
        area: "IT-Bestand",
        entries: [
          "Die „Tabelle“ ist jetzt nach Standort gruppiert statt nach Raum. Raum, Haus und Etage stehen direkt am Rack.",
          "Sortieren vergleicht damit alle Racks eines Standorts, zum Beispiel nach „Platz am Stück“. „nach Raum“ kannst du weiter wählen; hast du die Liste schon einmal umgestellt, bleibt deine Ansicht. „Gruppieren“ stellt sie um.",
          "Am Handy braucht ein Rack in der Tabelle nur noch einen kurzen Eintrag. Zuständige und Geräte siehst du, wenn du das Rack öffnest.",
          "In der „Übersicht“ haben Räume mit nur einem Rack schmale Kacheln, am Handy stehen zwei nebeneinander.",
        ],
        images: [
          {
            file: "0.466.0-racks-vorher.webp",
            label: "Vorher",
            alt: "Tabelle der Racks nach Raum gruppiert: Viele Racks stehen einzeln unter einer eigenen Überschrift.",
          },
          {
            file: "0.466.0-racks-nachher.webp",
            label: "Nachher",
            alt: "Tabelle der Racks nach Standort gruppiert, unter jedem Namen stehen Raum, Haus und Etage.",
          },
          {
            file: "0.466.0-racks-uebersicht.webp",
            alt: "Übersicht: ein Serverraum mit vier Racks als breite Kachel, daneben und darunter schmale Kacheln für Räume mit einem Rack.",
            caption: "Schmale Kacheln in der „Übersicht“",
          },
        ],
      },
    ],
  },
  {
    version: "0.465.0",
    date: "2026-12-31",
    summary:
      "Unter „Standorte“ steht der Grundriss weiter oben, die Raumliste ist übersichtlicher.",
    sections: [
      {
        area: "IT-Bestand",
        entries: [
          "Über dem Grundriss steht jetzt nur noch eine Zeile. Raumnummern, Arbeitsplätze und Access Points blendest du unter „Anzeigen“ aus und ein.",
          "Die Räume stehen unter dem Grundriss, jeder in einer Zeile mit Nutzung, Personen und Plätzen. Ein Punkt ist ein belegter Platz, ein Ring ein freier.",
          "Zeigst du mit der Maus auf einen Raum in der Liste, hebt ihn der Grundriss hervor.",
          "Klickst du auf einem breiten Bildschirm einen Raum an, stehen seine Angaben rechts und die Liste bleibt stehen.",
          "„Etage bearbeiten“ ist jetzt der Stift neben dem Namen der Etage, „Access Point setzen“ steht oben neben „Räume bearbeiten“.",
        ],
        images: [
          {
            file: "0.465.0-grundriss-vorher.webp",
            label: "Vorher",
            alt: "Seite einer Etage, auf der Auswahl, Knöpfe und Häkchen in vier Zeilen über dem Grundriss stehen.",
          },
          {
            file: "0.465.0-grundriss-nachher.webp",
            label: "Nachher",
            alt: "Seite einer Etage mit einer Zeile Bedienung, direkt darunter der Grundriss und die Raumliste mit Personen und Plätzen.",
          },
        ],
      },
    ],
  },
  {
    version: "0.464.0",
    date: "2026-12-31",
    summary:
      "Auch bei Hardware, Arbeitsplätzen und Rack-Geräten erkennst du den Standort an seiner Farbe.",
    sections: [
      {
        area: "IT-Bestand",
        entries: [
          "Bei Hardware, Arbeitsplätzen und Rack-Geräten steht der Standort als farbige Marke unter Raum und Etage, auch auf der Seite des einzelnen Eintrags.",
          "Unter „Standorte“ hat das Gebäude-Symbol im Baum dieselbe Farbe.",
          "Gruppierst du Arbeitsplätze nach Standort, stehen gleichnamige Standorte aus verschiedenen Städten jetzt getrennt.",
        ],
        images: [
          {
            file: "0.464.0-hardware-vorher.webp",
            label: "Vorher",
            alt: "Liste der Hardware, in der Standort und Etage klein und grau unter dem Raum stehen.",
          },
          {
            file: "0.464.0-hardware-nachher.webp",
            label: "Nachher",
            alt: "Liste der Hardware: Unter Raum und Etage steht der Standort als farbige Marke mit Gebäude-Symbol.",
          },
          {
            file: "0.464.0-arbeitsplaetze-nachher.webp",
            alt: "Liste der Arbeitsplätze mit farbiger Standort-Marke unter Raum und Etage.",
            caption: "Arbeitsplätze",
          },
          {
            file: "0.464.0-rack-geraete-nachher.webp",
            alt: "Liste der Rack-Geräte mit farbiger Standort-Marke unter Rack und Raum.",
            caption: "Rack-Geräte",
          },
          {
            file: "0.464.0-standorte-nachher.webp",
            alt: "Baum der Standorte: Jedes Gebäude-Symbol hat die Farbe seines Standorts.",
            caption: "Standorte",
          },
        ],
      },
    ],
  },
  {
    version: "0.463.0",
    date: "2026-12-31",
    summary: "Die Liste der Access Points zeigt auf einen Blick, was läuft und was zu klären ist.",
    sections: [
      {
        area: "IT-Bestand",
        entries: [
          "Vor jedem Access Point steht dasselbe Zeichen wie auf dem Grundriss, mit seinem Stand. Den Standort erkennst du an der farbigen Marke.",
          "Der Kopf jeder Gruppe zeigt mit einem Balken und Zahlen, wie viele Access Points online oder offline sind.",
          "Über der Liste steht, was zu klären ist: offline, fehlendes VLAN, ohne Anschluss oder noch nicht eingezeichnet. Der Knopf daneben zeigt genau diese.",
          "Die Firmware steht jetzt neben dem Modell. Nach Status und Firmware sortierst du über „Sortieren“.",
          "„Standorte der Firewalls“ findest du oben rechts.",
        ],
        images: [
          {
            file: "0.463.0-access-points-vorher.webp",
            label: "Vorher",
            alt: "Liste der Access Points mit einzelnen Spalten für Firmware, Status und Firewall, der Ort nur als Text.",
          },
          {
            file: "0.463.0-access-points-nachher.webp",
            label: "Nachher",
            alt: "Liste der Access Points mit rundem Zeichen und Stand vor jedem Namen, farbigen Standort-Marken und einem Balken mit Zahlen im Kopf der Gruppe.",
          },
          {
            file: "0.463.0-access-points-klaeren.webp",
            alt: "Kasten „6 Access Points zu klären“ mit vier Gründen, je mit einem Knopf, der die passenden zeigt.",
            caption: "Was zu klären ist",
          },
        ],
      },
    ],
  },
  {
    version: "0.462.0",
    date: "2026-12-31",
    summary:
      "Die Seite „Racks“ zeigt auf einen Blick, wie voll die Racks sind und wo noch Platz ist.",
    sections: [
      {
        area: "IT-Bestand",
        entries: [
          "Die „Übersicht“ zeichnet in jedem Raum seine Racks und nennt die freien Höheneinheiten. Ein Klick öffnet das Rack.",
          "„Platz für“ zeigt, wo ein Gerät noch hinpasst: Wähl, wie viele Höheneinheiten es braucht. Passende Lücken sind grün.",
          "Die Suche findet jetzt auch Geräte und hebt sie im Rack hervor.",
          "„Alle Racks“ heißt jetzt „Tabelle“ und nennt den größten freien Platz am Stück, auch im Excel-Export. Suche und Filter bleiben beim Umschalten erhalten.",
          "Den Standort wählst du mit einem Klick über der Liste.",
        ],
        images: [
          {
            file: "0.462.0-racks-vorher.webp",
            label: "Vorher",
            alt: "Seite „Racks“ mit Karten der Räume, auf denen nur Name, Ort und Zahl der Racks stehen.",
          },
          {
            file: "0.462.0-racks-nachher.webp",
            label: "Nachher",
            alt: "Seite „Racks“ mit gezeichneten Racks je Raum und ihren freien Höheneinheiten, darüber Knöpfe je Standort.",
          },
          {
            file: "0.462.0-racks-platz.webp",
            alt: "„Platz für 10 HE am Stück“: passende Lücken sind grün, zu volle Racks stehen blass daneben.",
            caption: "„Platz für“",
          },
        ],
      },
    ],
  },
  {
    version: "0.461.0",
    date: "2026-12-31",
    summary: "Der DNS-Abgleich steht jetzt direkt bei den DNS-Zonen.",
    sections: [
      {
        area: "IT-Bestand › Netz",
        entries: [
          "„DNS-Abgleich“ ist kein eigener Menüpunkt mehr, sondern ein Reiter unter „DNS-Zonen“. Die Zahl am Reiter sagt dir, wie viele Abweichungen offen sind.",
          "Jede Zone, die geprüft wird, hat jetzt auch einen Reiter „Abgleich“ nur mit ihren eigenen Abweichungen.",
          "Weicht ein Eintrag ab, kommst du mit „Vergleichen und entscheiden“ direkt zur Entscheidung und bleibst in der Zone.",
          "Lesezeichen und Links auf den DNS-Abgleich funktionieren weiter.",
        ],
        images: [
          {
            file: "0.461.0-dns-abgleich-vorher.webp",
            label: "Vorher",
            alt: "Eigene Seite „DNS-Abgleich“ mit eigenem Punkt im Menü neben „DNS-Zonen“.",
          },
          {
            file: "0.461.0-dns-abgleich-nachher.webp",
            label: "Nachher",
            alt: "Eine Zone mit den Reitern „Einträge“ und „Abgleich“, darunter nur die Abweichungen dieser Zone. Im Menü steht nur noch „DNS-Zonen“.",
          },
        ],
      },
    ],
  },
  {
    version: "0.460.0",
    date: "2026-12-31",
    summary: "Bei IP-Adressen, VLANs und Öffentlichen IPs siehst du auf einen Blick den Standort.",
    sections: [
      {
        area: "IT-Bestand",
        entries: [
          "Der Standort steht als farbige Marke an jedem Netz, jedem VLAN und jedem öffentlichen Block.",
          "Über den drei Listen wählst du mit einem Klick einen Standort und siehst, wie viele Einträge er hat. Bei IP-Adressen und VLANs ersetzt das den Filter „Standort“.",
          "Gilt ein VLAN überall, steht der Standort an jedem seiner Netze.",
          "Öffentliche Blöcke können jetzt einen Standort haben. Du wählst ihn direkt am Block oder unter „Block bearbeiten“.",
          "Jeder Standort bekommt von selbst eine Farbe. Ändern kannst du sie unter „Standorte“ mit „Name und Farbe ändern“.",
        ],
        images: [
          {
            file: "0.460.0-ip-adressen-vorher.webp",
            label: "Vorher",
            alt: "Liste der IP-Adressen, in der der Standort klein und grau unter dem Namen des Netzes steht.",
          },
          {
            file: "0.460.0-ip-adressen-nachher.webp",
            label: "Nachher",
            alt: "Liste der IP-Adressen mit farbigen Standort-Marken in einer eigenen Spalte, darüber Knöpfe je Standort mit Anzahl.",
          },
          {
            file: "0.460.0-vlans-nachher.webp",
            alt: "Liste der VLANs: Bei VLANs, die überall gelten, steht der Standort als Marke neben jedem Netz.",
            caption: "VLANs",
          },
          {
            file: "0.460.0-oeffentliche-ips-nachher.webp",
            alt: "Öffentliche IPs: Blöcke mit Standort-Marke, an einem Block ohne Standort der Knopf „Standort wählen“.",
            caption: "Öffentliche IPs",
          },
        ],
      },
    ],
  },
  {
    version: "0.459.0",
    date: "2026-12-31",
    summary: "Beim Laden siehst du jetzt überall dasselbe Bild: Geräte fallen in ein Rack.",
    sections: [
      {
        area: "Überall",
        entries: [
          "Lädt eine Seite, fallen Geräte in ein Rack, bis es voll ist. In Kästen und Fenstern gibt es dasselbe in klein.",
          "Geht es schnell, erscheint das Bild gar nicht erst. Dauert eine Seite länger als acht Sekunden, sagt sie dir, dass sie noch arbeitet.",
          "Hast du auf deinem Gerät „Bewegung reduzieren“ eingeschaltet, steht das Bild still.",
        ],
        images: [
          {
            file: "0.459.0-ladeanzeige-vorher.webp",
            label: "Vorher",
            alt: "Seite „Rack-Geräte“ beim Laden, links steht nur der Text „Wird geladen …“.",
          },
          {
            file: "0.459.0-ladeanzeige-nachher.webp",
            label: "Nachher",
            alt: "Seite „Rack-Geräte“ beim Laden, in der Mitte ein Rack mit bunten Geräten, darunter „Wird geladen …“.",
          },
        ],
      },
    ],
  },
  {
    version: "0.458.1",
    date: "2026-12-31",
    summary: "Der DNS-Abgleich prüft jetzt auch Einträge mit Stern.",
    sections: [
      {
        area: "IT-Bestand",
        entries: [
          "Im DNS-Abgleich stehen Einträge mit Stern wie „*.example.com“ nicht mehr immer auf „Fehler“, sondern werden geprüft wie alle anderen. Deshalb können dort neue Abweichungen auftauchen.",
        ],
      },
      {
        area: "IT-Tools",
        entries: ["Die DNS-Abfrage beantwortet jetzt auch Namen mit Stern am Anfang."],
      },
    ],
  },
  {
    version: "0.458.0",
    date: "2026-12-31",
    summary: "Die Startseite nennt jede Frist mit Datum und zeigt, wie es den Systemen geht.",
    sections: [
      {
        area: "Startseite",
        entries: [
          "„Mit Frist“ zeigt jede Frist einzeln mit Datum und wie lange noch Zeit ist, die früheste zuerst. Ein Klick führt direkt zum Eintrag.",
          "„Für dich“ nennt deine Tickets, Kommentare und Bestätigungen einzeln, statt sie nur zu zählen.",
          "„Stand der Systeme“ zeigt auf einen Blick, wo etwas nicht stimmt. Alles ohne Befund ist eingeklappt. Das ersetzt „Bereiche im Blick“.",
          "Läuft gerade eine Störung bei Microsoft, steht sie ganz oben.",
        ],
        images: [
          {
            file: "0.458.0-startseite-vorher.webp",
            label: "Vorher",
            alt: "Startseite, auf der Fristen und eigene Einträge nur als Zahl je Aufgabe stehen, rechts „Bereiche im Blick“.",
          },
          {
            file: "0.458.0-startseite-nachher.webp",
            label: "Nachher",
            alt: "Startseite mit rotem Hinweis auf eine Störung, einzelnen Fristen mit Datum und rechts dem Stand der Systeme.",
          },
        ],
      },
    ],
  },
  {
    version: "0.457.0",
    date: "2026-12-31",
    summary: "Die Startseite sagt dir im Klartext, was ansteht und was neu ist.",
    sections: [
      {
        area: "Startseite",
        entries: [
          "Unter der Begrüßung steht in einem Satz, was ansteht. Die vier Zahlen darunter sind weg.",
          "Vor jeder Zeile zeigt ein Symbol, zu welchem Bereich sie gehört, dasselbe wie links in der Leiste.",
          "„Neu seit …“ nennt die wichtigsten Neuigkeiten seit deinem letzten Besuch einzeln, statt sie nur zu zählen. Ein Klick führt direkt hin.",
          "Mit „Alles gesehen“ zählt Neues ab jetzt. Das geht nun auch auf der Startseite.",
        ],
        images: [
          {
            file: "0.457.0-startseite-vorher.webp",
            label: "Vorher",
            alt: "Startseite mit vier Zahlen im Überblick, darunter Aufgaben als lange Liste und rechts „Bereiche im Blick“.",
          },
          {
            file: "0.457.0-startseite-nachher.webp",
            label: "Nachher",
            alt: "Startseite mit einem Satz unter der Begrüßung, Aufgaben mit den Symbolen ihrer Bereiche und rechts den Neuigkeiten im Klartext.",
          },
        ],
      },
    ],
  },
  {
    version: "0.456.0",
    date: "2026-12-30",
    summary: "Die Statistik zeigt den ganzen IT-Bestand auf einen Blick.",
    sections: [
      {
        area: "IT-Bestand",
        entries: [
          "Die Statistik beginnt mit einem Überblick über alles: Geräte, Stellen, Vorgänge, Software, Netz, Racks, Kabel und Access Points, dazu eine Tabelle je Standort. Ein Klick auf eine Zahl öffnet die passende Liste.",
          "Oben wählst du einen Standort oder einen Pflegebereich. „Meine Bereiche“ zeigt nur, was dir freigegeben ist.",
          "Neu ist „Planung“: Welches Netz läuft voll, in welchen Raum passt noch ein Gerät, und was fällt aus, wenn eine USV oder ein Switch ausfällt?",
          "Die bisherigen Auswertungen der Geräte stehen unter „Geräte im Detail“, gekürzt auf die sechs wichtigsten.",
          "Auch die Listen von Hardware, Arbeitsplätzen, Netzen, VLANs, Racks, Rack-Geräten, Kabeln und Access Points filterst du jetzt nach Standort, im Netz und bei den Racks auch nach Bereich.",
        ],
        images: [
          {
            file: "0.456.0-statistik-vorher.webp",
            label: "Vorher",
            alt: "Statistik mit sechs Kennzahlen nur zu Geräten und Balken je Art, darüber vier Filter und sechs Reiter.",
          },
          {
            file: "0.456.0-statistik-nachher.webp",
            label: "Nachher",
            alt: "Statistik mit den Filtern Standort und Pflegebereich und je einer Karte für Geräte, Stellen & Arbeitsplätze und laufende Vorgänge, jeweils mit Gesamtzahl und Aufteilung.",
          },
        ],
      },
    ],
  },
  {
    version: "0.455.0",
    date: "2026-12-30",
    summary:
      "Ein fehlender Rechnungssteller und der Arbeitsplatz für einen Eintritt entstehen dort, wo du sie brauchst.",
    sections: [
      {
        area: "IT-Budget",
        entries: [
          "Fehlt beim Erfassen einer Rechnung die Firma, tippst du ihren Namen ein und legst sie gleich an. Was du schon eingetragen hast, bleibt stehen.",
        ],
        images: [
          {
            file: "0.455.0-rechnung-vorher.webp",
            label: "Vorher",
            alt: "Fenster „Rechnung erfassen“: Die Suche nach „Neue Firma GmbH“ findet nichts.",
          },
          {
            file: "0.455.0-rechnung-nachher.webp",
            label: "Nachher",
            alt: "Dieselbe Suche bietet „„Neue Firma GmbH“ als Rechnungssteller anlegen“ an.",
          },
        ],
      },
      {
        area: "IT-Bestand",
        entries: [
          "Im Eintritt legst du bei „Arbeitsplatz einrichten“ den Arbeitsplatz direkt an. Die Stelle ist schon gewählt, danach ist die Aufgabe erledigt und nennt Nummer und Raum.",
        ],
        images: [
          {
            file: "0.455.0-eintritt-vorher.webp",
            label: "Vorher",
            alt: "Aufgabe „Arbeitsplatz einrichten“ im Eintritt nur mit „Erledigt“ und „Entfällt“.",
          },
          {
            file: "0.455.0-eintritt-nachher.webp",
            label: "Nachher",
            alt: "Dieselbe Aufgabe mit dem Knopf „Arbeitsplatz anlegen“.",
          },
        ],
      },
    ],
  },
  {
    version: "0.454.0",
    date: "2026-12-30",
    summary:
      "Weniger Klicks bei Racks: Kabel hintereinander verbinden, IP-Adressen am Gerät vergeben, Geräte an ein geändertes Modell anpassen.",
    sections: [
      {
        area: "IT-Bestand",
        entries: [
          "Beim Verbinden geht es mit „Verbinden und nächstes“ gleich weiter: Das Gerät bleibt gewählt, und auf beiden Seiten ist der nächste freie Anschluss schon eingestellt.",
          "Sieht ein Switch an einem freien Anschluss schon ein Gerät, trägt der Anschluss einen blauen Punkt. Tipp darauf und wähl „Kabel eintragen“.",
          "„Adresse zuordnen“ am Rack-Gerät vergibt jetzt auch eine neue IP-Adresse. Die nächste freie ist vorgeschlagen.",
          "Änderst du die Anschlüsse eines Modells, wählst du danach, welche Geräte sie übernehmen. Kabel, Beschriftungen und VLANs bleiben. An den übrigen steht ein Hinweis.",
        ],
        images: [
          {
            file: "0.454.0-adresse-vorher.webp",
            label: "Vorher",
            alt: "Fenster „Adresse zu sw-lager“ mit einem leeren Suchfeld, das nur schon eingetragene Adressen findet.",
          },
          {
            file: "0.454.0-adresse-nachher.webp",
            label: "Nachher",
            alt: "Dasselbe Fenster mit der Wahl „Neue vergeben“ oder „Schon eingetragene“, dem Netz 10.0.20.0/24 und der vorgeschlagenen Adresse 10.0.20.2.",
          },
        ],
      },
    ],
  },
  {
    version: "0.453.0",
    date: "2026-12-30",
    summary:
      "Gelesene VLANs übernimmst du direkt am Switch, und „Zurück“ führt dorthin, woher du kamst.",
    sections: [
      {
        area: "IT-Bestand",
        entries: [
          "Hat die Werkbank an einem Switch VLANs gelesen, die noch nicht eingetragen sind, steht das jetzt oben auf seiner Seite, und die Anschlüsse zeigen sie gestrichelt. „Ansehen und übernehmen“ trägt alles auf einmal ein, bei einem Stack für alle Geräte. Fehlende VLANs legst du dabei gleich mit an.",
          "Für einen einzelnen Anschluss klickst du ihn an und wählst „Übernehmen“.",
          "Ein einzelner Eintrag am Switch macht aus den übrigen, leeren Anschlüssen keine Abweichungen mehr.",
          "Aus einem Ticket öffnet „Eintritt anlegen“ ein Fenster, und du bleibst im Ticket. Von Verleih, Ausgabe und Rückgabe führt „Zurück“ wieder ins Ticket.",
        ],
        images: [
          {
            file: "0.453.0-vlans-vorher.webp",
            label: "Vorher",
            alt: "Seite eines Switches: Die Anschlüsse zeigen nur ihre Nummern, von den gelesenen VLANs steht nichts da.",
          },
          {
            file: "0.453.0-vlans-nachher.webp",
            label: "Nachher",
            alt: "Dieselbe Seite mit dem Hinweis „An 96 Anschlüssen sind VLANs gelesen, aber noch nicht eingetragen“, dem Knopf „Ansehen und übernehmen“ und gestrichelten Anschlüssen mit der gelesenen VLAN-Nummer.",
          },
        ],
      },
      {
        area: "Überall",
        entries: [
          "„Zurück“ oben auf einer Seite führt dorthin, woher du kamst, und nennt das Ziel, zum Beispiel vom VLAN zurück zum Switch.",
          "Dein Suchtext steht nach „Zurück“ noch in der Liste.",
        ],
      },
    ],
  },
  {
    version: "0.452.0",
    date: "2026-12-30",
    summary: "Auch Netze, VLANs und Racks brauchen jetzt eine zuständige Abteilung.",
    sections: [
      {
        area: "IT-Bestand",
        entries: [
          "Netze, übergeordnete Netze, VLANs und Racks brauchen jetzt wie Rack-Geräte eine zuständige Abteilung. Ist am Bereich eine hinterlegt, ist sie schon ausgewählt.",
          "Vorhandene Einträge ohne Abteilung bleiben, wie sie sind. Beim nächsten Bearbeiten wählst du eine.",
          "Der neue Filter „Ohne Abteilung“ zeigt dir in den Listen der Netze, VLANs, Racks und Rack-Geräte, wo sie noch fehlt. Über die Kästchen trägst du sie für viele auf einmal nach.",
          "Mit „Anlegen und nächstes eintragen“ bleiben Bereich und Abteilung für den nächsten Eintrag gewählt.",
          "Behoben: Der Filter „Ohne Bereich“ bei Racks und Rack-Geräten sprang auf „Alle“, sobald der letzte Treffer zugeordnet war. Und beim Einfügen einer Liste von Netzen prüft die Vorschau jetzt neu, wenn du den Standort änderst.",
        ],
        images: [
          {
            file: "0.452.0-abteilung-vorher.webp",
            alt: "Maske für ein neues VLAN: Die zuständige Abteilung ist freiwillig, gewählt ist „keine Abteilung“",
            label: "Vorher",
          },
          {
            file: "0.452.0-abteilung-nachher.webp",
            alt: "Dieselbe Maske: Die zuständige Abteilung ist ein Pflichtfeld mit Stern, zur Wahl stehen nur Abteilungen",
            label: "Nachher",
          },
        ],
      },
    ],
  },
  {
    version: "0.451.0",
    date: "2026-12-30",
    summary: "Gelesene VLANs kommen auch bei Switches mit Einschüben an.",
    sections: [
      {
        area: "IT-Bestand",
        entries: [
          "Behoben: Bei einem Switch mit Einschüben (Anschlüsse wie „1/1“, „2/1“ und „3/4“) blieben alle gelesenen VLANs „nicht zugeordnet“. Heißen die Anschlüsse in der Werkbank genauso, werden sie jetzt erkannt.",
        ],
      },
    ],
  },
  {
    version: "0.450.0",
    date: "2026-12-30",
    summary: "Die Reihenfolge der Anschlüsse an Geräten und Modellen bestimmst du jetzt selbst.",
    sections: [
      {
        area: "IT-Bestand",
        entries: [
          "Zieh eine Zeile unter „Anschlüsse“ am Griff an ihren Platz oder nimm die Pfeile. Das geht am Gerät unter „Anschlüsse ändern“ und am Modell.",
          "Kabel, Beschriftungen und VLANs bleiben an ihren Anschlüssen. Vorn und hinten zählen für sich.",
          "Änderst du die Reihenfolge am Modell, gilt sie für neue Geräte. Vorhandene übernehmen sie unter „Bearbeiten“.",
        ],
        images: [
          {
            file: "0.450.0-anschluesse-vorher.webp",
            alt: "Anschlüsse eines Modells als Zeilen in fester Reihenfolge, nur mit einem Papierkorb",
            label: "Vorher",
          },
          {
            file: "0.450.0-anschluesse-nachher.webp",
            alt: "Dieselben Zeilen, oben je ein Griff mit Nummer, rechts Pfeile nach oben und unten und der Papierkorb",
            label: "Nachher",
          },
        ],
      },
    ],
  },
  {
    version: "0.449.0",
    date: "2026-12-30",
    summary: "Bei Rack-Geräten steht jetzt immer dabei, welche Abteilung zuständig ist.",
    sections: [
      {
        area: "IT-Bestand",
        entries: [
          "Bei Rack-Geräten ist die zuständige Abteilung jetzt Pflicht, sobald in den Stammdaten Abteilungen stehen.",
          "Steht am Bereich eine Abteilung, ist sie schon gewählt. Eintragen lässt sie sich unter „Verwaltung“, „Pflegebereiche“.",
          "Geräte ohne Abteilung bleiben, wie sie sind, bis jemand ihre Angaben bearbeitet. Mehrere auf einmal änderst du in der Liste über „Bearbeiten“ und „Zuständige Abteilung“.",
        ],
        images: [
          {
            file: "0.449.0-abteilung-vorher.webp",
            alt: "Neues Gerät: Die zuständige Abteilung ist freiwillig, auch „keine Abteilung“ steht zur Wahl",
            label: "Vorher",
          },
          {
            file: "0.449.0-abteilung-nachher.webp",
            alt: "Neues Gerät: Die zuständige Abteilung ist ein Pflichtfeld, die des Bereichs ist schon gewählt",
            label: "Nachher",
          },
        ],
      },
    ],
  },
  {
    version: "0.448.0",
    date: "2026-12-30",
    summary: "Filter lassen sich unter eigenem Namen speichern.",
    sections: [
      {
        area: "Allgemein",
        entries: [
          "Neben den Filtern steht jetzt „Gespeicherte Filter“. Stell Suche und Filter ein, gib ihnen dort einen Namen und hol sie später mit einem Klick zurück, auch an einem anderen Gerät.",
          "Gespeichert werden auch Sortierung und Gruppierung. Nur du siehst deine Filter, und von selbst stellt sich keiner ein. Sortierung und Gruppierung bleiben wie bisher so, wie du sie zuletzt hattest.",
          "Das geht bei Tickets, Hardware, Stellen, Arbeitsplätzen, Rechnungen und IP-Adressen.",
        ],
        images: [
          {
            file: "0.448.0-gespeicherte-filter.webp",
            alt: "Liste „Hardware“ mit geöffneter Auswahl „Gespeicherte Filter“: zwei gespeicherte Filter mit Namen und darunter, was sie einstellen",
          },
        ],
      },
    ],
  },
  {
    version: "0.447.0",
    date: "2026-12-30",
    summary: "Deine Ansichten gelten jetzt auf allen Geräten.",
    sections: [
      {
        area: "Allgemein",
        entries: [
          "Wie du Listen sortierst und gruppierst, merkt sich die Werkbank jetzt an deinem Konto statt nur im Browser. An einem anderen Gerät siehst du sie genauso.",
          "Das gilt auch für „Fotos“ und „Namen“ bei den Racks, die Schalter im Grundriss und die Ansicht des Standortbaums.",
          "Was du bisher eingestellt hast, wird übernommen. Spaltenbreiten und Größen bleiben je Browser, weil sie zum Bildschirm passen müssen.",
        ],
      },
    ],
  },
  {
    version: "0.446.0",
    date: "2026-12-30",
    summary: "Nach dem Ausbauen eines Geräts bist du wieder beim Rack.",
    sections: [
      {
        area: "IT-Bestand",
        entries: [
          "Baust du ein Gerät aus, landest du bei dem Rack, aus dem es kam. Der frei gewordene Platz ist kurz hervorgehoben.",
          "In der Meldung stehen „Wieder einbauen“, das setzt das Gerät zurück an seinen alten Platz, und „Gerät öffnen“.",
          "Hängen noch Kabel oder ein Access Point am Gerät, fragt „Ausbauen“ vorher nach. Getrennte Kabel kommen beim Wiedereinbauen nicht zurück.",
          "Hast du ein Gerät aus dem Rack geöffnet, führt „Zurück“ dorthin und nicht mehr zur Liste. Das gilt auch, wenn du das Gerät löschst.",
        ],
        images: [
          {
            file: "0.446.0-ausbauen-vorher.webp",
            label: "Vorher",
            alt: "Nach dem Ausbauen steht die Seite des Geräts da, mit „nicht eingebaut“ und der Meldung „Der Platz ist gespeichert.“",
          },
          {
            file: "0.446.0-ausbauen-nachher.webp",
            label: "Nachher",
            alt: "Nach dem Ausbauen steht das Rack da, der frei gewordene Platz ist grün umrandet, darunter die Meldung mit „Wieder einbauen“ und „Gerät öffnen“",
          },
        ],
      },
    ],
  },
  {
    version: "0.445.0",
    date: "2026-12-30",
    summary: "Am Rack siehst du jetzt sofort, ob ein Patchfeld Kupfer oder LWL ist.",
    sections: [
      {
        area: "IT-Bestand",
        entries: [
          "Patchfelder tragen im Rack ein Schild „Kupfer“ oder „LWL“, bei beidem beide. LWL ist dazu petrol gefärbt, auch bei „Kabel“ und „3D“.",
          "Woher es das weiß: aus den Anschlüssen, die am Patchfeld eingetragen sind. Fehlt das Schild, trag sie dort nach.",
          "Lange Gerätenamen kürzt die Werkbank jetzt in der Mitte, das Ende bleibt lesbar. Den ganzen Namen siehst du, wenn du darauf zeigst.",
          "Mit dem neuen Knopf „Namen“ blendest du die Gerätenamen aus. Das gilt für „Racks“, „Kabel“ und „3D“, und der Browser merkt es sich.",
        ],
        images: [
          {
            file: "0.445.0-patchfelder-vorher.webp",
            alt: "Rack mit Patchfeldern, die alle gleich aussehen; lange Namen enden mit drei Punkten",
            label: "Vorher",
          },
          {
            file: "0.445.0-patchfelder-nachher.webp",
            alt: "Dasselbe Rack mit Schildern „Kupfer“ und „LWL“, das LWL-Feld petrol; bei langen Namen bleibt das Ende stehen",
            label: "Nachher",
          },
        ],
      },
    ],
  },
  {
    version: "0.444.0",
    date: "2026-12-30",
    summary: "Bei LWL-Anschlüssen kannst du jetzt angeben, welche Form sie haben.",
    sections: [
      {
        area: "IT-Bestand",
        entries: [
          "Zur Auswahl stehen Schächte für Module (SFP und QSFP) und feste Buchsen (LC, SC, ST, E2000 und MPO), jeweils mit kleiner Zeichnung.",
          "Du wählst die Form, wenn du Anschlüsse im Foto einzeichnest, oder in der Zeile unter „Anschlüsse“. „Gezeichnet“ stellt sie passend dar.",
          "Die Angabe ist freiwillig. Was bisher einfach „LWL“ heißt, bleibt so, bis du es änderst.",
          "Import, Export und „Aus NetBox holen“ nehmen die Form mit.",
        ],
        images: [
          {
            file: "0.444.0-lwl-formen.webp",
            alt: "Auswahl im Fotofenster: unter „LWL: Schacht für Module“ SFP und QSFP, unter „LWL: feste Buchse“ LC, SC, ST, E2000 und MPO, jeweils mit Zeichnung",
          },
        ],
      },
    ],
  },
  {
    version: "0.443.0",
    date: "2026-12-30",
    summary:
      "Beim Bearbeiten eines Rack-Geräts wählst du das Modell jetzt aus, und Höhe und Anschlüsse kommen mit.",
    sections: [
      {
        area: "IT-Bestand",
        entries: [
          "Bisher war das Modell beim Bearbeiten ein Textfeld, und die Anschlüsse blieben die alten. Jetzt wählst du aus den Rack-Modellen, und das Gerät bekommt Art, Höhe, Tiefe und Anschlüsse des Modells.",
          "Vor dem Speichern siehst du, was sich ändert und welche Kabel getrennt würden. Willst du nur den Namen ändern, wählst du „nur den Namen“.",
          "Stimmt der Name schon, aber die Anschlüsse nicht, holst du sie unter „Bearbeiten“ mit „Größe und Anschlüsse“ nach.",
        ],
        images: [
          {
            file: "0.443.0-modell-vorher.webp",
            alt: "Fenster „switch-01 bearbeiten“: Das Modell ist ein Textfeld neben Name und Art.",
            label: "Vorher",
          },
          {
            file: "0.443.0-modell-nachher.webp",
            alt: "Dasselbe Fenster: Als Modell ist „Core-Switch 48 Ports“ gewählt, darunter steht, wie sich Größe und Anschlüsse ändern.",
            label: "Nachher",
          },
        ],
      },
    ],
  },
  {
    version: "0.442.0",
    date: "2026-12-30",
    summary: "Gleiche Rack-Modelle lassen sich zu einem zusammenlegen.",
    sections: [
      {
        area: "IT-Bestand",
        entries: [
          "Hast du dasselbe Patchfeld mehrmals als Modell, mach eins daraus: Unter „Rack-Modelle“ weist dich die Werkbank auf gleich gebaute hin, oder du wählst sie in der Liste aus.",
          "Das Fenster zeigt, worin sie sich unterscheiden. Du bestimmst, welches bleibt, wie es heißt und von welchem die Fotos kommen.",
          "Die Geräte bekommen nur den neuen Modellnamen. Platz, Anschlüsse und Kabel bleiben. „Aus NetBox holen“ legt die alten Modelle nicht wieder an.",
          "Doch nicht dasselbe? Am Modell holst du jedes alte mit „Wieder trennen“ zurück, samt seinen früheren Geräten.",
          "Neu in der Liste: Wie viele Geräte ein Modell hat.",
          "Behoben: Ein Treffer der Suche auf ein Rack-Modell öffnet jetzt gleich dieses Modell, wenn du es ändern darfst.",
        ],
        images: [
          {
            file: "0.442.0-modelle-zusammenlegen.webp",
            alt: "Fenster „Modelle zusammenlegen“: drei Patchfelder im Vergleich, eins bleibt, bei einem steht „weicht ab“",
            caption: "Was abweicht, ist nicht von selbst dabei.",
          },
        ],
      },
    ],
  },
  {
    version: "0.441.0",
    date: "2026-12-30",
    summary: "Kleine Technikräume findest und zeichnest du auf dem Grundriss jetzt leichter.",
    sections: [
      {
        area: "IT-Bestand",
        entries: [
          "Ist ein Serverraum oder Etagenverteiler zu klein für seine Nummer, steht sie auf einem Fähnchen daneben. Ein Klick darauf öffnet den Raum.",
          "Wählst du einen kleinen Raum, fährt der Grundriss heran. „Alle Räume“ zeigt wieder den ganzen Plan.",
          "Unter „Räume bearbeiten“ lassen sich jetzt auch sehr kleine Räume einzeichnen. Vorher zog das Einrasten sie oft zusammen, und es kam „Der Raum ist zu klein“.",
          "Ziehst du dort mit dem Finger, zeigt eine Lupe die Stelle unter dem Finger.",
        ],
        images: [
          {
            file: "0.441.0-technikraum-vorher.webp",
            alt: "Grundriss einer Etage: Die drei Technikräume sind kleine grüne Flächen, ihre Nummern sind nicht zu lesen",
            label: "Vorher",
          },
          {
            file: "0.441.0-technikraum-nachher.webp",
            alt: "Derselbe Grundriss: Die drei Technikräume sind zu sehen, ihre Nummern stehen auf Fähnchen mit Linie daneben",
            label: "Nachher",
          },
        ],
      },
    ],
  },
  {
    version: "0.440.0",
    date: "2026-12-30",
    summary:
      "Fotos von Rack-Modellen bearbeitest du jetzt in einem eigenen Fenster, und am Gerät siehst du auf dem Foto, welcher Anschluss gemeint ist.",
    sections: [
      {
        area: "IT-Bestand",
        entries: [
          "Foto wählen, Zuschnitt prüfen, Anschlüsse prüfen: Das läuft jetzt in einem eigenen Fenster in drei Schritten. „Übernehmen“ trägt die Anschlüsse gleich am Modell ein.",
          "Auf Rückseiten erkennt die Werkbank Stromeingänge von selbst. Bei Netzwerkanschlüssen fragt sie dort nach der Art, weil sie am Bild kaum zu unterscheiden ist.",
          "Fehlt etwas, wählst du die Art an einer Zeichnung und klickst im Bild auf den Anschluss. Viele auf einmal nimmst du mit einem Rahmen.",
          "Steckerformen haben jetzt eine Zeichnung und einen Namen, getrennt nach „Strom rein“ und „Strom raus“.",
          "Fährst du am Rack-Gerät unten über einen Anschluss, leuchtet er oben auf dem Foto auf, und umgekehrt.",
          "Zwei Module nebeneinander, z. B. „A“ und „B“, fehlten am Gerät auf dem Foto. Jetzt sind sie da. Fehlt doch etwas, steht unter dem Foto, was und warum.",
          "Neue Art „Stacking“ für Anschlüsse, die Switches zu einem Stack verbinden. Hattest du dafür eine eigene Art mit diesem Namen, zählt sie jetzt dazu.",
          "„Gezeichnet“ stellt hochkant sitzende Stecker richtig dar und zeichnet Lüfter nicht mehr als Buchse.",
        ],
        images: [
          {
            file: "0.440.0-fotofenster.webp",
            alt: "Fotofenster einer Rückseite: das Bild mit nummerierten Anschlüssen, darunter die Frage nach der Art und eine Karte für die Stromeingänge",
            caption: "Unten steht, was am Modell eingetragen wird.",
          },
        ],
      },
    ],
  },
  {
    version: "0.439.0",
    date: "2026-12-30",
    summary: "Der Netzplan zeigt, welche Firewall wirklich selbst ins Internet geht.",
    sections: [
      {
        area: "IT-Bestand",
        entries: [
          "Topologie, Netzplan: Eine Firewall hat nur noch dann eine Linie ins Internet, wenn sie laut ihrer Einstellungen einen eigenen Ausgang hat. Bei zwei Leitungen siehst du zwei Linien.",
          "Die Karte der Firewall nennt ihre Leitungen mit Namen, zum Beispiel „DSL (wan1)“. Liste und Excel auch.",
          "Kann die Werkbank es nicht erkennen, bleibt es bei „Internet (angenommen)“. Diese Linie ist jetzt gepunktet.",
          "Die Leitungen siehst du, wenn du die FortiGates im IT-Monitoring ansehen darfst.",
        ],
        images: [
          {
            file: "0.439.0-netzplan-vorher.webp",
            alt: "Bisher: Von jeder Firewall führt eine Linie zum Internet, auch wenn das nur angenommen ist",
            label: "Vorher",
          },
          {
            file: "0.439.0-netzplan-nachher.webp",
            alt: "Neu: Zwei Linien von der Firewall mit zwei Leitungen und keine von der Firewall ohne eigenen Ausgang",
            label: "Nachher",
          },
        ],
      },
    ],
  },
  {
    version: "0.438.1",
    date: "2026-12-30",
    summary: "Räume haben beim Einzeichnen dieselben Farben wie danach im Grundriss.",
    sections: [
      {
        area: "IT-Bestand",
        entries: [
          "Behoben: Unter „Räume bearbeiten“ sind Technikräume jetzt auch grün schraffiert und die übrigen Räume blau. Wählst du bei einem neuen Raum die Art, wechselt die Farbe sofort.",
          "Den Raum, den du gerade bearbeitest, erkennst du am orangen Rand.",
        ],
        images: [
          {
            file: "0.438.1-raumfarbe-vorher.webp",
            alt: "Räume bearbeiten: alle Räume sind blau, der neue Serverraum ist orange gefüllt",
            label: "Vorher",
          },
          {
            file: "0.438.1-raumfarbe-nachher.webp",
            alt: "Räume bearbeiten: der Etagenverteiler ist grün schraffiert, ebenso der neue Serverraum mit orangem Rand, Büros sind blau",
            label: "Nachher",
          },
        ],
      },
    ],
  },
  {
    version: "0.438.0",
    date: "2026-12-30",
    summary: "Kassettenrahmen mit Patchkabeln zum Herausziehen lassen sich im Rack abbilden.",
    sections: [
      {
        area: "IT-Bestand",
        entries: [
          "Neue Art „Kassettenrahmen“: 1 HE mit 24 Plätzen. Jede Kassette ist ein Patchkabel mit fester Nummer, Länge und Farbe. Die Nummer bleibt, auch wenn du sie trennst oder umsteckst.",
          "Beim Verbinden schlägt die Werkbank die nächste freie Kassette im selben Rack vor, die weit genug reicht. Ein loses Patchkabel geht weiterhin.",
          "Klick auf eine Kassette: Du siehst beide Enden und kannst sie verbinden, trennen, tauschen oder als defekt melden.",
          "Kabel, die schon eingetragen sind, ordnest du ihren Kassetten zu. Die Verbindungen bleiben.",
          "Im Rack laufen diese Kabel in den Darstellungen „Kabel“ und „3D“ durch ihre Kassette.",
        ],
        images: [
          {
            file: "0.438.0-kassettenrahmen.webp",
            alt: "Seite eines Kassettenrahmens: 24 Plätze nebeneinander, an Kassette 5 eine Blase mit beiden Enden und den Aktionen",
            caption: "Ein Klick auf eine Kassette zeigt, wo sie steckt.",
          },
        ],
      },
    ],
  },
  {
    version: "0.437.0",
    date: "2026-12-30",
    summary: "Anschlüsse klickst du jetzt auch direkt auf dem Foto des Geräts an.",
    sections: [
      {
        area: "IT-Bestand",
        entries: [
          "Klick am Rack-Gerät auf einen Anschluss im Foto, dann steht gleich daneben, was dort steckt. Verbinden, trennen und beschriften geht dort genauso wie über die Kacheln darunter.",
          "Dafür muss am Rack-Modell festgelegt sein, welcher Anschluss wo sitzt. Am Handy nimmst du weiter die Kacheln, auf dem Foto sind die Anschlüsse dort zu klein.",
        ],
        images: [
          {
            file: "0.437.0-foto-klick.webp",
            alt: "Rack-Gerät mit Foto: Anschluss 10 ist im Bild umrandet, darunter steht die Blase zu diesem Anschluss",
            caption: "Anschluss 10 im Foto angeklickt",
          },
        ],
      },
    ],
  },
  {
    version: "0.436.0",
    date: "2026-12-30",
    summary:
      "Produktfotos von Rack-Geräten schneidet die Werkbank selbst zu, und du legst fest, welcher Anschluss wo sitzt.",
    sections: [
      {
        area: "IT-Bestand",
        entries: [
          "Lade am Rack-Modell ein Produktbild hoch: Die Werkbank sucht das Gerät darin, schneidet es zu und zieht es gerade. Ist sie sich nicht sicher, ziehst du die vier Ecken zurecht.",
          "„Gezeichnet“ macht aus dem Foto eine Zeichnung, bei Switches oft besser zu lesen.",
          "Bei Switches, Routern, Firewalls und Patchfeldern findet sie die Anschlüsse auf dem Bild und trägt sie auf Wunsch am Modell ein. Was fehlt, fügst du als Block hinzu, vorn und hinten.",
          "Stromanschlüsse haben jetzt eine Steckerform: C13, C19, Schuko, C14 oder C20. Ob Eingang oder Ausgang, ergibt sich daraus.",
        ],
        images: [
          {
            file: "0.436.0-foto-vorher.webp",
            alt: "Bisher: Das Produktbild bleibt, wie es ist, mit Deckel, Spiegelung und Rand",
            label: "Vorher",
          },
          {
            file: "0.436.0-foto-nachher.webp",
            alt: "Jetzt: Vom Produktbild bleibt nur die Front, gerade gezogen, hier als Zeichnung mit nummerierten Anschlüssen",
            label: "Nachher",
          },
          {
            file: "0.436.0-anschluesse.webp",
            alt: "Anschlüsse auf dem Bild: 48-mal Kupfer und 4-mal LWL sind markiert und nummeriert, darunter Art, Zählweise und Zeile je Block",
            caption: "Welcher Anschluss wo sitzt, findet die Werkbank meist selbst",
          },
        ],
      },
    ],
  },
  {
    version: "0.435.0",
    date: "2026-12-30",
    summary: "Geräte baust du mit wenigen Klicks ins Rack ein.",
    sections: [
      {
        area: "IT-Bestand",
        entries: [
          "Tippst du im Rack auf einen freien Platz, suchst du gleich, was dort hinkommt: nach Name, Modell, Art oder Seriennummer.",
          "Zwei Kästen trennen „Vorhandenes Gerät einbauen“ und „Neues Gerät anlegen“. Geräte aus dem IT-Bestand findest du ab zwei Zeichen mit.",
          "Bei einem neuen Gerät schlägt die Werkbank den Namen vor und zählt dabei die vorhandenen weiter. Seriennummer, Rolle und Bereich stehen unter „Weitere Angaben“.",
          "„Einbauen, noch eins davon“ behält das Modell und geht zum nächsten freien Platz.",
        ],
        images: [
          {
            file: "0.435.0-rack-einbauen-vorher.webp",
            alt: "Bisher: Vor dem Einbauen fragt eine lange Maske nach Gerät, IT-Bestand, Modell und Rolle",
            label: "Vorher",
          },
          {
            file: "0.435.0-rack-einbauen-nachher.webp",
            alt: "Neu: Ein Suchfeld, darunter ein Kasten für vorhandene und einer für neue Geräte, daneben das Rack",
            label: "Nachher",
          },
        ],
      },
    ],
  },
  {
    version: "0.434.0",
    date: "2026-12-30",
    summary: "Der Netzplan zeigt Gebäude und beide VPN-Wege zu einem Standort.",
    sections: [
      {
        area: "IT-Bestand",
        entries: [
          "Topologie, Netzplan: Jedes Gebäude hat jetzt einen Rahmen mit seinem Namen. Die Abschnitte liegen darin.",
          "Abschnitte sind nur noch so groß, wie es ihre Geräte brauchen. Hast du Geräte von Hand verschoben, können sie dadurch versetzt stehen. Dann hilft „Anordnung ändern“ und „Automatisch anordnen“.",
          "Führen zwei VPN-Tunnel auf verschiedenen Wegen zum selben Standort, siehst du zwei Linien: einmal über das Internet, einmal über die eigene Leitung. Karte und Liste nennen den Weg.",
          "Hat die Werkbank den Weg falsch erkannt, änderst du ihn in der Karte der Firewall unter „VPN“ mit „Tunnel und Gegenseiten“.",
        ],
        images: [
          {
            file: "0.434.0-netzplan-vorher.webp",
            alt: "Bisher: Abschnitte ohne Rahmen um das Gebäude und nur eine VPN-Linie je Standort",
            label: "Vorher",
          },
          {
            file: "0.434.0-netzplan-nachher.webp",
            alt: "Neu: Ein Rahmen mit Namen um jedes Gebäude, knappere Abschnitte und zwei VPN-Linien je Standort",
            label: "Nachher",
          },
        ],
      },
    ],
  },
  {
    version: "0.433.0",
    date: "2026-12-30",
    summary:
      "Beim Klick auf einen Anschluss bleibt die Seite stehen, und neue Kabel bekommen von selbst eine Nummer.",
    sections: [
      {
        area: "IT-Bestand",
        entries: [
          "Klickst du an einem Switch, einer Firewall oder einem anderen Rack-Gerät auf einen Anschluss, steht gleich daneben, was dort steckt. Dort verbindest, trennst und beschriftest du auch. Die Seite springt nicht mehr nach unten.",
          "„Ganzer Weg“ zeigt alle Stationen des Kabels in einem Blatt von rechts.",
          "Beim Verbinden siehst du das Gerät am anderen Ende mit allen Anschlüssen. Freie klickst du an, belegte sind grau, gestrichelte passen nicht zum Kabel.",
          "Neue Kabel bekommen von selbst die nächste Nummer, z. B. CU-0001 für Kupfer und LWL-0001 für LWL. Steht auf dem Kabel etwas anderes, trägst du es unter „Ändern“ ein. Vorhandene Kabel bleiben, wie sie sind.",
          "Wer Racks verwaltet, stellt die Kabelnummern unter „Rack-Modelle“ ein.",
        ],
        images: [
          {
            file: "0.433.0-anschluss-vorher.webp",
            alt: "Bisher: Nach dem Klick auf einen Anschluss ist die Seite nach unten gesprungen, der Weg steht unter den Anschlüssen",
            label: "Vorher",
          },
          {
            file: "0.433.0-anschluss-nachher.webp",
            alt: "Jetzt: Neben dem angeklickten Anschluss steht eine Blase mit Ziel, Kabelnummer, VLANs und Knöpfen",
            label: "Nachher",
          },
          {
            file: "0.433.0-verbinden.webp",
            alt: "Fenster „Verbinden“ mit dem gewählten Switch und allen seinen Anschlüssen, darunter die Nummer des neuen Kabels",
            caption: "Beim Verbinden siehst du das ganze Gerät",
          },
        ],
      },
    ],
  },
  {
    version: "0.432.0",
    date: "2026-12-30",
    summary:
      "Klick auf einen Switch oder eine Firewall in der Topologie zeigt aufgeräumte Details.",
    sections: [
      {
        area: "IT-Bestand",
        entries: [
          "Topologie: Name, Raum und IP-Adresse stehen jetzt fest oben, der Rest ist auf Reiter verteilt: „Überblick“, „Leitungen“, „VPN“ und „Gerät“.",
          "Auf einen Blick siehst du, wie viele Geräte ohne Netz sind, wenn dieses ausfällt. Die Namen klappst du auf.",
          "Klick auf ein verbundenes Gerät springt direkt dorthin.",
          "Neu im Reiter „Gerät“: wie viele Anschlüsse belegt sind und wer zuständig ist.",
        ],
        images: [
          {
            file: "0.432.0-geraetedetails-vorher.webp",
            alt: "Bisher: Die Karte zu einem Switch beschreibt Anschluss und Ausfall in ganzen Sätzen, „Gerät öffnen“ ist abgeschnitten",
            label: "Vorher",
          },
          {
            file: "0.432.0-geraetedetails-nachher.webp",
            alt: "Jetzt: Die Karte zeigt oben Raum, Name und IP-Adresse, darunter Reiter und die Zahl der Geräte ohne Netz",
            label: "Nachher",
          },
        ],
      },
    ],
  },
  {
    version: "0.431.0",
    date: "2026-12-30",
    summary: "In der 3D-Ansicht der Topologie verdecken die Namen keine Geräte und Leitungen mehr.",
    sections: [
      {
        area: "IT-Bestand",
        entries: [
          "Topologie in 3D: Die Namen von Gebäuden und Abschnitten stehen kleiner und ohne Kasten neben den Gebäuden. Zeig auf die Platte oder den Namen eines Gebäudes, um zu sehen, wie viele Abschnitte und Geräte es hat.",
          "Die Namen der Räume siehst du, wenn du auf einen Raum zeigst oder einen Abschnitt oder eine Etage auswählst. Bei einem gewählten Gerät stehen sie an seinem Weg und an allem, was mit ihm ausfällt.",
          "Räume mit Punkten zu klären sind orange umrandet.",
        ],
        images: [
          {
            file: "0.431.0-topologie-namen-vorher.webp",
            alt: "Bisherige 3D-Ansicht: große Schilder mit Namen von Gebäuden, Abschnitten und Räumen verdecken Geräte und Leitungen",
            label: "Vorher",
          },
          {
            file: "0.431.0-topologie-namen-nachher.webp",
            alt: "Neue 3D-Ansicht: Namen der Gebäude unter ihrer Platte, Namen der Abschnitte über dem Dach, Geräte und Leitungen sind frei",
            label: "Nachher",
          },
        ],
      },
    ],
  },
  {
    version: "0.430.0",
    date: "2026-12-30",
    summary: "Beim Holen aus NetBox siehst du nur noch Geräte, die hier fehlen.",
    sections: [
      {
        area: "IT-Bestand",
        entries: [
          "Aus NetBox holen: Suchst du einzelne Geräte, sind die schon übernommenen ausgeblendet. Über der Liste steht, wie viele es sind.",
          "„Schon übernommene Geräte anzeigen“ blendet sie wieder ein, zum Beispiel um neue Anschlüsse nachzuholen.",
          "Geräte, die hier noch in keinem Rack stehen, siehst du immer. Am Treffer steht, was fehlt.",
        ],
        images: [
          {
            file: "0.430.0-netbox-suche-vorher.webp",
            alt: "Bisher: Die Trefferliste zeigt neue und schon übernommene Geräte gemischt",
            label: "Vorher",
          },
          {
            file: "0.430.0-netbox-suche-nachher.webp",
            alt: "Jetzt: Die Trefferliste zeigt nur Geräte, die noch fehlen, und nennt die Zahl der ausgeblendeten",
            label: "Nachher",
          },
        ],
      },
    ],
  },
  {
    version: "0.429.0",
    date: "2026-12-29",
    summary:
      "Im Netzplan stehen Räume mit Core-Switch nur noch einmal, mit mehr Platz um Geräte und Leitungen.",
    sections: [
      {
        area: "IT-Bestand",
        entries: [
          "Topologie: Steht in einem Raum ein Core-Switch, stehen alle Geräte dieses Raums zusammen in einem Kasten. Er liegt meist im Feld seines Abschnitts.",
          "Zwischen den Leitungen und den Geräten, Räumen und Gebäuden ist mehr Platz.",
          "Der Plan ordnet sich dadurch neu. Hast du Geräte von Hand verschoben und sie stehen jetzt ungünstig, stellt „Anordnung ändern“ und dann „Automatisch anordnen“ sie zurück.",
        ],
        images: [
          {
            file: "0.429.0-netzplan-vorher.webp",
            alt: "Bisher: Netzplan, in dem der Raum „Technik 1“ zweimal steht, in der Mitte und im Feld seines Abschnitts",
            label: "Vorher",
          },
          {
            file: "0.429.0-netzplan-nachher.webp",
            alt: "Jetzt: „Technik 1“ steht einmal im Feld von Abschnitt A, mit Core-Switch, Firewall und den übrigen Switches",
            label: "Nachher",
          },
        ],
      },
    ],
  },
  {
    version: "0.428.0",
    date: "2026-12-29",
    summary: "Bereich und zuständige Abteilung sind beim Anlegen und Importieren schon ausgewählt.",
    sections: [
      {
        area: "IT-Bestand",
        entries: [
          "Pflegebereiche: Am Bereich kannst du eine zuständige Abteilung hinterlegen. Sie ist dann bei neuen Netzen, VLANs, Racks und Geräten schon ausgewählt, auch beim Import und beim Holen aus NetBox. Du kannst sie jederzeit ändern.",
          "Bist du in genau einem Bereich Mitglied, ist er vorausgewählt. Bei mehreren stehen deine Bereiche oben.",
          "Was schon in der Werkbank steht, behält seine Abteilung, auch wenn du sie am Bereich änderst.",
        ],
        images: [
          {
            file: "0.428.0-netbox-vorher.webp",
            alt: "Bisher: Beim Holen aus NetBox sind Bereich und zuständige Abteilung leer",
            label: "Vorher",
          },
          {
            file: "0.428.0-netbox-nachher.webp",
            alt: "Jetzt: Der eigene Bereich und seine Abteilung sind vorausgewählt, darunter steht der Grund",
            label: "Nachher",
          },
        ],
      },
    ],
  },
  {
    version: "0.427.0",
    date: "2026-12-29",
    summary: "Im Netzplan sind Leitungen und Namen besser zu erkennen.",
    sections: [
      {
        area: "IT-Bestand",
        entries: [
          "Topologie: Zwischen den Leitungen ist mehr Platz, sie liegen kaum noch aufeinander. Zeig mit der Maus auf eine Leitung, dann siehst du ihren Weg und beide Enden.",
          "Die Geräte sind breiter, der Name steht meist ganz da. Der Plan wird dadurch breiter: Zoom hinein, um Namen zu lesen.",
          "Verschieben ist gesperrt, bis du unten auf „Anordnung ändern“ klickst. So verrutscht nichts aus Versehen.",
        ],
        images: [
          {
            file: "0.427.0-netzplan-vorher.webp",
            alt: "Bisher: Netzplan mit gekürzten Namen und dicht nebeneinander laufenden Leitungen",
            label: "Vorher",
          },
          {
            file: "0.427.0-netzplan-nachher.webp",
            alt: "Jetzt: Netzplan mit breiteren Geräten, ganzen Namen und Abstand zwischen den Leitungen",
            label: "Nachher",
          },
        ],
      },
    ],
  },
  {
    version: "0.426.0",
    date: "2026-12-29",
    summary: "Beim Einbauen eines Geräts siehst du das Rack und klickst auf den Platz.",
    sections: [
      {
        area: "IT-Bestand",
        entries: [
          "Beim Einbauen, Umsetzen und Anlegen eines Rack-Geräts steht das gewählte Rack neben den Feldern, am Handy darunter.",
          "Grün umrandet ist, wo das Gerät passt. Ein Klick setzt es dorthin; halbe Höheneinheiten trägst du weiter im Feld ein.",
        ],
        images: [
          {
            file: "0.426.0-rack-im-fenster-vorher.webp",
            alt: "Bisher: Fenster zum Einbauen nur mit Feldern für Rack, Höheneinheit und Seite",
            label: "Vorher",
          },
          {
            file: "0.426.0-rack-im-fenster-nachher.webp",
            alt: "Neu: Neben den Feldern steht das Rack mit seinen Geräten, den freien Plätzen und dem neuen Gerät",
            label: "Nachher",
          },
        ],
      },
    ],
  },
  {
    version: "0.425.0",
    date: "2026-12-29",
    summary: "Der Netzplan zeichnet zwischen Standorten nur noch bestätigte Leitungen.",
    sections: [
      {
        area: "IT-Bestand",
        entries: [
          "Topologie: Manche Switches melden Nachbarn an einem anderen Standort, obwohl dazwischen die Firewalls stehen. Solche Leitungen zeichnet der Plan nicht mehr von selbst, sie stehen unter „Punkte zu klären“.",
          "Dort wählst du „Geht über die Firewall“ und den Anschluss, dann ist das Kabel zur Firewall eingetragen. Gibt es die Leitung wirklich, wählst du „Direkte Leitung“.",
        ],
        images: [
          {
            file: "0.425.0-netzplan-standorte.webp",
            alt: "Fenster „Zu klären“ zu einem Nachbarn an einem anderen Standort, gewählt ist „Geht über die Firewall“ mit einem Anschluss der Firewall",
          },
        ],
      },
    ],
  },
  {
    version: "0.424.0",
    date: "2026-12-29",
    summary: "Vorhandene Geräte lassen sich direkt aus der Rackansicht einbauen.",
    sections: [
      {
        area: "IT-Bestand",
        entries: [
          "Tippst du im Rack auf einen freien Platz, wählst du zuerst „vorhandenes Gerät“ oder „neues Gerät“. Bisher ließ sich dort nur ein neues anlegen, und die Suche nach vorhandenen blieb leer.",
          "Zur Wahl stehen alle Rack-Geräte, die noch nirgends eingebaut sind und die du bearbeiten darfst. Was nicht mehr ins Rack passt, ist gekennzeichnet.",
        ],
        images: [
          {
            file: "0.424.0-rack-einbauen-vorher.webp",
            alt: "Bisher: Nach dem Tippen auf einen freien Platz öffnet sich „Gerät anlegen“, die Suche im IT-Bestand findet kein Gerät",
            label: "Vorher",
          },
          {
            file: "0.424.0-rack-einbauen-nachher.webp",
            alt: "Neu: Fenster „Gerät einbauen“ mit der Frage nach vorhandenem oder neuem Gerät und der Auswahl der Geräte ohne Rack",
            label: "Nachher",
          },
        ],
      },
    ],
  },
  {
    version: "0.423.0",
    date: "2026-12-29",
    summary: "Im Netzplan stehen Firewalls und Core-Switches in ihrem Raum.",
    sections: [
      {
        area: "IT-Bestand",
        entries: [
          "Netzplan der Topologie: Firewalls und Core-Switches stehen im Kasten ihres Raums, mit Raumname und Abschnitt.",
          "VPN, Internet und Kabel zwischen Standorten laufen gerade um andere Standorte herum statt quer hindurch.",
          "Der Plan ist dadurch etwas höher. Von Hand verschobene Geräte können leicht versetzt stehen; „Automatisch anordnen“ stellt sie zurück.",
        ],
        images: [
          {
            file: "0.423.0-netzplan-raeume-vorher.webp",
            alt: "Bisheriger Netzplan: Firewalls und Core-Switches ohne Kasten, VPN als gestrichelte Bögen quer über andere Standorte",
            label: "Vorher",
          },
          {
            file: "0.423.0-netzplan-raeume-nachher.webp",
            alt: "Neuer Netzplan: Firewalls und Core-Switches im Kasten ihres Raums, VPN als gerade gestrichelte Linien neben den Standorten",
            label: "Nachher",
          },
        ],
      },
    ],
  },
  {
    version: "0.422.1",
    date: "2026-12-29",
    summary: "Aus NetBox kommt der Platz im Rack jetzt auch für Geräte, die es hier schon gibt.",
    sections: [
      {
        area: "IT-Bestand",
        entries: [
          "Aus NetBox holen: Steht ein Gerät hier noch in keinem Rack, ist sein Platz aus NetBox jetzt vorausgewählt, auch mit „Nur, was noch nicht übernommen ist“. Einen Platz, den du eingetragen hast, überschreibt nichts ungefragt.",
          "Fehlt in NetBox die Höheneinheit, steht das jetzt mit dem Namen des Geräts dabei.",
        ],
      },
    ],
  },
  {
    version: "0.422.0",
    date: "2026-12-29",
    summary: "In der 3D-Ansicht der Topologie sind Gebäude und Abschnitte klar getrennt.",
    sections: [
      {
        area: "IT-Bestand",
        entries: [
          "Topologie in 3D: Jedes Gebäude steht auf einer eigenen Platte mit seinem Namen. Seine Abschnitte sind einzelne Blöcke mit Lücke und Umriss.",
          "Ein Klick auf ein Gebäude oder einen Abschnitt hebt ihn hervor, der Rest bleibt blass stehen. Das geht auch über „Ort“, jetzt nach Gebäuden geordnet.",
          "Internet und VPN laufen am Boden vor den Gebäuden entlang statt als Bögen durch die Luft.",
        ],
        images: [
          {
            file: "0.422.0-topologie-gebaeude-vorher.webp",
            alt: "Bisherige 3D-Ansicht: Etagen aller Gebäude ohne klare Trennung nebeneinander, VPN als Bögen in der Luft",
            label: "Vorher",
          },
          {
            file: "0.422.0-topologie-gebaeude-nachher.webp",
            alt: "Neue 3D-Ansicht: Gebäude auf eigenen Platten mit Namen, Abschnitte als getrennte Blöcke, Internet und VPN als Linien am Boden",
            label: "Nachher",
          },
        ],
      },
    ],
  },
  {
    version: "0.421.0",
    date: "2026-12-29",
    summary: "DNS-Einträge zeigen jetzt, was sie bewirken, SPF, DMARC und DKIM in Teilen erklärt.",
    sections: [
      {
        area: "IT-Bestand",
        entries: [
          "DNS-Zonen: Ein Klick auf einen Eintrag zeigt oben, was er bewirkt, z. B. bei MX alle Mailserver in ihrer Reihenfolge oder bei einer Adresse, welche Namen sie noch haben. Mit „Vorige“ und „Nächste“ blätterst du durch die Zone.",
          "SPF, DMARC und DKIM sind in ihre Teile zerlegt, jeder mit einer Erklärung. Fehler und Schwächen stehen als Hinweis dabei.",
          "Bei SPF siehst du, welche Server ein eingebundener Dienst freigibt und wie viele der 10 erlaubten DNS-Abfragen verbraucht sind.",
        ],
        images: [
          {
            file: "0.421.0-dns-eintrag-vorher.webp",
            alt: "Blatt zu einem SPF-Eintrag: Name, Stand, Typ und Wert als Text untereinander",
            label: "Vorher",
          },
          {
            file: "0.421.0-dns-eintrag-nachher.webp",
            alt: "Blatt zu einem SPF-Eintrag: oben ein Satz, wer Mails senden darf, ein Balken mit 9 von 10 DNS-Abfragen, darunter jeder Bestandteil mit Erklärung",
            label: "Nachher",
          },
        ],
      },
      {
        area: "IT-Tools",
        entries: [
          "Mail-Check: Nutzen zwei Dienste im SPF denselben dritten, meldet er das nicht mehr fälschlich als Schleife. Erlaubt ein eingebundener Dienst jedem das Senden, warnt er jetzt.",
        ],
      },
    ],
  },
  {
    version: "0.420.0",
    date: "2026-12-29",
    summary: "Der DNS-Abgleich ist neu aufgebaut: Du siehst sofort, was abweicht.",
    sections: [
      {
        area: "IT-Bestand",
        entries: [
          "DNS-Abgleich: Je Eintrag steht jetzt nebeneinander, was in der Zone und was im DNS steht. Bei langen Werten wie SPF oder DKIM ist nur die Stelle markiert, die abweicht.",
          "Ein Klick öffnet ein Fenster. Es zeigt vorher, was nach dem Übernehmen in der Zone steht, und danach, ob der neue Abgleich den Eintrag bestätigt. Zum nächsten Eintrag kommst du mit „Weiter zu …“, es springt nichts mehr von selbst.",
          "Mehrere Einträge übernimmst du auf einmal oder lässt sie bewusst so. Vorher siehst du, was sich ändert.",
          "Was entschieden ist, steht 24 Stunden lang über der Liste, mit dem Ergebnis der Prüfung.",
          "Die TTL kommt jetzt direkt vom zuständigen Nameserver und ist damit genau. Deshalb können am Anfang mehr Abweichungen erscheinen: Auch zu hohe TTLs in der Zone fallen jetzt auf.",
          "Einzelne Einträge, die du bewusst so gelassen hast, können einmal wieder offen sein: wenn im DNS ein CNAME steht oder der zweite DNS-Server anders antwortet.",
          "Die Liste gibt es als Excel-Datei, alle Treffer oder deine Auswahl.",
        ],
        images: [
          {
            file: "0.420.0-dns-abgleich-vorher.webp",
            alt: "DNS-Abgleich mit sechs Kacheln und einer Reihe von Filtern, die Einträge beginnen erst darunter",
            label: "Vorher",
            caption: "Viele Zahlen, die Einträge erst weiter unten",
          },
          {
            file: "0.420.0-dns-abgleich-nachher.webp",
            alt: "DNS-Abgleich mit Einträgen nach Zone; je Eintrag stehen die Werte aus der Zone und aus dem DNS nebeneinander, Unterschiede sind markiert",
            label: "Nachher",
            caption: "Zone und DNS nebeneinander",
          },
          {
            file: "0.420.0-dns-abgleich-fenster.webp",
            alt: "Fenster zu einem Eintrag: links der Vergleich mit Zone, DNS und dem Stand danach, rechts „Was soll gelten?“ mit „Der öffentliche Stand gilt“ und „Bewusst so lassen“",
            caption: "Einen Eintrag entscheiden",
          },
        ],
      },
    ],
  },
  {
    version: "0.419.0",
    date: "2026-12-29",
    summary:
      "Der Netzplan kennt Firewalls im HA-Verbund und zeigt, was mit einem ganzen Raum ausfällt.",
    sections: [
      {
        area: "IT-Bestand",
        entries: [
          "Topologie: Zwei FortiGates, die sich gegenseitig ersetzen (HA-Verbund), gehören jetzt zusammen. Stehen sie im selben Raum, sind sie ein Gerät, sonst verbindet sie eine Linie „HA“. Eintragen musst du dafür nichts.",
          "Ein Klick auf den Verbund zeigt, was passiert, wenn eine der beiden oder beide ausfallen, und welche Switches nur an einer hängen.",
          "Ein Klick auf einen Raum zeigt, was ohne Netz ist, wenn der ganze Raum ausfällt. Du findest Räume auch über die Suche und über die Karte eines Geräts.",
          "VPN-Tunnel hängen am Verbund. Übernimmt die andere Firewall, bleibt der Plan gleich.",
        ],
        images: [
          {
            file: "0.419.0-topologie-ha.webp",
            alt: "Netzplan mit einem HA-Verbund aus zwei Firewalls; die Karte nennt, was ohne eine und ohne beide ausfällt",
            caption: "HA-Verbund im Netzplan",
          },
        ],
      },
    ],
  },
  {
    version: "0.418.0",
    date: "2026-12-29",
    summary: "Beim Einzeichnen siehst du nur die Access Points, die zum Standort gehören.",
    sections: [
      {
        area: "IT-Bestand",
        entries: [
          "Standorte: Beim Einzeichnen stehen zuerst nur die Access Points zur Wahl, deren Firewall zu diesem Standort gehört. „Alle anzeigen“ holt die übrigen dazu.",
          "Zu welchem Standort eine Firewall gehört, erkennt die Werkbank an ihrem Rack und an schon eingezeichneten Access Points. Sonst wählst du es einmal unter „Standorte der Firewalls“, auch mehrere.",
          "Access Points: Über der Liste steht je Standort, wie viele noch einzuzeichnen sind. Mit dem neuen Filter „Standort“ siehst du nur diese.",
        ],
        images: [
          {
            file: "0.418.0-access-points-standort-vorher.webp",
            alt: "Liste der Access Points mit Suche und Filtern, ohne Angabe je Standort",
            label: "Vorher",
            caption: "Offen war nur, wie viele insgesamt fehlen",
          },
          {
            file: "0.418.0-access-points-standort-nachher.webp",
            alt: "Über der Liste steht „16 noch einzuzeichnen“ mit der Zahl je Standort und dem Knopf „Standorte der Firewalls“, dazu der Filter „Standort“",
            label: "Nachher",
            caption: "Zahl je Standort und Filter",
          },
        ],
      },
    ],
  },
  {
    version: "0.417.1",
    date: "2026-12-29",
    summary:
      "Im DNS-Abgleich lässt sich der öffentliche Stand auch nach einem Update gleich übernehmen.",
    sections: [
      {
        area: "IT-Bestand",
        entries: [
          "DNS-Abgleich: Wich nur die TTL ab, fehlte „Öffentlichen Stand übernehmen“ nach dem Update bis zum nächsten Abgleich. Jetzt ist der Knopf gleich da.",
          "Der Vorschlag für die neue TTL entspricht dem gemessenen Wert, wenn der volle Minuten hat. Ist er krumm, zum Beispiel 85012, siehst du am Feld, warum ein anderer Wert vorgeschlagen ist.",
          "Kommt ein neues Ergebnis, während ein Eintrag offen ist, passt sich das Feld für die neue TTL an. Bisher blieb dort der alte Vorschlag stehen oder es war leer.",
        ],
      },
    ],
  },
  {
    version: "0.417.0",
    date: "2026-12-29",
    summary: "Der Netzplan zeigt die VPN-Tunnel zwischen den Standorten.",
    sections: [
      {
        area: "IT-Bestand",
        entries: [
          "Topologie: VPN-Tunnel zwischen Firewalls sind als gestrichelte Bögen zu sehen, im Netzplan, in 3D und in der Liste. Dafür brauchst du das Recht, die FortiGates anzusehen.",
          "Erkennt die Werkbank die andere Seite eines Tunnels nicht, wählst du sie einmal unter „VPN zuordnen“ aus.",
          "Die Angaben stammen aus der Konfiguration der FortiGates. Ob ein Tunnel gerade steht, siehst du hier nicht.",
        ],
        images: [
          {
            file: "0.417.0-topologie-vpn.webp",
            alt: "Netzplan mit zwei Gebäuden; ein gestrichelter Bogen verbindet ihre beiden Firewalls",
            caption: "VPN-Tunnel im Netzplan",
          },
        ],
      },
    ],
  },
  {
    version: "0.416.0",
    date: "2026-12-29",
    summary: "Switches und FortiGates aus dem IT-Monitoring legst du jetzt gesammelt an.",
    sections: [
      {
        area: "IT-Bestand",
        entries: [
          "Rack-Geräte: „Gefundene Geräte“ zeigt FortiGates und ihre Switches, die das IT-Monitoring kennt, die aber noch kein Rack-Gerät sind. Du kreuzt sie an und legst sie zusammen an, Name und Seriennummer sind schon da.",
          "Das Modell wählst du je Typ nur einmal, beim nächsten Gerät ist es vorgewählt. Gibt es noch keins, sind die Anschlüsse für das neue schon ausgefüllt.",
          "Ein Rack ist nicht nötig: Geräte an Standorten ohne Technikraum legst du so an und baust sie später ein.",
          "Topologie: Fehlen Geräte aus dem IT-Monitoring im Plan, steht es darüber.",
        ],
        images: [
          {
            file: "0.416.0-gefundene-geraete.webp",
            alt: "Liste „Gefundene Geräte“ mit Firewalls und Switches, zwei Switches sind angekreuzt, darunter die Leiste mit „Anlegen“",
            caption: "Gefundene Geräte auswählen und anlegen",
          },
        ],
      },
    ],
  },
  {
    version: "0.415.0",
    date: "2026-12-29",
    summary: "Im Netzplan lässt sich jetzt klären, was nicht zusammenpasst.",
    sections: [
      {
        area: "IT-Bestand",
        entries: [
          "Topologie: Ein Klick auf einen Punkt zu klären öffnet ein Fenster. Dort übernimmst du das gemeldete Kabel, legst ein fehlendes Gerät an oder lässt es bewusst so.",
          "Mit „Als Kabel übernehmen“ trägst du Verbindungen, die die Switches melden, auf einmal als Kabel ein. Das geht für Geräte im selben Raum.",
          "Verschobene Geräte stehen jetzt für alle am selben Platz. Verschieben kannst du Geräte, die du pflegst. Was sich dein Browser bisher gemerkt hat, gilt nicht mehr.",
        ],
        images: [
          {
            file: "0.415.0-topologie-klaeren.webp",
            alt: "Fenster zu einem Anschluss: links das eingetragene und das gelesene Gerät, rechts die Möglichkeiten „Das Gelesene“, „Das Eingetragene“ und „Bewusst so lassen“",
            caption: "Einen Punkt klären",
          },
          {
            file: "0.415.0-topologie-kabel.webp",
            alt: "Fenster „Als Kabel übernehmen“ mit angekreuzten Verbindungen im selben Raum und einer Verbindung zwischen zwei Räumen",
            caption: "Verbindungen als Kabel übernehmen",
          },
        ],
      },
    ],
  },
  {
    version: "0.414.0",
    date: "2026-12-29",
    summary: "Alle Kabel auf einer Seite, und „Strecken“ heißen jetzt „Feste Leitungen“.",
    sections: [
      {
        area: "IT-Bestand",
        entries: [
          "Neue Seite „Kabel“ statt „Strecken“: Im Reiter „Patchkabel“ stehen alle gesteckten Kabel aus allen Räumen, auch die aus NetBox übernommenen. „Weiter nach“ nennt das Gerät am anderen Ende der festen Leitung, einen Access Point oder die Dose.",
          "Ein Klick auf ein Patchkabel zeigt den ganzen Weg. Dort änderst du auch die Bezeichnung.",
          "„Strecken“ heißen jetzt „Feste Leitungen“ und stehen im zweiten Reiter. Alte Links und CSV-Dateien gehen weiter.",
          "Die Suche der Seite gilt für beide Reiter; an jedem steht, wie viele passen. Die Suche ganz oben findet Patchkabel an ihrer Bezeichnung.",
        ],
        images: [
          {
            file: "0.414.0-kabel-vorher.webp",
            alt: "Seite „Strecken“ mit zwei Leitungen zwischen Patchfeldern",
            label: "Vorher",
            caption: "Nur die Strecken",
          },
          {
            file: "0.414.0-kabel-nachher.webp",
            alt: "Seite „Kabel“ mit den Reitern „Patchkabel“ und „Feste Leitungen“; je Kabel stehen beide Enden und „Weiter nach“ in der Liste",
            label: "Nachher",
            caption: "Alle Kabel, in zwei Reitern",
          },
        ],
      },
    ],
  },
  {
    version: "0.413.0",
    date: "2026-12-29",
    summary: "Racks unterscheiden aktive und passive Geräte.",
    sections: [
      {
        area: "IT-Bestand",
        entries: [
          "Im Rack treten passive Geräte wie Patchfelder und Blenden zurück. Server, Switches und andere aktive Geräte fallen so schneller auf.",
          "Es gibt drei neue Arten: Kabelführung, Fachboden und Blende. Sie sind passiv wie das Patchfeld. Eine Steckdosenleiste ist aktiv, sobald sie einen Netzwerkanschluss hat. Bei „Sonstiges“ wählst du selbst.",
          "Passive Geräte fragen nicht mehr nach Firmware, Wartung und IP-Adressen. Was dort schon eingetragen war, bleibt gespeichert und kommt zurück, wenn das Gerät wieder aktiv ist.",
          "In der Liste der Rack-Geräte filterst, gruppierst und suchst du nach aktiv oder passiv. Der Excel-Export hat dafür eine Spalte.",
          "Stehen Fachböden oder Blenden bei dir noch unter „Sonstiges“? Hake sie in der Liste an und stell unter „Bearbeiten“ die Art für alle zusammen um.",
        ],
        images: [
          {
            file: "0.413.0-rack-aktiv-passiv-vorher.webp",
            alt: "Rack mit Switch, Kabelführung, Patchfeld, Firewall, Blende, Servern, Fachboden und USV, fast alle gleich hell",
            label: "Vorher",
            caption: "Fast alle Geräte sahen gleich aus",
          },
          {
            file: "0.413.0-rack-aktiv-passiv-nachher.webp",
            alt: "Dasselbe Rack: Kabelführung, Patchfeld, Blende und Fachboden sind dunkel, Switch, Firewall, Server und USV hell",
            label: "Nachher",
            caption: "Passive Geräte treten zurück",
          },
        ],
      },
    ],
  },
  {
    version: "0.412.0",
    date: "2026-12-29",
    summary: "Im DNS-Abgleich wirkt das Übernehmen jetzt vollständig und sofort sichtbar.",
    sections: [
      {
        area: "IT-Bestand",
        entries: [
          "DNS-Abgleich: Übernimmst du den öffentlichen Stand, kommt eine abweichende TTL jetzt mit. Du siehst einen Vorschlag und kannst ihn ändern. Bisher blieben solche Einträge, oft Nameserver, trotz Erfolgsmeldung abweichend.",
          "Steht ein Wert schon in der Zone, wird aber nicht geprüft, schaltet das Übernehmen „Im Abgleich prüfen“ wieder ein. Ist ein Name öffentlich ein CNAME geworden, kommt der CNAME in die Zone.",
          "Übernommene Einträge zählen gleich nicht mehr als Problem und stehen als „wird neu geprüft“ da. Das neue Ergebnis erscheint von selbst, auch nach „Jetzt prüfen“.",
          "Die Meldung nennt, was sich in der Zone wirklich geändert hat.",
        ],
        images: [
          {
            file: "0.412.0-dns-uebernehmen-vorher.webp",
            alt: "Blatt eines Nameserver-Eintrags mit dem Knopf „Öffentlichen Stand übernehmen“, ohne Angabe zur TTL",
            label: "Vorher",
            caption: "Die abweichende TTL blieb stehen",
          },
          {
            file: "0.412.0-dns-uebernehmen-nachher.webp",
            alt: "Dasselbe Blatt mit dem Feld „Neue TTL in Sekunden“ und dem Vorschlag 86400 über dem Knopf",
            label: "Nachher",
            caption: "Die TTL kommt mit",
          },
        ],
      },
    ],
  },
  {
    version: "0.411.0",
    date: "2026-12-29",
    summary: "Die Topologie gibt es jetzt auch in 3D.",
    sections: [
      {
        area: "IT-Bestand",
        entries: [
          "Topologie: „3D“ zeigt die Etagen übereinander, darauf die Räume mit ihren Switches und den Leitungen dazwischen.",
          "Klick auf einen Raum geht heran, Klick auf ein Gerät zeigt seinen Weg zur Firewall und was mit ihm ausfällt.",
          "Mit „Etage“ und „Ort“ siehst du nur einen Teil des Hauses.",
        ],
        images: [
          {
            file: "0.411.0-topologie-3d.webp",
            alt: "Zwei Gebäudeteile mit mehreren Etagen in 3D, darauf Räume mit Switches; der Weg eines Switches zur Firewall ist hervorgehoben",
            caption: "Topologie in 3D",
          },
        ],
      },
    ],
  },
  {
    version: "0.410.0",
    date: "2026-12-29",
    summary: "Ein Netzplan zeigt, wie Switches und Firewalls zusammenhängen.",
    sections: [
      {
        area: "IT-Bestand",
        entries: [
          "Neue Seite „Topologie“ unter „Racks & Kabel“: ein Netzplan mit allen Switches, Routern und Firewalls und ihren Leitungen.",
          "Klick auf ein Gerät zeigt seinen Weg zur Firewall und was ohne Netz ist, wenn es ausfällt. Mit dem Recht „Netz“ siehst du auch, wo ein VLAN ankommt.",
          "Die Verbindungen kommen aus den eingetragenen Kabeln und von den Switches selbst, über Zabbix oder die FortiGate. Passt beides nicht zusammen, steht es bei „Punkte zu klären“. Deine Einträge ändert das nicht.",
          "Geräte lassen sich im Plan verschieben, dein Browser merkt sich ihren Platz.",
          "Dieselben Angaben gibt es als Liste mit Filtern für Switches mit nur einer Leitung oder in Reihe und als Excel-Export.",
        ],
        images: [
          {
            file: "0.410.0-topologie.webp",
            alt: "Netzplan mit Firewall, zwei Core-Switches und Switches in zwei Gebäudeteilen; ein Switch ist gewählt, sein Weg zur Firewall ist hervorgehoben, drei Geräte dahinter sind rot",
            caption: "Topologie",
          },
        ],
      },
    ],
  },
  {
    version: "0.409.0",
    date: "2026-12-29",
    summary: "Access Points zeigen ihre SSIDs und ob am Switch die passenden VLANs anliegen.",
    sections: [
      {
        area: "IT-Bestand",
        entries: [
          "Access Points: Im Blatt siehst du, welche WLANs (SSIDs) ein Access Point ausstrahlt und ob sie über den Switch oder die Firewall laufen. Dafür brauchst du das Recht „FortiGate“.",
          "Mit dem Recht „Netz“ prüft die Werkbank dazu, ob am Switch-Anschluss alle nötigen VLANs anliegen. Fehlt eins, steht es auch in der Liste, mit eigenem Filter „VLAN fehlt“.",
          "Vergibt RADIUS die VLANs, hinterlegst du sie einmal je SSID. Dann werden sie überall mitgeprüft.",
          "Unter „Betrieb“ stehen letzter Neustart, Geschwindigkeit der Leitung, Funkkanäle und ob der Access Point dort steckt, wo er eingetragen ist.",
        ],
        images: [
          {
            file: "0.409.0-access-points-ssids-vorher.webp",
            alt: "Blatt eines Access Points mit Ort, Gerät und Weg zum Switch",
            label: "Vorher",
            caption: "Das Blatt endete beim Weg und Verlauf",
          },
          {
            file: "0.409.0-access-points-ssids-nachher.webp",
            alt: "Blatt eines Access Points mit „VLANs am Anschluss“: drei liegen an, VLAN 30 fehlt, darunter der Betrieb",
            label: "Nachher",
            caption: "Abgleich der VLANs und Betrieb",
          },
        ],
      },
    ],
  },
  {
    version: "0.408.0",
    date: "2026-12-29",
    summary: "DNS-Zonen kommen jetzt auch direkt aus NetBox.",
    sections: [
      {
        area: "IT-Bestand",
        entries: [
          "Aus NetBox holen: DNS-Zonen gibt es jetzt als eigenes Kästchen oder einzeln zum Auswählen, mit allen Einträgen. In Zonen, die schon da sind, kommt dazu, was fehlt. Weicht ein Wert ab, zeigt es die Vorschau; du entscheidest.",
          "Import: Du wählst einmal vorher, welche Abteilung für alles Neue zuständig ist, beim Holen aus NetBox und bei Dateien. Was schon in der Werkbank steht, behält seine.",
        ],
        images: [
          {
            file: "0.408.0-aus-netbox-holen-vorher.webp",
            alt: "Fenster „Aus NetBox holen“ mit Kästchen für Netze, VLANs und IP-Adressen und der Auswahl des Bereichs",
            label: "Vorher",
            caption: "Aus NetBox holen",
          },
          {
            file: "0.408.0-aus-netbox-holen-nachher.webp",
            alt: "Dasselbe Fenster mit dem Kästchen „DNS-Zonen“ und der Auswahl der zuständigen Abteilung unter dem Bereich",
            label: "Nachher",
            caption: "Aus NetBox holen",
          },
        ],
      },
      {
        area: "Verwaltung",
        entries: [
          "Verbindungen › NetBox: Die Übernahme der DNS-Zonen ist umgezogen, du findest sie unter IT-Bestand › Import und Export › Aus NetBox holen.",
        ],
      },
    ],
  },
  {
    version: "0.407.0",
    date: "2026-12-29",
    summary: "Einzelheiten eines Access Points stehen jetzt neben der Liste.",
    sections: [
      {
        area: "IT-Bestand",
        entries: [
          "Access Points: Ein Klick in der Liste zeigt rechts alle Angaben, statt zum Standort zu springen: Ort mit kleinem Grundriss, Gerät, Weg zum Switch und Verlauf.",
          "Mit „Vorige“ und „Nächste“ gehst du die Liste durch. Bearbeiten und Gerät tauschen kannst du gleich dort.",
          "Zum Grundriss kommst du mit dem Symbol beim Ort oder „Im Grundriss zeigen“, und von dort zurück zum selben Access Point.",
        ],
        images: [
          {
            file: "0.407.0-access-points-vorher.webp",
            alt: "Seite „Standorte“ mit dem Grundriss einer Etage, rechts die Angaben zum Access Point",
            label: "Vorher",
            caption: "Der Klick in der Liste führte zum Standort",
          },
          {
            file: "0.407.0-access-points-nachher.webp",
            alt: "Liste der Access Points, rechts ein Blatt mit kleinem Grundriss und den Angaben zum Gerät",
            label: "Nachher",
            caption: "Die Angaben stehen neben der Liste",
          },
        ],
      },
    ],
  },
  {
    version: "0.406.0",
    date: "2026-12-29",
    summary: "Die Übersicht der VLANs zeigt zuerst, was zu klären ist.",
    sections: [
      {
        area: "IT-Bestand",
        entries: [
          "VLANs: Oben steht, wo ein Switch anders eingestellt ist als eingetragen, mit „Klären“ direkt dorthin. Die betroffenen VLANs sind markiert.",
          "VLANs, die auf Switches laufen, hier aber fehlen, stehen auch dort und lassen sich gleich anlegen. Beides siehst du mit dem Recht „Racks & Kabel“.",
          "Die Netze eines VLANs sind jetzt Links, bei den Anschlüssen steht, an wie vielen Switches sie sind. „Aus der Firewall übernehmen“ findest du im Menü neben „VLAN anlegen“.",
          "IP-Adressen: VLANs stehen in ihrer Farbe in der Liste.",
        ],
        images: [
          {
            file: "0.406.0-vlans-vorher.webp",
            alt: "Liste der VLANs mit Standort, Netzen und Zahl der Anschlüsse",
            label: "Vorher",
            caption: "VLANs",
          },
          {
            file: "0.406.0-vlans-nachher.webp",
            alt: "Liste der VLANs mit „Punkte zu klären“ darüber: zwei Anschlüsse mit eingetragenem und gelesenem Stand und ein fehlendes VLAN, betroffene Zeilen markiert",
            label: "Nachher",
            caption: "VLANs",
          },
        ],
      },
    ],
  },
  {
    version: "0.405.0",
    date: "2026-12-29",
    summary: "Stellen zeigen auf einen Blick, wer wo sitzt und womit.",
    sections: [
      {
        area: "IT-Bestand",
        entries: [
          "Stellen: Die Liste nennt die Person, ihren Arbeitsplatz mit Raum und die Arten ihrer Geräte. Neue Filter zeigen besetzte und unbesetzte Stellen und solche, an denen ein Wechsel ansteht.",
          "Stellen: Oben steht, was zu klären ist, zum Beispiel ein deaktiviertes Konto oder ein erster Tag, für den noch nichts vorbereitet ist. Gleiche Fälle sind zusammengefasst; ein Knopf zeigt sie in der Liste.",
          "Neue Seite je Stelle: Geräte, Lizenz und Standort stehen zusammen im Überblick. Die Reiter „Arbeitsplätze“, „Standort“ und „Hardware“ entfallen.",
          "Mit „Gerät zuordnen“ gibst du ein freies Gerät direkt der Stelle oder ihrem Arbeitsplatz.",
          "Tickets der Person: offene stehen oben, ihre Zahl siehst du schon im Kopf der Seite.",
          "Geändert: „Excel-Export“ findest du im Menü „…“ über der Liste, „Löschen“ im Menü „…“ auf der Seite der Stelle. Der Export übernimmt jetzt alle Filter.",
          "Behoben: Die Angaben im Block „Lizenz“ waren schlecht lesbar.",
        ],
        images: [
          {
            file: "0.405.0-stellen-liste-vorher.webp",
            alt: "Liste der Stellen mit Zahlen für Arbeitsplätze und Hardware",
            label: "Vorher",
          },
          {
            file: "0.405.0-stellen-liste-nachher.webp",
            alt: "Liste der Stellen mit Person, Raum und Symbolen der Geräte",
            label: "Nachher",
          },
          {
            file: "0.405.0-stelle-vorher.webp",
            alt: "Seite einer Stelle mit den Reitern Übersicht, Arbeitsplätze, Standort, Hardware und Verlauf",
            label: "Vorher",
          },
          {
            file: "0.405.0-stelle-nachher.webp",
            alt: "Seite einer Stelle mit Person, Arbeitsplatz, Geräten, Lizenz und Grundriss im Überblick",
            label: "Nachher",
          },
        ],
      },
    ],
  },
  {
    version: "0.404.0",
    date: "2026-12-29",
    summary: "Arbeitsplätze zeigen, wer dort sitzt, was da ist und was noch fehlt.",
    sections: [
      {
        area: "IT-Bestand",
        entries: [
          "Arbeitsplätze: Die Liste nennt die Personen, die Arten der Geräte und was laut Vorlage fehlt. Neu ist das Gruppieren nach Raum.",
          "Arbeitsplätze: Oben steht, an welchen besetzten Plätzen etwas fehlt, zusammengefasst nach dem, was fehlt. Ein Knopf zeigt sie in der Liste.",
          "Neue Seite je Arbeitsplatz: Geräte, Stellen und Standort stehen zusammen im Überblick. Die Reiter „Ausstattung“, „Hardware“ und „Standort“ entfallen.",
          "Mit „Gerät zuordnen“ gibst du dem Arbeitsplatz direkt ein freies Gerät. Fehlt etwas laut Vorlage, steht „Zuordnen“ gleich daneben.",
          "Hast du Zugang zu den Tickets, siehst du am Arbeitsplatz die Tickets der Personen, die dort sitzen, offene zuerst.",
          "Geändert: „Excel-Export“ findest du im Menü „…“ über der Liste, „Löschen“ im Menü „…“ auf der Seite des Arbeitsplatzes.",
        ],
        images: [
          {
            file: "0.404.0-arbeitsplaetze-liste-vorher.webp",
            alt: "Liste der Arbeitsplätze mit Typ, Ort und der Angabe, wie viele Teile fehlen",
            label: "Vorher",
          },
          {
            file: "0.404.0-arbeitsplaetze-liste-nachher.webp",
            alt: "Liste der Arbeitsplätze mit Personen, Symbolen der Geräte und fehlender Ausstattung, darüber der Kasten „zu klären“",
            label: "Nachher",
          },
          {
            file: "0.404.0-arbeitsplatz-vorher.webp",
            alt: "Seite eines Arbeitsplatzes mit den Reitern Übersicht, Ausstattung, Hardware, Standort und Verlauf",
            label: "Vorher",
          },
          {
            file: "0.404.0-arbeitsplatz-nachher.webp",
            alt: "Seite eines Arbeitsplatzes mit Personen, Geräten, fehlender Dockingstation und Grundriss im Überblick",
            label: "Nachher",
          },
        ],
      },
    ],
  },
  {
    version: "0.403.0",
    date: "2026-12-29",
    summary: "Hardware zeigt auf einen Blick, bei wem ein Gerät ist und was noch frei ist.",
    sections: [
      {
        area: "IT-Bestand",
        entries: [
          "Hardware: Die Liste nennt zu jedem Gerät die Person, die Stelle oder den Arbeitsplatz und den Raum. Filter mit Anzahl zeigen, was in Benutzung, frei, verliehen oder ausgemustert ist.",
          "Hardware: Oben steht, was zu klären ist, zum Beispiel überfällige Rückgaben. Gleiche Fälle sind zusammengefasst; ein Knopf zeigt sie in der Liste.",
          "Neue Geräteseite: Der Überblick zeigt, bei wem das Gerät ist, und die wichtigsten Angaben, die du mit einem Klick kopierst. Der Standort hat keinen eigenen Reiter mehr, er steht im Überblick.",
          "Mit „Zuordnen“ oder „Zuordnung ändern“ gibst du ein Gerät direkt einer Stelle oder einem Arbeitsplatz, ohne die ganze Maske zu öffnen.",
          "Der Verlauf eines Geräts ist nach Tagen geordnet, mit Uhrzeit und den Werten vorher und nachher.",
          "Geändert: „Excel-Export“ findest du bei der Hardware im Menü „…“ über der Liste, „Ausmustern“ im Menü „…“ auf der Geräteseite.",
        ],
        images: [
          {
            file: "0.403.0-hardware-liste-vorher.webp",
            alt: "Geräteliste mit Modell, Seriennummer und leerer Spalte Standort",
            label: "Vorher",
            caption: "Liste der Geräte",
          },
          {
            file: "0.403.0-hardware-liste-nachher.webp",
            alt: "Geräteliste mit „Geräte zu klären“ darüber, Filtern mit Anzahl und der Spalte „Bei wem“",
            label: "Nachher",
            caption: "Liste der Geräte",
          },
          {
            file: "0.403.0-hardware-geraet-vorher.webp",
            alt: "Seite eines Geräts mit vier Reitern und einer Tabelle mit Angaben",
            label: "Vorher",
            caption: "Seite eines Geräts",
          },
          {
            file: "0.403.0-hardware-geraet-nachher.webp",
            alt: "Seite eines Geräts mit Stand und Nummern oben, darunter „Bei wem“ mit Stelle und Person und der Standort",
            label: "Nachher",
            caption: "Seite eines Geräts",
          },
        ],
      },
    ],
  },
  {
    version: "0.402.0",
    date: "2026-12-29",
    summary:
      "Die Seite eines Rack-Geräts ist aufgeräumt, und im Verlauf siehst du nur, was sich geändert hat.",
    sections: [
      {
        area: "IT-Bestand",
        entries: [
          "Neu: Oben auf der Seite eines Rack-Geräts steht das Wichtigste: Verwaltungsadresse, Rolle, Zuständige, belegte und freie Anschlüsse und bei Stacks die Nummern der Mitglieder. Ein Klick auf eine Nummer öffnet diesen Switch.",
          "Geändert: Drei Reiter teilen die Seite: „Anschlüsse“, „Geräteinfos“ und „Verlauf“. IP-Adressen, Stack und Stromversorgung findest du unter „Geräteinfos“, bei USV und Steckdosenleiste steht der Strom gleich bei den Anschlüssen.",
          "Geändert: Der Verlauf ist nach Tagen geordnet und lässt sich eingrenzen. Durchgestrichen ist der alte Wert, daneben steht der neue. Bei VLANs siehst du nur die Anschlüsse, an denen sich etwas geändert hat.",
        ],
        images: [
          {
            file: "0.402.0-verlauf-vorher.webp",
            label: "Vorher",
            alt: "Verlauf als einfache Liste: Jede Änderung steht einzeln mit Zeit, Person und einem Satz mit altem und neuem Wert.",
          },
          {
            file: "0.402.0-verlauf-nachher.webp",
            label: "Nachher",
            alt: "Streifen mit Verwaltungsadresse, Anschlüssen und Stack, darunter der Reiter „Verlauf“: ein Tag, eine Person, je Zeile die Anschlüsse mit altem Wert durchgestrichen und neuem daneben.",
          },
        ],
      },
    ],
  },
  {
    version: "0.401.0",
    date: "2026-12-29",
    summary:
      "Am Switch siehst du auf einen Blick, welches VLAN an welchem Anschluss liegt und wo der Switch anders eingestellt ist.",
    sections: [
      {
        area: "IT-Bestand",
        entries: [
          "Neu: Jedes VLAN hat eine Farbe, an jedem Switch dieselbe. Die Werkbank sucht sie aus, ändern kannst du sie am VLAN mit „VLAN bearbeiten“.",
          "Neu: Ist ein Switch anders eingestellt als eingetragen, steht das ganz oben auf seiner Seite, mit beiden Ständen. „Klären“ öffnet die Entscheidung gleich dort. Der Anschluss ist dazu deutlich markiert.",
          "Geändert: Die VLANs des Switches stehen als Knöpfe über den Anschlüssen. Klick eins an, dann siehst du nur seine Anschlüsse: „U“ steht für untagged, „T“ für tagged.",
          "Geändert: „VLANs an diesem Switch“ zeigt dir jeden Anschluss mit Gerät, jedes VLAN mit seinen Anschlüssen oder gleiche Anschlüsse zusammen, mit Suche.",
          "Geändert: Klickst du auf einen Anschluss, stehen seine VLANs mit Namen vor dem Weg des Kabels. Dort siehst du auch, ob der Switch genauso eingestellt ist.",
        ],
        images: [
          {
            file: "0.401.0-vlan-anschluesse-vorher.webp",
            label: "Vorher",
            alt: "Anschlüsse eines Switches ohne Farben: Unter jeder Nummer steht klein die Nummer des VLANs, darüber eine Auswahl „VLAN hervorheben“.",
          },
          {
            file: "0.401.0-vlan-anschluesse-nachher.webp",
            label: "Nachher",
            alt: "Dieselben Anschlüsse mit einer Farbe je VLAN, die VLANs als Knöpfe darüber. Anschluss 3 hat einen dicken Rahmen und ein Warnzeichen.",
          },
          {
            file: "0.401.0-vlan-abweichung.webp",
            alt: "Kasten „An 1 Anschluss ist der Switch anders eingestellt als eingetragen“ mit eingetragenem und gelesenem VLAN und dem Knopf „Klären“.",
            caption: "Steht ganz oben auf der Seite des Switches.",
          },
        ],
      },
    ],
  },
  {
    version: "0.400.0",
    date: "2026-12-29",
    summary: "Access Points zeichnest du jetzt mit zwei Klicks ein, ohne lange Liste.",
    sections: [
      {
        area: "IT-Bestand",
        entries: [
          "Neu: „Access Points einzeichnen“ öffnet neben dem Grundriss eine Auswahl mit Suche, nach Firewall gruppiert. Du wählst einen aus und tippst auf die Stelle, dann ist er gespeichert. „Rückgängig“ nimmt ihn zurück.",
          "Neu: In der Liste „Access Points“ steht bei allen ohne Ort „Platz wählen“. Du wählst die Etage und landest direkt beim Einzeichnen.",
          "Geändert: Unter „Standorte“ steht statt der langen Liste nur noch, wie viele Access Points keinen Platz haben. Am Gebäude wählst du gleich die Etage.",
          "Geändert: Den Bereich wählst du einmal für alle, die du einzeichnest. Name und Anschluss änderst du danach am Access Point.",
        ],
        images: [
          {
            file: "0.400.0-access-points-einzeichnen-vorher.webp",
            alt: "Grundriss einer Etage, rechts daneben eine lange Liste aller Access Points ohne Platz, jeder mit eigenem Knopf „Einzeichnen“",
            label: "Vorher",
            caption: "Access Points einzeichnen",
          },
          {
            file: "0.400.0-access-points-einzeichnen-nachher.webp",
            alt: "Grundriss einer Etage, rechts daneben die Auswahl mit Suche und Gruppen je Firewall, ein Access Point ist gewählt",
            label: "Nachher",
            caption: "Access Points einzeichnen",
          },
        ],
      },
    ],
  },
  {
    version: "0.399.1",
    date: "2026-12-28",
    summary: "Die Werkbank ist im Browser noch etwas besser abgesichert.",
    sections: [
      {
        area: "Allgemein",
        entries: ["Strengere Vorgaben für den Browser. An der Bedienung ändert sich nichts."],
      },
    ],
  },
  {
    version: "0.399.0",
    date: "2026-12-28",
    summary: "IP-Adressen, DNS-Zonen und öffentliche IPs zeigen zuerst, was zu klären ist.",
    sections: [
      {
        area: "IT-Bestand",
        entries: [
          "Auf allen drei Seiten steht oben, was nicht zusammenpasst, mit einem Knopf direkt dorthin. Die betroffene Zeile ist markiert.",
          "IP-Adressen: Ein Balken zeigt, wie voll ein Netz ist. Die nächste freie Adresse steht in der Liste und lässt sich dort gleich vergeben. Neu sind die Filter „Fast voll“ und Standort.",
          "IP-Adressen: „Liste einfügen“, „Übergeordnetes Netz anlegen“ und „Aus der Firewall übernehmen“ findest du jetzt im Menü neben „Netz anlegen“.",
          "DNS-Zonen: Öffentliche, interne und Reverse-Zonen stehen getrennt. Die Suche findet auch einzelne Einträge, zum Beispiel nach einer IP-Adresse.",
          "Öffentliche IPs: Jeder Block hat eine Tabelle mit seinen Adressen und den freien Bereichen, die Kacheln entfallen. Namen, die auf fremde Adressen zeigen, stehen in einem eigenen Reiter.",
        ],
        images: [
          {
            file: "0.399.0-ip-adressen-vorher.webp",
            alt: "Liste der Netze mit den Spalten Vergeben und Hinweise als Zahlen",
            label: "Vorher",
            caption: "IP-Adressen",
          },
          {
            file: "0.399.0-ip-adressen-nachher.webp",
            alt: "Liste der Netze mit „Punkte zu klären“ darüber, Balken für die Belegung und der nächsten freien Adresse mit „Vergeben“",
            label: "Nachher",
            caption: "IP-Adressen",
          },
          {
            file: "0.399.0-oeffentliche-ips-vorher.webp",
            alt: "Öffentlicher Block mit einer Kachel je Adresse",
            label: "Vorher",
            caption: "Öffentliche IPs",
          },
          {
            file: "0.399.0-oeffentliche-ips-nachher.webp",
            alt: "Öffentlicher Block als Tabelle mit Adressen, freien Bereichen und „Eintragen“",
            label: "Nachher",
            caption: "Öffentliche IPs",
          },
        ],
      },
    ],
  },
  {
    version: "0.398.0",
    date: "2026-12-28",
    summary: "Vorhandene Stellen und Arbeitsplätze lassen sich auf ein neues Präfix umstellen.",
    sections: [
      {
        area: "IT-Bestand",
        entries: [
          "Neu: Änderst du in den Stammdaten unter „Nummernkreise“ das Präfix für Stellen oder Arbeitsplätze, fragt die Werkbank, ob es auch für die vorhandenen gelten soll. Vorausgewählt ist „Nur für neue“.",
          "Neu: Die Vorschau zeigt alte und neue Nummern, die ganze Liste gibt es als Excel, zum Beispiel für neue Schilder. Nur das Präfix wechselt, die Zahl bleibt.",
          "Neu: Hast du das Präfix schon früher geändert, holst du es mit „Vorhandene umstellen“ nach.",
          "Neu: Die alte Nummer steht im Verlauf, und die Suche findet den Eintrag auch darüber.",
        ],
        images: [
          {
            file: "0.398.0-praefix-umstellen.webp",
            alt: "Fenster „Präfix für Arbeitsplätze ändern“ mit der Auswahl „Nur für neue Arbeitsplätze“ oder „Auch für vorhandene“, darunter die Vorschau mit alten und neuen Nummern",
            label: "Neu",
            caption: "Vorhandene Arbeitsplätze mit umstellen",
          },
        ],
      },
    ],
  },
  {
    version: "0.396.2",
    date: "2026-12-28",
    summary:
      "Der Mail-Eingang der Tickets ist zuverlässiger und prüft Antworten von außen genauer.",
    sections: [
      {
        area: "Tickets",
        entries: [
          "Geändert: Mails von außen landen nur in einem vorhandenen Ticket, wenn der Absender dazugehört, zum Beispiel als Melder oder weil du das Ticket an ihn weitergeleitet hast. Sonst gelten sie als neue Mail.",
          "Geändert: Neue Adressen von außen, die in einer Antwort in Kopie stehen, werden nicht mehr von selbst Beteiligte. Der Verlauf nennt sie, und du trägst sie bei Bedarf unter „Cc“ ein.",
          "Geändert: Die Sperrliste eines Bereichs gilt auch für Mails, die über das Postfach eines anderen Bereichs kommen.",
          "Behoben: Eine nicht lesbare Mail hält die übrigen nicht mehr auf. Du findest sie unter „Letzte Eingänge“ als Fehler.",
        ],
      },
    ],
  },
  {
    version: "0.396.1",
    date: "2026-12-28",
    summary: "Das Handbuch nennt wieder alle Rechte mit ihren heutigen Stufen.",
    sections: [
      {
        area: "Handbuch",
        entries: [
          "Behoben: In „Rechte im Überblick“ fehlten FortiGate und NetBird, und die Stufen bei IT-Monitoring, IT-Projekten und M365-Lizenzen waren veraltet oder unvollständig.",
          "Behoben: Auf der Seite „Berechtigungen“ für Admins fehlten Racks & Kabel und bei Netz die Stufe „Verwalten“.",
        ],
      },
    ],
  },
  {
    version: "0.396.0",
    date: "2026-12-28",
    summary:
      "Bei vielen Serverräumen und Etagenverteilern findest du den richtigen Raum schneller.",
    sections: [
      {
        area: "IT-Bestand",
        entries: [
          "Racks: Klick auf den Namen des Raums, und du wechselst direkt in einen anderen. Ganz oben stehen die Räume, zu denen eine Strecke führt, darunter alle nach Standort. Die Suche findet Raum, Haus, Etage und Standort.",
          "Bei „Kabel“ und „3D“ öffnet „Räume“ dieselbe Auswahl. „Alle dazu“ stellt alle verbundenen Räume auf einmal daneben.",
          "Die Seite „Racks“ beginnt jetzt mit den Räumen nach Standort, auch mit denen ohne Rack. Die bisherige Liste findest du unter „Alle Racks“, deine Wahl bleibt gemerkt.",
          "In der Zeichnung der Kabel steht am Ziel jetzt auch das Haus.",
        ],
        images: [
          {
            file: "0.396.0-raum-wechseln.webp",
            alt: "Raum mit Racks, unter dem Namen des Raums eine offene Auswahl mit Suche, fünf verbundenen Räumen und darunter allen Räumen nach Standort",
            label: "Neu",
            caption: "Raum wechseln über den Namen",
          },
          {
            file: "0.396.0-raeume-dazu-vorher.webp",
            alt: "Ansicht „Kabel“ mit einer langen Liste aller Räume als Kästchen, ohne Suche",
            label: "Vorher",
            caption: "Räume daneben stellen",
          },
          {
            file: "0.396.0-raeume-dazu-nachher.webp",
            alt: "Ansicht „Kabel“ mit Suche, den verbundenen Räumen oben und dem Knopf „Alle dazu“",
            label: "Nachher",
            caption: "Räume daneben stellen",
          },
          {
            file: "0.396.0-racks-raeume-vorher.webp",
            alt: "Seite „Racks“ mit einer Tabelle aller Racks, nach Raum gruppiert",
            label: "Vorher",
            caption: "Seite „Racks“",
          },
          {
            file: "0.396.0-racks-raeume-nachher.webp",
            alt: "Seite „Racks“ mit Karten der Räume je Standort, Suche und Filter, daneben „Alle Racks“",
            label: "Nachher",
            caption: "Seite „Racks“",
          },
        ],
      },
    ],
  },
  {
    version: "0.395.2",
    date: "2026-12-28",
    summary: "Rechte und Profile lassen sich sicher gleichzeitig ändern.",
    sections: [
      {
        area: "Verwaltung",
        entries: [
          "Ändern mehrere Personen gleichzeitig Rechteprofile und Rechte, laufen die Änderungen nacheinander, und jede zählt.",
        ],
      },
    ],
  },
  {
    version: "0.395.1",
    date: "2026-12-28",
    summary: "Die Anmeldung ist robuster, und das Audit-Log ist vollständiger.",
    sections: [
      {
        area: "Allgemein",
        entries: ["Kleinere Fehler bei der Anmeldung sind behoben."],
      },
      {
        area: "Verwaltung",
        entries: [
          "Meldet sich im selben Browser eine andere Person an, steht die Abmeldung der vorigen im Audit-Log.",
          "Rechte, die du änderst, gelten auch, wenn sich die Person genau in diesem Moment anmeldet.",
        ],
      },
    ],
  },
  {
    version: "0.395.0",
    date: "2026-12-28",
    summary: "Das Handbuch erklärt Schritt für Schritt, wie du Standorte, Netz und Racks anlegst.",
    sections: [
      {
        area: "Handbuch",
        entries: [
          "Neu unter IT-Bestand: der Teil „Standorte, Netz und Racks“. „So hängt alles zusammen“ zeigt in einer Grafik, was wozu gehört.",
          "„Vom leeren System zum fertigen Rack“ führt dich in zehn Schritten durch das Anlegen, mit dem Recht, das jeder Schritt braucht. Ein Klick in der Grafik springt zum Schritt.",
          "„Ein Beispiel von Anfang bis Ende“ zeigt einen kleinen Standort mit zwei Racks, vom Raum bis zur IP-Adresse.",
          "Die Seiten zu Standorten, IP-Adressen, VLANs, Racks, Rack-Geräten, Kabeln und zum Import sind kürzer und gleich aufgebaut: was du vorher brauchst, wie du anlegst und änderst, häufige Fragen.",
          "Behoben: Die Anleitung zu Standorten sehen jetzt auch alle mit dem Recht „Standorte“. In „Rechte im Überblick“ stehen auch Standorte, Software, Netz und Racks & Kabel.",
        ],
        images: [
          {
            file: "0.395.0-handbuch-ablauf.webp",
            alt: "Handbuchseite „Vom leeren System zum fertigen Rack“ mit einer Grafik aus zehn nummerierten Schritten, Netz und Racks nebeneinander",
            label: "Neu",
            caption: "Die zehn Schritte als Grafik",
          },
          {
            file: "0.395.0-handbuch-uebersicht.webp",
            alt: "Handbuchseite „So hängt alles zusammen“ mit einer Grafik: Standort, Etage, Technikraum und Rack ineinander, daneben Netz, IP-Adresse und VLAN",
            label: "Neu",
            caption: "Wie alles zusammenhängt",
          },
        ],
      },
    ],
  },
  {
    version: "0.394.1",
    date: "2026-12-28",
    summary: "Das Audit-Log zeigt, wer sich abgemeldet hat, und die erste Anmeldung ist robuster.",
    sections: [
      {
        area: "Verwaltung",
        entries: ["Im Audit-Log steht bei „Abmeldung“ jetzt, wer sich abgemeldet hat."],
      },
      {
        area: "Allgemein",
        entries: [
          "Meldest du dich zum ersten Mal an und öffnest die Werkbank dabei in mehreren Tabs gleichzeitig, gibt es keinen Serverfehler mehr.",
        ],
      },
    ],
  },
  {
    version: "0.394.0",
    date: "2026-12-28",
    summary: "Die Werkbank vergleicht eingetragene VLANs mit dem, was die Switches melden.",
    sections: [
      {
        area: "IT-Bestand",
        entries: [
          "Neu unter Netz › VLANs: „Abgleich mit den Switches“. Du siehst, wo ein Switch etwas anderes meldet, als eingetragen ist, und übernimmst es mit wenigen Klicks. Von allein ändert sich nichts.",
          "Ist eine Abweichung gewollt, wähl „Bewusst so lassen“ und nenn den Grund. Sie meldet sich erst wieder, wenn sich etwas ändert.",
          "Steht an einem Switch noch gar kein VLAN, kannst du alles Gelesene auf einmal übernehmen.",
          "Am Switch steht jetzt „VLANs lesen aus“. Bei gleicher Seriennummer geschieht die Verknüpfung von selbst, sonst bestätigst du einen Vorschlag oder wählst die Quelle.",
          "Neue Abweichungen meldet die Glocke, je Switch zusammengefasst, wenn du den Switch pflegst.",
        ],
        images: [
          {
            file: "0.394.0-vlan-abgleich.webp",
            alt: "Seite „VLAN-Abgleich“ mit Suche, einem Angebot für einen Switch ohne VLANs und einer Liste der Abweichungen mit Eingetragen und Gelesen",
            label: "Neu",
            caption: "Der Abgleich",
          },
          {
            file: "0.394.0-vlan-entscheiden.webp",
            alt: "Fenster einer Abweichung: links Eingetragen und Gelesen, rechts die Möglichkeiten unter „Was soll gelten?“",
            label: "Neu",
            caption: "Eine Abweichung klären",
          },
        ],
      },
    ],
  },
  {
    version: "0.393.0",
    date: "2026-12-28",
    summary: "Netze, VLANs und IP-Adressen holst du jetzt auch einzeln aus NetBox.",
    sections: [
      {
        area: "IT-Bestand",
        entries: [
          "„Aus NetBox holen“: Bei „Alle Netze, VLANs und IP-Adressen“ wählst du, was davon du brauchst. Bei einzelnen Netzen kannst du die IP-Adressen weglassen.",
          "Den Bereich für neue Einträge wählst du einmal vor dem Holen. Pflegst du nur einen, ist er schon gewählt.",
          "Lädst du Dateien hoch und der Bereich fehlt, steht dort ein einziger Hinweis statt eines Fehlers in jeder Zeile.",
        ],
        images: [
          {
            file: "0.393.0-aus-netbox-holen-vorher.webp",
            alt: "Fenster „Aus NetBox holen“ mit „Alle Netze und IP-Adressen“, ohne weitere Auswahl",
            label: "Vorher",
          },
          {
            file: "0.393.0-aus-netbox-holen-nachher.webp",
            alt: "Dasselbe Fenster mit den Kästchen Netze (Präfixe), VLANs und IP-Adressen und der Auswahl „Bereich für neue Einträge“",
            label: "Nachher",
          },
        ],
      },
    ],
  },
  {
    version: "0.392.0",
    date: "2026-12-28",
    summary: "An Switches siehst du jetzt, welches VLAN an welchem Anschluss liegt.",
    sections: [
      {
        area: "IT-Bestand",
        entries: [
          "Neu an Switches unter Rack-Geräte: Je Anschluss trägst du ein, welches VLAN untagged und welche tagged anliegen. Mit „Mehrere wählen“ geht das für viele Anschlüsse auf einmal. Das ist freiwillig, und du brauchst dafür auch das Recht „Netz“.",
          "„VLAN hervorheben“ zeigt dir, an welchen Anschlüssen ein VLAN ankommt.",
          "Die Seite eines VLANs nennt alle Switches mit den Anschlüssen, an denen es liegt.",
          "„Import und Export“ und „Aus NetBox holen“ nehmen die VLANs der Anschlüsse mit.",
        ],
        images: [
          {
            file: "0.392.0-anschluesse-vorher.webp",
            alt: "Anschlüsse eines Switches, nur mit ihren Nummern",
            label: "Vorher",
          },
          {
            file: "0.392.0-anschluesse-nachher.webp",
            alt: "Anschlüsse eines Switches mit dem VLAN unter der Nummer, ein VLAN ist orange umrandet, darunter eine Tabelle der VLANs je Anschluss",
            label: "Nachher",
          },
        ],
      },
    ],
  },
  {
    version: "0.391.0",
    date: "2026-12-28",
    summary: "Die Lizenzen der fremden Bausteine in der Werkbank kannst du jetzt nachlesen.",
    sections: [
      {
        area: "Allgemein",
        entries: [
          "Auf der Seite „Konto“ führt unter „Werkbank“ der neue Link „Lizenzen“ zu einer Liste der fremden Bausteine, die in der Werkbank stecken, mit ihren Urhebern und Lizenztexten.",
        ],
      },
    ],
  },
  {
    version: "0.390.0",
    date: "2026-12-28",
    summary: "Alle Access Points stehen jetzt in einer Liste, über alle Standorte.",
    sections: [
      {
        area: "IT-Bestand",
        entries: [
          "Neu unter Racks & Kabel: „Access Points“. Du siehst, wo jeder hängt, ob er läuft, welche Firmware er hat und an welchem Switch er steckt. Ein Klick öffnet den Grundriss, „Access Points“ ganz oben führt zurück.",
          "Die Liste ist nach Firewall gruppiert. Darfst du FortiGate nicht lesen, ist sie nach Standort gruppiert. Unter „Gruppieren“ stellst du das um.",
          "Mit den Filtern findest du, was offline ist, noch keinen Anschluss hat oder noch nicht eingezeichnet ist. „Excel-Export“ lädt die Treffer.",
        ],
        images: [
          {
            file: "0.390.0-access-points.webp",
            alt: "Liste der Access Points, nach Firewall gruppiert, mit Ort, Gerät, Firmware, Status, Firewall und Switch-Anschluss",
            label: "Neu",
            caption: "Racks & Kabel › Access Points",
          },
        ],
      },
      {
        area: "IT-Monitoring",
        entries: [
          "Die Übersicht der FortiGate zeigt, wie viele Access Points es gibt, auch je Firewall, und führt in die Liste. Du brauchst dafür auch das Recht „Racks & Kabel“.",
        ],
      },
    ],
  },
  {
    version: "0.389.0",
    date: "2026-12-28",
    summary: "Übergeordnete Netze gliedern deine Netze und zeigen, was noch frei ist.",
    sections: [
      {
        area: "IT-Bestand",
        entries: [
          "Neu unter Netz › IP-Adressen: „Übergeordnetes Netz anlegen“. Es fasst Netze zusammen, zum Beispiel alle eines Gebäudes. Netze, die darin liegen, ordnen sich von selbst ein.",
          "Die Liste zeigt die Netze eingerückt darunter, zum Zuklappen. Willst du sie wie bisher sehen, wähl bei „Gruppieren“ „nicht gruppieren“.",
          "Ein übergeordnetes Netz zeigt, was darin liegt und welche Bereiche noch frei sind. Mit „Netz hier anlegen“ entsteht dort gleich ein neues Netz in der Größe, die du wählst.",
          "„Aus NetBox holen“ und „Import und Export“ kennen übergeordnete Netze jetzt auch.",
        ],
        images: [
          {
            file: "0.389.0-netze-liste-vorher.webp",
            alt: "Liste der Netze ohne Gliederung, alle auf einer Stufe",
            label: "Vorher",
          },
          {
            file: "0.389.0-netze-liste-nachher.webp",
            alt: "Liste der Netze, eingerückt unter ihren übergeordneten Netzen mit Pfeilen zum Zuklappen",
            label: "Nachher",
          },
          {
            file: "0.389.0-netze-seite.webp",
            alt: "Seite eines übergeordneten Netzes mit Balken, den Netzen darin und freien Bereichen",
            label: "Neu",
            caption: "Ein übergeordnetes Netz",
          },
        ],
      },
    ],
  },
  {
    version: "0.388.0",
    date: "2026-12-28",
    summary: "Die Liste der Rack-Geräte zeigt Rollen in Farbe und Switch-Stacks als Block.",
    sections: [
      {
        area: "IT-Bestand",
        entries: [
          "In der Liste der Rack-Geräte steht jetzt die Rolle, farbig und mit Namen. So siehst du auf einen Blick, was ein Gerät macht.",
          "Die Farbe einer Rolle wählst du dort, wo du die Rollen pflegst.",
          "Die Switches eines Stacks stehen als Block zusammen. Der Kopf nennt den Stack, wie viele Switches er hat, den Master und die Racks. Du kannst den Block zuklappen.",
          "Zeigt eine Suche nur einen Teil des Stacks, holst du mit „Ganzen Stack zeigen“ die übrigen dazu. Mit „Stacks zusammen zeigen“ schaltest du die Blöcke aus.",
        ],
        images: [
          {
            file: "0.388.0-geraeteliste-vorher.webp",
            alt: "Liste der Rack-Geräte vorher: ohne Rolle, die Switches eines Stacks stehen als einzelne Zeilen",
            label: "Vorher",
          },
          {
            file: "0.388.0-geraeteliste-nachher.webp",
            alt: "Liste der Rack-Geräte jetzt: farbige Rollen in einer eigenen Spalte, die Switches eines Stacks stehen als Block unter einem gemeinsamen Kopf",
            label: "Nachher",
          },
        ],
      },
    ],
  },
  {
    version: "0.387.0",
    date: "2026-12-28",
    summary: "VLANs haben eine eigene Liste, und am Netz wählst du sie daraus aus.",
    sections: [
      {
        area: "IT-Bestand",
        entries: [
          "Neu unter Netz: „VLANs“. Jedes VLAN steht dort mit Nummer, Name, Standort oder „überall“ und den Netzen, die dazugehören. Auch VLANs ohne Netz kannst du eintragen. Die Liste ist freiwillig.",
          "Am Netz wählst du das VLAN jetzt aus der Liste, statt eine Zahl einzutragen. Fehlt es, legst du es gleich dort an. Für mehrere Netze auf einmal: ankreuzen, „Bearbeiten“, „VLAN“.",
          "Nummern, die schon an Netzen standen, sind jetzt Einträge in der Liste. Heißt einer nur „VLAN 20“, trag bei Gelegenheit einen Namen nach.",
          "„Aus der Firewall“ gibt es auch für VLANs, und „Aus NetBox holen“ bringt sie mit Namen mit. Dafür braucht der Zugang zu NetBox zusätzlich das Leserecht für VLANs und VLAN-Gruppen.",
        ],
        images: [
          {
            file: "0.387.0-vlans.webp",
            alt: "Liste der VLANs mit Nummer, Name, Standort, Netzen und Bereich",
            label: "Neu",
            caption: "Netz › VLANs",
          },
          {
            file: "0.387.0-netz-vorher.webp",
            alt: "Maske „Netz anlegen“ mit einem Feld für die Nummer des VLANs",
            label: "Vorher",
          },
          {
            file: "0.387.0-netz-nachher.webp",
            alt: "Maske „Netz anlegen“ mit der Auswahl eines VLANs und dem Knopf „Neues VLAN anlegen“",
            label: "Nachher",
          },
        ],
      },
    ],
  },
  {
    version: "0.386.1",
    date: "2026-12-28",
    summary: "Codeblöcke in der Dokumentation kennen jetzt PHP und sieben weitere Sprachen.",
    sections: [
      {
        area: "Dokumentation",
        entries: [
          "Oben am Codeblock kannst du jetzt „PHP“ als Sprache wählen. Der Code wird farbig, auch wenn „<?php“ am Anfang fehlt oder HTML dabei ist.",
          "Neu sind außerdem Batch, Apache, HTTP, TypeScript, C#, VBScript/VBA und Java. Die Auswahl ist jetzt in Gruppen geordnet.",
        ],
      },
    ],
  },
  {
    version: "0.386.0",
    date: "2026-12-28",
    summary: "Standorte und Räume haben jetzt ein eigenes Recht, unabhängig vom IT-Bestand.",
    sections: [
      {
        area: "Berechtigungen",
        entries: [
          "Neu ist der Bereich „Standorte“. „Lesen“ zeigt alle Etagen mit Grundriss, bei Büros nur mit Nummer. „Verwalten“ erlaubt, Standorte, Etagen, Grundrisse und Räume anzulegen und zu ändern.",
          "Das Recht gilt immer für alle Standorte. Arbeitsplätze, Personen und Geräte sieht weiterhin nur, wer den IT-Bestand lesen darf.",
          "Wer bisher den IT-Bestand bearbeiten durfte, hat „Standorte: Verwalten“ automatisch bekommen. Vergibst du „IT-Bestand: Bearbeiten“ neu, gehören Räume nicht mehr dazu: Stell dann auch „Standorte“ ein.",
        ],
        images: [
          {
            file: "0.386.0-recht-standorte.webp",
            alt: "Berechtigungen einer Person: Bereich „Standorte“ mit der Stufe „Verwalten“ und ihrer Erklärung",
          },
        ],
      },
    ],
  },
  {
    version: "0.385.1",
    date: "2026-12-28",
    summary: "Aus NetBox kommen auch IP-Adressen, die Geräten in der Werkbank noch fehlen.",
    sections: [
      {
        area: "IT-Bestand",
        entries: [
          "Holst du etwas aus NetBox mit „Nur, was noch nicht übernommen ist“, kommen jetzt auch IP-Adressen mit, die deinen schon übernommenen Geräten noch fehlen.",
          "Kommt keine IP-Adresse mit, steht jetzt der Grund da, zum Beispiel ein fehlendes Recht oder dass in NetBox keine am Gerät hängt.",
        ],
      },
    ],
  },
  {
    version: "0.385.0",
    date: "2026-12-28",
    summary: "Den Anschluss am Patchfeld trägst du beim Access Point jetzt direkt beim Weg ein.",
    sections: [
      {
        area: "IT-Bestand",
        entries: [
          "Fehlt bei einem Access Point der Weg zum Switch, tippst du dort auf „Anschluss wählen“. Das Fenster springt gleich zum Patchfeld.",
          "Gibt es kein passendes Patchfeld, steht jetzt dort, woran es liegt und wo du eins anlegst.",
        ],
        images: [
          {
            file: "0.385.0-anschluss-waehlen.webp",
            alt: "Access Point neben dem Grundriss, unter „Weg zum Switch“ steht „Noch kein Anschluss am Patchfeld eingetragen“ und darunter der Knopf „Anschluss wählen“",
          },
        ],
      },
    ],
  },
  {
    version: "0.384.1",
    date: "2026-12-28",
    summary: "Offene Seiten der Dokumentation reagieren sofort auf das Abmelden.",
    sections: [
      {
        area: "Dokumentation",
        entries: [
          "Meldest du dich ab, auch von einem anderen Gerät aus, erscheint auf einer offenen Seite sofort die Anmeldeseite. Deine letzten Eingaben sind gespeichert.",
          "Hat jemand auf der Seite eine sehr langsame oder hängende Verbindung, speichert die Werkbank die Änderungen der anderen trotzdem ohne Verzögerung.",
        ],
      },
    ],
  },
  {
    version: "0.384.0",
    date: "2026-12-28",
    summary:
      "Aus NetBox holst du jetzt auch Netze und IP-Adressen, auf Wunsch nur für bestimmte Tenants.",
    sections: [
      {
        area: "IT-Bestand",
        entries: [
          "Unter „Import und Export“ bietet „Aus NetBox holen“ jetzt auch „Einzelne Netze“ und „Alle Netze und IP-Adressen“. So kommen auch Adressen mit, die zu keinem Gerät gehören.",
          "Der DNS-Name aus NetBox wird der Name der Adresse. Passt er nicht zu euren DNS-Zonen, steht das in der Vorschau.",
          "Mit „Nur bestimmte Tenants“ holst du nur, was ihnen gehört, auf Wunsch auch alles ohne Tenant. Das geht auch bei Racks und Geräten.",
          "Holst du Geräte und fehlt das Netz zu ihren IP-Adressen, kommt es jetzt mit.",
          "Neue IP-Adressen kannst du übernehmen, ohne auch das Netz zu ändern, in dem sie liegen.",
          "Eine IP-Adresse ersetzt die Verwaltungsadresse eines Geräts nur noch, wenn du das in der Vorschau auswählst.",
        ],
        images: [
          {
            file: "0.384.0-netbox-vorher.webp",
            alt: "Fenster „Aus NetBox holen“ vorher mit vier Möglichkeiten: Einzelne Geräte, Racks, Standorte und Alles",
            label: "Vorher",
          },
          {
            file: "0.384.0-netbox-nachher.webp",
            alt: "Fenster „Aus NetBox holen“ jetzt mit sechs Möglichkeiten, gewählt ist „Alle Netze und IP-Adressen“, darunter das Feld „Nur bestimmte Tenants“ mit einem gewählten Tenant",
            label: "Nachher",
          },
        ],
      },
    ],
  },
  {
    version: "0.383.1",
    date: "2026-12-28",
    summary: "Abmelden löst keinen Serverfehler mehr aus.",
    sections: [
      {
        area: "Allgemein",
        entries: [
          "Meldest du dich ab, während die Werkbank noch etwas lädt, gab es dabei vereinzelt einen Serverfehler. Das ist behoben.",
        ],
      },
    ],
  },
  {
    version: "0.383.0",
    date: "2026-12-28",
    summary:
      "Du siehst jetzt den ganzen Stromweg vom Server bis zur USV und was an einer USV hängt.",
    sections: [
      {
        area: "IT-Bestand",
        entries: [
          "Klick auf den Stromanschluss eines Geräts, und der Weg führt über die Steckdosenleiste bis zur USV. Bisher endete er an der Leiste. Unter „Kabel“ und „3D“ leuchtet der ganze Weg.",
          "Auf der Seite einer USV steht unter „Stromversorgung“, welche Geräte an ihr hängen. Zuerst stehen die, die nur an ihr hängen und beim Abschalten ohne Strom sind.",
          "Hängt ein Server nur an einer USV, steht das auf seiner Seite.",
          "Damit das klappt, stellst du an der Steckdosenleiste unter „Anschlüsse ändern“ bei „Stromrichtung“ ein, was der Eingang ist. Aus NetBox kommt die Angabe mit.",
          "Gezeigt wird nur, was als Kabel eingetragen ist.",
        ],
        images: [
          {
            file: "0.383.0-usv.webp",
            alt: "Seite einer USV mit dem Abschnitt Stromversorgung: vier Geräte mit Platz und Leiste, zwei davon mit der Markierung „nur an dieser USV“",
            caption: "Was an einer USV hängt",
          },
          {
            file: "0.383.0-stromweg.webp",
            alt: "Weg ab einem Netzteil: Server, Steckdosenleiste und USV nacheinander, verbunden durch Kabel",
            caption: "Vom Netzteil über die Leiste bis zur USV",
          },
        ],
      },
    ],
  },
  {
    version: "0.382.0",
    date: "2026-12-28",
    summary: "Racks nutzen jetzt den ganzen Bildschirm, der Kopf darüber ist viel kürzer.",
    sections: [
      {
        area: "IT-Bestand",
        entries: [
          "Im Raum beginnen die Racks weiter oben: Name, Ort und Knöpfe stehen in einer Zeile, darunter eine Leiste. Beim Wechsel zwischen „Racks“, „Kabel“ und „3D“ springt nichts mehr.",
          "Mit „Größe“ wählst du, wie groß die Racks sind: „Automatisch“ füllt die Höhe des Fensters, „Groß“ die Breite, „Kompakt“ ist klein wie bisher. Deine Wahl merkt sich der Browser.",
          "„Vollbild“ zeigt nur die Racks, Esc führt zurück.",
          "Passen nicht alle Racks nebeneinander, scrollst du zur Seite. Beim Ziehen eines Geräts geht das am Rand von selbst.",
          "„Rack anlegen“ und „Racks ordnen“ findest du jetzt oben rechts unter „…“. Statt „mit Fotos“ und „nur Schema“ gibt es den Knopf „Fotos“.",
          "Auf schmalen Tablets ragen die Knöpfe unter „Kabel“ und „3D“ nicht mehr aus dem Bild.",
        ],
        images: [
          {
            file: "0.382.0-rack-kopf-vorher.webp",
            alt: "Raum mit Racks vorher: Überschrift, Beschreibung, Knöpfe, zwei Auswahlen und ein Hinweis untereinander, die Racks beginnen erst weit unten",
            label: "Vorher",
          },
          {
            file: "0.382.0-rack-kopf-nachher.webp",
            alt: "Raum mit Racks nachher: eine Zeile mit Name und Knöpfen, eine Leiste mit Darstellung, Größe und Vollbild, darunter gleich die Racks",
            label: "Nachher",
          },
        ],
      },
    ],
  },
  {
    version: "0.381.0",
    date: "2026-12-28",
    summary: "Senkrechte Steckdosenleisten haben jetzt ihren Platz seitlich im Rack.",
    sections: [
      {
        area: "IT-Bestand",
        entries: [
          "Baust du eine Steckdosenleiste ein, wählst du bei „Platz im Rack“ jetzt auch „senkrecht links“ oder „senkrecht rechts“, dazu vorn oder hinten. Höheneinheiten belegt sie dann keine.",
          "Im Rack steht sie am Rand. Schaust du von der anderen Seite, wechselt sie mit, wie am echten Rack.",
          "Unter „Darstellung“ siehst du bei „Kabel“ und „3D“ auch die Stromkabel, von der USV zur Leiste und von dort zu den Geräten.",
          "Leisten, die schon in der Liste stehen, setzt du mit „Einbauen“ oder „Umsetzen“ an die Seite.",
        ],
        images: [
          {
            file: "0.381.0-leisten-seitlich.webp",
            alt: "Rack von hinten mit je einer senkrechten Steckdosenleiste am linken und rechten Rand, dazwischen Server, Switch und USV",
            caption: "Zwei senkrechte Leisten im Rack, von hinten gesehen",
          },
          {
            file: "0.381.0-stromkabel.webp",
            alt: "Darstellung Kabel: Stromkabel laufen von der USV zu den beiden Steckdosenleisten und weiter zu den Netzteilen der Server",
            caption: "Stromkabel von der USV über die Leisten zu den Servern",
          },
        ],
      },
    ],
  },
  {
    version: "0.380.0",
    date: "2026-12-28",
    summary:
      "Racks und ihre Kabel siehst du jetzt auch in 3D, auf Wunsch mehrere Räume nebeneinander.",
    sections: [
      {
        area: "IT-Bestand",
        entries: [
          "Wähl in einem Raum unter „Racks“ bei „Darstellung“ den Knopf „3D“. Du drehst die Racks mit der Maus oder dem Finger und siehst sie von vorn, von hinten und schräg.",
          "Klick auf einen Anschluss, ein Kabel oder ein Gerät, und nur dieser Weg leuchtet. Führt er in einen anderen Raum, steht das Rack dort hinter einer blauen Wand.",
          "„Zum Gerät“ geht nah an das gewählte Gerät heran.",
          "Mit „Räume auswählen“ stellst du weitere Räume ganz daneben, in 3D und unter „Kabel“.",
        ],
        images: [
          {
            file: "0.380.0-kabel-3d.webp",
            alt: "Vier Racks eines Serverraums in 3D, ein Weg vom Switch leuchtet über die Trasse bis zum Rack im Etagenverteiler hinter einer blauen Wand, daneben der Weg als Liste",
            caption: "Der Weg eines Anschlusses in 3D",
          },
        ],
      },
    ],
  },
  {
    version: "0.379.0",
    date: "2026-12-28",
    summary: "Bei den Access Points siehst du jetzt, von welcher Firewall sie kommen.",
    sections: [
      {
        area: "IT-Bestand",
        entries: [
          "Unter „Standorte“ steht am Access Point und in den Listen der Name der Firewall, die ihn meldet.",
          "Auch beim Setzen und Tauschen steht sie dabei. So unterscheidest du gleichnamige Geräte an verschiedenen Firewalls.",
          "Den Namen siehst du, wenn du unter IT-Monitoring FortiGate lesen darfst.",
        ],
      },
    ],
  },
  {
    version: "0.378.0",
    date: "2026-12-27",
    summary: "Du legst jetzt fest, in welcher Reihenfolge die Racks in einem Raum stehen.",
    sections: [
      {
        area: "IT-Bestand",
        entries: [
          "Öffne einen Raum unter „Racks“ und wähl „Racks ordnen“. Zieh jedes Rack an seinen Platz oder nimm die Pfeile.",
          "Die Reihenfolge gilt für alle: im Raum, bei den Kabeln und in der Übersicht. Neue Racks kommen ans Ende.",
          "Ordnen kann, wer alle Racks im Raum pflegt. Solange niemand ordnet, bleibt es wie bisher.",
        ],
        images: [
          {
            file: "0.378.0-racks-ordnen.webp",
            alt: "Fenster „Racks ordnen“ mit fünf Racks nebeneinander, jedes mit Nummer, Griff zum Ziehen und Pfeilen nach links und rechts",
            caption: "Racks ordnen",
          },
        ],
      },
    ],
  },
  {
    version: "0.377.0",
    date: "2026-12-27",
    summary: "Im Serverraum siehst du jetzt alle Racks mit ihren Kabeln auf einen Blick.",
    sections: [
      {
        area: "IT-Bestand",
        entries: [
          "Öffne einen Raum unter „Racks“ und wähl bei „Darstellung“ den Knopf „Kabel“. Die Racks stehen nebeneinander, jede Kabelart hat ihre Farbe.",
          "Klick auf einen Anschluss oder ein Kabel, und nur dieser Weg leuchtet, auch durch Patchfelder. Klick auf ein Gerät zeigt alle seine Kabel.",
          "Führt der Weg in einen anderen Raum, steht hinter einer gestrichelten Linie das Rack dort, am Handy darunter.",
          "Daneben steht derselbe Weg als Liste. Dort verbindest und trennst du auch.",
          "Die Zeichnung ziehst du mit der Maus frei in alle Richtungen, auch mit der rechten Taste. Nach einem Klick hinein zoomt das Mausrad. „Alles zeigen“ holt alles zurück, „Vollbild“ macht sie groß.",
        ],
        images: [
          {
            file: "0.377.0-kabel-weg.webp",
            alt: "Racks eines Serverraums nebeneinander, ein Weg vom Switch über zwei Patchfelder leuchtet bis zum Rack im Etagenverteiler, daneben der Weg als Liste",
            caption: "Der Weg eines Anschlusses bis in den Etagenverteiler",
          },
        ],
      },
    ],
  },
  {
    version: "0.376.0",
    date: "2026-12-27",
    summary: "Access Points auf dem Grundriss einzeichnen, mit Status aus der FortiGate.",
    sections: [
      {
        area: "IT-Bestand",
        entries: [
          "Unter „Standorte“ setzt du Access Points frei auf den Grundriss, auch auf den Flur. Mit „Verschieben“ rückst du sie zurecht.",
          "Modell, Seriennummer und Status kommen aus der FortiGate. Was dort neu ist, steht unter „Noch nicht eingezeichnet“. Andere Geräte trägst du von Hand ein.",
          "Wählst du Patchfeld und Anschluss, siehst du den Weg bis zum Switch und ob er Strom über das Netzwerkkabel liefert.",
          "Beim Tausch eines Geräts bleiben Name, Lage, Anschluss und Verlauf am Platz. Zwei Plätze können ihre Geräte auch wechseln.",
          "Den Grundriss kannst du unter „Standorte“ jetzt vergrößern: mit den Knöpfen, mit zwei Fingern oder mit Strg und Mausrad.",
          "Die Suche findet Access Points nach Name, Modell und Seriennummer.",
        ],
        images: [
          {
            file: "0.376.0-access-points.webp",
            alt: "Grundriss einer Etage mit vier Access Points, daneben der gewählte Access Point mit Modell, Seriennummer und dem Weg über das Patchfeld bis zum Switch",
          },
        ],
      },
    ],
  },
  {
    version: "0.375.0",
    date: "2026-12-27",
    summary: "Beim Einzeichnen eines Raums wählst du gleich, ob es ein Technikraum ist.",
    sections: [
      {
        area: "IT-Bestand",
        entries: [
          "Zeichnest du unter „Standorte“ einen Raum ein, wählst du gleich „Raum“, „Serverraum“ oder „Etagenverteiler“. Bisher ging das erst danach am fertigen Raum.",
        ],
        images: [
          {
            file: "0.375.0-raumart-vorher.webp",
            alt: "Neuer Raum im Grundriss, daneben das Formular mit Nummer und Nutzung",
            label: "Vorher",
          },
          {
            file: "0.375.0-raumart-nachher.webp",
            alt: "Dasselbe Formular mit der Auswahl „Art des Raums“: Raum, Serverraum und Etagenverteiler, gewählt ist Serverraum",
            label: "Nachher",
          },
        ],
      },
    ],
  },
  {
    version: "0.374.0",
    date: "2026-12-27",
    summary: "Geräte im Rack bekommen eine Rolle, zum Beispiel Core-Switch oder Backup-Server.",
    sections: [
      {
        area: "IT-Bestand",
        entries: [
          "Die Liste ist am Anfang leer und gilt für alle Bereiche. Wer einen Bereich pflegt, legt Rollen unter „Rack-Modelle“ an oder gleich am Gerät mit „neue Rolle“.",
          "Löschen kann dein Bereich Rollen, die er selbst angelegt hat und die kein Gerät mehr hat. Umbenennen geht nur mit „Racks & Kabel: Verwalten“ oder „Bestand: Bearbeiten“, weil es alle Bereiche betrifft.",
          "Am Rack-Gerät wählst du die Rolle unter „Bearbeiten“, für mehrere Geräte auf einmal in der Liste. Sie ist freiwillig.",
          "In der Liste der Rack-Geräte suchst und gruppierst du nach der Rolle und findest Geräte „Ohne Rolle“. Auch die Suche oben findet sie.",
          "Import, Export und die Übernahme aus NetBox kennen die Rolle. Aus NetBox kommt sie mit, wenn es sie in der Werkbank schon gibt.",
        ],
        images: [
          {
            file: "0.374.0-rollen-anlegen.webp",
            alt: "Rack-Modelle, Abschnitt „Rollen“: je Rolle die Zahl der Geräte und der Bereich, „Rolle anlegen“ und „Löschen“",
            label: "Rack-Modelle",
          },
          {
            file: "0.374.0-rollen-geraete.webp",
            alt: "Liste der Rack-Geräte, gruppiert nach Rolle",
            label: "Rack-Geräte nach Rolle",
          },
        ],
      },
    ],
  },
  {
    version: "0.373.0",
    date: "2026-12-27",
    summary: "Neue Personen übernehmen auch besetzte Stellen, mit Übergabezeit zu zweit.",
    sections: [
      {
        area: "IT-Bestand",
        entries: [
          "Beim Eintritt wählst du „Besetzte Stelle übernehmen“ und den letzten Tag der bisherigen Person. Bis zum Wechsel bleibt sie an der Stelle und zuständig, die neue bekommt schon eigene Geräte.",
          "Mit „Stelle übergeben“ machst du den Wechsel und entscheidest je Gerät der bisherigen Person, ob es zurückgeht oder bleibt. Die Geräte der neuen Person bleiben unberührt, auch beim Austritt der bisherigen.",
          "Die Seite der Stelle und die Liste zeigen, wer nachfolgt. Der Abgleich mit der Personalliste legt für die neue Person keine zweite Stelle an.",
          "Eine Ausgabe lässt sich nicht mehr übergeben, wenn die Person inzwischen nicht mehr an der Stelle steht. Brich sie dann ab und leg sie neu an.",
        ],
        images: [
          {
            file: "0.373.0-stelle-uebergeben.webp",
            alt: "Fenster „Stelle übergeben“: Hinweis auf den letzten Tag und je Gerät der bisherigen Person eine Auswahl",
          },
        ],
      },
      {
        area: "Lizenzen",
        entries: [
          "Überschneiden sich beide Personen, zählt die Stelle in der Planung doppelt. Die Übersicht zeigt, wie viele das gerade sind.",
        ],
      },
    ],
  },
  {
    version: "0.372.0",
    date: "2026-12-27",
    summary: "Die Schnellsuche zeigt jetzt auch Inhalte, nicht nur Seiten aus dem Menü.",
    sections: [
      {
        area: "Suche",
        entries: [
          "Die Schnellsuche (Strg+K oder das Suchfeld oben) zeigt beim Tippen unter den Seiten auch die ersten Treffer aus den Inhalten, zum Beispiel Doku-Seiten, Geräte oder Tickets.",
          "Mit den Pfeiltasten wählst du einen Treffer, Enter öffnet ihn. „Alle Treffer anzeigen“ führt zur Seite „Suche“.",
          "„Abbrechen“ in der Schnellsuche, „Alle als gelesen“ bei den Benachrichtigungen und „Löschen“ im Verlauf der IT-Tools sind wieder lesbar.",
        ],
        images: [
          {
            file: "0.372.0-schnellsuche-vorher.webp",
            alt: "Schnellsuche nach „notfallplan“ mit der Meldung „Keine Seite gefunden“ und einem leeren Knopf",
            label: "Vorher",
          },
          {
            file: "0.372.0-schnellsuche-nachher.webp",
            alt: "Dieselbe Suche zeigt unter „Inhalte“ zwei Seiten der Dokumentation, der Knopf heißt „Abbrechen“",
            label: "Nachher",
          },
        ],
      },
    ],
  },
  {
    version: "0.371.0",
    date: "2026-12-27",
    summary: "Die Suche findet jetzt auch Tickets, Verträge, Rechnungen und vieles mehr.",
    sections: [
      {
        area: "Suche",
        entries: [
          "Neu in der Suche: Tickets, Verträge, Rechnungen, Partner, Konten, Zuständigkeiten, Ausgaben, Rückgaben, Verleihe, Eintritte und Austritte.",
          "Auch Projektaufgaben, Jour fixes, Rack-Modelle, Lizenzpakete, Kontingente, gekaufte Lizenzen und Rückmeldungen sind dabei.",
          "Aus dem IT-Monitoring findest du Hosts, Peers, Netze, Policies und Objekte. Eine IP-Adresse findet auch die Policies und Adressobjekte, zu denen sie gehört.",
          "Du siehst weiterhin nur, was du auch in den Bereichen sehen darfst.",
        ],
      },
    ],
  },
  {
    version: "0.370.0",
    date: "2026-12-27",
    summary: "Standorte mit farbigen Räumen, jetzt auch für andere Abteilungen.",
    sections: [
      {
        area: "IT-Bestand",
        entries: [
          "„Standorte“ ist ein eigener Punkt oben im Menü. Wer „Racks & Kabel“ nutzt, sieht ihn jetzt auch, zum Lesen und ohne Arbeitsplätze, Personen und Geräte.",
          "Serverräume und Etagenverteiler sind im Grundriss grün schraffiert und tragen ein Symbol, Büros und übrige Räume sind blau. In der Liste stehen sie getrennt.",
          "Mit „Räume zeigen“ wählst du nur Technik oder nur Büros. Die Zahlen im Baum richten sich danach.",
          "Am Technikraum stehen seine Racks, und die Suche findet auch Racks. Beides siehst du mit „Racks & Kabel“.",
          "Die globale Suche findet Räume jetzt auch, wenn du nur „Racks & Kabel“ hast.",
        ],
        images: [
          {
            file: "0.370.0-standorte-vorher.webp",
            alt: "Grundriss einer Etage, alle Räume mit demselben dünnen blauen Rahmen, daneben eine Liste ohne Abschnitte",
            label: "Vorher",
          },
          {
            file: "0.370.0-standorte-nachher.webp",
            alt: "Dieselbe Etage: Serverraum und Etagenverteiler grün schraffiert, Büros blau, darüber die Auswahl „Räume zeigen“, daneben die Liste mit den Abschnitten „Technik“ und „Büro & übrige“",
            label: "Nachher",
          },
        ],
      },
    ],
  },
  {
    version: "0.369.0",
    date: "2026-12-27",
    summary:
      "Neue Personen bekommen am ersten Tag eine Mail der IT, mit Anleitungen aus der Dokumentation.",
    sections: [
      {
        area: "IT-Bestand",
        entries: [
          "Am ersten Tag ab 7 Uhr schickt die Werkbank der neuen Person eine Mail. Was darin steht, stellst du in „Vorlagen für Eintritte“ je Vorlage zusammen, Seiten im Text oder als PDF im Anhang.",
          "Der Eintritt zeigt Stand und Vorschau der Mail, danach den verschickten Text. Ist alles bereit, schickst du dort auch der Führungskraft eine kurze Info.",
          "Unter „Mails für Eintritte“ wählst du, woher die Texte kommen und welcher Ticket-Bereich sie verschickt. Antworten werden dort ein Ticket.",
        ],
        images: [
          {
            file: "0.369.0-eintrittsmail.webp",
            alt: "Maske für die Mail am ersten Tag: links Text und Seiten in ihrer Reihenfolge, rechts die Vorschau",
          },
        ],
      },
      {
        area: "Dokumentation",
        entries: [
          "Seiten aus dem gewählten Arbeitsbereich gibst du mit „Für Mails freigeben“ frei. Mails zeigen immer diesen Stand, auch wenn jemand die Seite später ändert.",
        ],
      },
    ],
  },
  {
    version: "0.368.0",
    date: "2026-12-27",
    summary: "Bilder in der Dokumentation lassen sich einfacher vergrößern und verkleinern.",
    sections: [
      {
        area: "Dokumentation",
        entries: [
          "Beim Schreiben liegt nichts mehr auf den Bildern. Knöpfe und Punkte zum Ziehen erscheinen erst, wenn du ein Bild anklickst.",
          "Über dem gewählten Bild wählst du „Klein“, „Mittel“ oder „Volle Breite“, änderst Beschreibung und Bildunterschrift oder entfernst das Bild.",
          "Größer und kleiner ziehst du es an den beiden Punkten rechts. Hilfslinien zeigen dabei die drei Größen.",
          "Ein Klick in den Text oder Esc blendet alles wieder aus.",
        ],
        images: [
          {
            file: "0.368.0-bild-vorher.webp",
            label: "Vorher",
            alt: "Bild in einer Anleitung beim Bearbeiten: Oben rechts auf dem Bild liegen zwei Knöpfe, unten rechts ein blauer Balken",
          },
          {
            file: "0.368.0-bild-nachher.webp",
            label: "Nachher",
            alt: "Dasselbe Bild, angeklickt: blauer Rahmen mit Punkten an den rechten Ecken, darüber eine Leiste mit Klein, Mittel, Volle Breite, Ändern und Entfernen",
          },
        ],
      },
    ],
  },
  {
    version: "0.367.0",
    date: "2026-12-27",
    summary: "Die Suche findet jetzt auch Doku-Seiten, Racks und Netze.",
    sections: [
      {
        area: "Suche",
        entries: [
          "Neu in der Suche: Seiten der Dokumentation, Racks, Rack-Geräte, Strecken, Netze, IP-Adressen, DNS-Zonen und DNS-Einträge. Du siehst nur, was du auch in den Bereichen sehen darfst.",
          "Eine Doku-Seite findest du auch über das, was sie einbindet, zum Beispiel über den Namen eines Geräts in einer Gerätekarte oder Rackansicht. Das gilt auch für die Suche in der Dokumentation.",
          "Mehrere Wörter dürfen in beliebiger Reihenfolge stehen: „X1 ThinkPad“ findet auch „ThinkPad X1“.",
          "Die Treffer sind nach Art gruppiert. „Weitere anzeigen“ holt den Rest dazu, und viele Geräte verdrängen keine Stellen oder Räume mehr.",
          "Hardware findest du auch über Art, Hersteller, Modell und Notiz, Stellen auch über Abteilung und Notiz.",
        ],
        images: [
          {
            file: "0.367.0-suche-vorher.webp",
            alt: "Seite „Suche“ mit dem Begriff „kernswitch“ und der Meldung „Keine Treffer“",
            label: "Vorher",
          },
          {
            file: "0.367.0-suche-nachher.webp",
            alt: "Dieselbe Suche zeigt zwei Rack-Geräte und zwei Seiten der Dokumentation, nach Art gruppiert",
            label: "Nachher",
          },
        ],
      },
    ],
  },
  {
    version: "0.366.0",
    date: "2026-12-27",
    summary: "Rechtestufen heißen überall gleich und zeigen, wenn sie nur für einen Teil gelten.",
    sections: [
      {
        area: "Verwaltung",
        entries: [
          "Bei IT-Monitoring und NetBird heißen die Stufen jetzt „Nutzen“ (bisher „Je Bereich“) und „Verwalten“ (bisher „System-Admin“). An den Rechten ändert sich nichts.",
          "Gilt eine Stufe nur für einen Teil, steht das jetzt darunter, zum Beispiel „Sieht nur freigegebene Bereiche“, mit dem Weg zur Freigabe. Das gibt es bei Tickets, Dokumentation, IT-Projekten, Netz, Racks & Kabel, IT-Monitoring und NetBird.",
          "Verlässt du die Berechtigungen mit ungespeicherten Stufen, fragt die Werkbank vorher nach.",
        ],
        images: [
          {
            file: "0.366.0-stufen-vorher.webp",
            alt: "Berechtigungen, Netz und Monitoring: IT-Monitoring und NetBird mit der Stufe „Je Bereich“",
            label: "Vorher",
          },
          {
            file: "0.366.0-stufen-nachher.webp",
            alt: "Berechtigungen, Netz und Monitoring: IT-Monitoring und NetBird mit der Stufe „Nutzen“, darunter der Hinweis „Sieht nur freigegebene Bereiche“ mit dem Weg zur Freigabe",
            label: "Nachher",
          },
        ],
      },
    ],
  },
  {
    version: "0.365.1",
    date: "2026-12-27",
    summary: "Wiederhergestellte Seiten behalten ihre Rechte, das Speichern ist robuster.",
    sections: [
      {
        area: "Dokumentation",
        entries: [
          "Holst du eine Seite aus dem Papierkorb und liegt die Seite darüber selbst noch darin, steht sie danach ganz oben. Ihre bisherigen Rechte behält sie als eigene Rechte; die Meldung sagt es dir.",
          "Klappt das Speichern beim gemeinsamen Bearbeiten kurz nicht, versucht es die Werkbank von selbst noch einmal.",
        ],
      },
    ],
  },
  {
    version: "0.365.0",
    date: "2026-12-27",
    summary:
      "Eintritte erkennen selbst, was schon erledigt ist, und lassen sich mit Tickets verknüpfen.",
    sections: [
      {
        area: "IT-Bestand",
        entries: [
          "Lizenz, Software und Geräte erkennt der Eintritt selbst: sobald die Person in der richtigen Gruppe ist, auf der Nutzerliste steht oder ihre Geräte bekommen hat.",
          "Von der Aufgabe geht es direkt weiter: Ausgabe mit der Person anlegen, auf die Nutzerliste setzen oder das vorgeschlagene Konto ansehen. Fehlen Lizenzen, steht das dabei.",
          "In „Vorlagen für Eintritte“ nimmst du Software auf, die jede neue Person braucht.",
          "Neue Namen aus der Personalliste stehen oben auf der Seite, bis du einen Eintritt anlegst oder „Nicht nötig“ wählst.",
        ],
        images: [
          {
            file: "0.365.0-eintritt.webp",
            alt: "Ein Eintritt mit geplantem Paket, Software und Geräten, jeweils mit dem nächsten Schritt",
          },
        ],
      },
      {
        area: "Tickets",
        entries: [
          "Kommt der Bescheid als Ticket, legst du den Eintritt dort mit „Eintritt anlegen“ an. Das Ticket zeigt den Stand, aber nicht den Namen aus dem Eintritt.",
        ],
      },
    ],
  },
  {
    version: "0.364.1",
    date: "2026-12-27",
    summary: "Hochladen von Dateien ist zuverlässiger.",
    sections: [
      {
        area: "Allgemein",
        entries: [
          "Laden mehrere Personen gleichzeitig Dateien an derselben Stelle hoch, geht das jetzt der Reihe nach und ohne Fehlermeldung.",
          "Lädst du mehr als drei Dateien auf einmal hoch, warten die übrigen kurz, bis ein Platz frei ist.",
        ],
      },
    ],
  },
  {
    version: "0.364.0",
    date: "2026-12-27",
    summary: "Seiten in der Dokumentation lassen sich im Menü an einen neuen Platz ziehen.",
    sections: [
      {
        area: "Dokumentation",
        entries: [
          "Neu: „Seiten ordnen“ über dem Seitenbaum. Danach ziehst du Seiten an ihren neuen Platz, mit der Maus an der ganzen Zeile, am Tablet und Handy am Griff rechts. „Fertig“ beendet es.",
          "Lässt du eine Seite zwischen zwei Seiten los, steht sie dort. Lässt du sie auf einer Seite los, wird sie deren Unterseite. Unterseiten wandern mit.",
          "Ohne Ziehen geht es auch: Klick auf den Griff und wähl den Platz aus.",
          "Hast du dich vertan, nimmst du das Verschieben mit „Rückgängig“ in der Meldung zurück.",
          "Sähen am neuen Platz andere Personen die Seite, fragt die Werkbank vorher nach und nennt sie. Du kannst die bisherigen Rechte dann auch behalten.",
          "Ein gerade getippter Seitentitel geht nicht mehr verloren, wenn jemand anderes die Rechte der Seite ändert.",
        ],
        images: [
          {
            file: "0.364.0-ordnen-vorher.webp",
            alt: "Seitenbaum der Dokumentation, darüber nur die Knöpfe zum Auf- und Zuklappen",
            label: "Vorher",
          },
          {
            file: "0.364.0-ordnen-nachher.webp",
            alt: "Seitenbaum beim Ordnen: Eine Seite wird gezogen, eine Linie zeigt den neuen Platz, daneben steht Unter „Server“, vor „Updates“",
            label: "Nachher",
          },
        ],
      },
    ],
  },
  {
    version: "0.363.0",
    date: "2026-12-27",
    summary: "Seiten der Dokumentation lassen sich als PDF oder Word exportieren.",
    sections: [
      {
        area: "Dokumentation",
        entries: [
          "Mit „Exportieren“ oben auf der Seite lädst du eine Anleitung als PDF oder Word herunter: nur die Seite, mit Unterseiten oder den ganzen Arbeitsbereich. Eine Vorschau zeigt vorher, wie es aussieht.",
          "Platzhalter wie {Vorname} oder {Erster Tag} füllst du beim Exportieren aus. Was leer bleibt, wird eine Linie zum Ausfüllen von Hand.",
          "Bitwarden-Einträge kommen nie in die Datei. Live-Bausteine nimmst du auf Wunsch als Tabelle mit dem heutigen Stand mit.",
        ],
        images: [
          {
            file: "0.363.0-doku-export.webp",
            alt: "Fenster „VPN einrichten“ exportieren: links Format, Umfang, der Platzhalter Vorname und die Liste „Bleibt draußen“, rechts die Vorschau des Blatts",
          },
        ],
      },
    ],
  },
  {
    version: "0.362.0",
    date: "2026-12-27",
    summary: "Seiten in der Dokumentation können jetzt Bilder enthalten.",
    sections: [
      {
        area: "Dokumentation",
        entries: [
          "Mit dem Bildsymbol in der Leiste oder über „+ Baustein“ fügst du ein Bild ein. Du kannst es auch auf die Seite ziehen oder ein Bildschirmfoto mit Strg+V einfügen.",
          "Zu jedem Bild gehört eine kurze Beschreibung. Dazu kannst du eine Bildunterschrift schreiben.",
          "Die Größe änderst du am Griff unten rechts am Bild oder mit „Klein“, „Mittel“ und „Volle Breite“. Verzerren geht dabei nicht.",
          "Beim Lesen öffnet ein Klick das Bild größer. Sehen kann es nur, wer die Seite lesen darf.",
        ],
        images: [
          {
            file: "0.362.0-doku-bilder.webp",
            alt: "Anleitung beim Bearbeiten: Unter der Überschrift „Verbinden“ steht ein Bildschirmfoto mit Bildunterschrift, oben rechts darauf die Knöpfe zum Einstellen und Entfernen, unten rechts der Griff zum Ziehen der Größe",
          },
        ],
      },
    ],
  },
  {
    version: "0.361.1",
    date: "2026-12-27",
    summary: "Verschobene Seiten in der Dokumentation übernehmen neue Rechte sofort.",
    sections: [
      {
        area: "Dokumentation",
        entries: [
          "Verschiebst du eine Seite an einen Platz mit anderen Rechten, gelten sie sofort, auch für alle, die die Seite gerade offen haben. Deren Eingaben bis dahin sind gespeichert, die Seite lädt neu.",
          "Ändern mehrere Personen gleichzeitig Plätze oder Rechte im selben Arbeitsbereich, geht das jetzt der Reihe nach.",
          "Über einer Seite stehen nur noch die übergeordneten Seiten, die du auch öffnen darfst.",
        ],
      },
    ],
  },
  {
    version: "0.361.0",
    date: "2026-12-27",
    summary:
      "Neue Personen: Was die IT bis zum ersten Tag zu tun hat, steht jetzt an einer Stelle.",
    sections: [
      {
        area: "IT-Bestand",
        entries: [
          "Neu: „Eintritte“. Für jede neue Person gibt es eine Liste der Aufgaben, verteilt auf Lizenzverwaltung, IT-Bestand und Software, mit Fristen bis zum ersten Tag.",
          "Du wählst eine freie Stelle oder legst eine neue an. Ist das Konto in Entra da, bestätigst du es im Eintritt, und die Person steht an der Stelle.",
          "„Für dich offen“ zeigt, was dein Bereich jetzt tun kann. Sind alle Aufgaben erledigt, schließt sich der Eintritt von selbst.",
          "Unter Verwaltung legst du in „Vorlagen für Eintritte“ fest, welche Aufgaben entstehen und wann sie fällig sind.",
        ],
        images: [
          {
            file: "0.361.0-eintritte.webp",
            alt: "Seite „Eintritte“ mit offenen Eintritten, erstem Tag, Stelle und offenen Aufgaben je Bereich",
          },
        ],
      },
    ],
  },
  {
    version: "0.360.1",
    date: "2026-12-27",
    summary: "„Kein Zugriff“ bei Tickets sperrt jetzt wirklich.",
    sections: [
      {
        area: "Tickets",
        entries: [
          "Für Tickets brauchst du beides: mindestens die Stufe „Nutzen“ in den Berechtigungen und eine Rolle im Ticket-Bereich. Bisher reichte die Rolle im Bereich.",
          "In den Einstellungen der Tickets steht bei den Rollen, wem die Stufe noch fehlt. Wer keine Stufe hat, bekommt auch keine Tickets zugewiesen.",
          "Gehört ein Ticket jemandem ohne Stufe, meldet die Glocke es dem ganzen Bereich, und jede Person mit „Bearbeiten“ darf es übernehmen.",
        ],
      },
    ],
  },
  {
    version: "0.360.0",
    date: "2026-12-27",
    summary: "Vor dem Speichern sehen, was ein Rechteprofil wirklich zeigt und erlaubt.",
    sections: [
      {
        area: "Verwaltung",
        entries: [
          "Unter Berechtigungen gibt es im Profil und bei jeder Person den Knopf „Vorschau“. Er zeigt das Menü, wie es mit den gewählten Stufen aussieht, auch wenn du noch nicht gespeichert hast.",
          "Zu jedem Bereich steht dort, was man darf, was erst mit der nächsten Stufe geht und welche Freigaben noch fehlen. Freigegebene Bereiche stehen mit Namen dabei.",
          "Du kannst Stufen direkt in der Vorschau ändern. Gespeichert wird erst im Profil oder bei der Person.",
        ],
        images: [
          {
            file: "0.360.0-rechte-vorschau.webp",
            alt: "Vorschau eines neuen Profils: links das Menü mit neuen Seiten, rechts das Recht IT-Budget mit der Stufe Lesen und dem Hinweis, was erst mit Bearbeiten geht",
          },
        ],
      },
      {
        area: "Konto",
        entries: ["In der Liste deiner Rechte stehen jetzt auch Software, Netz und Racks & Kabel."],
      },
    ],
  },
  {
    version: "0.359.0",
    date: "2026-12-27",
    summary: "Netze, Racks und Geräte gehören immer in einen Bereich.",
    sections: [
      {
        area: "IT-Bestand",
        entries: [
          "Sobald es Pflegebereiche gibt, ist der Bereich bei internen Netzen, Racks und Geräten Pflicht. Pflegst du nur einen, ist er schon gewählt. Bei einem neuen Gerät ist der Bereich seines Racks vorgeschlagen.",
          "Ältere Einträge ohne Bereich bleiben stehen. Beim nächsten Bearbeiten wählst du einen aus. Unter Verwaltung › Pflegebereiche führt jede Zahl im Hinweis zur Liste der Einträge ohne Bereich; dort ordnest du mehrere auf einmal zu.",
          "Beim Import und beim Holen aus NetBox wählst du einmal den Bereich für alles, was noch keinen hat. Vorhandene Bereiche bleiben.",
        ],
        images: [
          {
            file: "0.359.0-bereich-vorher.webp",
            alt: "Fenster „Rack anlegen“ mit dem freiwilligen Feld „Bereich“, „ohne Bereich“ ist gewählt",
            label: "Vorher",
          },
          {
            file: "0.359.0-bereich-nachher.webp",
            alt: "Fenster „Rack anlegen“ mit dem Pflichtfeld „Bereich“ und den Möglichkeiten „Haustechnik“ und „IT-Betrieb“",
            label: "Nachher",
          },
        ],
      },
    ],
  },
  {
    version: "0.358.0",
    date: "2026-12-27",
    summary: "Das Menü im IT-Bestand ist neu aufgeteilt.",
    sections: [
      {
        area: "IT-Bestand",
        entries: [
          "Im Menü steht oben die tägliche Arbeit nach Thema: Geräte & Software, Ausgabe & Verleih, Stellen & Orte, Netz, Racks & Kabel. Unten sammelt „Verwaltung“, was mehrere Themen betrifft oder nur eingerichtet wird.",
          "„Bereiche“ heißt jetzt „Pflegebereiche“ und steht unter „Verwaltung“, denn sie gelten für Netze, Racks und Geräte. Auch „Rack-Modelle“ (vorher „Modelle“) sowie „Import und Export“ findest du dort.",
          "Deine Lesezeichen und angehefteten Seiten gelten weiter.",
        ],
        images: [
          {
            file: "0.358.0-menue-vorher.webp",
            alt: "Menü im IT-Bestand mit den Gruppen Bestand, Netz mit Bereiche, Racks mit Modelle, Daten, Ausgabe & Verleih und Verwaltung",
            label: "Vorher",
          },
          {
            file: "0.358.0-menue-nachher.webp",
            alt: "Menü im IT-Bestand mit den Gruppen Geräte & Software, Ausgabe & Verleih, Stellen & Orte, Netz, Racks & Kabel und Verwaltung mit Rack-Modelle, Pflegebereiche und Import und Export",
            label: "Nachher",
          },
        ],
      },
      {
        area: "Allgemein",
        entries: [
          "Einige Seiten ließen sich nicht anheften und fehlten in „Zuletzt besucht“, zum Beispiel Strecken, Ausgabe und Rückgabe. Das ist behoben.",
        ],
      },
    ],
  },
  {
    version: "0.356.1",
    date: "2026-12-27",
    summary: "Netz › Bereiche: Racks und Geräte werden getrennt gezählt.",
    sections: [
      {
        area: "IT-Bestand",
        entries: [
          "Unter Netz › Bereiche steht jetzt getrennt, wie viele Racks und wie viele Geräte zu einem Bereich gehören, zum Beispiel „5 Racks, 40 Geräte“. Bisher stand dort nur die Summe, das sah nach zu vielen Racks aus. Das gilt auch für den Hinweis auf Einträge ohne Bereich.",
        ],
      },
    ],
  },
  {
    version: "0.356.0",
    date: "2026-12-27",
    summary: "FortiGate: Das Regelwerk zeigt, welche Policies nicht nach Vorgabe gepflegt sind.",
    sections: [
      {
        area: "IT-Monitoring",
        entries: [
          "Unter FortiGate › Regelwerk siehst du je Gerät und je Vorgabe, wie viele Policies passen. Geprüft werden zum Beispiel Name, Gruppe, Beschreibung, Zonen, Protokoll und Review-Datum.",
          "„Offene Punkte“ ist die Liste zum Abarbeiten: eine Zeile je Policy, mit Ist, Soll und Befehlen zum Kopieren. Du legst fest, wer sich bis wann kümmert, oder lässt eine Policy mit Grund bewusst so.",
          "Policies, die seit dem Start der Prüfung unverändert sind, stehen getrennt als Altbestand.",
          "Bist du zuständig, stehen die Policies in deinen Aufgaben. Neue Abweichungen meldet die Glocke.",
        ],
        images: [
          {
            file: "0.356.0-regelwerk.webp",
            alt: "Regelwerk, Offene Punkte: Liste der Policies mit verletzten Vorgaben, zuständiger Person und Frist",
          },
        ],
      },
      {
        area: "Verwaltung",
        entries: [
          "Unter „FortiGate-Regelwerk“ pflegst du die Vorgaben oder liest sie als Datei ein. Vor dem Speichern siehst du, wie viele Policies danach offene Punkte haben.",
        ],
      },
    ],
  },
  {
    version: "0.355.0",
    date: "2026-12-27",
    summary: "Auf langen Seiten in der Dokumentation bleiben die Werkzeuge beim Bearbeiten stehen.",
    sections: [
      {
        area: "Dokumentation",
        entries: [
          "Die Leiste zum Formatieren und für Tabellen bleibt am PC und Tablet oben stehen, wenn du auf einer langen Seite nach unten gehst.",
          "Auch die Kopfzeile der Tabelle bleibt stehen, solange die Tabelle ganz in die Breite passt.",
          "Links an der Zeile, in der du schreibst, ist ein neuer Knopf mit drei Punkten. Damit fügst du Zeilen ein oder löschst sie.",
          "„Kopfzeile“ und „Tabelle löschen“ findest du am PC und Tablet jetzt im Menü „Tabelle“.",
          "Behoben: Am Handy lag „Nach oben“ auf dem Knopf „Mehr …“ der Tabelle.",
        ],
        images: [
          {
            file: "0.355.0-leiste-vorher.webp",
            label: "Vorher",
            alt: "Lange Tabelle beim Bearbeiten: Weder Werkzeuge noch Kopfzeile der Tabelle sind zu sehen",
          },
          {
            file: "0.355.0-leiste-nachher.webp",
            label: "Nachher",
            alt: "Dieselbe Tabelle: Werkzeuge und Kopfzeile stehen oben, an der Zeile ist das Menü zum Einfügen und Löschen offen",
          },
        ],
      },
    ],
  },
  {
    version: "0.354.0",
    date: "2026-12-27",
    summary: "Neuer Live-Baustein für die Dokumentation: die Softwarekarte.",
    sections: [
      {
        area: "Dokumentation",
        entries: [
          "Die „Softwarekarte“ zeigt eine Software oder ein Paket mit Hersteller, Zuständigen und Telefon des Supports.",
          "Du siehst, wie viele Lizenzen vergeben und frei sind und bis wann du den Vertrag kündigen kannst.",
          "Verknüpfte Entra-Gruppen stehen mit Zweck und Zahl der Mitglieder dabei. Ein Klick öffnet die Gruppe in Entra.",
          "Sehen kann die Karte nur, wer auch die Software im IT-Bestand sehen darf.",
        ],
        images: [
          {
            file: "0.354.0-softwarekarte.webp",
            alt: "Live-Baustein „Softwarekarte“: Angaben zur Software, Vertrag mit Kündigungsfrist, Balken mit vergebenen Lizenzen und zwei Entra-Gruppen",
          },
        ],
      },
    ],
  },
  {
    version: "0.352.0",
    date: "2026-12-26",
    summary: "FortiGate: Die Policies sind nach Gruppen gegliedert und besser lesbar.",
    sections: [
      {
        area: "IT-Monitoring",
        entries: [
          "Unter FortiGate › Policies stehen die Policies jetzt in denselben Gruppen wie auf der Firewall („Sequence Grouping“). Du kannst Gruppen zuklappen und unter „Ansicht“ zu „Nach Interface-Paar“ oder „Ohne Gruppen“ wechseln.",
          "„Von“ und „Nach“ zeigen Interface und Adressen zusammen, „Erlaubt“ und „Gesperrt“ sind farbig gekennzeichnet, der Kommentar steht unter dem Namen.",
          "Die neue Spalte „Schutz“ zeigt, welche Sicherheitsprofile prüfen und was protokolliert wird.",
          "Mit „IPs und Ports zeigen“ siehst du direkt in der Liste, was hinter den Namen steckt.",
          "Treffer und „Zuletzt“ stehen nicht mehr doppelt in der Zeile.",
        ],
        images: [
          {
            file: "0.352.0-policies-vorher.webp",
            alt: "Policy-Liste vorher: nach Interface-Paar gegliedert, Treffer und Zuletzt doppelt in der Zeile",
            label: "Vorher",
          },
          {
            file: "0.352.0-policies-nachher.webp",
            alt: "Policy-Liste nachher: nach Gruppen gegliedert, mit Von und Nach, Kennzeichen Erlaubt und Spalte Schutz",
            label: "Nachher",
          },
        ],
      },
    ],
  },
  {
    version: "0.351.0",
    date: "2026-12-26",
    summary: "FortiGate: „Änderungen“ zeigt auch Gruppen und befristete Zeitpläne.",
    sections: [
      {
        area: "IT-Monitoring",
        entries: [
          "Unter FortiGate › Änderungen siehst du jetzt auch, wenn eine Policy in eine andere Gruppe kommt oder sich ein einmaliger Zeitplan ändert.",
          "Die Zahl der Änderungen in der Übersicht zählt nur noch, was sich an der Firewall wirklich geändert hat.",
        ],
      },
    ],
  },
  {
    version: "0.350.0",
    date: "2026-12-26",
    summary: "Bei Ansprechpartnern steht jetzt, wann du sie erreichst.",
    sections: [
      {
        area: "IT-Budget",
        entries: [
          "Bei Partnern trägst du am Ansprechpartner unter „Erreichbar“ ein, wann du ihn erreichst, zum Beispiel „Mo bis Fr 8 bis 17 Uhr“ oder „rund um die Uhr“. Die Zeiten stehen auch beim Vertrag.",
        ],
      },
      {
        area: "Dokumentation",
        entries: ["Der Live-Baustein „Ansprechpartner“ zeigt diese Zeiten bei externen Kontakten."],
        images: [
          {
            file: "0.350.0-erreichbar.webp",
            alt: "Live-Baustein „Ansprechpartner“: externe Kontakte mit Telefon, Mail und einer Uhr mit den Zeiten",
          },
        ],
      },
    ],
  },
  {
    version: "0.349.0",
    date: "2026-12-26",
    summary: "Drei neue Live-Bausteine für die Dokumentation: Gerätekarte, Rackansicht und Netz.",
    sections: [
      {
        area: "Dokumentation",
        entries: [
          "Die „Gerätekarte“ zeigt ein Gerät aus den Racks mit Platz, Verwaltungsadresse, Stack, Firmware und Wartung.",
          "Die „Rackansicht“ zeigt ein Rack von vorn oder hinten. Große freie Bereiche sind zusammengeschoben, damit auch ein hohes Rack auf die Seite passt.",
          "Der Baustein „Netz“ zeigt, wie viele Adressen in einem internen Netz frei sind, und die vergebenen mit Name und Zweck.",
          "Jede Person sieht darin nur, was sie auch unter „Racks & Kabel“ und „Netz“ sehen darf.",
        ],
        images: [
          {
            file: "0.349.0-bausteine-racks.webp",
            alt: "Drei Live-Bausteine: Gerätekarte eines Switches, Rackansicht mit zusammengeschobenen freien Bereichen und ein Netz mit freien und vergebenen Adressen",
          },
        ],
      },
    ],
  },
  {
    version: "0.348.0",
    date: "2026-12-26",
    summary:
      "Die Live-Bausteine in der Dokumentation sind übersichtlicher und zeigen Ansprechpartner mit Mail und Telefon.",
    sections: [
      {
        area: "Dokumentation",
        entries: [
          "Alle Bausteine haben einen neuen, einheitlichen Rahmen. Jeder zeigt seine Daten so, wie es zum Inhalt passt: Tickets mit farbigem Status, Kündigungsfristen als Kalenderblatt, den Projektstand mit Balken und überfälligen Aufgaben.",
          "Der Baustein „Zuständigkeiten“ heißt jetzt „Ansprechpartner“. Er zeigt interne Personen mit Mail und Telefon und darunter die Kontakte beim Partner mit Funktion und Themen. Schon eingefügte Bausteine stellen sich von selbst um. Sehen kann ihn wie bisher nur die IT.",
          "Unten im Baustein steht, von wann der Stand ist. Du kannst ihn sofort neu holen, weitere Zeilen aufklappen und in den Bereich springen.",
          "Beim Bearbeiten findest du „einstellen“ und „entfernen“ als Symbole oben im Baustein.",
          "Gibt es mehr Treffer, als der Baustein zeigt, steht das jetzt dabei. Bisher fehlten sie ohne Hinweis.",
          "Der Status von Tickets heißt jetzt auch in der Dokumentation „In Arbeit“.",
        ],
        images: [
          {
            file: "0.348.0-bausteine-vorher.webp",
            alt: "Drei Live-Bausteine als gleiche Tabellen mit vier Spalten: Ticketliste, Vertragsfristen und Zuständigkeiten",
            label: "Vorher",
          },
          {
            file: "0.348.0-bausteine-nachher.webp",
            alt: "Dieselben Bausteine im neuen Rahmen: Ticketliste mit farbigem Status, Vertragsfristen mit Kalenderblättern, Ansprechpartner als Karten für intern und extern",
            label: "Nachher",
          },
        ],
      },
    ],
  },
  {
    version: "0.347.0",
    date: "2026-12-26",
    summary:
      "Tabellen in der Dokumentation sehen besser aus, lassen sich sortieren und haben ziehbare Spalten.",
    sections: [
      {
        area: "Dokumentation",
        entries: [
          "Tabellen im Text haben eine deutliche Kopfzeile und runde Ecken. Die untere Linie wird nicht mehr abgeschnitten.",
          "Beim Bearbeiten ziehst du die Breite einer Spalte an ihrem rechten Rand. Ein Doppelklick passt sie an den Inhalt an. Wörter werden dabei nicht mehr auseinandergerissen.",
          "Sortieren beim Bearbeiten: Das Symbol im Spaltenkopf ordnet die Zeilen für alle um, mit Strg+Z nimmst du es zurück.",
          "Sortieren beim Lesen: Ein Klick auf den Spaltenkopf sortiert nur deine Ansicht.",
          "In der Leiste „Tabelle“ stehen Einfügen und Löschen jetzt in den Menüs „Zeile“ und „Spalte“.",
        ],
        images: [
          {
            file: "0.347.0-tabelle-vorher.webp",
            alt: "Tabelle beim Bearbeiten mit grauer Kopfzeile, ohne untere Linie, darüber eine zweizeilige Leiste mit einzelnen Knöpfen",
            label: "Vorher",
          },
          {
            file: "0.347.0-tabelle-nachher.webp",
            alt: "Tabelle beim Bearbeiten mit blauer Kopfzeile und runden Ecken, im Spaltenkopf ist das Menü mit Sortieren und Breite offen",
            label: "Nachher",
          },
          {
            file: "0.347.0-tabelle-lesen.webp",
            alt: "Tabelle beim Lesen, nach dem Datum aufsteigend sortiert, darunter der Hinweis „Nur für dich“ und „Reihenfolge der Seite“",
            label: "Beim Lesen sortiert",
          },
        ],
      },
    ],
  },
  {
    version: "0.346.0",
    date: "2026-12-26",
    summary:
      "Rechnungen führst du jetzt nach der internen Nummer der Buchhaltung, und die Werkbank prüft sie.",
    sections: [
      {
        area: "IT-Budget › Rechnungen",
        entries: [
          "Die interne Rechnungsnummer steht vor der externen und ist Pflicht. Die externe Nummer vom Beleg ist freiwillig.",
          "Schon beim Tippen siehst du, ob die interne Nummer richtig aufgebaut und noch frei ist. Bei einem Tippfehler übernimmst du die passende Schreibweise mit einem Klick.",
          "Dieselbe externe Nummer geht beim selben Rechnungssteller nur einmal. Fehlt sie, warnt dich die Maske bei gleichem Rechnungssteller, Datum und Betrag.",
          "Liste, Meldungen und Excel-Dateien nennen zuerst die interne Nummer. Auch beim Erfassen mehrerer Rechnungen trägst du sie ein.",
          "Ältere Rechnungen ohne interne Nummer findest du mit dem Filter „Ohne interne Nummer“. Sie zählen weiter mit; beim nächsten Bearbeiten oder vor dem Buchen trägst du die Nummer nach.",
        ],
        images: [
          {
            file: "0.346.0-nummer-vorher.webp",
            alt: "Maske „Rechnung erfassen“: erst die Rechnungsnummer als Pflichtfeld, daneben freiwillig die interne Nummer",
            label: "Vorher",
          },
          {
            file: "0.346.0-nummer-nachher.webp",
            alt: "Maske „Rechnung erfassen“: erst die interne Rechnungsnummer mit einem Vorschlag zum Übernehmen, daneben die externe",
            label: "Nachher",
          },
        ],
      },
      {
        area: "IT-Budget › Einstellungen",
        entries: [
          "Der Budgetverwalter legt fest, wie die interne Nummer aufgebaut ist: Vorsatz, Trennzeichen, Jahr und Zahl der Stellen. Ohne Schema prüft die Werkbank nur, dass keine Nummer doppelt vorkommt.",
        ],
      },
    ],
  },
  {
    version: "0.345.0",
    date: "2026-12-26",
    summary: "In der Dokumentation wählst du ein Datum jetzt im Kalender aus.",
    sections: [
      {
        area: "Dokumentation",
        entries: [
          "Beim Bearbeiten fügst du mit dem Kalendersymbol in der Leiste ein Datum in den Text ein. In einer leeren Zeile geht es auch mit „/“ und „Datum“.",
          "„Heute“, „Morgen“ und „In einer Woche“ wählst du mit einem Klick.",
          "Klickst du später beim Bearbeiten auf das Datum, kannst du es ändern oder entfernen.",
          "Die Suche findet Seiten auch nach einem solchen Datum, zum Beispiel „24.12.2026“.",
        ],
        images: [
          {
            file: "0.345.0-datum.webp",
            alt: "Seite der Dokumentation beim Bearbeiten: im Satz steht ein Datum mit Kalendersymbol, darüber die Leiste mit dem neuen Kalendersymbol",
          },
        ],
      },
    ],
  },
  {
    version: "0.343.1",
    date: "2026-12-26",
    summary: "Modelle, die du aus NetBox holst, haben jetzt auch ihre Anschlüsse.",
    sections: [
      {
        area: "IT-Bestand › Import und Export",
        entries: [
          "Behoben: „Aus NetBox holen“ legte Modelle ohne Anschlüsse an. Jetzt kommen sie aus den Vorlagen in NetBox mit.",
          "Modelle, die du schon ohne Anschlüsse geholt hast, ergänzt die Werkbank, wenn du ihre Geräte noch einmal holst. Dafür brauchst du bei „Racks & Kabel“ die Stufe „Verwalten“. Eigene Anschlüsse an Modellen bleiben, wie sie sind.",
          "Hat ein neu geholtes Gerät in NetBox eigene Anschlüsse, bekommt es genau diese, auch wenn sein Modell andere vorsieht.",
          "Behoben: Bei sehr großen Beständen in NetBox ließ sich auch ein einzelnes Gerät nicht holen.",
        ],
      },
    ],
  },
  {
    version: "0.343.0",
    date: "2026-12-26",
    summary:
      "Das Neuladen auf eine neue Version klappt jetzt zuverlässig, und der Hinweis kommt früher.",
    sections: [
      {
        area: "Werkbank",
        entries: [
          "Hast du die Werkbank in mehreren Fenstern offen, wirkt „Neu laden“ jetzt in jedem. Bisher tat der Knopf nach dem ersten Fenster nichts mehr.",
          "Der Hinweis auf eine neue Version kommt früher: Ein offenes Fenster fragt alle 5 Minuten nach, beim Wechsel der Seite und wenn du zum Fenster zurückkommst, höchstens einmal in der Minute.",
          "„Was ist neu?“ erscheint erst nach dem Neuladen, zusammen mit der neuen Versionsnummer.",
          "Läuft nach F5 schon die neue Version, kommt der Hinweis nicht noch einmal.",
          "Öffnest du in einem alten Fenster eine Seite, die es so nicht mehr gibt, wird die Werkbank nicht mehr weiß. Stattdessen steht dort ein Hinweis mit „Neu laden“.",
        ],
        images: [
          {
            file: "0.343.0-neue-version-vorher.webp",
            alt: "Karte „Neue Version verfügbar“ mit den Knöpfen „Was ist neu?“ und „Neu laden“",
            label: "Vorher",
          },
          {
            file: "0.343.0-neue-version-nachher.webp",
            alt: "Links die Karte „Neue Version verfügbar“ nur mit „Neu laden“, rechts die Karte nach dem Neuladen: „Werkbank ist aktuell“ mit „Was ist neu?“",
            label: "Nachher",
          },
        ],
      },
    ],
  },
  {
    version: "0.342.0",
    date: "2026-12-26",
    summary:
      "Switches, die zusammen einen Stack bilden, gehören jetzt auch in der Werkbank zusammen.",
    sections: [
      {
        area: "IT-Bestand › Racks & Kabel",
        entries: [
          "Am Switch gibt es den Abschnitt „Stack“: mit allen Mitgliedern, ihrer Nummer, ihrem Platz und dem Master. Dort legst du einen Stack an, nimmst Switches dazu oder heraus und löst ihn auf.",
          "Die Mitglieder dürfen verteilt stehen, auch in verschiedenen Racks und Räumen. Jeder Switch bleibt ein eigenes Gerät mit eigenen Anschlüssen und Kabeln.",
          "Im Rack steht der Stack mit der Nummer am Switch. Wählst du einen Switch aus, sind die übrigen im selben Raum mit markiert.",
          "In der Liste der Geräte findest du alle mit „Im Stack“, kannst nach dem Stack gruppieren und nach seinem Namen suchen.",
        ],
        images: [
          {
            file: "0.342.0-stack.webp",
            alt: "Abschnitt „Stack A“ an einem Switch mit drei Mitgliedern, ihren Nummern, Plätzen und dem Master",
          },
          {
            file: "0.342.0-rack.webp",
            alt: "Rackansicht mit zwei Switches, daran steht „Stack A · 1“ und „Stack A · 2“",
          },
        ],
      },
      {
        area: "IT-Bestand › Import und Export",
        entries: [
          "„Aus NetBox holen“ bringt Stacks mit. Wählst du nur einen Teil eines Stacks, kannst du die übrigen Geräte gleich mitholen.",
          "Switches, die du schon geholt hast, bekommen ihren Stack, wenn du sie noch einmal holst und ihre Zeile in der Vorschau wählst.",
          "Mitglieder ohne eigenen Namen in NetBox kommen jetzt mit, zum Beispiel als „Stack A:2“.",
          "Die CSV-Datei der Geräte hat die Spalten Stack, Stack-Nummer und Stack-Master.",
        ],
      },
    ],
  },
  {
    version: "0.341.0",
    date: "2026-12-26",
    summary:
      "„Aus NetBox holen“ erkennt Racks und Geräte auch nach dem Umbenennen wieder und legt sie nicht doppelt an.",
    sections: [
      {
        area: "IT-Bestand › Import und Export",
        entries: [
          "Die Werkbank merkt sich je Rack und Gerät die Nummer aus NetBox. Holst du etwas noch einmal, entsteht nach dem Umbenennen kein Doppel mehr. Für bereits Geholtes merkt sie sich die Nummer beim nächsten Holen, benenne es deshalb erst danach um.",
          "In der Auswahl steht „schon übernommen“. Bei Racks, Standorten und „Alles“ kannst du nur das holen, was noch fehlt.",
          "Weicht die Werkbank von NetBox ab, zum Beispiel nach einem Umbau, ist die Änderung in der Vorschau nicht mehr vorausgewählt. So überschreibst du nichts aus Versehen.",
          "Behoben: Sahen zwei Namen nur gleich aus, etwa wegen eines unsichtbaren Zeichens, entstand ein zweites Rack oder Gerät. Jetzt gilt es als dasselbe. Sieht es nur wahrscheinlich nach demselben aus, warnt die Vorschau.",
          "Unter „Importieren“ siehst du statt des fehlenden Knopfs, woran es liegt: am Recht „Racks & Kabel“ oder an der Verbindung zu NetBox, und wer das ändern kann.",
        ],
        images: [
          {
            file: "0.341.0-schon-uebernommen.webp",
            alt: "Fenster „Aus NetBox holen“, in der Liste der Geräte steht bei einem „schon übernommen“",
          },
          {
            file: "0.341.0-netbox-hinweis-vorher.webp",
            alt: "Reiter „Importieren“ mit der Fläche für Dateien, zu NetBox steht nichts da",
            label: "Vorher",
          },
          {
            file: "0.341.0-netbox-hinweis-nachher.webp",
            alt: "Unter der Fläche für Dateien steht, dass die Verbindung zu NetBox nicht eingerichtet ist",
            label: "Nachher",
          },
        ],
      },
    ],
  },
  {
    version: "0.340.0",
    date: "2026-12-26",
    summary:
      "Modelle können Fotos von vorn und hinten bekommen, die du am Gerät und im Rack siehst.",
    sections: [
      {
        area: "IT-Bestand › Racks",
        entries: [
          "Wer „Racks & Kabel“ verwaltet, kann unter „Modelle“ je ein Foto von vorn und von hinten hochladen. Alle Geräte dieses Modells zeigen es. Das ist freiwillig, ohne Foto bleibt alles wie bisher.",
          "Im Rack wechselst du mit „mit Fotos“ und „nur Schema“ zwischen beiden Darstellungen. Die Wahl merkt sich dein Browser.",
          "Anklicken kannst du weiterhin die gezeichneten Anschlüsse. Am Gerät steht das Foto darüber.",
        ],
        images: [
          {
            file: "0.340.0-modellfotos-vorher.webp",
            alt: "Rack von vorn, alle Geräte als einfarbige Flächen mit Name und Art",
            label: "Vorher",
          },
          {
            file: "0.340.0-modellfotos-nachher.webp",
            alt: "Dasselbe Rack, Switches und Server zeigen die Fotos ihrer Modelle",
            label: "Nachher",
          },
        ],
      },
    ],
  },
  {
    version: "0.339.0",
    date: "2026-12-26",
    summary:
      "Am Rack-Gerät siehst du jetzt alle IP-Adressen mit Zweck, Anschluss und den Namen im DNS.",
    sections: [
      {
        area: "IT-Bestand › Racks",
        entries: [
          "Ein Gerät kann beliebig viele IP-Adressen haben, auch öffentliche. „Adresse zuordnen“ nimmt eine, die schon eingetragen ist, auf Wunsch mit dem Anschluss.",
          "Die Namen aus den DNS-Zonen stehen von selbst dabei.",
          "Die Verwaltungsadresse steht nicht mehr unter „Geräteinfos“, sondern ist als solche an der Adresse gekennzeichnet. Eingetragene sind noch da.",
        ],
        images: [
          {
            file: "0.339.0-adressen-vorher.webp",
            alt: "Seite eines Servers, unter Geräteinfos steht nur eine Verwaltungsadresse",
            label: "Vorher",
          },
          {
            file: "0.339.0-adressen-nachher.webp",
            alt: "Seite eines Servers mit dem Abschnitt „IP-Adressen“: zwei Adressen mit Zweck, Anschluss und Namen im DNS",
            label: "Nachher",
          },
        ],
      },
      {
        area: "IT-Bestand › Netz",
        entries: [
          "Jede interne Adresse kann einen Zweck bekommen, z. B. „Verwaltung“ oder „Backup“. Das ist freiwillig. In einem Netz kannst du danach suchen und gruppieren und ihn für mehrere Adressen auf einmal setzen.",
          "Das Rack-Gerät kannst du auch gleich beim Vergeben einer Adresse wählen.",
        ],
      },
      {
        area: "IT-Bestand › Import und Export",
        entries: [
          "Die Dateien enthalten bei IP-Adressen jetzt auch Zweck, Gerät, Anschluss und Verwaltungsadresse.",
          "„Aus NetBox holen“ bringt die IP-Adressen der Geräte mit. Das Netz dazu muss vorher in der Werkbank stehen.",
        ],
      },
    ],
  },
  {
    version: "0.338.0",
    date: "2026-12-26",
    summary: "Racks und Geräte holst du jetzt direkt aus NetBox, mit Anschlüssen und Kabeln.",
    sections: [
      {
        area: "IT-Bestand › Import und Export",
        entries: [
          "Unter „Importieren“ gibt es „Aus NetBox holen“. Du wählst einzelne Geräte, Racks, Standorte oder alles, Modelle, Anschlüsse und Kabel kommen von selbst mit.",
          "Danach siehst du dieselbe Vorschau wie bei Dateien. Übernommen wird erst, was du bestätigst, und in NetBox ändert sich nichts.",
          "Fehlt das Gerät am anderen Ende eines Kabels noch in der Werkbank, nennt dir die Vorschau dessen Namen. Holst du es später, kommt das Kabel mit.",
        ],
        images: [
          {
            file: "0.338.0-netbox-holen.webp",
            alt: "Fenster „Aus NetBox holen“ mit der Wahl zwischen Geräten, Racks, Standorten und allem und zwei gewählten Geräten",
          },
        ],
      },
      {
        area: "Verwaltung › Verbindungen",
        entries: [
          "„Verbindung prüfen“ bei NetBox sagt dir, welche Listen der Token noch nicht lesen darf.",
        ],
      },
    ],
  },
  {
    version: "0.337.0",
    date: "2026-12-26",
    summary:
      "Zuständig für Netze, Racks und Geräte ist eine Abteilung, und Racks bekommen einen Namen vorgeschlagen.",
    sections: [
      {
        area: "IT-Bestand › Netz und Racks",
        entries: [
          "Bei Netzen, Racks und Geräten wählst du unter „Zuständig“ jetzt eine Abteilung statt einer Stelle. Wer etwas ändern darf, regeln weiter die Bereiche.",
          "Die Abteilung ist aus der bisherigen Stelle übernommen, der Wechsel steht im Verlauf. Hatte die Stelle keine Abteilung, bleibt sie stehen, bis du eine wählst.",
          "Legst du ein Rack an, steht der nächste freie Name schon im Feld. Du kannst ihn ändern, vorhandene Racks behalten ihren Namen.",
          "Wie die Namen anfangen, stellst du in den Stammdaten unter „Nummernkreise“ ein: einmal für Serverräume, einmal für Etagenverteiler.",
        ],
        images: [
          {
            file: "0.337.0-rack-vorher.webp",
            label: "Vorher",
            alt: "Fenster „Rack anlegen“ mit leerem Namen und der Suche nach einer zuständigen Stelle",
          },
          {
            file: "0.337.0-rack-nachher.webp",
            label: "Nachher",
            alt: "Fenster „Rack anlegen“ mit vorgeschlagenem Namen und Karten für die zuständige Abteilung",
          },
        ],
      },
    ],
  },
  {
    version: "0.336.0",
    date: "2026-12-26",
    summary: "Übernimm Netze, DNS-Zonen, Racks und Kabel mit CSV-Dateien aus NetBox.",
    sections: [
      {
        area: "IT-Bestand › Import und Export",
        entries: [
          "„Importieren“ liest jetzt auch die CSV-Dateien, die du in NetBox herunterlädst: Prefixe, IP-Adressen, DNS, Racks, Geräte, Anschlüsse und Kabel. Umbauen musst du nichts.",
          "Unter „Orte aus NetBox“ wählst du, welcher Raum zu welchem Ort gehört. Bei gleichem Namen ist er schon gewählt.",
          "Was sich nicht übernehmen lässt, steht mit Grund in der Vorschau. Wie es Schritt für Schritt geht, steht im Handbuch.",
        ],
        images: [
          {
            file: "0.336.0-netbox-orte.webp",
            alt: "Vorschau mit Dateien aus NetBox: je Datei die erkannte Liste, darunter „Orte aus NetBox“ mit der Wahl des Raums",
            caption: "Je Ort aus NetBox wählst du den Raum dazu.",
          },
        ],
      },
    ],
  },
  {
    version: "0.335.0",
    date: "2026-12-26",
    summary: "Lies Netze, DNS-Zonen, Racks und Kabel als CSV-Datei ein und lade sie herunter.",
    sections: [
      {
        area: "IT-Bestand › Import und Export",
        entries: [
          "Neu ist die Seite „Import und Export“: DNS-Zonen, Netze, Adressen, Modelle, Racks, Geräte, Anschlüsse, Kabel und Strecken als CSV-Dateien, alles zusammen oder nur einzelne Listen.",
          "Beim Einlesen siehst du erst eine Vorschau: was neu ist, was sich ändert und was nicht geht, mit Grund. Du übernimmst nur die Zeilen, die du willst.",
          "Gelöscht wird beim Einlesen nichts. Was nicht in der Datei steht, bleibt, wie es ist.",
          "Hat Excel Werte umgewandelt, zum Beispiel „1-24“ in ein Datum, weist dich die Vorschau darauf hin.",
          "Zum Anfangen gibt es leere Vorlagen und zu jeder Spalte eine kurze Erklärung.",
        ],
        images: [
          {
            file: "0.335.0-import-vorschau.webp",
            alt: "Vorschau beim Einlesen: eine neue DNS-Zone, eine geänderte Notiz an einem Gerät und ein Kabel mit Fehler samt Grund",
            caption: "Die Vorschau zeigt je Zeile, was passiert.",
          },
        ],
      },
    ],
  },
  {
    version: "0.334.0",
    date: "2026-12-26",
    summary: "Sieh an jedem Anschluss, ob er PoE liefert oder braucht.",
    sections: [
      {
        area: "IT-Bestand › Rack-Geräte",
        entries: [
          "Anschlüsse können PoE liefern oder brauchen, also Strom über das Netzwerkkabel. Ein Blitz zeigt es dir am Gerät. Auf Wunsch gibst du auch an, wie viel: PoE, PoE+ oder PoE++.",
          "Du legst es im Modell, am Gerät für viele Anschlüsse auf einmal oder an einem einzelnen fest. An vorhandenen Geräten stellst du es einmal unter „Anschlüsse ändern“ ein.",
          "Passt PoE auf einem Weg nicht zusammen, sagt dir die Werkbank das schon beim Verbinden, auch durch Patchfelder hindurch. Verbinden kannst du trotzdem.",
          "In der Liste findest du alle Geräte, die PoE liefern oder brauchen.",
        ],
        images: [
          {
            file: "0.334.0-poe-vorher.webp",
            alt: "Anschlüsse eines Switches ohne Angabe zu PoE",
            label: "Vorher",
          },
          {
            file: "0.334.0-poe-nachher.webp",
            alt: "Derselbe Switch: Die Anschlüsse 1 bis 16 tragen einen Blitz, darüber steht „liefert PoE+ (at) an 1-16“",
            label: "Nachher",
          },
        ],
      },
    ],
  },
  {
    version: "0.333.0",
    date: "2026-12-26",
    summary: "Zieh Geräte im Rack einfach an ihren neuen Platz.",
    sections: [
      {
        area: "IT-Bestand",
        entries: [
          "In der Rackansicht ziehst du ein Gerät an einen anderen Platz, auch in ein anderes Rack im selben Raum. Freie Plätze leuchten dabei auf.",
          "Verzogen? In der Meldung steht „Rückgängig“. Die Kabel bleiben beim Ziehen stecken.",
          "Mit dem Finger ziehst du am Griff links am Gerät. „Umsetzen“ am Gerät gibt es weiterhin, auch für andere Räume.",
          "Geräte dürfen jetzt auf halben Höheneinheiten sitzen, zum Beispiel ab 12,5, und 0,5 oder 1,5 HE hoch sein.",
        ],
        images: [
          {
            file: "0.333.0-ziehen-vorher.webp",
            label: "Vorher",
            alt: "Zwei Racks nebeneinander mit Geräten und freien Plätzen",
          },
          {
            file: "0.333.0-ziehen-nachher.webp",
            label: "Nachher",
            alt: "Ein Server wird vom linken in das rechte Rack gezogen: freie Plätze sind grün umrandet, am Ziel steht „HE 17“",
          },
        ],
      },
    ],
  },
  {
    version: "0.332.0",
    date: "2026-12-26",
    summary: "Klick einen Anschluss an und du siehst, wohin er führt.",
    sections: [
      {
        area: "IT-Bestand",
        entries: [
          "Klickst du an einem Rack-Gerät einen Anschluss an, siehst du den ganzen Weg: jedes Gerät, jedes Kabel und jeden Raum dazwischen.",
          "Verbinden geht am Anschluss: „Verbinden“, Gerät wählen, fertig. Zur Wahl steht nur, was passt und frei ist.",
          "Neu: „Strecken“. Fest verlegte Leitungen zwischen zwei Patchfeldern trägst du einmal ein, danach führt der Weg auch in andere Räume.",
          "Endet ein Weg an einem Patchfeld, an dem noch nichts steckt, verbindest du dort gleich weiter.",
          "Baust du ein Gerät aus oder in einen anderen Raum um, trennt die Werkbank seine Kabel. Das steht im Verlauf beider Geräte.",
          "Der Raum im IT-Bestand ändert sich beim Einbauen nur noch, wenn du den Bestand bearbeiten darfst. Sonst zeigt ein Hinweis: „Raum weicht vom Rack ab“.",
        ],
        images: [
          {
            file: "0.332.0-anschluesse-vorher.webp",
            label: "Vorher",
            alt: "Anschlüsse eines Switches, drei davon nur mit einer Beschriftung",
          },
          {
            file: "0.332.0-anschluesse-nachher.webp",
            label: "Nachher",
            alt: "Derselbe Switch mit gewähltem Anschluss, darunter der Weg: vom Switch über ein Patchfeld, eine Strecke in den Etagenverteiler und dort zum nächsten Switch",
          },
          {
            file: "0.332.0-strecke.webp",
            label: "Eine Strecke",
            alt: "Strecke zwischen zwei Patchfeldern mit einer Tabelle, die je Nummer zeigt, was auf beiden Seiten steckt",
          },
        ],
      },
    ],
  },
  {
    version: "0.331.0",
    date: "2026-12-26",
    summary: "Racks und die Geräte darin stehen jetzt in der Werkbank.",
    sections: [
      {
        area: "IT-Bestand",
        entries: [
          "Neu: „Racks“. Du siehst Serverräume und Etagenverteiler mit ihren Racks, von vorn und von hinten. Ein Tipp auf einen freien Platz trägt dort ein Gerät ein.",
          "Unter „Rack-Geräte“ stehen Server, Switches, Speicher, Patchfelder und Steckdosenleisten mit ihren Anschlüssen, Firmware und Wartung. Anschlüsse lassen sich beschriften.",
          "„Modelle“ sind Vorlagen mit Größe und Anschlüssen. Einige sind schon da, eigene legst du beim Eintragen mit an.",
          "Steht ein Gerät schon im IT-Bestand, verknüpfst du es. Beim Einbauen gilt der Raum auch dort.",
          "In Standorte kennzeichnest du Räume als Serverraum oder Etagenverteiler. Nur dort stehen Racks.",
          "Dafür gibt es das neue Recht „Racks & Kabel“. Lesen darf damit jeder alles, pflegen nur in den eigenen Bereichen.",
          "Nach dem Löschen eines Netzes erscheint jetzt eine Rückmeldung.",
        ],
        images: [
          {
            file: "0.331.0-racks.webp",
            label: "Ein Raum",
            alt: "Serverraum mit zwei Racks von vorn, darin Geräte und freie Plätze nach Höheneinheiten, ein Switch ist hervorgehoben",
          },
          {
            file: "0.331.0-geraet.webp",
            label: "Ein Gerät",
            alt: "Ansicht eines Switches mit nummerierten Anschlüssen, Beschriftungen und Geräteinfos",
          },
        ],
      },
    ],
  },
  {
    version: "0.330.0",
    date: "2026-12-25",
    summary: "Interne Netze und ihre IP-Adressen stehen jetzt in der Werkbank.",
    sections: [
      {
        area: "IT-Bestand",
        entries: [
          "Neu unter Netz: „IP-Adressen“. Du siehst alle internen Netze mit VLAN, Standort, zuständiger Stelle und vergebenen Adressen, dazu die öffentlichen Blöcke.",
          "Die Suche findet einzelne Adressen in allen Netzen, auch nach ihrem Namen im DNS.",
          "„Adresse vergeben“ schlägt die nächste freie Adresse vor. Wer DNS pflegt, legt den Eintrag in einer internen Zone gleich mit an.",
          "Netze und Adressen fügst du auch als Liste aus Excel ein. Netze der FortiGate übernimmst du mit „Aus der Firewall“.",
          "Steht eine Adresse im DNS oder im Monitoring, ist aber nicht eingetragen, weist die Werkbank darauf hin.",
          "Mit „Bereiche“ pflegt jede Abteilung ihre eigenen Netze, lesen dürfen alle mit dem Recht „Netz“. Bereiche legt an, wer die neue Stufe „Verwalten“ hat.",
          "„Öffentliche IPs“ lässt sich jetzt anheften und erscheint unter „Zuletzt besucht“.",
        ],
        images: [
          {
            file: "0.330.0-ip-adressen.webp",
            label: "Alle Netze",
            alt: "Liste der internen Netze mit VLAN, zuständiger Stelle, Zahl der vergebenen Adressen und Hinweisen",
          },
          {
            file: "0.330.0-ein-netz.webp",
            label: "Ein Netz",
            alt: "Ansicht eines Netzes mit Angaben, einem Hinweis und allen Adressen als kleine Kacheln",
          },
        ],
      },
    ],
  },
  {
    version: "0.329.0",
    date: "2026-12-24",
    summary: "Auch Software, Projekte, Zeitplan und Rollen legst du jetzt in einem Fenster an.",
    sections: [
      {
        area: "IT-Projekte",
        entries: [
          "Ein neues Projekt und Einträge im Zeitplan legst du in einem Fenster an. Einträge im Zeitplan bearbeitest du auch dort.",
          "Mehrere Vorgänge hintereinander: „Eintragen und nächsten erfassen“ lässt das Fenster offen.",
        ],
        images: [
          {
            file: "0.329.0-vorgang-vorher.webp",
            label: "Vorher",
            alt: "Blatt von rechts mit der Maske für einen Vorgang im Zeitplan",
          },
          {
            file: "0.329.0-vorgang-nachher.webp",
            label: "Nachher",
            alt: "Fenster „Vorgang hinzufügen“ über dem Zeitplan",
          },
        ],
      },
      {
        area: "IT-Bestand",
        entries: [
          "Software legst du in einem Fenster an. Rollen für Zuständigkeiten legst du in einem Fenster an, bearbeitest sie dort und legst sie dort zusammen; es zeigt, auf wie viele Einträge eine Änderung wirkt.",
        ],
      },
    ],
  },
  {
    version: "0.328.0",
    date: "2026-12-24",
    summary: "Zonen, DNS-Einträge und öffentliche Adressen bearbeitest du jetzt in einem Fenster.",
    sections: [
      {
        area: "Netz",
        entries: [
          "Zonen, DNS-Einträge, IP-Blöcke und öffentliche Adressen legst du in einem Fenster an und bearbeitest sie auch dort. Das Blatt von rechts zeigt die Angaben zum Lesen, mit „Bearbeiten“ öffnest du das Fenster.",
          "Mehrere DNS-Einträge oder Adressen hintereinander: „Anlegen und nächsten eintragen“ bzw. „Eintragen und nächste erfassen“ lässt das Fenster offen.",
        ],
        images: [
          {
            file: "0.328.0-eintrag-vorher.webp",
            label: "Vorher",
            alt: "Blatt von rechts mit den Feldern eines DNS-Eintrags",
          },
          {
            file: "0.328.0-eintrag-nachher.webp",
            label: "Nachher",
            alt: "Fenster zum Bearbeiten eines DNS-Eintrags vor dem Blatt mit den Angaben",
          },
        ],
      },
    ],
  },
  {
    version: "0.327.0",
    date: "2026-12-24",
    summary: "Geräte, Stellen und Arbeitsplätze legst du jetzt in einem Fenster an.",
    sections: [
      {
        area: "IT-Bestand",
        entries: [
          "Geräte, Stellen und Arbeitsplätze legst du in einem Fenster über der Liste an und bearbeitest sie auch dort. Die Knöpfe bleiben immer sichtbar, und vor dem Verwerfen von Eingaben fragt die Werkbank nach.",
          "Mehrere Geräte oder Arbeitsplätze hintereinander: „Anlegen und nächstes erfassen“ bzw. „Anlegen und nächsten eintragen“ lässt das Fenster offen.",
        ],
        images: [
          {
            file: "0.327.0-geraet-vorher.webp",
            label: "Vorher",
            alt: "Hardware mit der Maske „Gerät erfassen“ über der Liste",
          },
          {
            file: "0.327.0-geraet-nachher.webp",
            label: "Nachher",
            alt: "Fenster „Gerät erfassen“ mit den Knöpfen „Gerät anlegen“ und „Anlegen und nächstes erfassen“",
          },
        ],
      },
    ],
  },
  {
    version: "0.326.0",
    date: "2026-12-24",
    summary: "Partner und Konten legst du jetzt in einem Fenster an und bearbeitest sie dort.",
    sections: [
      {
        area: "IT-Budget › Partner und Konten",
        entries: [
          "„Partner anlegen“, „Konto anlegen“ und „Bearbeiten“ öffnen ein Fenster. Die Liste rutscht nicht mehr nach unten, und fehlt etwas, steht es direkt am Feld.",
          "Mit „Anlegen und nächstes eintragen“ trägst du mehrere Konten nacheinander ein.",
        ],
        images: [
          {
            file: "0.326.0-konto-vorher.webp",
            label: "Vorher",
            alt: "Konten mit der Maske „Konto anlegen“ über der Liste",
          },
          {
            file: "0.326.0-konto-nachher.webp",
            label: "Nachher",
            alt: "Schmales Fenster „Konto anlegen“ über der Liste mit den Knöpfen „Konto anlegen“ und „Anlegen und nächstes eintragen“",
          },
        ],
      },
    ],
  },
  {
    version: "0.325.0",
    date: "2026-12-24",
    summary: "Verträge legst du jetzt in einem Fenster an und bearbeitest sie dort.",
    sections: [
      {
        area: "IT-Budget › Verträge",
        entries: [
          "„Vertrag anlegen“ und „Bearbeiten“ öffnen ein Fenster über der Liste. Du siehst mehr Felder auf einmal, und die Knöpfe bleiben immer sichtbar.",
          "Schließt du das Fenster mit ungespeicherten Eingaben, fragt die Werkbank vorher nach.",
        ],
        images: [
          {
            file: "0.325.0-vertrag-vorher.webp",
            label: "Vorher",
            alt: "Verträge mit der schmalen Maske „Vertrag anlegen“ rechts neben der Liste",
          },
          {
            file: "0.325.0-vertrag-nachher.webp",
            label: "Nachher",
            alt: "Fenster „Vertrag anlegen“ über der Liste mit zwei Spalten: Vertrag und Kosten links, Laufzeit und Budgetposten rechts",
          },
        ],
      },
    ],
  },
  {
    version: "0.324.0",
    date: "2026-12-24",
    summary: "Mehrere auf einmal bearbeiten: jetzt überall in einem Fenster mit Vorschau.",
    sections: [
      {
        area: "Mehrere auf einmal bearbeiten",
        entries: [
          "„Bearbeiten“ in der Leiste unten öffnet jetzt überall ein Fenster statt weiterer Felder unter der Liste: bei M365-Einstellungen, Zuständigkeiten, öffentlichen IP-Adressen, DNS-Einträgen, Partnern, Verträgen, Budgetposten, Stellen, Arbeitsplätzen, Geräten und Tickets. Auch „Ausmustern“ und bei Software „Verschieben“ und „Bewusst so lassen“ laufen so.",
          "Felder, Vorschau und Knopf stehen zusammen. Was sich ändert und was nicht geht, siehst du sofort; ein zweites Fenster zum Bestätigen gibt es nicht mehr.",
          "Einen Wert leeren wählst du ausdrücklich, zum Beispiel „keine Abteilung“. Vorher ist nichts ausgewählt.",
        ],
        images: [
          {
            file: "0.324.0-ausmustern-vorher.webp",
            label: "Vorher",
            alt: "Liste der Geräte mit Leiste unten, darunter die Felder zum Ausmustern und der Knopf „Vorschau und bestätigen“",
          },
          {
            file: "0.324.0-ausmustern-nachher.webp",
            label: "Nachher",
            alt: "Fenster „2 Geräte ausmustern“ mit Grund, Verbleib, Vorschau und dem Knopf „2 Geräte ausmustern“",
          },
        ],
      },
    ],
  },
  {
    version: "0.323.0",
    date: "2026-12-24",
    summary: "Weniger Schritte in den Fenstern: weniger Rückfragen, Vorschau gleich dabei.",
    sections: [
      {
        area: "Mehrere auf einmal bearbeiten",
        entries: [
          "Konten einordnen, Stellen bearbeiten, Personen austragen und bei „Zusammenführung prüfen“ Abteilungen zuordnen oder mehreres so lassen: Felder, Vorschau und Knopf stehen jetzt in einem Fenster. Die Vorschau rechnet mit, während du auswählst. Ein zweites Fenster zum Bestätigen gibt es nicht mehr.",
        ],
        images: [
          {
            file: "0.323.0-mehrere-vorher.webp",
            label: "Vorher",
            alt: "Fenster „2 Stellen bearbeiten“ nur mit Feld und Wert und dem Knopf „Vorschau und bestätigen“",
          },
          {
            file: "0.323.0-mehrere-nachher.webp",
            label: "Nachher",
            alt: "Dasselbe Fenster mit der Vorschau unter den Feldern und dem Knopf „2 Stellen ändern“",
          },
        ],
      },
      {
        area: "IT-Bestand › Vorgänge",
        entries: [
          "Jede Möglichkeit steht auf einer Karte, die sagt, was sie bewirkt. Nachgefragt wird nur noch, was sich nicht einfach zurücknehmen lässt.",
          "Fehlt ein Gerät in NinjaOne, musterst du es direkt im Vorgang aus. Der Umweg über die Seite des Geräts entfällt.",
          "Ist eine Person nicht mehr aktiv, bringt dich ein Knopf zu den Austritten.",
          "„Ich übernehme“ steht nicht mehr im Fenster. Übernehmen kannst du Vorgänge weiter in der Liste über die Auswahl.",
        ],
        images: [
          {
            file: "0.323.0-vorgang-vorher.webp",
            label: "Vorher",
            alt: "Vorgang zu einem erfundenen neuen Gerät: Knöpfe mit kleinen „i“ und dem Knopf „Übernehmen und abschließen“",
          },
          {
            file: "0.323.0-vorgang-nachher.webp",
            label: "Nachher",
            alt: "Derselbe Vorgang: jede Möglichkeit als Karte mit Erklärung, unten der Knopf „Ins Lager legen“",
          },
        ],
      },
      {
        area: "Lizenzverwaltung › Zu klären",
        entries: [
          "Doppelte Stellen: Du wählst direkt, welche Stelle bleibt, zum Beispiel „ST-011 behalten“.",
          "Abgleich mit Entra: Stimmt der Plan, klappst du links die Anleitung für Entra auf. Zu wählen ist dann nichts.",
        ],
      },
      {
        area: "Eingabemasken",
        entries: [
          "Vor den Abschnitten stehen keine Nummern mehr, wo die Reihenfolge egal ist, zum Beispiel bei Budgetposten, Rechnungen, Verträgen und Tickets.",
          "Am Vertrag erscheinen Verlängerung und Kündigungsfrist erst, wenn ein Ende der Laufzeit eingetragen ist.",
          "Ein neues Gerät mit Inventurnummer legst du ohne zusätzliche Rückfrage an.",
        ],
      },
    ],
  },
  {
    version: "0.322.3",
    date: "2026-12-24",
    summary: "Wieder aufgetauchte Geräte landen in einer neuen Rückgabe.",
    sections: [
      {
        area: "IT-Bestand › Rückgabe",
        entries: [
          "Fehlte ein Gerät bei der Rückgabe und meldet es sich später wieder in NinjaOne, legt die Werkbank eine neue Rückgabe an. Das gilt, solange das Konto der Person inaktiv ist und niemand anders das Gerät hat.",
          "Schließt du ein Gerät als „fehlt“ ab, steht es danach in keinem Raum mehr. Der letzte Raum bleibt im Verlauf.",
        ],
      },
      {
        area: "Überall",
        entries: [
          "Unsichtbare Zeichen, die die Schreibrichtung umdrehen, entfernt die Werkbank beim Speichern. Sie hängen manchmal an kopierten Texten und können die Anzeige verfälschen.",
        ],
      },
    ],
  },
  {
    version: "0.322.2",
    date: "2026-12-24",
    summary: "Gäste bleiben auch in den Nutzerlisten der Software.",
    sections: [
      {
        area: "IT-Bestand › Software",
        entries: [
          "Wird ein Konto in Entra zum Gast, bleibt die Person in der Nutzerliste und steht unter „Zu klären“. Bisher galt sie als gelöscht und fiel nach 30 Tagen heraus.",
        ],
      },
      {
        area: "Lizenzverwaltung › Kontingente",
        entries: [
          "Ordnen zwei Personen im selben Moment dieselbe Person zu, erscheint kein Fehler der Werkbank mehr, sondern der Hinweis, dass sie schon im Kontingent ist.",
          "Auch das Löschen eines Pakets neben anderen Änderungen und zwei Abgleiche zur selben Zeit enden nicht mehr mit einem Fehler.",
        ],
      },
    ],
  },
  {
    version: "0.322.1",
    date: "2026-12-24",
    summary: "Nach dem Schließen eines Fensters bleibt die Seite stehen.",
    sections: [
      {
        area: "Überall",
        entries: [
          "Hast du in eine Zeile geklickt und das Fenster oder Blatt wieder geschlossen, sprang die Seite manchmal nach unten, zum Beispiel unter „Zu klären“. Jetzt bleibt sie genau dort, wo du warst.",
        ],
      },
    ],
  },
  {
    version: "0.322.0",
    date: "2026-12-24",
    summary:
      "„Zu klären“ öffnet im Fenster, und Gruppen aus Entra übernimmst du für mehrere auf einmal.",
    sections: [
      {
        area: "Lizenzverwaltung › Zu klären",
        entries: [
          "Abweichungen, Konten ohne Stelle und Vorgänge öffnen jetzt in einem Fenster in der Mitte statt im Blatt am rechten Rand. Links steht, was nicht passt, rechts wählst du, was gelten soll. Die Knöpfe bleiben immer unten sichtbar.",
          "Bevor du speicherst, steht dabei, was danach gilt. Hast du etwas eingetragen, fragt das Fenster nach, bevor es schließt oder weiterblättert.",
        ],
        images: [
          {
            file: "0.322.0-zu-klaeren-vorher.webp",
            label: "Vorher",
            alt: "Abweichung einer erfundenen Person als schmales Blatt am rechten Rand mit dem Knopf „Lesemodus“",
          },
          {
            file: "0.322.0-zu-klaeren-nachher.webp",
            label: "Nachher",
            alt: "Dieselbe Abweichung im Fenster: links Plan und Entra nebeneinander, rechts „Was soll gelten?“ mit den Möglichkeiten",
          },
        ],
      },
      {
        area: "Lizenzverwaltung › Abgleich mit Entra",
        entries: [
          "Übernimm die Gruppen aus Entra für mehrere Personen auf einmal in den Plan: Abweichungen anhaken, „Gruppen aus Entra übernehmen“ wählen und in der Vorschau je Stelle prüfen. Dort siehst du auch, ob die gekauften Lizenzen reichen und was sich nicht übernehmen lässt.",
          "Mit „Excel-Export“ lädst du alle oder nur die gewählten Abweichungen.",
          "Hat jemand mehrere Stellen oder ein Kontingent, plant die Übernahme dasselbe Paket nicht mehr doppelt.",
        ],
        images: [
          {
            file: "0.322.0-mehrere-uebernehmen.webp",
            alt: "Fenster „Gruppen aus Entra übernehmen“ mit Plan heute und danach für drei erfundene Personen",
          },
        ],
      },
      {
        area: "Lizenzverwaltung › Konten ohne Stelle",
        entries: [
          "Ordnest du mehrere Konten ein, gibst du jetzt auch die zuständige Person und das Datum für die erneute Prüfung für alle zusammen an.",
        ],
      },
      {
        area: "IT-Bestand › Vorgänge",
        entries: ["Auch hier entscheidest du jetzt im Fenster statt im Blatt am rechten Rand."],
      },
    ],
  },
  {
    version: "0.321.0",
    date: "2026-12-24",
    summary: "Gäste bleiben im Kontingent, und Eingaben gehen nicht mehr still verloren.",
    sections: [
      {
        area: "Lizenzverwaltung › Kontingente",
        entries: [
          "Wird ein Konto in Entra zum Gast, bleibt die Person im Kontingent und steht dort als „jetzt Gast“. Unter „Zu klären“ entscheidest du, ob sie den Platz behält. Bisher galt sie als gelöscht und fiel nach 30 Tagen heraus.",
        ],
      },
      {
        area: "Lizenzverwaltung › Konten ohne Stelle",
        entries: [
          "Hast du etwas eingetragen, fragt das Blatt nach, bevor du es schließt oder weiterblätterst.",
          "Ordnen zwei Personen gleichzeitig ein, bleibt die erste Einordnung stehen. Die zweite Person sieht den neuen Stand und kann neu entscheiden.",
        ],
      },
    ],
  },
  {
    version: "0.320.0",
    date: "2026-12-24",
    summary: "In der Lizenzverwaltung sind Ansehen und Bearbeiten jetzt getrennt.",
    sections: [
      {
        area: "Lizenzverwaltung › Stellen und Pakete",
        entries: [
          "Ein Klick öffnet Stelle oder Paket rechts zum Ansehen, mit „Vorige“ und „Nächste“. Bearbeitet wird in einem Fenster; mit Eingaben fragt es vor dem Schließen nach.",
          "Jede Maske sagt, worauf das Speichern wirkt. Bei Abweichungen führt „Klären“ von der Stelle direkt zum Eintrag im Abgleich.",
          "Ein Paket zeigt, woraus sich „Geplant“ zusammensetzt. Vor dem Löschen steht dort, was Stellen, Kontingente und Konten verlieren.",
        ],
        images: [
          {
            file: "0.320.0-stelle-vorher.webp",
            label: "Vorher",
            alt: "Geöffnete Stelle: Rechts stehen gleich alle Felder zum Ändern untereinander",
          },
          {
            file: "0.320.0-stelle-nachher.webp",
            label: "Nachher",
            alt: "Geöffnete Stelle: Rechts stehen Person, geplante Lizenzen, Einordnung, IT-Bestand und Verlauf zum Lesen, unten „Stelle bearbeiten“ und „Stelle löschen“",
          },
          {
            file: "0.320.0-stelle-bearbeiten.webp",
            label: "Bearbeiten",
            alt: "Fenster zum Bearbeiten einer Stelle mit den Teilen Stelle, Person und Lizenzen nebeneinander und der Zeile „Wirkt auf“",
          },
        ],
      },
      {
        area: "Lizenzverwaltung › Konten ohne Stelle und Kontoarten",
        entries: [
          "Bei offenen Konten steht die Entscheidung jetzt ganz oben, bei eingeordneten das Ergebnis mit „Einordnung ändern“.",
          "Kontoarten legst du in einem Fenster an.",
        ],
      },
    ],
  },
  {
    version: "0.319.0",
    date: "2026-12-23",
    summary: "Die Lizenzverwaltung hat ein kurzes Menü und einen Ort für alles, was offen ist.",
    sections: [
      {
        area: "Lizenzverwaltung › Zu klären (neu)",
        entries: [
          "Abgleich mit Entra, Konten ohne Stelle, Vorgänge und Zusammenführung stehen jetzt als Reiter unter „Zu klären“. Die Zahl im Menü zählt alles zusammen.",
          "Pakete, Personalliste und Kontoarten findest du eingeklappt unter „Lizenzen einrichten“, die gekauften Lizenzen über die Übersicht.",
          "Eine freie Stelle mit Paket ist keine Abweichung mehr, das Paket bleibt vorgehalten. Konten ohne Stelle stehen nur noch unter „Konten ohne Stelle“.",
          "Bei Konten ohne Stelle wählst du jetzt, welches Paket gewollt ist. Es zählt als geplant; passt es nicht zu Entra, steht dort „Lizenz prüfen“.",
        ],
        images: [
          {
            file: "0.319.0-zu-klaeren-vorher.webp",
            label: "Vorher",
            alt: "Seitenmenü der Lizenzverwaltung mit elf Einträgen neben der Seite „Abgleich mit Entra“",
          },
          {
            file: "0.319.0-zu-klaeren-nachher.webp",
            label: "Nachher",
            alt: "Seitenmenü mit vier Einträgen neben der Seite „Zu klären“ mit den Reitern „Abgleich mit Entra“ und „Konten ohne Stelle“",
          },
        ],
      },
      {
        area: "Lizenzverwaltung › Kontingente",
        entries: [
          "Die Kontingente stehen als Liste mit Suche und Filtern. Ein Klick öffnet das Kontingent mit seinen Personen rechts als Blatt.",
          "Ordnest du jemanden zu, der schon eine Stelle oder ein Kontingent hat, warnt die Werkbank vorher. Im Abgleich nimmst du eine Person direkt aus dem Kontingent.",
        ],
        images: [
          {
            file: "0.319.0-kontingente-vorher.webp",
            label: "Vorher",
            alt: "Seite „Kontingente“ mit langen Karten untereinander, jede mit Personen, Zuordnen und Knöpfen",
          },
          {
            file: "0.319.0-kontingente-nachher.webp",
            label: "Nachher",
            alt: "Kontingente als Liste nach Abteilung, rechts das Blatt eines Kontingents mit seinen Personen",
          },
        ],
      },
      {
        area: "Lizenzverwaltung › Übersicht",
        entries: [
          "Klapp eine Lizenz auf, um ihre Pakete zu sehen. Ein Klick auf den Namen zeigt, woraus „Geplant“ besteht, und den Verlauf je Monat.",
          "Gekaufte Lizenzen, für die es noch kein Paket gibt, stehen mit in der Liste.",
        ],
      },
    ],
  },
  {
    version: "0.318.0",
    date: "2026-12-23",
    summary: "Geht eine Person, steht alles Offene zu ihr in einem Austritt.",
    sections: [
      {
        area: "IT-Bestand › Austritte (neu)",
        entries: [
          "Ist ein Konto in Entra deaktiviert oder gelöscht, entsteht ein Austritt mit Stelle, Geräten, Lizenz, Kontingent und Software. Jeder Bereich erledigt seinen Teil, danach schließt er sich von selbst.",
          "Du machst dort die Stelle frei, vermerkst Geräte als zurück oder fehlend und nimmst die Person aus Kontingenten und Nutzerlisten.",
          "Kein Austritt, zum Beispiel eine längere Abwesenheit? Trag den Grund ein und schließ ihn. Wird das Konto wieder aktiv, schließt er sich selbst.",
          "Die Vorgänge „Person nicht mehr aktiv“ gibt es nicht mehr. Offene gehen in den Austritten weiter.",
        ],
        images: [
          {
            file: "0.318.0-austritt-vorher.webp",
            label: "Vorher",
            alt: "Liste der Vorgänge mit je einem Vorgang „Person nicht mehr aktiv“ für jede Stelle derselben Person",
          },
          {
            file: "0.318.0-austritt-nachher.webp",
            label: "Nachher",
            alt: "Blatt „Austritt“ einer Person mit den Teilen Stelle, Geräte, Lizenz, Kontingent und Software",
          },
        ],
      },
      {
        area: "Lizenzverwaltung",
        entries: [
          "Solange ein Austritt offen ist, gibt es zu der Person keine einzelnen Meldungen im Abgleich und bei „Konten ohne Stelle“.",
        ],
      },
    ],
  },
  {
    version: "0.317.0",
    date: "2026-12-23",
    summary: "Wechselt die Person einer Stelle, entscheidest du je Gerät, was damit passiert.",
    sections: [
      {
        area: "Stellen (IT-Bestand und Lizenzverwaltung)",
        entries: [
          "Wechselst oder entfernst du die Person, siehst du in derselben Maske ihre Geräte. Je Gerät wählst du: zurückgeben, bleibt an der Stelle oder geht mit zu einer anderen Stelle der Person. Ohne Wahl lässt sich nicht speichern.",
          "„Zurückgeben“ legt sofort eine Rückgabe für die bisherige Person an, auch wenn ihr Konto noch aktiv ist.",
          "Das gilt überall gleich: in beiden Bereichen, beim Bearbeiten mehrerer Stellen, in den Vorgängen und beim Abgleich mit der Personalliste.",
        ],
        images: [
          {
            file: "0.317.0-personenwechsel-vorher.webp",
            label: "Vorher",
            alt: "Maske einer Stelle nach dem Entfernen der Person: Name ohne Konto, Notiz und Personalliste, kein Hinweis auf Geräte",
          },
          {
            file: "0.317.0-personenwechsel-nachher.webp",
            label: "Nachher",
            alt: "Dieselbe Maske mit dem Kasten „Geräte von Pia Beispiel“: je Gerät eine Auswahl, was damit passiert",
          },
        ],
      },
      {
        area: "Rückgabe",
        entries: [
          "Je Person gibt es nur eine offene Rückgabe. Geht die Person später ganz, kommen ihre übrigen Geräte dort dazu.",
          "Fehlt ein Gerät und ist die Stelle inzwischen frei oder neu besetzt, hängt es danach an keiner Stelle mehr. So steht es nicht bei der falschen Person.",
        ],
      },
    ],
  },
  {
    version: "0.316.0",
    date: "2026-12-23",
    summary: "Lizenzverwaltung und IT-Bestand behandeln Stellen jetzt gleich.",
    sections: [
      {
        area: "Stellen (IT-Bestand und Lizenzverwaltung)",
        entries: [
          "Ändert jemand in der Lizenzverwaltung die Person oder andere gemeinsame Angaben einer Stelle, siehst du das jetzt auch im Verlauf im IT-Bestand, mit alter und neuer Person.",
          "Löschen folgt überall derselben Regel: Eine Stelle lässt sich nur löschen, wenn nichts mehr an ihr hängt, also keine Hardware, kein Arbeitsplatz, keine Ausgabe, kein Lizenzpaket und keine Zuständigkeit. Die Meldung sagt dir, was noch fehlt.",
        ],
      },
      {
        area: "Lizenzverwaltung › Kontingente",
        entries: [
          "Namen ziehen automatisch aus Entra nach. Ist ein Konto dort gelöscht, steht das bei der Person, und der Eintrag fällt nach 30 Tagen von selbst weg.",
        ],
      },
      {
        area: "Pakete und Software",
        entries: [
          "Führst du dieselbe Lizenzgruppe in der Lizenzverwaltung und bei einer Software, warnt dich die Werkbank. Microsoft-Lizenzen gehören in die Lizenzverwaltung.",
        ],
      },
    ],
  },
  {
    version: "0.315.1",
    date: "2026-12-23",
    summary: "Fehlende Geräte führen nicht mehr zu immer neuen Rückgaben.",
    sections: [
      {
        area: "IT-Bestand",
        entries: [
          "Hast du bei einer Rückgabe ein Gerät mit „fehlt“ abgeschlossen, entsteht dafür keine neue Rückgabe mehr. Das Gerät bleibt an der Stelle, und in seinem Verlauf steht, dass es fehlt.",
          "Hat eine Stelle Ausgaben, lässt sie sich nicht löschen. Statt einer Fehlermeldung ohne Erklärung siehst du jetzt den Grund.",
        ],
      },
    ],
  },
  {
    version: "0.315.0",
    date: "2026-12-23",
    summary:
      "Budgetposten und Rechnungen öffnen als Blatt von rechts und zeigen das Wichtigste zuerst.",
    sections: [
      {
        area: "IT-Budget",
        entries: [
          "Ein Klick auf einen Budgetposten oder eine Rechnung öffnet ein Blatt von rechts. Die Liste behält ihre Breite, und die Knöpfe stehen immer sichtbar unten.",
          "Am Budgetposten steht groß, was noch frei ist. Rechnungen, die noch zu prüfen sind, sind jetzt schon abgezogen; vorher zählten nur gebuchte.",
          "An der Rechnung steht der Beleg neben den Angaben, und du siehst je Budgetposten, was noch frei ist oder wie weit er über dem Plan liegt.",
          "„Buchen und weiter“ bucht eine Rechnung und öffnet gleich die nächste, die zu prüfen ist.",
          "Mit „Vorige“ und „Nächste“ oder den Pfeiltasten blätterst du durch die Liste.",
          "Die Rückfrage beim Buchen sagt jetzt richtig, dass Budgetverwalter eine gebuchte Rechnung noch ändern können.",
        ],
        images: [
          {
            file: "0.315.0-rechnung-vorher.webp",
            alt: "Eine Rechnung in der schmalen Ansicht rechts neben der Liste der Rechnungen",
            label: "Vorher",
          },
          {
            file: "0.315.0-rechnung-nachher.webp",
            alt: "Eine Rechnung als breites Blatt von rechts: links der Beleg mit Vorschau, rechts Betrag und Budgetposten mit dem noch freien Betrag, unten „Buchen und weiter“, „Bearbeiten“ und „Löschen“",
            label: "Nachher",
          },
        ],
      },
    ],
  },
  {
    version: "0.314.0",
    date: "2026-12-23",
    summary:
      "Software: Lizenzen pro Gerät oder Server führst du jetzt als Zahl statt als Personenliste.",
    sections: [
      {
        area: "IT-Bestand",
        entries: [
          "Hängt eine Lizenz nicht an Personen, zum Beispiel „Pro Gerät“ oder „Gleichzeitige Nutzer“, trägst du unter „Nutzer & Lizenzen“ nur noch ein, wie viele in Benutzung sind. In der Notiz steht, woher die Zahl kommt.",
          "Die Werkbank rechnet daraus, was frei ist. Bei den Kosten je Abteilung stehen diese Lizenzen in einer eigenen Zeile.",
          "Stehen bei einer solchen Lizenz schon Personen oder eine Lizenzgruppe, bleibt es bei der Liste, bis du beides entfernst.",
        ],
        images: [
          {
            file: "0.314.0-lizenz-geraet-vorher.webp",
            label: "Vorher",
            alt: "Lizenz pro Gerät mit leerer Personenliste und dem Hinweis auf eine fehlende Lizenzgruppe.",
          },
          {
            file: "0.314.0-lizenz-geraet-nachher.webp",
            label: "Nachher",
            alt: "Dieselbe Lizenz: „In Benutzung 34 von 40“, sechs frei, darunter die Notiz, woher die Zahl kommt.",
          },
        ],
      },
    ],
  },
  {
    version: "0.313.0",
    date: "2026-12-23",
    summary: "Budgetposten und Rechnungen trägst du jetzt in einem eigenen Fenster ein.",
    sections: [
      {
        area: "IT-Budget",
        entries: [
          "„Posten hinzufügen“, „Rechnung erfassen“ und „Bearbeiten“ öffnen ein Fenster über der Liste. Darin ist mehr Platz, die Knöpfe bleiben immer sichtbar, und die Liste steht danach noch da, wo du warst.",
          "Den Beleg wählst du gleich beim Erfassen der Rechnung. Die PDF steht als Vorschau neben den Feldern, du kannst blättern und vergrößern.",
          "Mehrere Budgetposten nacheinander: „Anlegen und nächsten eintragen“ lässt das Fenster offen.",
          "„Rechnung erfassen“ am Budgetposten und „Sammelrechnung“ öffnen das Fenster direkt über der Liste der Budgetposten.",
          "Hast du schon etwas eingetragen, fragt die Werkbank nach, bevor das Fenster schließt.",
        ],
        images: [
          {
            file: "0.313.0-rechnung-vorher.webp",
            alt: "Rechnung erfassen in der schmalen Ansicht rechts neben der Liste der Rechnungen",
            label: "Vorher",
          },
          {
            file: "0.313.0-rechnung-nachher.webp",
            alt: "Rechnung erfassen in einem Fenster über der Liste: links der Beleg mit Vorschau, rechts Angaben vom Beleg und Verteilung auf Budgetposten, unten Knöpfe und Summe",
            label: "Nachher",
          },
        ],
      },
      {
        area: "IT-Monitoring",
        entries: [
          "Lässt sich das Zertifikat einer FortiGate nicht lesen, sagt dir das jetzt eine verständliche Meldung.",
        ],
      },
      {
        area: "Dokumentation",
        entries: [
          "Seiten mit sehr langen Codeblöcken bleiben flüssig: Ab 20.000 Zeichen steht der Code in einer Farbe.",
        ],
      },
    ],
  },
  {
    version: "0.312.0",
    date: "2026-12-23",
    summary: "Software: Ein Kontingent kann jetzt seiner Gruppe in Entra folgen.",
    sections: [
      {
        area: "IT-Bestand",
        entries: [
          "Unter „Nutzer & Lizenzen“ legst du je Kontingent fest, wer die Liste führt: du von Hand oder die Lizenzgruppe in Entra. Umstellen kannst du das unter „Einrichtung“, vorher siehst du, wer dazukommt und wer wegfällt.",
          "Folgt das Kontingent der Gruppe, gelten Zu- und Abgänge von selbst. Die Glocke meldet sie, und unter „Zu klären“ bestätigst du sie, auch mehrere auf einmal.",
          "Ist die Gruppe plötzlich leer oder nicht lesbar, bleibt die Liste stehen und du bekommst einen Hinweis.",
          "Unter „Verlauf“ siehst du die Zu- und Abgänge der letzten 12 Monate, auch bei Listen von Hand.",
        ],
        images: [
          {
            file: "0.312.0-folgt-der-gruppe.webp",
            alt: "Kontingent, das der Gruppe folgt: Oben steht der Stand mit zwei zu klärenden Personen, in der Liste eine Person „nicht mehr in der Gruppe“ und eine „neu in der Gruppe“.",
          },
        ],
      },
      {
        area: "Überall",
        entries: ["Ein Klick direkt nach dem Laden einer Liste geht nicht mehr verloren."],
      },
    ],
  },
  {
    version: "0.311.0",
    date: "2026-12-23",
    summary: "Räume zeichnest du jetzt bequem im Grundriss ein, auch schräge und auf dem Tablet.",
    sections: [
      {
        area: "IT-Bestand",
        entries: [
          "„Räume bearbeiten“ unter Standorte öffnet den Grundriss über den ganzen Bildschirm. Mit zwei Fingern, dem Trackpad oder den Knöpfen zoomst du heran.",
          "Für ein Rechteck tippst du zwei gegenüberliegende Ecken an. Schräge und verwinkelte Räume zeichnest du mit „Ecken“: der Reihe nach antippen, dann „Raum schließen“.",
          "Räume rasten bündig an ihren Nachbarn ein. Mit dem Häkchen „Einrasten“ schaltest du das aus.",
          "Mit Feinschritten oder Pfeiltasten rückst du Räume und einzelne Ecken genau zurecht. „Rückgängig“ nimmt den letzten Schritt zurück.",
          "Räume verschiebst du erst, wenn du sie ausgewählt hast. So verrutscht beim Tippen nichts mehr.",
          "Stehen die Raumnummern schon im Grundriss, blendest du die Schilder mit „Raumnummern zeigen“ aus.",
        ],
        images: [
          {
            file: "0.311.0-raeume-einzeichnen-vorher.webp",
            label: "Vorher",
            alt: "Räume bearbeiten in der Seite: Der Grundriss ist klein und unten abgeschnitten, darüber ein Hinweis zum Aufziehen von Rechtecken.",
          },
          {
            file: "0.311.0-raeume-einzeichnen-nachher.webp",
            label: "Nachher",
            alt: "Räume bearbeiten über den ganzen Bildschirm: Werkzeuge oben, ein neuer schräger Raum im Flur und daneben das Formular mit der vorgeschlagenen Nummer 1.11.",
          },
        ],
      },
    ],
  },
  {
    version: "0.310.1",
    date: "2026-12-23",
    summary: "Am Handy verdecken die Knöpfe in Formularen kein Feld mehr.",
    sections: [
      {
        area: "Überall",
        entries: [
          "In langen Formularen lag die Leiste mit „Anlegen“ und „Abbrechen“ am Handy über dem letzten Feld, zum Beispiel beim Anlegen eines Vertrags. Jetzt steht sie darunter, und du kannst alle Felder antippen.",
        ],
      },
    ],
  },
  {
    version: "0.310.0",
    date: "2026-12-23",
    summary: "Software: Unter „Nutzer & Lizenzen“ steht alles in einer Personenliste.",
    sections: [
      {
        area: "IT-Bestand",
        entries: [
          "Nutzerliste und Abgleich mit Entra sind jetzt eine Liste. Jede Person steht einmal da, und was zu klären ist, steht oben.",
          "Ein Klick öffnet die Person: aufnehmen, aus der Liste nehmen, in ein anderes Kontingent verschieben, bewusst so lassen, „Seit“ und Notiz ändern.",
          "Das geht auch für mehrere Personen auf einmal. Vorher siehst du, wie viele Lizenzen danach vergeben sind.",
          "„Person hinzufügen“ nimmt mehrere Personen auf einmal auf, und die Liste gibt es als Excel-Datei.",
          "Entra-Gruppen und Unternehmens-App stehen unten unter „Einrichtung“. Hakt dort etwas, klappt sie von selbst auf.",
          "Lässt sich eine Lizenzgruppe nicht lesen, steht das jetzt deutlich oben statt „Keine offenen Abweichungen“.",
          "Die Zahl der Abweichungen in der Liste der Software zählt jede Person nur noch einmal.",
        ],
        images: [
          {
            file: "0.310.0-nutzer-vorher.webp",
            alt: "Reiter „Nutzer & Lizenzen“ mit einzelnen Kästen für Lizenz, Entra-Gruppen, Unternehmens-App, Abgleich und Nutzerliste.",
            label: "Vorher",
          },
          {
            file: "0.310.0-nutzer-nachher.webp",
            alt: "Reiter „Nutzer & Lizenzen“ mit dem Stand des Kontingents und darunter einer Personenliste mit Status.",
            label: "Nachher",
          },
        ],
      },
      {
        area: "Überall",
        entries: [
          "Am Handy steht die Leiste für mehrere gewählte Einträge jetzt über dem Menü unten, „Auswahl aufheben“ ist nicht mehr verdeckt.",
        ],
      },
    ],
  },
  {
    version: "0.309.0",
    date: "2026-12-23",
    summary:
      "Der Grundriss unter Standorte ist übersichtlicher, und Arbeitsplätze öffnest du direkt.",
    sections: [
      {
        area: "IT-Bestand",
        entries: [
          "Im Grundriss steht am Raum nur noch die Nummer. Den ganzen Namen und die Arbeitsplätze siehst du, wenn du mit der Maus darauf zeigst oder den Raum wählst.",
          "Auf Tablet und Handy tippst du einen Arbeitsplatz an und öffnest ihn im Info-Fenster mit „Arbeitsplatz öffnen“. Am Computer genügt ein Klick.",
          "Freie Arbeitsplätze erkennst du am Ring, belegte am Punkt. Mit „Arbeitsplätze zeigen“ blendest du sie aus und wieder ein.",
          "Stehen Nummer und Nutzung zusammen im Namen, zum Beispiel „2.14 - Lager“, trennst du sie für die ganze Etage mit „Aufteilung ansehen“. Vorher siehst du, was sich ändert.",
          "Die Suche findet Räume auch über ihre Beschreibung.",
        ],
        images: [
          {
            file: "0.309.0-raumplan-vorher.webp",
            label: "Vorher",
            alt: "Grundriss mit zehn Räumen: Nummer und Nutzung stehen groß in jedem Raum und überdecken die Arbeitsplätze.",
          },
          {
            file: "0.309.0-raumplan-nachher.webp",
            label: "Nachher",
            alt: "Derselbe Grundriss: Je Raum steht nur die Nummer in einer Ecke, Arbeitsplätze sind Punkte oder Ringe, ein Info-Fenster zeigt den gewählten Arbeitsplatz.",
          },
        ],
      },
    ],
  },
  {
    version: "0.308.1",
    date: "2026-12-23",
    summary: "Abstände sind jetzt in der ganzen Werkbank einheitlich.",
    sections: [
      {
        area: "Überall",
        entries: [
          "Kopfzeile, Seitenmenü, Filter, Formulare, Dialoge, Rückmeldungen, Dateiauswahl und Mehrfachaktionen folgen jetzt denselben Abstandsstufen wie der Rest der Werkbank.",
          "Bei leisen Knöpfen und Zurück-Links steht das Symbol etwas näher am Text, so wie bei allen anderen Knöpfen.",
        ],
      },
    ],
  },
  {
    version: "0.308.0",
    date: "2026-12-23",
    summary:
      "In M365 › Einstellungen bearbeitest du mehrere Einstellungen wie in den anderen Listen.",
    sections: [
      {
        area: "M365-Konfiguration",
        entries: [
          "Hast du mehrere Einstellungen gewählt, öffnet „Bearbeiten“ in der Leiste unten jetzt Feld und neuen Wert: erst Kritikalität oder Verantwortlich wählen, dann den Wert und „Vorschau und bestätigen“. So geht es auch in den anderen Listen der Werkbank.",
          "Die Leiste ist dadurch viel kleiner und verdeckt am Handy nicht mehr die halbe Seite.",
        ],
        images: [
          {
            file: "0.308.0-m365-auswahl-vorher.webp",
            label: "Vorher",
            alt: "Handy: Leiste mit „2 Einstellungen ausgewählt“, darin Felder für Kritikalität und Verantwortlich mit eigenen Knöpfen, die Leiste füllt den halben Bildschirm",
          },
          {
            file: "0.308.0-m365-auswahl-nachher.webp",
            label: "Nachher",
            alt: "Handy: kleine Leiste mit „Bearbeiten“, „Aktuellen Wert als Soll“, „Auswahl exportieren“ und „Auswahl aufheben“, darunter Feld „Kritikalität“, neuer Wert „Hoch“ und „Vorschau und bestätigen“",
          },
        ],
      },
    ],
  },
  {
    version: "0.307.7",
    date: "2026-12-23",
    summary: "In vielen weiteren Bereichen sind Abstände einheitlicher.",
    sections: [
      {
        area: "Überall",
        entries: [
          "Abstände bei Anmeldung, Start, Konto, Einstellungen, Handbuch, IT-Tools, Geräten, Rechten, Lizenzen, Zuständigkeiten, Erfolgen und im ACL-Simulator folgen jetzt einheitlichen Stufen. Einiges steht dadurch etwas luftiger.",
        ],
      },
    ],
  },
  {
    version: "0.307.6",
    date: "2026-12-23",
    summary: "In Evergreen und in den Statistiken sind Abstände einheitlicher.",
    sections: [
      {
        area: "Evergreen",
        entries: [
          "Abstände bei Themen, Karten, Phasen und in der KI-Box folgen jetzt einheitlichen Stufen.",
        ],
      },
      {
        area: "Überall",
        entries: [
          "In Diagrammen und Statistiken (IT-Budget, IT-Bestand, Tickets, M365) folgen Legenden, Ablesewerte und Monatsbalken jetzt einheitlichen Abständen.",
        ],
      },
    ],
  },
  {
    version: "0.307.5",
    date: "2026-12-23",
    summary: "Im IT-Monitoring sind Abstände einheitlicher.",
    sections: [
      {
        area: "IT-Monitoring",
        entries: [
          "Abstände bei Zabbix, FortiGate, NetBird und im Zustand folgen jetzt einheitlichen Stufen. Die Felder in Kalendern und Rastern stehen etwas enger beieinander.",
        ],
      },
    ],
  },
  {
    version: "0.307.4",
    date: "2026-12-23",
    summary: "Im IT-Budget sind Abstände einheitlicher.",
    sections: [
      {
        area: "IT-Budget",
        entries: [
          "Abstände in Übersicht, Karten, Legenden, Beträgen, Vorschlägen und Aufgaben folgen jetzt einheitlichen Stufen. Einiges steht dadurch etwas luftiger.",
        ],
      },
    ],
  },
  {
    version: "0.307.3",
    date: "2026-12-23",
    summary: "In Doku und IT-Projekten sind Abstände einheitlicher.",
    sections: [
      {
        area: "Doku",
        entries: [
          "Abstände auf der Startseite, im Seitenbaum, in der Seitenleiste, bei Kommentaren, Versionen und in den Werkzeugen für Tabellen und Code folgen jetzt einheitlichen Stufen. Einiges steht dadurch etwas luftiger.",
        ],
      },
      {
        area: "IT-Projekte",
        entries: [
          "Abstände bei Aufgaben, Personen und in der Projektliste folgen jetzt einheitlichen Stufen.",
        ],
      },
    ],
  },
  {
    version: "0.307.2",
    date: "2026-12-23",
    summary: "Knöpfe nur mit Symbol sehen überall gleich aus und sind leichter zu treffen.",
    sections: [
      {
        area: "Überall",
        entries: [
          "Knöpfe nur mit einem Symbol, etwa zum Entfernen von Ansprechpartnern, Mitgliedern oder Software am Ticket, haben jetzt einen Rahmen und eine feste Größe, statt nur ein blaues Symbol zu sein.",
          "Im Standortbaum, im Seitenbaum und im Inhaltsverzeichnis der Doku sowie beim Hinweis auf eine neue Version sehen die Symbolknöpfe einheitlich aus.",
          "„Ändern“ in Auswahlfeldern und „Alle Räume“ bei den Standorten sind jetzt Knöpfe statt blauer Textlinks.",
        ],
        images: [
          {
            file: "0.307.2-knoepfe-symbole-vorher.webp",
            label: "Vorher",
            alt: "Ansprechpartner im Projekt mit einem blauen Papierkorb-Symbol ohne Rahmen zum Entfernen",
          },
          {
            file: "0.307.2-knoepfe-symbole-nachher.webp",
            label: "Nachher",
            alt: "Dieselben Ansprechpartner mit gerahmten Knöpfen mit Papierkorb-Symbol",
          },
        ],
      },
    ],
  },
  {
    version: "0.307.1",
    date: "2026-12-22",
    summary:
      "In den Tickets sind Abstände einheitlicher, und Aktionen sind Knöpfe statt Textlinks.",
    sections: [
      {
        area: "Tickets",
        entries: [
          "Im Ticket, in den Einstellungen und bei den Erfolgen sind Aktionen wie „Weiterleiten“, „Bearbeiten“, „Löschen“ und „Entfernen“ jetzt Knöpfe statt blauer Textlinks; Löschen ist rot.",
          "Abstände in der Ticket-Liste, im Ticket, in den Einstellungen und bei den Erfolgen folgen jetzt einheitlichen Stufen.",
        ],
        images: [
          {
            file: "0.307.1-abstaende-tickets-vorher.webp",
            label: "Vorher",
            alt: "Kategorien in den Ticket-Einstellungen mit „Löschen“ als blauer Textlink",
          },
          {
            file: "0.307.1-abstaende-tickets-nachher.webp",
            label: "Nachher",
            alt: "Dieselben Kategorien mit dem roten Knopf „Löschen“",
          },
        ],
      },
    ],
  },
  {
    version: "0.307.0",
    date: "2026-12-22",
    summary: "Öffentliche IPs zeigen, wer zuständig ist, und haben einen Verlauf.",
    sections: [
      {
        area: "IT-Bestand",
        entries: [
          "Bei einer öffentlichen Adresse wählst du jetzt eine Software. Unter „Zuständig“ steht dann, wer laut den Zuständigkeiten dieser Software zuständig ist, mit Link dorthin.",
          "Die Personen siehst du, wenn du den IT-Bestand oder die Software lesen darfst; sonst nur den Namen der Software.",
          "Neu im Blatt einer Adresse: der Verlauf. Er zeigt, wer sie wann eingetragen, geändert oder freigegeben hat, und was sich geändert hat. Er bleibt auch nach dem Freigeben erhalten.",
        ],
        images: [
          {
            file: "0.307.0-ip-zustaendig-verlauf.webp",
            alt: "Blatt einer Adresse: Zuständig mit Software „Webauftritt CMS“ und „verantwortlich: Tom Muster“, darunter der Verlauf mit „geändert“ (Zweck und Ziel intern) und „eingetragen“",
          },
        ],
      },
    ],
  },
  {
    version: "0.306.0",
    date: "2026-12-22",
    summary:
      "In der Dokumentation verweist du jetzt auf DNS-Zonen, DNS-Einträge und öffentliche IPs.",
    sections: [
      {
        area: "Dokumentation",
        entries: [
          "Über „Verweis“ fügst du eine DNS-Zone, einen DNS-Eintrag oder eine öffentliche IP-Adresse ein. Der Verweis zeigt den aktuellen Stand, zum Beispiel „abweichend“, und führt in den IT-Bestand.",
          "Neuer Live-Baustein „DNS-Zone“: Er zeigt die Einträge einer Zone mit Stand aus dem DNS-Abgleich, auf Wunsch nur einen Typ wie TXT oder Namen mit einem Stichwort.",
          "Wer für Netz kein Recht hat, sieht an diesen Stellen nur „Kein Zugriff“.",
        ],
        images: [
          {
            file: "0.306.0-doku-dns.webp",
            alt: "Doku-Seite mit einem Verweis auf den DNS-Eintrag mail-gw · A und darunter dem Live-Baustein „DNS-Zone“ mit Name, Wert, Stand und Typ",
          },
        ],
      },
      {
        area: "IT-Bestand",
        entries: [
          "Bei einer DNS-Zone, im Blatt eines DNS-Eintrags und im Blatt einer öffentlichen Adresse siehst du unter „In der Dokumentation“, welche Seiten darauf verweisen.",
        ],
      },
    ],
  },
  {
    version: "0.305.0",
    date: "2026-12-22",
    summary: "Öffentliche IPs zeigen jetzt auch, wo die Firewall eine Adresse nutzt.",
    sections: [
      {
        area: "IT-Bestand",
        entries: [
          "Bei jeder öffentlichen Adresse steht unter „Firewall“, ob eine FortiGate sie nutzt: als VIP mit dem Ziel im eigenen Netz, im IP-Pool für ausgehende Verbindungen oder als eigene Adresse. Die VIP führt dich zu den Objekten der FortiGate.",
          "Ist eine Adresse als frei eingetragen, wird aber auf der Firewall genutzt, ist ihre Kachel gelb und es steht ein Hinweis dabei.",
          "Die Einzelheiten siehst du, wenn du „FortiGate lesen“ hast; sonst nur, dass die Firewall die Adresse nutzt.",
        ],
        images: [
          {
            file: "0.305.0-ip-firewall.webp",
            alt: "Angaben zur Adresse 203.0.113.10: Name web.example.com, Reverse-Eintrag web.example.com und Firewall „VIP web-https auf Firewall A → 10.0.20.15:443“",
          },
        ],
      },
    ],
  },
  {
    version: "0.304.1",
    date: "2026-12-22",
    summary:
      "Im IT-Bestand sind Abstände einheitlicher, und Aktionen in den Stammdaten sind Knöpfe.",
    sections: [
      {
        area: "IT-Bestand",
        entries: [
          "In den Stammdaten und bei den Arbeitsplätzen sind „Umbenennen“, „Bearbeiten“, „Löschen“ und „Entfernen“ jetzt Knöpfe statt blauer Textlinks; Löschen ist rot.",
          "Abstände in Statistik, Raumliste, Ausgabe und Rückgabe, Vorgängen und Stammdaten folgen jetzt einheitlichen Stufen. Einiges steht dadurch etwas luftiger.",
        ],
        images: [
          {
            file: "0.304.1-stammdaten-vorher.webp",
            label: "Vorher",
            alt: "Hardware-Arten in den Stammdaten mit „Umbenennen“ und „Löschen“ als blaue Textlinks",
          },
          {
            file: "0.304.1-stammdaten-nachher.webp",
            label: "Nachher",
            alt: "Dieselbe Liste mit den Knöpfen „Umbenennen“ und „Löschen“, Löschen in Rot",
          },
        ],
      },
    ],
  },
  {
    version: "0.304.0",
    date: "2026-12-22",
    summary:
      "Neu unter Netz: öffentliche IP-Adressen mit Blöcken, Zweck je Adresse und Bezug zum DNS.",
    sections: [
      {
        area: "IT-Bestand",
        entries: [
          "Neu: Unter Netz › Öffentliche IPs trägst du die Adressblöcke deiner Provider ein, mit Bezeichnung, Provider und Vertrag.",
          "Kleine IPv4-Blöcke zeigen jede Adresse als Kachel: vergeben, frei, Netz oder Broadcast. Ein Klick öffnet die Adresse; bei einer freien trägst du Zweck, Dienst und Ziel ein.",
          "Zu jeder Adresse siehst du, welche Namen aus deinen DNS-Zonen hierher zeigen und was der Reverse-Eintrag sagt. Passt etwas nicht zusammen, steht ein Hinweis dabei, etwa bei einer freien Adresse, auf die ein Name zeigt.",
          "„Außerhalb eurer Blöcke“ listet Namen, die auf fremde Adressen zeigen, zum Beispiel beim Hoster. Du bestätigst sie einmal mit Grund.",
          "In der Liste der Adressen änderst du den Zweck mehrerer Adressen auf einmal, exportierst sie nach Excel oder gibst sie frei.",
        ],
        images: [
          {
            file: "0.304.0-oeffentliche-ips.webp",
            alt: "Seite „Öffentliche IPs“ mit dem Block 203.0.113.8/29 als Kacheln: Netz, Gateway Provider, Webauftritt, frei, VPN, Mail-Gateway, frei im DNS und Broadcast, darunter Hinweise",
          },
        ],
      },
    ],
  },
  {
    version: "0.303.0",
    date: "2026-12-22",
    summary: "Der DNS-Abgleich prüft jetzt auch interne Zonen auf deinen eigenen DNS-Servern.",
    sections: [
      {
        area: "IT-Bestand",
        entries: [
          "Interne Zonen kannst du jetzt prüfen lassen: Wähl bei der Zone „intern“ und als Prüfung „interne DNS-Server“. Ihre Namen gehen nie an einen öffentlichen Resolver.",
          "Im DNS-Abgleich steht bei internen Einträgen, was die DNS-Server antworten. Antworten deine zwei Server unterschiedlich, zählt der Eintrag als abweichend, und du siehst die Antwort des zweiten Servers.",
          "Bei internen Zonen heißt die Übernahme „Stand der DNS-Server übernehmen“.",
          "In der Gegenüberstellung beim Prüfen stehen beide Seiten jetzt oben bündig.",
        ],
        images: [
          {
            file: "0.303.0-zone-intern-vorher.webp",
            label: "Vorher",
            alt: "Formular „Zone anlegen“ mit Art „intern“ und dem Hinweis, dass interne Zonen nicht geprüft werden",
          },
          {
            file: "0.303.0-zone-intern-nachher.webp",
            label: "Nachher",
            alt: "Formular „Zone anlegen“ mit Art „intern“ und der Prüfung „interne DNS-Server“ oder „ohne Prüfung“",
          },
          {
            file: "0.303.0-dns-abgleich-intern.webp",
            alt: "Gegenüberstellung im DNS-Abgleich: Soll 10.0.2.30, DNS-Server (intern) 10.0.2.31, darunter „Zweiter Server: kein Eintrag“",
          },
        ],
      },
      {
        area: "Verwaltung",
        entries: [
          "Unter Verbindungen › DNS-Abgleich trägst du bis zu zwei interne DNS-Server als IP-Adresse ein, zum Beispiel deine Domänencontroller. „DNS-Server prüfen“ zeigt dir, ob sie antworten.",
        ],
        images: [
          {
            file: "0.303.0-dns-einstellungen-vorher.webp",
            label: "Vorher",
            alt: "Abschnitt DNS-Abgleich mit Resolver, TTL-Vergleich und Schalter",
          },
          {
            file: "0.303.0-dns-einstellungen-nachher.webp",
            label: "Nachher",
            alt: "Abschnitt DNS-Abgleich mit zusätzlich „Interner DNS-Server 1“ 10.0.0.10, „Interner DNS-Server 2“ 10.0.0.11 und dem Knopf „DNS-Server prüfen“",
          },
        ],
      },
    ],
  },
  {
    version: "0.302.1",
    date: "2026-12-22",
    summary: "Knöpfe und Felder stehen nicht mehr aneinander.",
    sections: [
      {
        area: "Werkbank",
        entries: [
          "Knöpfe in Tabellenzeilen haben wieder Abstand, zum Beispiel „Bearbeiten“ und „Entfernen“ bei Software, in der Lizenzverwaltung und in der Verwaltung der Dokumentation.",
          "Im Blatt rechts läuft die erste Zeile nicht mehr unter das „×“, etwa „Lesemodus“ beim Prüfen.",
          "Der Titel einer Doku-Seite hat Abstand zum Emoji davor.",
          "Am Handy haben die Tickets unter „Favoriten“ und „Geöffnet“ Abstand zur Überschrift, und in der Software-Liste stehen Filter und „Excel-Export“ nicht mehr aneinander.",
        ],
      },
    ],
  },
  {
    version: "0.302.0",
    date: "2026-12-22",
    summary: "Neu im IT-Bestand: Netz mit DNS-Zonen; der DNS-Abgleich braucht kein NetBox mehr.",
    sections: [
      {
        area: "IT-Bestand",
        entries: [
          "Neu: Unter Netz › DNS-Zonen pflegst du, wie deine Zonen aussehen sollen: je Zone die Einträge mit Name, Typ, Wert und TTL. Die Werkbank ändert nichts bei deinem DNS-Anbieter.",
          "„Zonendatei einlesen“ übernimmt die Datei deines Anbieters. Vorher siehst du, was dazukommt und was wegfällt. „Zonendatei herunterladen“ gibt dir die Zone im selben Format zurück.",
          "Mehrere Einträge wählst du über die Kästchen und änderst TTL, Prüfung oder „Aktiv“ auf einmal, exportierst sie nach Excel oder löschst sie.",
          "Für Netz gibt es eigene Rechte: „Lesen“ und „Pflegen“.",
        ],
        images: [
          {
            file: "0.302.0-dns-zonen.webp",
            alt: "Liste der DNS-Zonen mit Spalten Zone, Einträge und Abweichungen; bei example.com stehen 4 Abweichungen",
          },
          {
            file: "0.302.0-dns-zone.webp",
            alt: "Einträge der Zone example.com mit Name, Typ, Wert und Stand, zum Beispiel „stimmt“, „fehlt“ und „abweichend“",
          },
        ],
      },
      {
        area: "DNS-Abgleich",
        entries: [
          "Der DNS-Abgleich steht jetzt im IT-Bestand unter Netz und vergleicht die Zonen der Werkbank mit dem öffentlichen DNS. Die alte Adresse führt dich dorthin.",
          "Ist die Zone in der Werkbank veraltet, übernimmt „Öffentlichen Stand übernehmen“ die öffentlichen Werte. Mit „Zum Eintrag in der Zone“ springst du direkt zum Eintrag.",
          "Bewusst so gelassene Abweichungen bleiben erhalten.",
        ],
        images: [
          {
            file: "0.302.0-dns-abgleich-vorher.webp",
            label: "Vorher",
            alt: "Prüfblatt des DNS-Abgleichs mit NetBox: links „NetBox“ 192.0.2.20, rechts „Öffentlich“ 192.0.2.21",
          },
          {
            file: "0.302.0-dns-abgleich-nachher.webp",
            label: "Nachher",
            alt: "Dasselbe Prüfblatt unter IT-Bestand › Netz: links „Soll (Werkbank)“ 192.0.2.20, rechts „Öffentlich“ 192.0.2.21",
          },
        ],
      },
      {
        area: "Verwaltung",
        entries: [
          "Unter Verbindungen hat der DNS-Abgleich einen eigenen Abschnitt mit Resolver und TTL-Vergleich.",
          "NetBox brauchst du nur noch einmal: „Übernahme ansehen“ und „Übernehmen“ legen die Zonen aus NetBox in der Werkbank an. Danach entfernst du die Verbindung.",
        ],
      },
    ],
  },
  {
    version: "0.301.3",
    date: "2026-12-20",
    summary: "Das Nachrichtencenter zeigt, wie viele reine Info-Meldungen ausgeblendet sind.",
    sections: [
      {
        area: "Microsoft 365",
        entries: [
          "Ist „Reine Info-Meldungen ausblenden“ an, steht daneben, wie viele Meldungen dadurch fehlen. Mit „Anzeigen“ holst du sie in die Liste.",
          "Die Aufgabe „Neuerungen sichten“ und die Glocke zählen reine Info-Meldungen nicht mehr mit. Bisher stand dort eine Zahl, die Liste blieb aber leer.",
        ],
        images: [
          {
            file: "0.301.3-info-meldungen-vorher.webp",
            label: "Vorher",
            alt: "Nachrichtencenter mit „Offen 0“ und angehaktem „Reine Info-Meldungen ausblenden“, ohne Hinweis auf ausgeblendete Meldungen",
          },
          {
            file: "0.301.3-info-meldungen-nachher.webp",
            label: "Nachher",
            alt: "Dieselbe Ansicht mit dem Hinweis „3 sind ausgeblendet.“ und dem Knopf „Anzeigen“ neben dem Schalter",
          },
        ],
      },
    ],
  },
  {
    version: "0.301.2",
    date: "2026-12-20",
    summary:
      "„Zusammenführung prüfen“ zeigt keine Kostenstellen mehr, an denen keine Stelle hängt.",
    sections: [
      {
        area: "IT-Bestand",
        entries: [
          "Vorgänge „Kostenstelle ohne Abteilung“, an denen keine Stelle mehr hängt, sind jetzt erledigt. Die Kostenstelle fragt dich der nächste Abgleich mit der Personalliste, falls sie dort wieder vorkommt. Bestehende Fälle sind schon aufgeräumt.",
          "Wird die letzte Stelle eines solchen Vorgangs gelöscht, erledigt er sich ebenfalls von selbst.",
        ],
      },
    ],
  },
  {
    version: "0.301.1",
    date: "2026-12-20",
    summary:
      "Kostenstellen in „Zusammenführung prüfen“ lassen sich wieder zuordnen, auch mehrere auf einmal.",
    sections: [
      {
        area: "IT-Bestand",
        entries: [
          "Bei „Kostenstelle ohne Abteilung“ kannst du die Abteilung jetzt auch wählen, wenn keine Stelle mehr am Vorgang hängt. Die Werkbank merkt sich die Kostenstelle dann für den nächsten Abgleich mit der Personalliste.",
          "Die Wahl gilt für alle offenen Vorgänge mit derselben Kostenstelle; du entscheidest jede Kostenstelle also nur einmal. Stellen, die schon eine Abteilung haben, behalten sie.",
          "Neu unter der Auswahl: „Abteilung zuordnen“ für mehrere Vorgänge auf einmal.",
          "Wird eine Stelle gelöscht, verschwindet sie aus den Vorgängen. Ein Vorgang, an dem keine Stelle mehr hängt, ist erledigt. Bestehende Fälle sind schon aufgeräumt.",
        ],
        images: [
          {
            file: "0.301.1-kostenstelle-vorher.webp",
            label: "Vorher",
            alt: "Vorgang „Kostenstelle ohne Abteilung“ ohne Stelle: unter „Was du tun kannst“ steht nichts, nur „Bewusst so lassen“",
          },
          {
            file: "0.301.1-kostenstelle-nachher.webp",
            label: "Nachher",
            alt: "Derselbe Vorgang mit Hinweis auf zwei weitere Vorgänge mit derselben Kostenstelle, Auswahl der Abteilung, Kästchen „Kostenstelle merken“ und „Abteilung setzen“",
          },
        ],
      },
    ],
  },
  {
    version: "0.301.0",
    date: "2026-12-19",
    summary: "Zuständigkeiten hängen jetzt an Stellen, nicht an Personen.",
    sections: [
      {
        area: "IT-Bestand",
        entries: [
          "In den Zuständigkeiten trägst du jetzt eine Stelle aus dem Stellenplan ein. Angezeigt wird, wer die Stelle gerade besetzt; wechselt die Person, stimmt die Zuständigkeit von selbst. Eine Person direkt gibt es nur noch als Ausnahme, wenn keine Stelle passt.",
          "Bisherige Einträge sind schon umgezogen: Wer auf genau einer Stelle steht, ist jetzt diese Stelle. Bei allen anderen steht der Hinweis „Stelle zuordnen“; im Eintrag wählst du die Stelle oder lässt die Person bewusst so.",
          "Neue Hinweise: „Stelle unbesetzt“, wenn auf einer eingetragenen Stelle niemand sitzt. Unter „Bearbeiten“ trägst du für mehrere Einträge eine Stelle ein, aus oder ersetzt eine Person durch eine Stelle.",
          "Eine Stelle, die in den Zuständigkeiten steht, lässt sich nicht löschen; beim Zusammenführen von Stellen wandern die Zuständigkeiten mit.",
        ],
        images: [
          {
            file: "0.301.0-zustaendigkeiten-stellen.webp",
            alt: "Zuständige eines Laufwerks: zwei Stellen mit der Person, die sie besetzt, eine unbesetzte Stelle mit Hinweis und eine Person mit dem Hinweis „Stelle zuordnen“",
          },
        ],
      },
      {
        area: "Software",
        entries: [
          "Bei den Ansprechpartnern einer Software ist „Stelle“ jetzt die Vorgabe für interne Ansprechpartner.",
        ],
      },
    ],
  },
  {
    version: "0.300.0",
    date: "2026-12-19",
    summary: "Zuständigkeiten jetzt auch in der Dokumentation.",
    sections: [
      {
        area: "Dokumentation",
        entries: [
          "Neuer Live-Baustein „Zuständigkeiten“: Er zeigt auf einer Seite immer aktuell, wer für eine Software, ein Laufwerk oder ein Team zuständig ist, mit Rolle und bei Teams den Besitzern aus Entra. Sehen kann den Inhalt nur die IT; alle anderen sehen nur, dass ihnen die Rechte fehlen.",
          "Über „Verweis“ fügst du jetzt auch ein Laufwerk oder ein Team ein.",
        ],
        images: [
          {
            file: "0.300.0-zustaendigkeiten-doku.webp",
            alt: "Seite der Dokumentation mit einem Verweis auf ein Laufwerk und dem Live-Baustein „Zuständigkeiten“ für ein Team: zwei Besitzer aus Entra und eine Person in der Rolle IT-Betreuung",
          },
        ],
      },
      {
        area: "IT-Bestand",
        entries: [
          "Im Eintrag eines Laufwerks oder Teams unter „Zuständigkeiten“ steht jetzt, welche Seiten der Dokumentation darauf verweisen.",
        ],
      },
    ],
  },
  {
    version: "0.299.0",
    date: "2026-12-19",
    summary: "Im Ticket siehst du, wer für ein Laufwerk oder Team zuständig ist.",
    sections: [
      {
        area: "Tickets",
        entries: [
          "Für die IT gibt es im Ticket den neuen Abschnitt „Laufwerke und Teams“. Steht im Betreff oder in der ersten Nachricht der Name oder Pfad eines eingetragenen Laufwerks oder der Name eines Teams, schlägt die Werkbank es vor. Mit „Verknüpfen“ steht es am Ticket, mit „Passt nicht“ kommt der Vorschlag für dieses Ticket nicht wieder; unter „Von Hand verknüpfen“ wählst du selbst.",
          "Am verknüpften Laufwerk oder Team siehst du gleich, wer zuständig ist, bei Teams auch die Besitzer aus Entra. Benachrichtigt wird niemand.",
        ],
        images: [
          {
            file: "0.299.0-zustaendigkeiten-ticket.webp",
            alt: "Abschnitt „Laufwerke und Teams“ im Ticket: Vorschlag für ein Laufwerk wegen seines Pfads im Ticket, darunter ein verknüpftes Team mit zwei Besitzern aus Entra und einer Person in der Rolle IT-Betreuung",
          },
        ],
      },
      {
        area: "IT-Bestand",
        entries: [
          "Im Eintrag eines Laufwerks oder Teams unter „Zuständigkeiten“ stehen jetzt die verknüpften Tickets.",
        ],
      },
    ],
  },
  {
    version: "0.298.0",
    date: "2026-12-19",
    summary: "Zuständigkeiten jetzt auch für Teams, mit den Besitzern aus Entra.",
    sections: [
      {
        area: "IT-Bestand",
        entries: [
          "Unter „Zuständigkeiten“ trägst du mit „Team eintragen“ jetzt auch Teams aus Microsoft Teams ein. Ihre Besitzer kommen aus Entra und werden jeden Tag abgeglichen, auf Wunsch mit „Jetzt abgleichen“ sofort. Weitere Rollen wie „verantwortlich“ oder „Vertretung“ trägst du wie gewohnt ein.",
          "Hat ein Team keinen aktiven Besitzer mehr oder gibt es das Team in Entra nicht mehr, steht ein Hinweis in der Liste. Mit „Teams“ siehst du nur die Teams.",
        ],
        images: [
          {
            file: "0.298.0-zustaendigkeiten-team.webp",
            alt: "Liste der Zuständigkeiten mit zwei Teams: Besitzer aus Entra, ein deaktiviertes Konto mit dem Hinweis „kein aktiver Besitzer“ und eine weitere Rolle",
          },
        ],
      },
    ],
  },
  {
    version: "0.297.0",
    date: "2026-12-19",
    summary: "Neu im IT-Bestand: Zuständigkeiten für Software und Laufwerke.",
    sections: [
      {
        area: "IT-Bestand",
        entries: [
          "Neu unter „Zuständigkeiten“: Für jede Software und jedes Laufwerk steht, wer zuständig ist und in welcher Rolle, zum Beispiel „verantwortlich“, „gibt Zugriffe frei“ oder „Vertretung“. Ein Klick auf eine Zeile öffnet den Eintrag; dort trägst du Personen aus Entra ein oder, wo die Rolle es erlaubt, Ansprechpartner von außen aus dem IT-Budget. Die Liste sehen nur, wer den IT-Bestand oder die Software lesen darf; eingetragene Personen werden nicht benachrichtigt.",
          "Laufwerke und Freigaben, etwa auf einer NAS, trägst du mit „Laufwerk eintragen“ von Hand ein.",
          "Fehlt eine Pflichtrolle, steht in der Liste ein Hinweis wie „fehlt: verantwortlich“. Welche Rollen es gibt, wofür sie gelten und ob sie Pflicht sind, legt ihr unter „Rollen“ selbst fest.",
          "Wählst du mehrere Einträge aus, trägst du eine Person überall ein, trägst sie aus oder ersetzt sie durch eine andere, etwa wenn jemand wechselt.",
        ],
        images: [
          {
            file: "0.297.0-zustaendigkeiten.webp",
            alt: "Liste der Zuständigkeiten mit Software und Laufwerken, den Zuständigen mit Rolle und einem Hinweis bei einem Laufwerk ohne Freigabe-Rolle",
          },
        ],
      },
      {
        area: "Software",
        entries: [
          "Die Ansprechpartner einer Software sind jetzt ihre Zuständigkeiten: Statt freiem Text wählst du die Rolle aus der Liste. Die bisherigen Angaben sind übernommen; aus jedem bisherigen Text ist eine Rolle geworden, die du unter „Rollen“ umbenennen oder mit einer anderen zusammenlegen kannst.",
        ],
      },
    ],
  },
  {
    version: "0.296.3",
    date: "2026-12-18",
    summary: "Meldungen nach dem Speichern verdecken keine Knöpfe unten mehr.",
    sections: [
      {
        area: "Überall",
        entries: [
          "Die Meldung nach dem Speichern oder Senden lag manchmal über Knöpfen am unteren Rand, zum Beispiel über „Antworten“ in einem Ticket, und blieb stehen, solange die Maus darauf zeigte. Jetzt erscheint sie über solchen Leisten, und die Knöpfe bleiben frei.",
        ],
      },
    ],
  },
  {
    version: "0.296.2",
    date: "2026-12-18",
    summary: "Sortierpfeile und Haken sehen aus wie die übrigen Symbole.",
    sections: [
      {
        area: "Überall",
        entries: [
          "Der Pfeil neben einer sortierten Spalte ist jetzt ein Liniensymbol wie die anderen Symbole der Werkbank.",
          "In den Dienstlisten der Lizenzpakete stehen Haken und Kreuz ebenfalls als Symbole.",
        ],
      },
    ],
  },
  {
    version: "0.296.1",
    date: "2026-12-18",
    summary: "Die Hardware-Liste bricht Wörter nicht mehr mitten im Wort um.",
    sections: [
      {
        area: "IT-Bestand",
        entries: [
          "In der Hardware-Liste stand bei mittlerer Fensterbreite zum Beispiel „Mo-nit-or“ über drei Zeilen. Jetzt stehen Art, Herkunft und Garantie in dieser Breite in einer zweiten Zeile unter dem Gerät. Auf großen Bildschirmen siehst du wie bisher alle Spalten.",
        ],
        images: [
          {
            file: "0.296.1-hardware-liste-vorher.webp",
            alt: "Hardware-Liste vorher: In der schmalen Spalte Art bricht das Wort Monitor über drei Zeilen um.",
            label: "Vorher",
          },
          {
            file: "0.296.1-hardware-liste-nachher.webp",
            alt: "Hardware-Liste nachher: Art und Herkunft stehen als zweite Zeile unter dem Gerätenamen.",
            label: "Nachher",
          },
        ],
      },
    ],
  },
  {
    version: "0.296.0",
    date: "2026-12-18",
    summary: "Knöpfe, Abschnitte, Auswahl und Hinweise heben sich deutlicher voneinander ab.",
    sections: [
      {
        area: "Überall",
        entries: [
          "Knöpfe wie „Exportieren“ oder „Löschen“ haben einen deutlichen Rand und sehen nicht mehr wie Text aus.",
          "Abschnitte heben sich klarer vom Hintergrund der Seite ab, auch auf hellen Bildschirmen und am Beamer.",
          "In Listen siehst du besser, über welcher Zeile die Maus steht. Die gerade geöffnete Zeile hat links einen Balken.",
          "Hinweise haben links einen farbigen Streifen und ein Zeichen: Info, Warnung, Fehler oder alles in Ordnung. So erkennst du die Art auch ohne Farbe.",
          "Gesperrte Felder haben einen gestrichelten Rand.",
          "Das gilt auch in der dunklen Darstellung und in den Farbthemen.",
        ],
        images: [
          {
            file: "0.296.0-unterscheidung-vorher.webp",
            alt: "Hardware-Liste vorher: Knöpfe mit kaum sichtbarem Rand, Abschnitt hebt sich kaum vom Hintergrund ab.",
            label: "Vorher",
          },
          {
            file: "0.296.0-unterscheidung-nachher.webp",
            alt: "Hardware-Liste nachher: Knöpfe mit deutlichem Rand, Abschnitt klar vom Hintergrund abgesetzt.",
            label: "Nachher",
          },
        ],
      },
    ],
  },
  {
    version: "0.295.1",
    date: "2026-12-17",
    summary: "Das Handbuch zum IT-Budget spricht nicht mehr vom Festschreiben.",
    sections: [
      {
        area: "IT-Budget",
        entries: [
          "Im Handbuch stand beim Plan noch, dass ein festgeschriebener Plan unverändert gilt. Festschreiben gibt es nicht mehr; der Plan rechnet sich bei jeder Änderung neu.",
        ],
      },
    ],
  },
  {
    version: "0.295.0",
    date: "2026-12-17",
    summary: "Ablaufende Anmeldungen von NetBird-Geräten melden sich nicht mehr in der Glocke.",
    sections: [
      {
        area: "NetBird",
        entries: [
          "Läuft die Anmeldung eines Geräts bald ab, gibt es dafür keine Benachrichtigung mehr, weder in der Glocke noch per Mail oder Push. Den Hinweis siehst du weiter bei den Peers und in der Übersicht.",
          "Das gilt auch für „nicht gesehen“, wenn ein Gerät nur wegen der abgelaufenen Anmeldung offline ist.",
          "Möchtest du die Benachrichtigung wieder, schaltest du in der Verwaltung unter NetBird › Überwachung „Ablauf der Anmeldung von Peers melden“ ein.",
        ],
        images: [
          {
            file: "0.295.0-netbird-ablauf-vorher.webp",
            alt: "Einstellungen der Überwachung ohne Schalter für den Ablauf der Anmeldung.",
            label: "Vorher",
          },
          {
            file: "0.295.0-netbird-ablauf-nachher.webp",
            alt: "Einstellungen der Überwachung mit dem ausgeschalteten Schalter „Ablauf der Anmeldung von Peers melden“.",
            label: "Nachher",
          },
        ],
      },
    ],
  },
  {
    version: "0.294.0",
    date: "2026-12-17",
    summary: "Der Rahmen im IT-Budget ist ein fester Betrag.",
    sections: [
      {
        area: "IT-Budget",
        entries: [
          "Den Rahmen trägst du einmal ein. Er gilt auch in den folgenden Jahren, bis du einen anderen einträgst; dort steht dann „wie …“ mit dem Jahr, aus dem er kommt.",
          "Bewilligen und Festschreiben gibt es nicht mehr. Der Plan rechnet sich immer aus deinen Verträgen und Budgetposten.",
          "Planst du mehr, als der Rahmen hergibt, steht beim Puffer, um wie viel.",
          "Änderst du den Rahmen, siehst du in den Einstellungen, wann und von wem er geändert wurde und welcher Betrag vorher galt.",
        ],
        images: [
          {
            file: "0.294.0-jahresplanung-vorher.webp",
            alt: "Jahresplanung mit den Schritten Planen, Rahmen eintragen sowie Bewilligen und festschreiben.",
            label: "Vorher",
          },
          {
            file: "0.294.0-jahresplanung-nachher.webp",
            alt: "Jahresplanung ohne Schritte; unter dem Rahmen steht „fest, wie 2026“.",
            label: "Nachher",
          },
        ],
      },
    ],
  },
  {
    version: "0.293.1",
    date: "2026-12-17",
    summary: "Die Vorschau bei Änderungen an mehreren Einträgen ist besser lesbar.",
    sections: [
      {
        area: "Werkbank",
        entries: [
          "Änderst du mehrere Einträge auf einmal, zeigt die Rückfrage vorher und nachher. Diese Tabelle trennt Wörter nicht mehr mitten drin.",
        ],
      },
    ],
  },
  {
    version: "0.293.0",
    date: "2026-12-16",
    summary: "Die langen Seiten der Verwaltung sind übersichtlicher und verlieren nichts mehr.",
    sections: [
      {
        area: "Verwaltung",
        entries: [
          "Oben auf Allgemein, Mail & Teams, Verbindungen und Datensicherung steht „Auf dieser Seite“: Ein Klick springt zum Kasten, daneben steht sein Stand, etwa „eingerichtet“.",
          "Hast du in einem Kasten etwas geändert und noch nicht gespeichert, steht dort „nicht gespeichert“. Willst du die Seite verlassen, fragt die Werkbank vorher nach.",
        ],
        images: [
          {
            file: "0.293.0-verbindungen-vorher.webp",
            alt: "Verwaltung, Verbindungen: die Kästen stehen ohne Überblick untereinander.",
            label: "Vorher",
          },
          {
            file: "0.293.0-verbindungen-nachher.webp",
            alt: "Verwaltung, Verbindungen: oben „Auf dieser Seite“ mit Links zu allen Kästen und ihrem Stand wie „nicht eingerichtet“ oder „erlaubt“.",
            label: "Nachher",
          },
        ],
      },
    ],
  },
  {
    version: "0.292.0",
    date: "2026-12-16",
    summary: "Benachrichtigungen stellst du schneller ein.",
    sections: [
      {
        area: "Konto",
        entries: [
          "Mit „Schnell einstellen“ stellst du alle Benachrichtigungen auf einmal um, zum Beispiel auf „Nur Glocke“ oder „Glocke und Push“. Danach kannst du einzelne Arten wieder anpassen.",
          "Am PC sind die Bereiche zugeklappt und zeigen, was eingeschaltet ist, etwa „Glocke 3 von 4 · Push 2“. Ein Klick klappt einen Bereich auf.",
        ],
        images: [
          {
            file: "0.292.0-benachrichtigungen-vorher.webp",
            alt: "Benachrichtigungen mit langem Einleitungstext und allen Arten aufgeklappt in einer Tabelle.",
            label: "Vorher",
          },
          {
            file: "0.292.0-benachrichtigungen-nachher.webp",
            alt: "Benachrichtigungen mit kurzem Text, „Schnell einstellen: Nur Glocke“ und zugeklappten Bereichen mit ihrem Stand.",
            label: "Nachher",
          },
        ],
      },
    ],
  },
  {
    version: "0.291.0",
    date: "2026-12-16",
    summary: "Am Handy siehst du Listen schneller.",
    sections: [
      {
        area: "Werkbank",
        entries: [
          "Am Handy stehen „Sortieren“ und „Gruppieren“ jetzt hinter dem Knopf „Ansicht“. Darauf siehst du, wie die Liste gerade geordnet ist; ein Tippen öffnet beide Auswahlen. So beginnt die Liste ein ganzes Stück weiter oben.",
        ],
        images: [
          {
            file: "0.291.0-handy-ansicht-vorher.webp",
            alt: "Budgetposten am Handy: unter Suche, Status und „Weitere Filter“ stehen noch die Felder „Gruppieren“ und „Sortieren“.",
            label: "Vorher",
          },
          {
            file: "0.291.0-handy-ansicht-nachher.webp",
            alt: "Budgetposten am Handy: Ein Knopf „Ansicht“ mit „Nummer, aufsteigend · nach Konto“ ersetzt die beiden Felder, darunter beginnt die Liste.",
            label: "Nachher",
          },
        ],
      },
    ],
  },
  {
    version: "0.290.0",
    date: "2026-12-16",
    summary: "Menü und Startseite sind übersichtlicher.",
    sections: [
      {
        area: "Startseite",
        entries: [
          "Oben steht jetzt „Nichts offen“ oder „Keine“, wenn nichts zu tun ist, statt einer Null.",
          "„Was ist passiert?“ findest du im Kasten „Seit deinem letzten Besuch“. Der zweite Knopf oben rechts ist weg.",
          "Unter „Bereiche im Blick“ stehen nur noch Bereiche mit einem Stand, die IT-Tools nicht mehr.",
        ],
        images: [
          {
            file: "0.290.0-startseite-vorher.webp",
            alt: "Startseite mit „0 Bereiche“ und „0 keine“ im Überblick und dem Knopf „Was ist passiert?“ oben rechts.",
            label: "Vorher",
          },
          {
            file: "0.290.0-startseite-nachher.webp",
            alt: "Startseite mit „Nichts offen“ und „Keine“ im Überblick, ohne Knopf oben rechts.",
            label: "Nachher",
          },
        ],
      },
      {
        area: "Menü",
        entries: [
          "Heißen in einem Bereich zwei Seiten gleich, etwa „Übersicht“, steht unter „Zuletzt besucht“ und „Angeheftet“ jetzt dabei, welche gemeint ist.",
          "Im Menü von Microsoft 365 stehen Abgleich Personalliste, Zusammenführung prüfen und Einstellungen der Lizenzverwaltung in der zugeklappten Gruppe „Lizenzen verwalten“. „Abgleich“ heißt jetzt „Abgleich mit Entra“.",
        ],
        images: [
          {
            file: "0.290.0-menue-vorher.webp",
            alt: "Menü von Microsoft 365 mit allen Seiten der Lizenzverwaltung untereinander, darunter „Abgleich“.",
            label: "Vorher",
          },
          {
            file: "0.290.0-menue-nachher.webp",
            alt: "Menü von Microsoft 365 mit „Abgleich mit Entra“ und der zugeklappten Gruppe „Lizenzen verwalten“ am Ende.",
            label: "Nachher",
          },
        ],
      },
    ],
  },
  {
    version: "0.289.2",
    date: "2026-12-16",
    summary: "Kleine Verbesserungen aus der Prüfung der Bedienung.",
    sections: [
      {
        area: "Werkbank",
        entries: [
          "Leere Listen sagen jetzt, ob es noch nichts gibt oder ob dein Filter alles ausblendet, und bieten dann gleich „Filter aufheben“ an.",
          "Sortieren und Gruppieren stehen in allen Listen direkt neben der Suche.",
          "Die Startseite zeigt bei der M365-Konfiguration nur noch „Alles geprüft“, wenn wirklich schon abgerufen wurde.",
          "Die Suche bei den IT-Tools sieht aus wie alle anderen Suchfelder.",
          "Bei den Benachrichtigungen im Konto führt oben ein Pfeil zurück zum Konto.",
        ],
      },
      {
        area: "Verwaltung",
        entries: [
          "Das Audit-Log ist wieder gut lesbar: Namen und Aktionen werden nicht mehr zerquetscht, lange Details klappst du auf. Filter wirken sofort, und du kannst nach allen Bereichen filtern.",
          "Ist der Abruf aus Microsoft 365 noch nicht eingerichtet, führt dich die Übersicht direkt zu den Verbindungen.",
        ],
      },
    ],
  },
  {
    version: "0.289.1",
    date: "2026-12-16",
    summary: "Das Menü reicht wieder bis unten.",
    sections: [
      {
        area: "Werkbank",
        entries: [
          "Auf Seiten mit Diagrammen, etwa der Übersicht von Microsoft 365, ließ sich die Seite weiter scrollen als nötig. Darunter war eine leere Fläche, und das Menü hörte zu früh auf. Das ist behoben.",
        ],
      },
    ],
  },
  {
    version: "0.289.0",
    date: "2026-12-16",
    summary:
      "„Spaltenbreiten zurücksetzen“ steht jetzt bei den Knöpfen der Liste, und der Rahmen um das gerade gewählte Element ist besser zu sehen.",
    sections: [
      {
        area: "Werkbank",
        entries: [
          "Hast du in einer breiten Liste Spalten breiter oder schmaler gezogen, findest du „Spaltenbreiten zurücksetzen“ jetzt in der Zeile mit der Zahl der Treffer, bei „Excel-Export“ und den anderen Knöpfen der Liste.",
          "Wenn du mit der Tastatur arbeitest, ist der Rahmen um das gewählte Element im hellen Design jetzt dunkler und damit deutlich besser zu erkennen.",
        ],
        images: [
          {
            file: "0.289.0-spaltenbreiten-vorher.webp",
            alt: "Liste der Budgetposten: „Spaltenbreiten zurücksetzen“ steht allein über der Tabelle, die Knöpfe der Liste darüber.",
            label: "Vorher",
          },
          {
            file: "0.289.0-spaltenbreiten-nachher.webp",
            alt: "Liste der Budgetposten: „Spaltenbreiten zurücksetzen“ steht bei „Angezeigte wählen“ und „Excel-Export“ unter der Trefferzahl.",
            label: "Nachher",
          },
        ],
      },
    ],
  },
  {
    version: "0.288.0",
    date: "2026-12-16",
    summary: "Knöpfe sehen jetzt wie Knöpfe aus, nicht mehr wie Links.",
    sections: [
      {
        area: "Werkbank",
        entries: [
          "Was nur die Ansicht ändert, etwa „Spaltenbreiten zurücksetzen“, „Alle zeigen“ oder „Alle Treffer wählen“, ist jetzt ein ruhiger Knopf mit Symbol statt eines unterstrichenen Textes.",
          "Aktionen wie „Lösen“, „Antworten“ oder „Testnachricht senden“ sind normale Knöpfe. „Abmelden“, „Entfernen“ und „Löschen“ sind rot beschriftet, damit du siehst, dass sie Folgen haben.",
          "Unterstrichen ist nur noch, was dich woandershin bringt, zum Beispiel der Titel einer Zeile in einer Liste.",
        ],
        images: [
          {
            file: "0.288.0-leise-knoepfe-vorher.webp",
            alt: "Liste der Budgetposten mit dem unterstrichenen Text „Spaltenbreiten zurücksetzen“ oben rechts.",
            label: "Vorher",
          },
          {
            file: "0.288.0-leise-knoepfe-nachher.webp",
            alt: "Liste der Budgetposten mit dem Knopf „Spaltenbreiten zurücksetzen“ mit Symbol oben rechts.",
            label: "Nachher",
          },
        ],
      },
    ],
  },
  {
    version: "0.287.0",
    date: "2026-12-16",
    summary:
      "Neu im IT-Budget: die Jahresplanung. Die Fixkosten rechnen sich aus den Verträgen, du planst nur noch, wo du es besser weißt.",
    sections: [
      {
        area: "IT-Budget",
        entries: [
          "Unter „Jahresplanung“ bereitest du ein Geschäftsjahr vor. Die Werkbank rechnet die Fixkosten aus den Zahlungen der Verträge im Jahr; ohne Vertrag und bei geplant zusätzlich zählt der Betrag am Posten.",
          "Oben siehst du Rahmen, Fixkosten, geplant zusätzlich und den Puffer, der für Ungeplantes bleibt. Lässt sich ein Posten nicht berechnen, zum Beispiel weil der Vertrag keinen Betrag hat, steht er in einem Hinweis mit Link zum Ergänzen.",
          "Weißt du es besser, planst du einen Posten abweichend und nennst den Grund. Der Plan gilt dann auch in Übersicht und Statistik.",
          "Ist der Rahmen bewilligt, schreibst du den Plan fest. Danach bleibt er stehen, auch wenn sich ein Vertrag ändert; die Änderung siehst du in „Erwartet“.",
          "Die Excel-Datei für die Geschäftsführung enthält den Plan je Konto und je Posten mit Vorjahr, Berechnung und Grund.",
          "Gehört ein Budgetposten mit Vertrag zu den Fixkosten, ergibt sich sein Plan jetzt überall aus den Vertragszahlungen.",
        ],
        images: [
          {
            file: "0.287.0-jahresplanung.webp",
            alt: "Die Seite Jahresplanung mit Rahmen, Fixkosten, geplant zusätzlich und Puffer, einem Hinweis auf einen nicht berechenbaren Posten und der Tabelle mit Plan je Budgetposten, gruppiert nach Planart.",
            caption: "Die neue Jahresplanung",
          },
        ],
      },
    ],
  },
  {
    version: "0.286.0",
    date: "2026-12-16",
    summary:
      "Übersicht und Statistik zeigen jetzt Planung und Ist: Rahmen, Geplant, Erwartet und Spielraum je Planart.",
    sections: [
      {
        area: "IT-Budget",
        entries: [
          "Oben in der Übersicht steht „Planung und Ist“: der Rahmen des Jahres, was geplant ist, was du bis zum Jahresende erwarten musst und wie viel Spielraum bleibt.",
          "Ein Balken zeigt, wie sich der Rahmen auf Fixkosten, geplant zusätzlich, Ungeplantes und den noch freien Puffer verteilt.",
          "Die Tabelle nennt je Planart Plan, Ist, Erwartet und die Abweichung. Bei „Ungeplant“ siehst du, wie viel vom Puffer schon verbraucht ist, und mit einem Klick die Posten dazu.",
          "Ungeplante Posten zählen nicht mehr zum Geplanten, wohl aber zu Ist und Erwartet. So siehst du, wo Ungeplantes ein Konto belastet.",
          "Läuft ein Posten über sein erstes Jahr hinaus weiter, zählt er ab dem zweiten Jahr zu den Fixkosten.",
          "Dieselbe Auswertung steht in der Statistik im Reiter „Jahr“.",
          "Am Handy passt die Liste der Budgetposten wieder auf den Bildschirm, auch wenn ein Posten Beleg und Betrag zeigt.",
        ],
        images: [
          {
            file: "0.286.0-planung-ist-vorher.webp",
            alt: "Vorher: Oben in der Übersicht standen vier Kennzahlen Geplant, Ist, Hochrechnung und Budgetposten",
            caption: "Vorher",
          },
          {
            file: "0.286.0-planung-ist-nachher.webp",
            alt: "Nachher: Planung und Ist mit Rahmen, Geplant, Erwartet, Spielraum, einem Balken und der Tabelle je Planart",
            caption: "Nachher",
          },
        ],
      },
      {
        area: "Barrierefreiheit",
        entries: [
          "Bei mehr als 99 Aufgaben oder Benachrichtigungen sagt der Screenreader jetzt dasselbe an, was oben rechts steht: „99+“.",
        ],
      },
    ],
  },
  {
    version: "0.285.0",
    date: "2026-12-16",
    summary: "Die Kosten eines Vertrags verteilen sich jetzt auf alle seine Budgetposten.",
    sections: [
      {
        area: "IT-Budget",
        entries: [
          "Hat ein Vertrag mehrere Budgetposten, wählst du in der Vertragsmaske unter „Aufteilung der Kosten“, wie sich seine Kosten verteilen: nach den Beträgen der Posten oder mit eigenen Anteilen in Prozent.",
          "Die Vertragsansicht zeigt den Anteil jedes Postens.",
          "Die Hochrechnung je Konto verteilt die Zahlungen eines Vertrags nach diesen Anteilen. Bisher zählten sie ganz bei dem Konto mit den meisten Posten.",
        ],
        images: [
          {
            file: "0.285.0-anteile-vorher.webp",
            alt: "Vorher: In der Vertragsmaske standen unter Budgetposten nur die Kästchen der Posten",
            caption: "Vorher",
          },
          {
            file: "0.285.0-anteile-nachher.webp",
            alt: "Nachher: Unter den gewählten Posten steht die Aufteilung der Kosten mit Prozent je Posten",
            caption: "Nachher",
          },
        ],
      },
    ],
  },
  {
    version: "0.284.0",
    date: "2026-12-16",
    summary:
      "Budgetposten haben jetzt eine Planart, und der Budgetverwalter trägt den Rahmen je Geschäftsjahr ein.",
    sections: [
      {
        area: "IT-Budget",
        entries: [
          "Jeder Budgetposten hat eine Planart: Fixkosten, geplant zusätzlich oder ungeplant. Beim Anlegen schlägt die Werkbank sie vor, du kannst eine andere wählen.",
          "In den Budgetposten steht die Planart unter dem Namen. Du filterst unter „Weitere Filter“ danach, gruppierst nach Planart und änderst sie für mehrere Posten auf einmal.",
          "Bestehende Posten mit Vertrag oder über mehrere Jahre sind jetzt Fixkosten, alle anderen „geplant zusätzlich“. Was ungeplant dazukam, stellst du über die Auswahl um.",
          "Unter Einstellungen trägt der Budgetverwalter den Rahmen je Geschäftsjahr ein, also die Gesamtsumme für das Jahr, auch schon für die nächsten Jahre.",
        ],
        images: [
          {
            file: "0.284.0-planart-vorher.webp",
            alt: "Vorher: In der Maske eines neuen Budgetpostens endete der Abschnitt Kosten und Laufzeit mit dem Plan in Worten",
            caption: "Vorher",
          },
          {
            file: "0.284.0-planart-nachher.webp",
            alt: "Nachher: Unter dem Plan in Worten steht die Planart als Auswahl, vorgeschlagen ist Ungeplant mit Begründung",
            caption: "Nachher",
          },
          {
            file: "0.284.0-rahmen.webp",
            alt: "Unter Einstellungen steht eine Liste der Geschäftsjahre mit ihrem Rahmen und den Knöpfen Eintragen und Ändern",
            caption: "Rahmen je Geschäftsjahr",
          },
        ],
      },
    ],
  },
  {
    version: "0.283.0",
    date: "2026-12-15",
    summary:
      "Die Vertragsmaske zeigt nur noch die passenden Budgetposten, und Monatsposten lassen sich ausblenden.",
    sections: [
      {
        area: "IT-Budget",
        entries: [
          "Beim Anlegen oder Bearbeiten eines Vertrags stehen unter „Budgetposten“ nur die schon zugeordneten und die freien Posten des Vertragspartners. Andere findest du über „Budgetposten suchen“.",
          "In den Budgetposten blendest du unter „Weitere Filter“ › „Monatsposten“ die Posten monatlicher Verträge aus. So bleibt die Liste übersichtlich.",
        ],
        images: [
          {
            file: "0.283.0-vertrag-posten-vorher.webp",
            alt: "Vorher: In der Vertragsmaske standen alle Budgetposten als lange Liste von Kästchen",
            caption: "Vorher",
          },
          {
            file: "0.283.0-vertrag-posten-nachher.webp",
            alt: "Nachher: Die Vertragsmaske zeigt nur den Posten des Vertragspartners und den Hinweis auf die Suche",
            caption: "Nachher",
          },
        ],
      },
    ],
  },
  {
    version: "0.282.0",
    date: "2026-12-15",
    summary: "Konten und Partner im IT-Budget funktionieren jetzt wie die übrigen Listen.",
    sections: [
      {
        area: "IT-Budget",
        entries: [
          "Die Konten zeigen für das gewählte Geschäftsjahr Geplant, Ist, Hochrechnung und Ausschöpfung. Du kannst suchen, nach Stand filtern, sortieren und nach Art gruppieren.",
          "Ein Klick auf ein Konto öffnet es rechts mit seinen Beträgen und dem Weg zu seinen Budgetposten. Dort findest du auch „Bearbeiten“.",
          "In der Liste der Partner führt die ganze Zeile zur Firma. Bearbeiten, Stilllegen und Löschen findest du jetzt dort, nicht mehr in jeder Zeile.",
        ],
        images: [
          {
            file: "0.282.0-konten-vorher.webp",
            alt: "Vorher: Konten als einfache Tabelle mit Nummer, Bezeichnung, Art, Notiz, Stand und einem Knopf Bearbeiten je Zeile",
            caption: "Vorher",
          },
          {
            file: "0.282.0-konten-nachher.webp",
            alt: "Nachher: Konten mit Suche, Stand, Sortieren und Gruppieren und je Konto Geplant, Ist, Hochrechnung und Ausschöpfung",
            caption: "Nachher",
          },
        ],
      },
    ],
  },
  {
    version: "0.281.0",
    date: "2026-12-15",
    summary:
      "Das IT-Budget rechnet jetzt hoch, womit du bis zum Jahresende sicher rechnen musst, und nennt die Zahlen überall gleich.",
    sections: [
      {
        area: "IT-Budget",
        entries: [
          "Neu ist die Hochrechnung: gebuchte Rechnungen, Rechnungen „zu prüfen“ und die Vertragszahlungen, die bis zum Jahresende noch fällig werden. Auf der Übersicht ersetzt sie „Verfügbar“ und zeigt, was danach noch frei ist, oder rot, um wie viel es über dem Plan liegt.",
          "„Budget nach Konten“ zeigt je Konto Geplant, Ist, Hochrechnung und Ausschöpfung, die höchste Ausschöpfung oben. Konten ohne Beträge blendest du bei Bedarf unter der Tabelle ein.",
          "Die Statistik hat neue Reiter: „Jahr“ zeigt den Weg zum Jahresende Schritt für Schritt, dazu Verlauf, Konten, Monate und Rechnungssteller. „Jahresvergleich“ zeigt nur noch Säulen. Unter „Nach Tags“ suchst du Tags, und gespeicherte Statistiken stehen als Liste.",
          "Das Ist eines Vertrags zählt jetzt wie überall gebuchte Rechnungen, nicht erst abgeschlossene Posten.",
          "„Bald kündbar“ heißt überall 60 Tage, und für Ist durch Plan steht überall „Ausschöpfung“.",
        ],
        images: [
          {
            file: "0.281.0-budget-uebersicht-vorher.webp",
            alt: "Vorher: Übersicht mit den Kennzahlen Geplant, Ist, Verfügbar und Budgetposten",
            caption: "Übersicht vorher",
          },
          {
            file: "0.281.0-budget-uebersicht-nachher.webp",
            alt: "Nachher: Übersicht mit der Kennzahl Hochrechnung und je Konto Geplant, Ist, Hochrechnung und Ausschöpfung",
            caption: "Übersicht nachher",
          },
          {
            file: "0.281.0-budget-statistik-vorher.webp",
            alt: "Vorher: Statistik mit den Reitern Überblick, Konten und Partner, Nach Tags und fünf Kacheln",
            caption: "Statistik vorher",
          },
          {
            file: "0.281.0-budget-statistik-nachher.webp",
            alt: "Nachher: Statistik mit den Reitern Jahr, Jahresvergleich, Nach Tags und dem Weg zum Jahresende von Geplant über Gebucht, Noch zu buchen und Verträge bis zur Hochrechnung",
            caption: "Statistik nachher",
          },
        ],
      },
    ],
  },
  {
    version: "0.280.0",
    date: "2026-12-15",
    summary:
      "Liegengebliebene Belege erfasst du jetzt in einem Zug: je Budgetposten eine eigene Rechnung.",
    sections: [
      {
        area: "IT-Budget",
        entries: [
          "Wähl in den Budgetposten die Posten aus, zu denen du Belege hast, und tipp auf „Rechnungen erfassen“. Für jeden Posten entsteht eine eigene Rechnung.",
          "Rechnungssteller und Steuersatz kommen aus dem Posten, der offene Betrag ist schon eingetragen. Du trägst nur Rechnungsnummer, Datum und, falls er abweicht, den Betrag ein. „Für alle übernehmen“ setzt dasselbe Datum in jede Zeile.",
          "Vor dem Speichern siehst du, was erfasst wird. Geht eine Zeile nicht, zum Beispiel weil es die Rechnungsnummer beim Partner schon gibt, bleibt sie mit dem Grund stehen, die übrigen werden erfasst.",
          "Eine gemeinsame Rechnung für mehrere Posten heißt jetzt „Sammelrechnung“ und geht nur, wenn alle Posten denselben Partner haben.",
        ],

        images: [
          {
            file: "0.280.0-rechnungen-erfassen-vorher.webp",
            alt: "Vorher: In der Leiste der ausgewählten Budgetposten gab es nur Rechnung aus Auswahl für eine gemeinsame Rechnung",
            caption: "Vorher",
          },
          {
            file: "0.280.0-rechnungen-erfassen-nachher.webp",
            alt: "Nachher: Seite Rechnungen erfassen mit Datum für alle und je Budgetposten einem Kasten mit Partner, Rechnungsnummer, Rechnungsdatum und Betrag brutto",
            caption: "Nachher",
          },
        ],
      },
      {
        area: "Listen",
        entries: [
          "Hast du Spaltenbreiten gezogen und öffnest rechts einen Eintrag, füllt die Liste wieder die ganze Breite. Vorher endeten Kopf und Zeilen mittendrin, und lange Nummern liefen in die Nachbarspalte.",
        ],
      },
    ],
  },
  {
    version: "0.279.0",
    date: "2026-12-15",
    summary:
      "„Meine Aufgaben“ öffnet jetzt ein kleines Fenster, und alle Aufgaben sind einheitlich benannt.",
    sections: [
      {
        area: "Werkbank",
        entries: [
          "Oben rechts öffnet „Meine Aufgaben“ ein Fenster wie die Glocke. Du siehst alle Aufgaben, ohne die Seite zu verlassen. Am Handy öffnet „Aufgaben“ in der Leiste unten dasselbe als Blatt.",
          "Jede Aufgabe sagt jetzt, was zu tun ist, zum Beispiel „Rechnung prüfen und buchen“, und nennt ihren Bereich wie im Menü.",
          "Ein Klick auf eine Aufgabe zeigt dir genau die betroffenen Einträge, schon passend gefiltert.",
          "Zertifikate und Secrets, die bald oder schon abgelaufen sind, stehen in einer Aufgabe. Ein fehlgeschlagener Abruf aus dem Tenant ist keine Aufgabe mehr, er kommt nur noch über die Glocke.",
        ],
        images: [
          {
            file: "0.279.0-aufgaben-fenster-vorher.webp",
            alt: "Vorher: Die Aufgaben standen nur auf der Startseite, mit uneinheitlichen Titeln",
            caption: "Vorher",
          },
          {
            file: "0.279.0-aufgaben-fenster-nachher.webp",
            alt: "Nachher: Fenster Meine Aufgaben rechts oben über der Seite, gruppiert, mit Bereich, Titel, Zahl und dem Link Alle Aufgaben auf der Startseite",
            caption: "Nachher",
          },
        ],
      },
    ],
  },
  {
    version: "0.278.0",
    date: "2026-12-15",
    summary: "Auf eine Rückfrage der IT zu deiner Rückmeldung kannst du jetzt direkt antworten.",
    sections: [
      {
        area: "Rückmeldungen",
        entries: [
          "Unter „Meine Rückmeldungen“ steht unter den Antworten der IT ein Feld „Antworten“. Solange deine Rückmeldung offen ist, schreibst du dort zurück, und die IT bekommt Bescheid.",
          "Ist eine Rückmeldung abgeschlossen, gibst du bei Bedarf eine neue Rückmeldung und nennst darin die alte Nummer.",
          "Für die Verwaltung: In der Liste steht „neue Antwort“, und unter „Meine Aufgaben“ steht „Antwort auf eine Rückmeldung lesen“, bis du selbst antwortest.",
        ],
        images: [
          {
            file: "0.278.0-rueckmeldung-antworten-vorher.webp",
            alt: "Vorher: Meine Rückmeldungen mit der Antwort der IT, aber ohne Möglichkeit, darauf zu antworten",
            caption: "Vorher",
          },
          {
            file: "0.278.0-rueckmeldung-antworten-nachher.webp",
            alt: "Nachher: unter der Antwort der IT steht das Feld Antworten mit dem Knopf Antwort senden",
            caption: "Nachher",
          },
        ],
      },
    ],
  },
  {
    version: "0.277.0",
    date: "2026-12-15",
    summary: "Der Reiter „Technik“ bei der Hardware ist kompakter und passt auf einen Bildschirm.",
    sections: [
      {
        area: "IT-Bestand",
        entries: [
          "Im Reiter „Technik“ stehen die Angaben jetzt als kurze Liste nebeneinander. Was schon oben auf der Seite steht, wie Seriennummer, Hersteller und Modell, kommt dort nicht noch einmal.",
          "Bei der Garantie siehst du oben gleich, bis wann sie läuft, und den Knopf zum Abfragen. Abgelaufene Garantien sind grau, die lange Produktangabe von Lenovo steht unter „Details zur Abfrage“.",
          "Die Daten aus PSREF sind nicht mehr eingeklappt: Du siehst das Modell und die wichtigsten Eckdaten sofort, alle Merkmale klappst du bei Bedarf auf.",
        ],
        images: [
          {
            file: "0.277.0-technik-kompakt-vorher.webp",
            alt: "Vorher: Reiter Technik mit großem Kasten Garantie samt Tabelle und langer Produktangabe, darunter alle Angaben aus NinjaOne in großen Kacheln, PSREF eingeklappt am Ende",
            caption: "Vorher",
          },
          {
            file: "0.277.0-technik-kompakt-nachher.webp",
            alt: "Nachher: Garantie mit Kennzeichen läuft, Enddatum und Knopf im Kopf, darunter eine kurze Liste; Technik als dichte Liste in zwei Spalten, darunter Lenovo PSREF mit Modellname, Eckdaten und Alle Merkmale",
            caption: "Nachher",
          },
        ],
      },
    ],
  },
  {
    version: "0.276.2",
    date: "2026-12-14",
    summary:
      "PSREF findet mehr Monitore, und den Knopf dafür kannst du nicht mehr beliebig oft hintereinander drücken.",
    sections: [
      {
        area: "IT-Bestand",
        entries: [
          "Bei Monitoren findet die Werkbank das Maschinentyp-Modell jetzt auch, wenn Lenovo es nur verkürzt liefert. Drück bei so einem Monitor einfach noch einmal „Bei PSREF abrufen“.",
          "Die Daten aus PSREF kannst du je Modell einmal pro Minute neu abrufen und insgesamt höchstens zehnmal pro Minute. Drückst du öfter, sagt dir die Werkbank, dass du kurz warten sollst.",
        ],
      },
    ],
  },
  {
    version: "0.276.1",
    date: "2026-12-14",
    summary: "Monitore von Lenovo bekommen jetzt die technischen Daten aus PSREF.",
    sections: [
      {
        area: "IT-Bestand",
        entries: [
          "Bei Lenovo-Monitoren fehlte nach dem Abruf der Garantie der Maschinentyp, deshalb gab es keine Daten aus PSREF. Die Werkbank fragt ihn jetzt zusätzlich bei Lenovo ab.",
          "Tippst du bei einem Monitor auf den Knopf für PSREF, fragt die Werkbank bei Bedarf zuerst selbst bei Lenovo nach. Klappt es nicht, steht der Grund im Abschnitt „Garantie“.",
        ],
      },
    ],
  },
  {
    version: "0.276.0",
    date: "2026-12-14",
    summary: "Im IT-Bestand siehst du jetzt die Garantie von Lenovo-Geräten.",
    sections: [
      {
        area: "IT-Bestand",
        entries: [
          "Für Lenovo-Geräte holt die Werkbank einmal pro Woche die Garantie bei Lenovo, wenn ein Admin das in der Verwaltung eingeschaltet hat. Im Reiter „Technik“ steht dann der neue Abschnitt „Garantie“: bis wann sie läuft, die einzelnen Garantien und das Liefer- und Kaufdatum laut Lenovo.",
          "In der Hardware-Liste gibt es die Spalte „Garantie bis“. Du kannst danach sortieren und unter „Weitere Filter“ zum Beispiel alle Geräte zeigen, deren Garantie in den nächsten 90 Tagen endet.",
          "Fehlt bei einem Gerät das Kaufdatum, trägt die Werkbank das von Lenovo ein. Ein Kaufdatum, das schon da ist, bleibt.",
          "Für Monitore liefert Lenovo jetzt den Maschinentyp mit. Damit gibt es die technischen Daten aus PSREF auch für Monitore.",
        ],
        images: [
          {
            file: "0.276.0-lenovo-garantie-vorher.webp",
            alt: "Vorher: Reiter Technik nur mit den Angaben aus NinjaOne und PSREF, ohne Garantie",
            caption: "Vorher",
          },
          {
            file: "0.276.0-lenovo-garantie-nachher.webp",
            alt: "Nachher: Abschnitt Garantie mit dem Hinweis läuft, zwei Garantien mit Beginn und Ende, Liefer- und Kaufdatum und dem Knopf Jetzt bei Lenovo abfragen",
            caption: "Nachher",
          },
        ],
      },
      {
        area: "Verwaltung",
        entries: [
          "Unter „Verbindungen“ gibt es den Abschnitt „Lenovo Support-API“: Client-ID eintragen, Abruf einschalten und die Verbindung prüfen. Darunter steht, für wie viele Geräte es Garantiedaten gibt.",
        ],
      },
    ],
  },
  {
    version: "0.275.0",
    date: "2026-12-14",
    summary: "Im IT-Budget legst du eine Rechnung direkt aus dem Budgetposten an.",
    sections: [
      {
        area: "IT-Budget",
        entries: [
          "In der Ansicht eines Budgetpostens führt „Rechnung erfassen“ jetzt in eine schon ausgefüllte Maske: Rechnungssteller, Posten und der noch offene Betrag im Geschäftsjahr stehen schon drin. Du trägst nur noch Rechnungsnummer und Datum ein und gleichst die Beträge mit dem Beleg ab.",
          "Für Sammelrechnungen wählst du in der Liste der Budgetposten mehrere Posten aus und tippst auf „Rechnung aus Auswahl“. Jeder Posten wird eine Position.",
          "Liegt das Rechnungsdatum in einem anderen Geschäftsjahr oder ist ein Posten schon abgeschlossen, weist die Maske darauf hin.",
        ],
        images: [
          {
            file: "0.275.0-rechnung-aus-posten-vorher.webp",
            alt: "Vorher: leere Maske Rechnung erfassen, der Rechnungssteller muss erst gesucht werden",
            caption: "Vorher",
          },
          {
            file: "0.275.0-rechnung-aus-posten-nachher.webp",
            alt: "Nachher: Maske mit dem Hinweis Aus dem Posten übernommen und schon eingetragenem Rechnungssteller",
            caption: "Nachher",
          },
        ],
      },
    ],
  },
  {
    version: "0.274.1",
    date: "2026-12-14",
    summary: "Kleine Verbesserungen der Sicherheit.",
    sections: [
      {
        area: "Sicherheit",
        entries: [
          "Die Werkbank schützt sich besser gegen eingeschleuste Inhalte, auch beim Einlesen von Excel-Dateien im IT-Budget. Für dich ändert sich nichts.",
        ],
      },
    ],
  },
  {
    version: "0.274.0",
    date: "2026-12-13",
    summary: "Die Verwaltung bekommt Sicherheitshinweise, wenn sich Auffälliges häuft.",
    sections: [
      {
        area: "Verwaltung",
        entries: [
          "Neue Benachrichtigung „Sicherheitshinweis“ für die Verwaltung: Sie kommt, wenn sich viele abgelehnte Anmeldungen oder abgewiesene Anfragen häufen, wenn sich jemand zum ersten Mal mit Admin-Rechten anmeldet oder wenn Rechte geändert wurden. Sie nennt nur Art und Uhrzeit und geht immer auch per Mail und Teams raus, sofern eingerichtet.",
          "Für das Monitoring stellt die Werkbank auf Wunsch Messwerte bereit, zum Beispiel für Zabbix.",
        ],
      },
    ],
  },
  {
    version: "0.273.0",
    date: "2026-12-11",
    summary: "Stellen zeigen die Pool-Arbeitsplätze ihrer Abteilung als mögliche Arbeitsplätze.",
    sections: [
      {
        area: "IT-Bestand",
        entries: [
          "Hat ein Pool-Arbeitsplatz eine verantwortliche Abteilung, steht er bei allen Stellen dieser Abteilung im Reiter Arbeitsplätze unter „Pool der Abteilung“, mit Zweck, Ort und Ausstattung.",
          "In der Stellenliste zeigt „+ N Pool“, wie viele Pool-Arbeitsplätze eine Stelle zusätzlich nutzen kann.",
          "Im Standort der Stelle sind die Räume des Pools als „möglich über den Pool“ markiert, die Plätze als Ring im Grundriss.",
          "Am Pool-Arbeitsplatz siehst du unter „Wer ihn nutzen kann“, welche Stellen der Abteilung dazugehören.",
        ],
        images: [
          {
            file: "0.273.0-pool-vorher.webp",
            alt: "Vorher: Stelle ohne festen Arbeitsplatz, der Reiter Arbeitsplätze zeigt nur Noch kein Arbeitsplatz",
            caption: "Vorher",
          },
          {
            file: "0.273.0-pool-nachher.webp",
            alt: "Nachher: dieselbe Stelle mit dem Abschnitt Pool der Abteilung und dem Pool-Arbeitsplatz mit Zweck, Ort und Ausstattung",
            caption: "Nachher",
          },
        ],
      },
    ],
  },
  {
    version: "0.272.1",
    date: "2026-12-11",
    summary: "Doppelte Stellen werden jetzt auch bei Doppelnamen und mehreren Vornamen gefunden.",
    sections: [
      {
        area: "Stellenplan",
        entries: [
          "„Doppelte Stellen suchen“ findet jetzt auch Personen, deren Name einmal mit weiterem Vornamen oder Doppelnamen geschrieben ist, etwa „Anna Muster“ und „Anna Maria Muster-Beispiel“. Solche Paare stehen als „ähnlicher Name“ unter „Zusammenführung prüfen“, mit beiden Schreibweisen; prüf, ob es wirklich dieselbe Person ist.",
          "Zusätze in Klammern wie „(Extern)“ zählen beim Vergleich nicht mehr.",
          "Nach dem Abgleich mit der Personalliste sucht die Werkbank jetzt wirklich nach doppelten Stellen; in der letzten Version passierte das nur über den Knopf.",
        ],
      },
    ],
  },
  {
    version: "0.272.0",
    date: "2026-12-11",
    summary:
      "Stellenplan: doppelte Stellen finden und zusammenführen, Stellen außerhalb der Personalliste bereinigen.",
    sections: [
      {
        area: "Stellenplan",
        entries: [
          "Die Werkbank findet doppelte Stellen: dieselbe Person mit Konto und noch einmal nur als Name, mit vertauschtem Vor- und Nachnamen oder mit zwei Konten. Du findest sie unter „Zusammenführung prüfen“ als „Doppelte Stelle“ und führst sie dort zusammen; Geräte, Arbeitsplätze und Pakete wandern mit.",
          "Gesucht wird nach jedem Abgleich mit der Personalliste und mit „Doppelte Stellen suchen“.",
          "Beim Zusammenführen geht ein Konto in Entra jetzt vor einem Namen ohne Konto.",
          "Der Abgleich mit der Personalliste erkennt Namen auch in anderer Reihenfolge („Muster, Max“) und legt für Personen, die schon mit Konto auf einer Stelle sitzen, keine zweite Stelle mehr an.",
          "In der Vorschau des Abgleichs stehen jetzt alle Stellen, die nicht in der Liste vorkommen. Du kannst sie lassen, die Person entfernen, sie löschen oder als „nicht in der Liste erwartet“ markieren, etwa Funktionskonten.",
          "Unter „Stellen“ filterst du nach „Personalliste“: Stellen, die in der letzten Liste fehlten, oder solche, die absichtlich nicht darin stehen.",
        ],
        images: [
          {
            file: "0.272.0-personalliste-vorher.webp",
            alt: "Vorher: unter Nicht in der Personalliste steht nur eine Aufzählung von Stellen mit Konto, ohne Entscheidung",
            caption: "Vorher",
          },
          {
            file: "0.272.0-personalliste-nachher.webp",
            alt: "Nachher: Tabelle der Stellen, die nicht in der Liste stehen, mit Art, Abteilung, was daran hängt, Hinweis auf vermutlich doppelte Stellen und einer Entscheidung je Zeile",
            caption: "Nachher",
          },
        ],
      },
    ],
  },
  {
    version: "0.271.0",
    date: "2026-12-10",
    summary:
      "Doku: Links im Text mit feiner Linie und Zeichen für außen und Mail, ruhigere Listen in der Übersicht.",
    sections: [
      {
        area: "Doku",
        entries: [
          "Links im Text haben jetzt eine feine Linie, die beim Darüberfahren kräftiger wird. Buchstaben wie g oder p schneidet sie nicht mehr.",
          "Links nach außen tragen einen kleinen Pfeil, Mail-Adressen einen Umschlag. So siehst du vor dem Klicken, wohin es geht.",
          "In der Übersicht stehen die Titel halbfett in Linkfarbe ohne Linie; die Linie erscheint, wenn du mit der Maus darüberfährst.",
        ],
        images: [
          {
            file: "0.271.0-doku-links-vorher.webp",
            alt: "Vorher: Absatz mit drei dick unterstrichenen Links und darunter die Liste Zuletzt geändert mit unterstrichenem Titel",
            caption: "Vorher",
          },
          {
            file: "0.271.0-doku-links-nachher.webp",
            alt: "Nachher: dieselben Links mit feiner Linie, nach support.example.com ein kleiner Pfeil, nach der Mail-Adresse ein Umschlag; in der Liste der Titel halbfett ohne Linie",
            caption: "Nachher",
          },
        ],
      },
    ],
  },
  {
    version: "0.270.0",
    date: "2026-12-10",
    summary:
      "Doku: Leiste rechts ohne eigene Scrollbalken, Diagramm-Beschriftungen mittig, „Code ausblenden“ geht immer.",
    sections: [
      {
        area: "Doku",
        entries: [
          "Die Leiste rechts mit „Auf dieser Seite“, Kommentaren und „Seite und Versionen“ hat keine eigenen Scrollbalken mehr. Sie läuft mit der Seite mit und bleibt stehen, sobald ihr Ende sichtbar ist. Ist sie dir zu lang, klappst du einen Kasten zu.",
          "In Diagrammen sitzen Beschriftungen wieder mittig, z. B. im Zylinder für eine Datenbank.",
          "„Code ausblenden“ blendet den Code eines Diagramms auch dann aus, wenn du gerade darin schreibst.",
        ],
        images: [
          {
            file: "0.270.0-diagramm-vorher.webp",
            alt: "Vorher: Diagramm mit Frontend und einem Zylinder, die Beschriftung db.js node:sqlite steht zu weit links",
            caption: "Vorher: Beschriftung verschoben",
          },
          {
            file: "0.270.0-diagramm-nachher.webp",
            alt: "Nachher: dasselbe Diagramm, die Beschriftung db.js node:sqlite steht mittig im Zylinder",
            caption: "Nachher: mittig",
          },
        ],
      },
    ],
  },
  {
    version: "0.269.0",
    date: "2026-12-10",
    summary:
      "FortiGate: „Geändert von“ findet die FortiGate im FortiAnalyzer jetzt über die Seriennummer.",
    sections: [
      {
        area: "IT-Monitoring",
        entries: [
          "Für „Geändert von“ sucht die Werkbank die FortiGate im FortiAnalyzer jetzt über ihre Seriennummer, bei HA auch über die der anderen Mitglieder. Heißt das Gerät im FortiAnalyzer anders als der Hostname, klappt die Suche damit ohne Zuordnung von Hand.",
          "Passt keine Seriennummer, nimmt die Werkbank wie bisher den Hostnamen. Eine Zuordnung von Hand geht weiter vor.",
          "In der Verwaltung zeigt „Geräte im FortiAnalyzer“ nach dem Lesen, welches Gerät die Seriennummer findet.",
          "Meldet der FortiAnalyzer, das Gerät sei nicht in der ADOM, nennt die Meldung jetzt, was zu prüfen ist.",
        ],
        images: [
          {
            file: "0.269.0-faz-vorher.webp",
            alt: "Vorher: Geräte im FortiAnalyzer mit drei FortiGates, jeweils Auswahl Hostname der FortiGate verwenden",
            caption: "Vorher: nur Hostname oder Zuordnung von Hand",
          },
          {
            file: "0.269.0-faz-nachher.webp",
            alt: "Nachher: Geräte im FortiAnalyzer mit Auswahl Automatisch; bei fw-standort-a steht Automatisch über die Seriennummer: Cluster-A, bei fw-labor passt keine Seriennummer",
            caption: "Nachher: automatisch über die Seriennummer",
          },
        ],
      },
    ],
  },
  {
    version: "0.268.0",
    date: "2026-12-09",
    summary: "NetBird: Bei Änderungen an Gruppen steht öfter, wer sie ausgelöst hat.",
    sections: [
      {
        area: "IT-Monitoring",
        entries: [
          "Kommt ein neues Gerät in eine überwachte Gruppe, weil es die Gruppe über die Auto-Gruppen seines Benutzers oder eines Setup-Keys bekommt, steht bei „Ausgelöst von“ jetzt die Person oder der Setup-Key statt „unbekannt“.",
          "Änderungen über ein API-Token stehen als „API-Token / Dienstkonto“ da.",
          "Lässt sich der Auslöser nicht klären, steht als Hinweis dabei, wem das neue Gerät gehört.",
          "Im Blatt einer Änderung zeigt „Ereignisse im Zeitraum“, was NetBird zwischen den beiden Abrufen dazu protokolliert hat.",
        ],
        images: [
          {
            file: "0.268.0-netbird-ereignisse.webp",
            alt: "Blatt einer NetBird-Änderung an pol-beispiel-server: Vorher und Nachher, darunter Ereignisse im Zeitraum mit Policy updated von Ina Beispiel, Ausgelöst von Ina Beispiel",
            caption: "Neu: Ereignisse im Zeitraum",
          },
        ],
      },
    ],
  },
  {
    version: "0.267.0",
    date: "2026-12-09",
    summary: "Pfad-Analyse: Sie sagt jetzt, warum keine Policy greift.",
    sections: [
      {
        area: "IT-Monitoring",
        entries: [
          "Findet die Pfad-Analyse keine passende Policy, steht unter „Warum keine“ jede Policy der Firewall mit dem, was nicht passt: Eingang oder Ausgang, Quelle, Ziel oder Dienst. Die mit den wenigsten Abweichungen stehen oben.",
          "Adressen ohne feste IP, etwa FQDN- oder Länder-Adressen, sind als „nicht auswertbar“ markiert.",
          "Neues Feld „Erwartete Policy“: Gib die ID der Policy an, die greifen sollte. Die Analyse sagt je Firewall, ob sie passt, woran es hängt oder welche Policy davor zuerst greift.",
          "Bei Eingang und Ausgang steht jetzt, warum die Werkbank dieses Interface annimmt. Nennt die Route das falsche, setzt du den „Ausgang am Startgerät“ von Hand.",
        ],
        images: [
          {
            file: "0.267.0-pfadanalyse-vorher.webp",
            label: "Vorher",
            alt: "Pfad-Analyse ohne passende Policy: nur „keine Policy“ und eine übersprungene Policy",
            caption: "Vorher: nur „keine passende Policy“",
          },
          {
            file: "0.267.0-pfadanalyse-nachher.webp",
            label: "Nachher",
            alt: "Pfad-Analyse ohne passende Policy: Gründe für Eingang und Ausgang, erwartete Policy #60 passt nicht wegen des Dienstes, darunter „Warum keine“ mit jeder Policy und ihren Abweichungen",
            caption: "Nachher: erwartete Policy und „Warum keine“ mit Gründen",
          },
        ],
      },
    ],
  },
  {
    version: "0.266.0",
    date: "2026-12-09",
    summary: "Neuigkeiten übersichtlicher: zuerst die neuesten Versionen, dazu eine Suche.",
    sections: [
      {
        area: "Werkbank",
        entries: [
          "Die Neuigkeiten zeigen zuerst die neuesten zehn Versionen. Mit „Weitere anzeigen“ holst du ältere dazu, mit „Alle anzeigen“ alle.",
          "Neu ist die Suche über alle Versionen: So findest du schnell, wann etwas dazukam. Die Treffer sind markiert.",
          "Hast du mehrere Versionen noch nicht gesehen, zeigt die Seite alle seit deinem letzten Besuch.",
          "Die Werkbank lädt etwas schneller, weil sie die Texte der Neuigkeiten erst lädt, wenn du sie öffnest.",
        ],
        images: [
          {
            file: "0.266.0-neuigkeiten-vorher.webp",
            label: "Vorher",
            alt: "Neuigkeiten ohne Suche: alle Versionen untereinander, beginnend mit Version 0.265.0",
            caption: "Vorher: alle Versionen auf einmal",
          },
          {
            file: "0.266.0-neuigkeiten-nachher.webp",
            label: "Nachher",
            alt: "Neuigkeiten mit Suchfeld: Suche nach Kontingent findet 6 Versionen, das Wort ist im Text markiert",
            caption: "Nachher: Suche mit markierten Treffern, sonst die neuesten zehn Versionen",
          },
        ],
      },
    ],
  },
  {
    version: "0.265.0",
    date: "2026-12-09",
    summary:
      "Farbthemes: fünf Farbschemata, jedes hell und dunkel, eines davon mit hohem Kontrast.",
    sections: [
      {
        area: "Werkbank",
        entries: [
          "Unter Konto › Darstellung wählst du jetzt die Farben: Werkbank, Petrol, Graphit, Aubergine oder Hoher Kontrast. Jedes Schema gibt es hell und dunkel. Ein kleines Bild zeigt vorher, wie es aussieht.",
          "Deine Wahl gilt für dein Konto, also auf allen deinen Geräten.",
          "Farben mit Bedeutung bleiben in jedem Schema gleich, zum Beispiel offen, erledigt, Warnung und Fehler, die Farben der Ticket-Bereiche und die Farben in Diagrammen.",
          "„Hoher Kontrast“ hilft, wenn du schlecht siehst oder in einem sehr hellen Raum arbeitest: schwarze Ränder und keine blassen Töne.",
          "Admins legen unter Verwaltung › Allgemein beim Branding den Standard für alle fest, auch für die Anmeldeseite. Dort können sie die eigene Wahl auch für alle abschalten.",
        ],
        images: [
          {
            file: "0.265.0-farbthemes.webp",
            alt: "Konto, Darstellung: fünf Karten Werkbank, Petrol, Graphit, Aubergine und Hoher Kontrast, jede mit Vorschau hell und dunkel; Petrol ist gewählt",
            caption: "Farben unter Konto › Darstellung",
          },
        ],
      },
    ],
  },
  {
    version: "0.264.0",
    date: "2026-12-09",
    summary:
      "Konten ohne Stelle: Testkonten, Admin-Konten, Dienstkonten und Postfächer in der Lizenzverwaltung einordnen.",
    sections: [
      {
        area: "Lizenzverwaltung",
        entries: [
          "Neue Seite „Konten ohne Stelle“: Sie zeigt jedes Konto aus Entra, das weder auf einer Stelle noch in einem Kontingent steht, zum Beispiel Testkonten, Admin-Konten der IT, Dienstkonten oder Raumpostfächer.",
          "Du ordnest jedes Konto ein: Art, Grund, zuständige Person, ein Datum für die erneute Prüfung und ob es eine Lizenz haben soll. Passt der Name zu einem Muster, schlägt die Werkbank die Art schon vor; mehrere Konten ordnest du auf einmal ein.",
          "Ein neues Konto ohne Stelle und eine fällige Prüfung meldet die Glocke; offene Konten stehen in deinen Aufgaben.",
          "Die Arten und ihre Namensmuster legst du unter Lizenzverwaltung › Einstellungen fest.",
          "Konten, die eine Lizenz haben sollen, meldet der Abgleich nicht mehr als „ohne Stelle“.",
          "Auch IT-Admins sehen die Seite und dürfen einordnen.",
        ],
        images: [
          {
            file: "0.264.0-konten-ohne-stelle.webp",
            alt: "Seite Konten ohne Stelle mit geöffnetem Blatt für das Konto Scanner Flur: Anmeldename, Lizenzgruppe E3 full und Vorschlag Dienstkonto",
            caption: "Konten ohne Stelle mit Prüfblatt und Vorschlag",
          },
        ],
      },
    ],
  },
  {
    version: "0.263.0",
    date: "2026-12-09",
    summary: "Ruhigere Listen: Titel klickbarer Zeilen halbfett statt unterstrichen.",
    sections: [
      {
        area: "Werkbank",
        entries: [
          "In allen Listen, in denen ein Klick auf die Zeile das Detail öffnet, steht der Titel jetzt halbfett und ohne Unterstrich. Unterstrichen wird er erst, wenn du mit der Maus über die Zeile fährst oder ihn mit der Tastatur ansteuerst.",
        ],
        images: [
          {
            file: "0.263.0-zeilentitel-vorher.webp",
            label: "Vorher",
            alt: "Liste der NetBird-Bereiche Alle Gruppen, Beleuchtung und IT: Namen dünn und unterstrichen",
            caption: "Vorher: dünn und unterstrichen",
          },
          {
            file: "0.263.0-zeilentitel-nachher.webp",
            label: "Nachher",
            alt: "Dieselbe Liste: Namen halbfett in Linkfarbe, ohne Unterstrich",
            caption: "Nachher: halbfett, ohne Unterstrich",
          },
        ],
      },
    ],
  },
  {
    version: "0.262.0",
    date: "2026-12-09",
    summary:
      "Ein gemeinsamer Stellenplan für IT-Bestand und Lizenzverwaltung, ein Abgleich mit der Personalliste und Highlights an ihrer Version.",
    sections: [
      {
        area: "IT-Bestand und Lizenzverwaltung",
        entries: [
          "Wichtig für die Verwaltung: Lege vor dem Update eine Datensicherung an. Das Update legt die Stellenpläne zusammen; zurück geht es nur über die Sicherung.",
          "IT-Bestand und Lizenzverwaltung nutzen jetzt dieselben Stellen. Nummer, Bezeichnung, Abteilung, Beschäftigungsgruppe, Person und Notiz gelten in beiden Bereichen. Geräte und Arbeitsplätze pflegt weiter der IT-Bestand, Pakete die Lizenzverwaltung.",
          "Beim Update hat die Werkbank nur verbunden, was sicher zusammengehört: von Hand verknüpfte Stellen und Stellen mit derselben Person. Alle übrigen Stellen der Lizenzverwaltung bekommen eine eigene Nummer. Gelöscht wurde nichts.",
          "Was du entscheiden musst, steht unter „Zusammenführung prüfen“ (in der Lizenzverwaltung und im IT-Bestand unter „Verwaltung“). Dort führst du zwei Stellen derselben Person zusammen, wählst für eine Kostenstelle die Abteilung, benennst eine neue Abteilung um oder lässt etwas bewusst so. Solange etwas offen ist, steht eine Aufgabe auf der Startseite.",
          "Es gibt nur noch einen Abgleich mit der Personalliste, in beiden Bereichen derselbe. Personen ohne Konto in Entra stehen jetzt mit ihrem Namen auf der Stelle, Zeilen ohne Namen werden freie Stellen.",
          "Im IT-Bestand sind Stellen ohne Konto, an denen weder Arbeitsplatz noch Hardware hängt, ausgeblendet. „Ausgeblendete zeigen“ neben der Suche blendet sie ein.",
        ],
        images: [
          {
            file: "0.262.0-zusammenfuehrung.webp",
            label: "Neu",
            alt: "Seite Zusammenführung prüfen mit offenem Blatt: Ina Beispiel steht auf zwei Stellen, ST-031 und ST-032 nebeneinander mit Abteilung, Geräten und Paketen, darunter „Welche Stelle bleibt?“",
            caption: "Zusammenführung prüfen",
          },
          {
            file: "0.262.0-stelle-gemeinsam.webp",
            label: "Neu",
            alt: "Stelle ST-031 in der Lizenzverwaltung: oben „Im IT-Bestand: 0 Arbeitsplätze, 0 Geräte“ mit Link, darunter Abteilung als Auswahl statt Organisation und Kostenstelle",
            caption: "Dieselbe Stelle in der Lizenzverwaltung",
          },
        ],
      },
      {
        area: "Lizenzverwaltung",
        entries: [
          "Organisationen gibt es nicht mehr. In der Liste der Stellen filterst, sortierst und gruppierst du nach Abteilung. Die Übersicht zeigt die Lizenzen je Abteilung.",
          "Kontingente hängen jetzt an einer Abteilung und stehen nach Abteilung gruppiert auf einer Seite. Kontingente einer früheren Organisation hängen an einer Abteilung mit deren Namen.",
          "Im Detail einer Stelle siehst du, was der IT-Bestand an ihr hat, mit einem Link dorthin. Der Verlauf zeigt Einträge aus beiden Bereichen.",
          "Löschst du eine Stelle, ist sie im ganzen Stellenplan weg. Hat sie im IT-Bestand noch Geräte, Arbeitsplätze oder Ausgaben, geht das nicht.",
        ],
      },
      {
        area: "Neuigkeiten",
        entries: [
          "„Highlights ansehen“ steht jetzt im Abschnitt der Version, zu der die Folien gehören. Ganz oben steht die Karte nur, solange dieses Release das neueste ist.",
        ],
      },
    ],
  },
  {
    version: "0.261.0",
    date: "2026-12-08",
    summary: "Lesemodus jetzt auch in IT-Projekten und in Prüfblättern.",
    sections: [
      {
        area: "Werkbank",
        entries: [
          "In IT-Projekten gibt es den Lesemodus auf den Reitern „Übersicht“ und „Jour Fixe“. Wechselst du auf einen Reiter zum Arbeiten, endet er von selbst.",
          "In Prüfblättern (zum Beispiel bei Änderungen in NetBird) steht oben „Lesemodus“. Das Blatt nimmt dann die ganze Breite ein, die Gegenüberstellung von Vorher und Nachher hat mehr Platz. Mit „Lesemodus beenden“ kommst du zurück; schließt du das Blatt, endet er ebenfalls.",
        ],
        images: [
          {
            file: "0.261.0-lesemodus-pruefblatt.webp",
            label: "Neu",
            alt: "Prüfblatt zu einer Änderung der Policy pol-beispiel-server im Lesemodus: über die ganze Breite, oben Vorige, Nächste und „Lesemodus beenden“, darunter die Tabelle Vorher und Nachher",
            caption: "Prüfblatt im Lesemodus",
          },
        ],
      },
    ],
  },
  {
    version: "0.260.0",
    date: "2026-12-08",
    summary:
      "Zabbix: neue Stufe „Pflegen“ – wer sie im Bereich hat, ändert dessen Hostgruppen und Präfixe selbst.",
    sections: [
      {
        area: "IT-Monitoring",
        entries: [
          "Für Monitoring-Bereiche gibt es neben „Lesen“ und „Nur Berichte“ die Stufe „Pflegen“. Sie zeigt alles wie „Lesen“ und erlaubt dazu, die Hostgruppen und Präfixe des Bereichs zu ändern. In der Übersicht steht dafür unter der Auswahl „Bereich … pflegen“.",
          "Neu dazukommen darf nur, was zu keinem anderen Bereich gehört; sonst nennt die Werkbank den Grund. Name, Freigaben, Benachrichtigung und Löschen bleiben beim System-Admin. Die Seite ist dieselbe wie bei NetBird.",
        ],
        images: [
          {
            file: "0.260.0-zabbix-bereich-pflegen.webp",
            label: "Neu",
            alt: "Seite „Bereich pflegen“ in Zabbix für den Bereich Haustechnik mit dem Feld „Hostgruppe hinzufügen“ und den Präfixen Gebäude- und USV-, darunter Speichern und Verwerfen",
            caption: "Bereich pflegen mit „Pflegen“",
          },
        ],
      },
    ],
  },
  {
    version: "0.259.0",
    date: "2026-12-08",
    summary:
      "Neu: „Breiter“ für mehr Platz auf großen Bildschirmen und ein Lesemodus auf Leseseiten.",
    sections: [
      {
        area: "Werkbank",
        entries: [
          "Unter Konto › Darstellung wählst du jetzt die Breite: „Normal“ oder „Breiter“. Mit „Breiter“ bekommen Tabellen, Matrizen und Übersichten auf großen Bildschirmen deutlich mehr Platz; Texte behalten ihre Lesebreite. Im Kontomenü oben rechts schaltest du das auch direkt mit „Breiter“ um. Die Wahl gilt für diesen Browser.",
          "Auf Seiten, die du vor allem liest (Doku-Seiten, Handbuch, Neuigkeiten und Tickets), steht oben „Lesemodus“. Er blendet Menü und Werkzeuge aus und zeigt den Inhalt mittig mit etwas größerer Schrift. Esc oder „Lesemodus beenden“ bringt dich zurück; wechselst du die Seite, endet er von selbst.",
        ],
        images: [
          {
            file: "0.259.0-breite-vorher.webp",
            label: "Vorher",
            alt: "Audit-Log auf einem breiten Bildschirm in normaler Breite: Die Tabelle endet weit vor dem rechten Rand, die Details brechen um",
            caption: "Normale Breite",
          },
          {
            file: "0.259.0-breite-nachher.webp",
            label: "Nachher",
            alt: "Dasselbe Audit-Log mit „Breiter“: Die Tabelle nutzt fast die ganze Breite, die Details passen in eine Zeile",
            caption: "Mit „Breiter“",
          },
          {
            file: "0.259.0-lesemodus.webp",
            label: "Neu",
            alt: "Handbuch-Thema „Benachrichtigungen“ im Lesemodus: ohne Menü links, Text mittig, oben der Knopf „Lesemodus beenden“",
            caption: "Lesemodus im Handbuch",
          },
        ],
      },
    ],
  },
  {
    version: "0.258.0",
    date: "2026-12-08",
    summary: "NetBird: Wer in einem Bereich bestätigt, pflegt dessen Gruppen und Präfixe selbst.",
    sections: [
      {
        area: "IT-Monitoring",
        entries: [
          "Hast du in einem NetBird-Bereich „Bestätigen“, steht oben auf den Seiten von NetBird unter der Auswahl „Bereich … pflegen“. Dort ergänzt oder entfernst du Gruppen, Präfixe für Gruppen und Präfixe für Policies.",
          "Neu dazukommen darf nur, was zu keinem anderen Bereich gehört. Gruppen anderer Bereiche stehen nicht zur Wahl, und trifft ein Präfix fremde Gruppen oder überschneidet es sich mit dem eines anderen Bereichs, nennt die Werkbank den Grund. Name, Freigaben und Löschen bleiben bei der NetBird-Verwaltung.",
        ],
        images: [
          {
            file: "0.258.0-netbird-bereich-pflegen.webp",
            label: "Neu",
            alt: "Seite „Bereich pflegen“ für den Bereich Team IT mit der gewählten Gruppe grp-beispiel-it, dem Präfix grp-beispiel-ro für Gruppen und dem Präfix pol-beispiel-it für Policies, darunter Speichern und Verwerfen",
            caption: "Bereich pflegen mit „Bestätigen“",
          },
        ],
      },
    ],
  },
  {
    version: "0.257.1",
    date: "2026-12-08",
    summary: "ACL-Simulator: Der Kopf der Matrix verdeckt keine Zeile mehr.",
    sections: [
      {
        area: "IT-Tools",
        entries: [
          "Im ACL-Simulator lag der Kopf der Matrix (Ordner und Personen) zu weit unten und verdeckte die erste Zeile. Jetzt steht er darüber und bleibt beim Scrollen oben in der Tabelle stehen.",
        ],
      },
    ],
  },
  {
    version: "0.257.0",
    date: "2026-12-08",
    summary: "Neue Rückmeldungen stehen jetzt unter „Meine Aufgaben“.",
    sections: [
      {
        area: "Werkbank",
        entries: [
          "Für Werkbank-Admins steht unter „Meine Aufgaben“ und auf der Startseite „Neue Rückmeldungen sichten“ mit der Zahl der neuen Rückmeldungen. Sobald du den Stand einer Rückmeldung änderst, zählt sie nicht mehr mit.",
        ],
      },
    ],
  },
  {
    version: "0.256.0",
    date: "2026-12-08",
    summary:
      "Tickets: Beim Verschieben in einen anderen Bereich gibt es eine Übergabenotiz, und der neue Bereich erfährt davon.",
    sections: [
      {
        area: "Tickets",
        entries: [
          "Verschiebst du ein Ticket in einen anderen Bereich, kannst du im Dialog eine Übergabenotiz schreiben. Sie steht danach als interne Notiz im Ticket, gleich unter „Verschoben“.",
          "Ist das Ticket im neuen Bereich niemandem zugewiesen, bekommen dort alle mit „Bearbeiten“ eine Benachrichtigung, du selbst nicht. Bei „Reihum“ bekommt die neue zuständige Person wie gewohnt „Ein Ticket wurde dir zugewiesen“.",
        ],
        images: [
          {
            file: "0.256.0-ticket-verschieben-vorher.webp",
            label: "Vorher",
            alt: "Dialog „Ticket nach Haustechnik verschieben?“ nur mit Hinweistext und den Knöpfen Abbrechen und Verschieben",
            caption: "Verschieben ohne Notiz",
          },
          {
            file: "0.256.0-ticket-verschieben-nachher.webp",
            label: "Nachher",
            alt: "Derselbe Dialog mit dem Feld „Übergabenotiz (freiwillig)“ und dem Text „Gehört zur Haustechnik, Thermostat im Büro 2 prüfen.“",
            caption: "Übergabenotiz beim Verschieben",
          },
        ],
      },
    ],
  },
  {
    version: "0.255.0",
    date: "2026-12-08",
    summary: "Tickets: Kategorien, Lösungsarten und leere Bereiche lassen sich löschen.",
    sections: [
      {
        area: "Tickets",
        entries: [
          "Unter Einstellungen › Arbeit hat jede Kategorie und jede Lösungsart jetzt „Löschen“. Hängen schon Tickets daran, wählst du im Dialog einen Ersatz aus demselben Bereich. Die Tickets bekommen ihn, und im Verlauf steht ein Eintrag dazu.",
          "Die Ticket-Verwaltung kann unter „Bereiche verwalten“ einen Bereich ohne Tickets löschen. Zur Sicherheit tippst du seinen Namen ein. Einen Bereich mit Tickets kannst du weiter nur abschalten.",
        ],
        images: [
          {
            file: "0.255.0-ticket-kategorien-vorher.webp",
            label: "Vorher",
            alt: "Liste der Kategorien Drucker, Netzwerk, Sonstiges und Zugang, je mit Priorität und Schalter „aktiv“, ohne Möglichkeit zum Löschen",
            caption: "Kategorien ließen sich nur abschalten",
          },
          {
            file: "0.255.0-ticket-kategorien-nachher.webp",
            label: "Nachher",
            alt: "Dieselbe Liste der Kategorien, jede Zeile hat zusätzlich „Löschen“",
            caption: "„Löschen“ an jeder Kategorie und Lösungsart",
          },
          {
            file: "0.255.0-ticket-kategorien-dialog.webp",
            label: "Neu",
            alt: "Dialog „Kategorie Drucker löschen?“: 2 Tickets haben die Kategorie, Auswahl „Neue Kategorie für diese Tickets“ mit Netzwerk",
            caption: "Ersatz wählen, wenn Tickets daran hängen",
          },
        ],
      },
    ],
  },
  {
    version: "0.254.1",
    date: "2026-12-08",
    summary: "Handbuch: Themen zu den Tickets öffnen wieder.",
    sections: [
      {
        area: "Handbuch",
        entries: [
          "Manche Themen im Handbuch, vor allem zu den Tickets, standen im Menü, ließen sich aber nicht öffnen. Das ist behoben, und die Suche im Handbuch findet sie jetzt auch.",
        ],
      },
    ],
  },
  {
    version: "0.254.0",
    date: "2026-12-08",
    summary: "NetBird: Policies kommen jetzt auch aus den Bereichen.",
    sections: [
      {
        area: "IT-Monitoring",
        entries: [
          "In NetBird › Bereiche gibt es je Bereich „Präfixe für Policies“: Alle Policies, deren Name so beginnt, gehören zum Bereich, auch neue. Beim Tippen siehst du, welche Policies das Präfix heute trifft.",
          "Überwacht wird jetzt jede Policy, deren Name auf ein solches Präfix passt oder die eine Gruppe eines Bereichs nutzt. Wer im Bereich „Bestätigen“ hat, bestätigt ihre Änderungen.",
          "Unter Verwaltung › NetBird entfallen die Präfixe für Policies und die beiden Schalter dazu. Deine bisherigen Policy-Präfixe stehen nach dem Update im Bereich „Überwachte Gruppen“.",
        ],
        images: [
          {
            file: "0.254.0-netbird-verwaltung-vorher.webp",
            label: "Vorher",
            alt: "Verwaltung NetBird mit Feld „Präfixe für Policies“ und zwei Schaltern für die Überwachung von Policies",
            caption: "Policy-Präfixe und Schalter in der Verwaltung",
          },
          {
            file: "0.254.0-netbird-verwaltung-nachher.webp",
            label: "Nachher",
            alt: "Verwaltung NetBird nur noch mit Hinweis, dass Gruppen und Policies aus den NetBird-Bereichen kommen",
            caption: "Gruppen und Policies kommen aus den Bereichen",
          },
          {
            file: "0.254.0-netbird-bereich-policies.webp",
            label: "Neu",
            alt: "Bereich bearbeiten, Abschnitt Policies mit dem Präfix pol-beispiel- und der Liste der sechs Policies, die es heute trifft",
            caption: "Präfixe für Policies je Bereich",
          },
        ],
      },
    ],
  },
  {
    version: "0.253.0",
    date: "2026-12-08",
    summary: "Einheitliche Zurück-Links oben auf der Seite; Bilder in den Neuigkeiten.",
    sections: [
      {
        area: "Bedienung",
        entries: [
          "Der Weg zurück, etwa von „Bereiche verwalten“ zu den Einstellungen oder von einem Gerät zur Liste, steht jetzt überall gleich ganz oben über der Überschrift: Pfeil und Ziel, ohne Unterstrich, mit großer Klickfläche.",
          "Am Handy heißt „Zur Liste“ jetzt nach dem Ziel, zum Beispiel „Alle Rechnungen“ oder „Alle Ausleihen“.",
        ],
        images: [
          {
            file: "0.253.0-zurueck-vorher.webp",
            label: "Vorher",
            alt: "Seite Bereiche verwalten mit kleinem unterstrichenem Link „Zurück zu den Einstellungen“ zwischen Beschreibung und Knopf",
            caption: "Link zwischen Beschreibung und Inhalt",
          },
          {
            file: "0.253.0-zurueck-nachher.webp",
            label: "Nachher",
            alt: "Seite Bereiche verwalten mit dem Link „Einstellungen“ und Pfeil ganz oben über der Überschrift",
            caption: "Link ganz oben über der Überschrift",
          },
        ],
      },
      {
        area: "Neuigkeiten",
        entries: [
          "Ändert sich die Bedienung, zeigen die Neuigkeiten jetzt Bilder vorher und nachher. Ein Klick zeigt ein Bild groß.",
        ],
      },
    ],
  },
  {
    version: "0.252.0",
    date: "2026-12-08",
    summary: "Berechtigungen: Jede Stufe erklärt, was sie darf.",
    sections: [
      {
        area: "Verwaltung",
        entries: [
          "Unter Verwaltung › Berechtigungen steht unter jedem Bereich jetzt, was die gewählte Stufe darf. Stellst du die Stufe um, siehst du die neue Beschreibung sofort.",
          "„Stufen im Überblick“ zeigt alle Stufen eines Bereichs untereinander. Das gilt für Personen und für Profile.",
          "Dieselben Beschreibungen findest du im Handbuch unter „Berechtigungen“.",
        ],
      },
    ],
  },
  {
    version: "0.251.0",
    date: "2026-12-07",
    summary:
      "Tickets: Volle Postfächer werden nicht mehr nachgeholt; „Bereiche verwalten“ als Knopf.",
    sections: [
      {
        area: "Tickets",
        entries: [
          "Neu unter E-Mail › Eingang: „Mails ab“. Mails, die vorher im Postfach eingegangen sind, lässt die Werkbank liegen: Sie werden kein Ticket, nicht verschoben und nicht gelöscht.",
          "Trägst du ein Postfach neu ein oder wechselst es, steht „Mails ab“ automatisch auf jetzt. Willst du ältere Mails nachholen, stellst du ein früheres Datum ein.",
          "Für Mails, die älter als 24 Stunden sind, geht keine Eingangsbestätigung mehr raus.",
          "„Verbindung prüfen“ zeigt dir jetzt, wie viele Mails im Posteingang liegen und wie viele davon übernommen würden.",
          "„Bereiche verwalten“ ist jetzt ein Knopf oben rechts in den Einstellungen.",
        ],
      },
    ],
  },
  {
    version: "0.250.0",
    date: "2026-12-07",
    summary:
      "Bereiche in NetBird und Zabbix auch über Präfixe; NetBird überwacht die Gruppen der Bereiche.",
    sections: [
      {
        area: "IT-Monitoring",
        entries: [
          "In NetBird › Bereiche und Zabbix › Bereiche wählst du Gruppen jetzt auch über Präfixe: Alle Gruppen, deren Name so beginnt, gehören zum Bereich, auch neue. Mehrere Präfixe und einzelne Gruppen lassen sich mischen.",
          "Beim Eintippen eines Präfixes siehst du gleich, welche Gruppen es heute trifft. Groß- und Kleinschreibung zählt nicht.",
          "NetBird überwacht unter Gruppen & Policies jetzt die Gruppen deiner Bereiche. Das eigene Feld für Gruppen-Präfixe in der Verwaltung entfällt.",
          "Deine bisherigen Gruppen-Präfixe stehen nach dem Update im Bereich „Überwachte Gruppen“. Ihn sehen zunächst nur System-Admins; du kannst ihn umbenennen, aufteilen oder freigeben.",
        ],
      },
    ],
  },
  {
    version: "0.249.0",
    date: "2026-12-07",
    summary:
      "Tickets: Assistent zum Anlegen neuer Bereiche mit den Befehlen zum Freigeben des Postfachs.",
    sections: [
      {
        area: "Tickets",
        entries: [
          "Neue Bereiche legst du unter „Bereiche verwalten“ mit einem Assistenten an: Bereich, Postfach, Rollen, Befehle und Anlegen.",
          "Der Assistent sucht das Postfach in Entra und sagt dir, ob es fehlt oder schon von einem anderen Bereich genutzt wird.",
          "Er zeigt dir ein kurzes PowerShell-Skript zum Kopieren, das das Postfach in die Gruppe der Ticket-Postfächer aufnimmt. Die Werkbank führt es nicht selbst aus.",
          "Mit „Verbindung prüfen“ siehst du nach dem Anlegen, ob die Werkbank das Postfach erreicht. Das geht auch später im Bereich unter „Allgemein“.",
          "Wechselst du das Postfach eines Bereichs, zeigt „Befehle anzeigen“ auch den Befehl, das alte Postfach aus der Gruppe zu nehmen.",
          "Den Namen der Gruppe der Ticket-Postfächer trägst du einmal unter „Bereiche verwalten“ ein.",
        ],
      },
    ],
  },
  {
    version: "0.248.1",
    date: "2026-12-07",
    summary: "IT-Monitoring: Zabbix-Seiten und die Pflege der Bereiche sauberer dargestellt.",
    sections: [
      {
        area: "IT-Monitoring",
        entries: [
          "Die Auswahl „Bereich“ steht in Hosts und Berichten jetzt in der Filterleiste und sieht auf den anderen Seiten genauso aus.",
          "Leere Hinweise wie „Keine Wartungen.“ und die Zahl der Hosts haben wieder Abstand zum Rand.",
          "Tabellen in Zabbix zeigen die erste Spalte ohne grauen Hintergrund, die Spaltenköpfe der Hosts stehen auf einer Höhe.",
          "In der Pflege der Bereiche haben Kästchen Abstand zum Text, die Auswahl „Recht“ und die Knöpfe zum Entfernen sehen aus wie im Rest der Werkbank.",
        ],
      },
    ],
  },
  {
    version: "0.248.0",
    date: "2026-12-07",
    summary:
      "IT-Monitoring: NetBird nach Bereichen aufteilen, mit Lesen und Bestätigen je Bereich.",
    sections: [
      {
        area: "IT-Monitoring",
        entries: [
          "NetBird lässt sich in Bereiche aufteilen, zum Beispiel einen für die IT und einen für eine andere Abteilung. Ein Bereich besteht aus Gruppen aus NetBird.",
          "Wer die Stufe „Je Bereich“ hat, sieht in Übersicht, Peers, Netze & Dienste, Richtlinien und Gruppen & Policies nur, was zu seinen Bereichen gehört. Oben wählst du den Bereich, wenn du mehrere hast.",
          "Änderungen an Gruppen und Policies bestätigt, wer im Bereich „Bestätigen“ hat. Nur diese Personen bekommen die Meldungen zu Änderungen ihres Bereichs.",
          "Mit „Andere Bereiche einsehen“ kannst du auch die Bereiche anderer Teams ansehen, nur lesend. Peers stehen dort nur mit Namen.",
          "Die neue Stufe „System-Admin“ sieht und bestätigt alles und pflegt die Bereiche unter NetBird › Bereiche. Server-Komponenten, Setup-Keys und „Jetzt abrufen“ sieht nur sie.",
          "Bisherige Rechte bleiben erhalten: Sie stehen jetzt im Bereich „Alle Gruppen“. Solange es keine Bereiche gibt, ändert sich nichts.",
        ],
      },
    ],
  },
  {
    version: "0.247.0",
    date: "2026-12-07",
    summary:
      "IT-Monitoring: Zabbix nach Bereichen aufteilen, mit Rechten und Benachrichtigungen je Bereich.",
    sections: [
      {
        area: "IT-Monitoring",
        entries: [
          "Zabbix lässt sich in Monitoring-Bereiche aufteilen, zum Beispiel einen für die IT und einen für eine andere Abteilung. Ein Bereich besteht aus Hostgruppen aus Zabbix.",
          "Wer die Stufe „Je Bereich“ hat, sieht in Übersicht, Hosts, Wartungen und Berichten nur die Hosts seiner Bereiche. Oben auf den Seiten wählst du den Bereich, wenn du mehrere hast.",
          "Mit „Andere Bereiche einsehen“ kannst du auch die Bereiche anderer Teams ansehen, nur lesend. Ein Hinweis zeigt dann, dass du gerade einen fremden Bereich siehst.",
          "Die neue Stufe „System-Admin“ sieht alle Hosts und pflegt die Bereiche unter Zabbix › Bereiche: Hostgruppen, wer den Bereich sieht (Personen oder Profile, „Lesen“ oder „Nur Berichte“) und Benachrichtigungen.",
          "Je Bereich lässt sich einschalten, dass alle mit „Lesen“ bei neuen Warnungen ab einem Schweregrad eine Benachrichtigung bekommen.",
          "Bisherige Rechte bleiben erhalten: Sie stehen jetzt im Bereich „Alle Hostgruppen“. Solange es keine Bereiche gibt, ändert sich nichts.",
        ],
      },
    ],
  },
  {
    version: "0.246.0",
    date: "2026-12-07",
    summary: "IT-Bestand: Verleih, Ausgabe und Rückgabe mit Tickets verknüpfen.",
    sections: [
      {
        area: "IT-Bestand",
        entries: [
          "Verleih, Ausgabe und Rückgabe lassen sich mit Tickets verknüpfen. Beim Anlegen wählst du das Ticket im neuen Feld „Ticket“; ohne Eingabe stehen die offenen Tickets der Person oben.",
          "Im Detail eines Vorgangs siehst du unter „Tickets“ alle verknüpften Tickets und verknüpfst weitere oder löst eine Verknüpfung.",
          "Ist ein Vorgang fertig und das Ticket noch offen, kannst du das Ticket direkt als gelöst markieren.",
          "In den Listen steht die Ticketnummer an jedem Vorgang. Du kannst nach „T-123“ suchen und nach „mit Ticket“ oder „ohne Ticket“ filtern.",
        ],
      },
      {
        area: "Tickets",
        entries: [
          "Im Ticket zeigt der Kasten „Vorgänge im IT-Bestand“, welche Verleihe, Ausgaben und Rückgaben dazugehören und wie weit sie sind.",
          "Mit Rechten im IT-Bestand legst du dort direkt einen Verleih, eine Ausgabe oder eine Rückgabe an. Ticket und Person sind schon eingetragen.",
          "Wird verknüpft, gelöst oder ist der Vorgang fertig, steht eine interne Notiz im Ticket. Sie geht nicht an den Melder.",
        ],
      },
    ],
  },
  {
    version: "0.245.1",
    date: "2026-12-07",
    summary:
      "Verwaltung: „Erneut anmelden“ erscheint jetzt auch, wenn eine Seite nicht laden kann.",
    sections: [
      {
        area: "Verwaltung",
        entries: [
          "Ist deine Anmeldung zu alt, zeigen auch FortiGate, NetBird, die Verbindungen und der Excel-Export der Berechtigungen oben den Hinweis mit „Erneut anmelden“. Danach landest du wieder auf derselben Seite.",
        ],
      },
    ],
  },
  {
    version: "0.245.0",
    date: "2026-12-07",
    summary:
      "Berechtigungen mit Profilen: Rechte für ganze Gruppen auf einmal pflegen, Ausnahmen je Person.",
    sections: [
      {
        area: "Verwaltung",
        entries: [
          "Unter Berechtigungen gibt es jetzt Profile, zum Beispiel „IT-Team“ oder „Controlling“. Ein Profil legt die Stufe für jeden Bereich fest, und du weist es Personen zu. Wer mehrere Profile hat, bekommt je Bereich die höchste Stufe.",
          "Braucht eine Person etwas anderes, stellst du bei ihr eine Abweichung ein, gern mit Begründung. Woher jede Stufe kommt, siehst du an der Farbe des Profils oder am Punkt für eine Abweichung.",
          "Bevor du ein Profil änderst, zeigt die Werkbank, wer welche Stufe gewinnt oder verliert. Löschst du ein Profil, behalten alle ihre Stufen.",
          "Neu ist auch „Wer darf was?“: Je Bereich siehst du alle Personen mit Stufe und Herkunft, alles auch als Excel-Datei.",
          "Deine bisherigen Rechte bleiben unverändert.",
        ],
      },
    ],
  },
  {
    version: "0.244.1",
    date: "2026-12-06",
    summary: "Doku: Inhalt und Kommentare rechts einzeln auf- und zuklappen.",
    sections: [
      {
        area: "Dokumentation",
        entries: [
          "„Auf dieser Seite“ und „Kommentare“ klappst du mit einem Klick auf die Überschrift zu oder auf. Ist nur einer offen, bekommt er die ganze Höhe der Leiste.",
        ],
      },
    ],
  },
  {
    version: "0.244.0",
    date: "2026-12-06",
    summary:
      "Neu: „Was ist neu“ nach der Anmeldung und ein Hinweis auf neue Versionen unten rechts.",
    sections: [
      {
        area: "Werkbank",
        entries: [
          "Nach größeren Releases erklärt „Was ist neu“ nach der Anmeldung die wichtigsten Neuerungen in ein paar Folien mit Grafik, nur zu den Bereichen, die du nutzt.",
          "„Später“ zeigt das Fenster bei der nächsten Anmeldung wieder. In den Neuigkeiten öffnest du die Folien jederzeit mit „Highlights ansehen“.",
          "Gibt es eine neue Version, erscheint unten rechts eine kleine Karte statt eines Bands über der Seite.",
        ],
      },
      {
        area: "Verwaltung",
        entries: [
          "Unter Berechtigungen lassen sich die Release Notes für einzelne Personen ausschalten.",
        ],
      },
    ],
  },
  {
    version: "0.243.0",
    date: "2026-12-06",
    summary:
      "Doku: Diagramme zeigen auch beim Bearbeiten nur die Grafik, den Code blendest du ein.",
    sections: [
      {
        area: "Dokumentation",
        entries: [
          "Mermaid-Diagramme zeigen jetzt auch beim Bearbeiten nur die Grafik. Der Code erscheint, solange du darin schreibst, und „Code anzeigen“ blendet ihn je Diagramm ein und aus.",
        ],
      },
    ],
  },
  {
    version: "0.242.0",
    date: "2026-12-06",
    summary: "Doku: Inhalt der Seite immer rechts im Blick, neuer Baustein „Inhaltsverzeichnis“.",
    sections: [
      {
        area: "Dokumentation",
        entries: [
          "Rechts neben dem Text steht jetzt immer „Auf dieser Seite“ mit allen Überschriften. Ein Klick springt dorthin, der aktuelle Abschnitt ist hervorgehoben.",
          "Die Kommentare stehen darunter, „Seite und Versionen“ klappst du bei Bedarf auf. Am Tablet und Handy findest du beides unter „Inhalt und Kommentare“.",
          "Mit „/inh“ fügst du ein Inhaltsverzeichnis in die Seite ein, auf Wunsch nummeriert.",
        ],
      },
    ],
  },
  {
    version: "0.241.0",
    date: "2026-12-06",
    summary:
      "Software komplett: Nachweise, außer Betrieb nehmen, Zertifikate und Hinweise in der Glocke.",
    sections: [
      {
        area: "IT-Bestand",
        entries: [
          "Im neuen Reiter „Nachweise“ legst du Lizenznachweise, den AV-Vertrag, Angebote, Mails oder die Kündigungsbestätigung ab.",
          "„Außer Betrieb nehmen“ zeigt vorher, was noch offen ist, etwa ein laufender Vertrag. Die Nutzerlisten werden nach 12 Monaten geleert. Löschen geht nur bei Software ohne Verknüpfungen.",
          "Mit der App-ID siehst du die Zertifikate und Secrets der Unternehmens-App in Entra.",
        ],
      },
      {
        area: "Benachrichtigungen",
        entries: [
          "Mit „Software verwalten“ meldet die Glocke Kündigungsfristen, ablaufende Zertifikate und neue Abweichungen mit Entra.",
        ],
      },
    ],
  },
  {
    version: "0.240.0",
    date: "2026-12-06",
    summary: "Software an Tickets, in der Doku und als Modul in IT-Projekten.",
    sections: [
      {
        area: "IT-Bestand",
        entries: [
          "Im Ticket schlägt die Werkbank passende Software vor, nur aus Name und Stichwörtern. Du verknüpfst das Paket oder einen Bestandteil.",
          "Der neue Reiter „Tickets & Projekte“ an der Software zeigt Tickets, Projekte und Doku-Seiten, die auf sie verweisen.",
        ],
      },
      {
        area: "IT-Projekte",
        entries: [
          "Neues Modul „Software“: Software verknüpfen, die das Projekt einführt, ablöst oder ändert, mit Lizenzen, Vertrag und Ansprechpartnern aus dem IT-Bestand.",
          "Nach dem Projektabschluss schlägt die Werkbank vor, Software in oder außer Betrieb zu nehmen.",
        ],
      },
      {
        area: "Dokumentation",
        entries: ["Verweise auf Software und Bestandteile lassen sich in Seiten einfügen."],
      },
    ],
  },
  {
    version: "0.239.0",
    date: "2026-12-06",
    summary: "Software: Nutzerlisten, Abgleich mit Entra-Gruppen und Kosten je Abteilung.",
    sections: [
      {
        area: "IT-Bestand",
        entries: [
          "Im Reiter „Nutzer & Lizenzen“ pflegst du je Kontingent, wer eine Lizenz hat.",
          "Eingetragene Entra-Gruppen gleicht die Werkbank stündlich mit der Nutzerliste ab. Abweichungen klärst du in einem Prüfblatt oder lässt sie bewusst mit Grund stehen. In Entra ändert die Werkbank nichts.",
          "„Kosten je Abteilung“ rechnet die Lizenzkosten nach den Stellen im IT-Bestand auf. Tabelle und Software-Liste lassen sich als Excel herunterladen.",
        ],
      },
    ],
  },
  {
    version: "0.238.0",
    date: "2026-12-06",
    summary: "Neu im IT-Bestand: Software mit Lizenzen, Paketen und Verknüpfung zum IT-Budget.",
    sections: [
      {
        area: "IT-Bestand",
        entries: [
          "Neuer Bereich „Software“: Programme, Dienste und Pakete mit Lizenzen, Hersteller, Ansprechpartnern und Stichwörtern für Tickets. Dafür gibt es eigene Rechte „Software lesen“ und „Software verwalten“.",
          "Pakete wie eine Suite haben mehrere Kontingente (zum Beispiel „Alle Apps“) und Bestandteile für die einzelnen Programme.",
          "Je Software verknüpfst du den Vertrag, einen Budgetposten oder „keine Kosten“. Laufzeit, Kündigungsfrist und Kosten kommen dann aus dem IT-Budget.",
          "Die Liste zeigt, wie viele Lizenzen vergeben sind, und filtert zum Beispiel nach naher Kündigungsfrist oder fast vollen Lizenzen.",
        ],
      },
      {
        area: "IT-Budget",
        entries: [
          "Partner, Verträge, Posten und Ansprechpartner, die bei einer Software eingetragen sind, lassen sich nicht mehr versehentlich löschen.",
        ],
      },
    ],
  },
  {
    version: "0.237.0",
    date: "2026-12-06",
    summary: "Doku: Diagramme mit Mermaid.",
    sections: [
      {
        area: "Dokumentation",
        entries: [
          "In der Doku kannst du jetzt Diagramme zeichnen lassen: Über „/“ und „Diagramm“ beschreibst du Abläufe, Zeitpläne, Mindmaps und mehr als Text, die Werkbank zeichnet sie darunter.",
          "Beim Lesen siehst du nur das Diagramm, mit „Code anzeigen“ auch den Text dazu. Gedruckt wird nur das Diagramm.",
          "Zeilenumbrüche in Codeblöcken bleiben jetzt auch in älteren Versionen einer Seite erhalten.",
        ],
      },
    ],
  },
  {
    version: "0.236.1",
    date: "2026-12-05",
    summary: "Sicherheitsprüfung mit kleinen Korrekturen.",
    sections: [
      {
        area: "Sicherheit",
        entries: [
          "Die Werkbank wurde erneut auf Sicherheit geprüft; gefundene Schwächen sind behoben.",
          "Wenn du in einem IT-Projekt Mitglieder oder ihre Rechte änderst, verlangt die Werkbank eine frische Anmeldung, wenn deine letzte länger als 15 Minuten zurückliegt, wie bei Ticket-Bereichen und Doku-Arbeitsbereichen.",
        ],
      },
    ],
  },
  {
    version: "0.236.0",
    date: "2026-12-05",
    summary: "ACL-Simulator: Szenarien speichern, mit Verlauf.",
    sections: [
      {
        area: "IT-Tools",
        entries: [
          "Im ACL-Simulator kannst du deine Szenarien jetzt speichern und später auf jedem Gerät weiterbearbeiten. Nur du siehst sie.",
          "„Verlauf“ zeigt die letzten 20 Stände eines Szenarios; einen alten Stand holst du mit „Zurückholen“ wieder.",
          "Unter „Szenarien“ findest du deine gespeicherten Szenarien und die Beispiele. Hast du noch nicht gespeichert, fragt die Werkbank, bevor du die Seite verlässt.",
          "Wird dein Konto gelöscht, verschwinden deine Szenarien sofort; ist es 30 Tage deaktiviert, ebenfalls.",
        ],
      },
    ],
  },
  {
    version: "0.235.1",
    date: "2026-12-05",
    summary: "Mailadressen ohne Umbruch, Vitrine ohne getrennte Wörter.",
    sections: [
      {
        area: "Profil und Kontakte",
        entries: [
          "Mailadressen stehen jetzt immer in einer Zeile. Ist zu wenig Platz, endet die Adresse mit „…“, und die ganze Adresse siehst du, wenn du mit der Maus darauf zeigst.",
          "Die Namen auf den Schildern in der Vitrine werden nicht mehr getrennt; bei wenig Platz wird die Schrift etwas kleiner.",
        ],
      },
    ],
  },
  {
    version: "0.235.0",
    date: "2026-12-05",
    summary: "ACL-Simulator mit Matrix, Hinweisen, Vorlagen und Übertragen.",
    sections: [
      {
        area: "IT-Tools",
        entries: [
          "Im ACL-Simulator zeigt der Reiter „Matrix“, wer in welchem Ordner was darf. Ein Klick auf ein Feld erklärt dir das Ergebnis, und du kannst die Matrix als Excel-Datei herunterladen.",
          "Der Reiter „Hinweise“ zeigt Stellen, die oft überraschen, zum Beispiel ein Verweigern für alle oder eine Maske, die Rechte abschneidet. Mit „Zur Stelle“ springst du direkt hin.",
          "Neu sind Vorlagen für häufige Fälle wie einen Abteilungsordner nach AGDLP und „Auf Untergeordnete übertragen“ mit Vorher und Nachher für jedes Objekt.",
        ],
      },
    ],
  },
  {
    version: "0.234.0",
    date: "2026-12-05",
    summary: "Neues IT-Tool: ACL-Simulator für Windows- und Linux-Rechte.",
    sections: [
      {
        area: "IT-Tools",
        entries: [
          "Neu unter „Linux und Server“: der ACL-Simulator. Du baust Ordner, Gruppen und Rechte nach und siehst, wer wo was darf – und welcher Eintrag greift, für Windows und für Linux.",
          "Beim Bearbeiten eines Eintrags siehst du sofort, wo er im Baum ankommt, und bekommst den passenden icacls- oder setfacl-Befehl zum Kopieren.",
          "Ein Beispiel ist dabei; eigene Szenarien kannst du als Datei exportieren und wieder importieren. Der Simulator verbindet sich nie mit echten Servern.",
        ],
      },
    ],
  },
  {
    version: "0.233.1",
    date: "2026-12-05",
    summary: "Saubere Umbrüche bei Mailadressen und in der Vitrine.",
    sections: [
      {
        area: "Profil und Kontakte",
        entries: [
          "Lange Mailadressen brechen auf dem Profil, bei Ansprechpartnern und bei Partnern ordentlich um, der Teil nach dem @ bleibt zusammen.",
          "Die Schilder in der Vitrine trennen lange Wörter mit Bindestrich, statt sie abzuschneiden.",
        ],
      },
    ],
  },
  {
    version: "0.233.0",
    date: "2026-12-05",
    summary: "Einheitliche Symbole statt Zeichen wie × oder ‹ auf Knöpfen.",
    sections: [
      {
        area: "Alle Bereiche",
        entries: [
          "Knöpfe zum Schließen, Entfernen, Leeren, Blättern und Hinzufügen zeigen jetzt klare Liniensymbole statt Zeichen wie ×, +, ↑ oder ‹. Sie sehen überall gleich aus, auch im dunklen Thema.",
          "Fährst du mit der Maus über einen Knopf, der nur ein Symbol zeigt, erscheint sein Name.",
        ],
      },
    ],
  },
  {
    version: "0.232.0",
    date: "2026-12-05",
    summary:
      "IT-Projekte mit Zeitplan: Phasen, Vorgänge und Meilensteine auf einer Zeitachse, mit Export.",
    sections: [
      {
        area: "IT-Projekte",
        entries: [
          "Neuer Reiter „Zeitplan“: Phasen, Vorgänge und Meilensteine auf einer Zeitachse, umschaltbar zwischen Wochen, Monaten und Quartalen, mit Jour-Fixe-Terminen. Am Handy als Liste.",
          "Oben siehst du Fortschritt, nächsten Meilenstein, Überfälliges und das voraussichtliche Ende.",
          "Mit „Beginnt nach“ legst du fest, was aufeinander folgt. Passt es nicht, warnt die Werkbank und bietet an, den Eintrag zu verschieben.",
          "Ein Vorgang kann zusätzlich unter „Aufgaben“ stehen; abhaken dort zählt im Zeitplan als erledigt.",
          "„Ursprünglichen Plan festhalten“ zeigt dir später, um wie viele Tage sich etwas verschoben hat.",
          "Export als Excel, als PDF zum Drucken (A4 oder A3 quer) und als Kalenderdatei mit den Meilensteinen.",
        ],
      },
    ],
  },
  {
    version: "0.231.0",
    date: "2026-12-04",
    summary:
      "IT-Projekte mit Projekten im Menü, Rechten je Projekt, Ansprechpartnern aus dem IT-Budget und Nachweisen.",
    sections: [
      {
        area: "IT-Projekte",
        entries: [
          "Deine Projekte stehen jetzt direkt im Menü: laufende unter „Laufend“, abgeschlossene zugeklappt darunter.",
          "Jedes Projekt hat Mitglieder mit Rolle (Projektleitung, Mitarbeit, Lesen) und Rechten je Teil. Neue Projekte sehen nur ihre Mitglieder, bestehende bleiben für alle offen wie bisher.",
          "Die Projektleitung schaltet Budget, Jour Fixe, Aufgaben, Nachweise und Links je Projekt ein oder aus.",
          "Ansprechpartner funktionieren wie bei den Partnern im IT-Budget: intern Personen aus der Werkbank, extern Ansprechpartner der Partner mit Mail und Telefon.",
          "Neuer Reiter „Nachweise“ für Angebote, Beauftragungen, wichtige Mails und Verträge, mit Vorschau für PDF, Bilder und Mails.",
        ],
      },
      {
        area: "IT-Budget",
        entries: [
          "Beim Partner siehst du, in welchen IT-Projekten er verwendet wird. Was ein Projekt nutzt, lässt sich nicht versehentlich löschen.",
        ],
      },
    ],
  },
  {
    version: "0.230.0",
    date: "2026-12-04",
    summary: "Angeheftete und zuletzt besuchte Seiten stehen nur noch im Menü.",
    sections: [
      {
        area: "Startseite",
        entries: [
          "„Angeheftet“ und „Zuletzt besucht“ stehen nicht mehr doppelt auf der Startseite. Du findest sie links im Menü unter Start.",
        ],
      },
    ],
  },
  {
    version: "0.229.0",
    date: "2026-12-04",
    summary: "Neue Startseite mit Überblick und gruppierten Aufgaben, neue Anmeldeseite.",
    sections: [
      {
        area: "Startseite",
        entries: [
          "Die Startseite ist ruhiger aufgebaut: Oben steht ein Überblick, wie viele Bereiche dich brauchen, was eine Frist hat und wie viel seit deinem letzten Besuch neu ist.",
          "„Braucht dich“ ist jetzt in „Mit Frist“, „Für dich“ und „Zum Abarbeiten“ gegliedert. Was eine Frist hat, steht immer oben.",
          "Rechts zeigt „Bereiche im Blick“ den Stand deiner Bereiche, darunter stehen die zuletzt besuchten und die angehefteten Seiten.",
        ],
      },
      {
        area: "Anmelden",
        entries: [
          "Die Anmeldeseite ist neu gestaltet, mit einer kleinen Werkbank, an der die Werkzeuge pendeln.",
          "Nach dem Abmelden bestätigt die Werkbank „Du bist abgemeldet“ und erinnert daran, dass du bei Microsoft noch angemeldet bist.",
        ],
      },
    ],
  },
  {
    version: "0.228.0",
    date: "2026-12-04",
    summary: "Die Werkbank nutzt jetzt PostgreSQL 18.",
    sections: [
      {
        area: "Verwaltung",
        entries: [
          "Die Datenbank der Werkbank läuft jetzt mit PostgreSQL 18. Beim Update zieht die Datenbank über eine Sicherung in die neue Version um; die Datensicherung arbeitet dafür mit den passenden Werkzeugen.",
        ],
      },
    ],
  },
  {
    version: "0.227.0",
    date: "2026-12-04",
    summary:
      "Der Abgleich mit der Personalliste findet mehr Personen und gibt es jetzt auch im IT-Bestand.",
    sections: [
      {
        area: "IT-Bestand",
        entries: [
          "Unter „Verwaltung“ gibt es den „Abgleich Personalliste“: Damit hältst du die Stellen aktuell. Es zählen nur Personen mit Konto in Entra.",
          "Zuerst ordnest du die Kostenstellen den Abteilungen zu. Hat sich nur der Name einer Abteilung geändert, schlägt die Werkbank vor, sie umzubenennen.",
          "Sitzt jemand laut Liste in einer anderen Abteilung, entscheidest du selbst: Stelle anpassen, auf eine freie Stelle umsetzen, neue Stelle oder so lassen. Geräte bleiben an der Stelle.",
        ],
      },
      {
        area: "Lizenzverwaltung",
        entries: [
          "Der Abgleich mit der Personalliste schlägt jetzt auch Personen vor, deren Name in Entra etwas anders geschrieben ist, etwa als Kurzform, Doppelname oder über die Mailadresse. Bei jedem Vorschlag steht, warum er passt.",
          "Wählst du eine Person von Hand, merkt sich die Werkbank das für den nächsten Abgleich. Gemerkte Zuordnungen siehst und vergisst du auf der ersten Seite des Abgleichs.",
        ],
      },
    ],
  },
  {
    version: "0.226.0",
    date: "2026-12-04",
    summary: "Deine Erfolge stehen jetzt in einer Glasvitrine mit sechs Plätzen.",
    sections: [
      {
        area: "Tickets",
        entries: [
          "Unter „Meine Erfolge“ stehen deine ausgestellten Erfolge in einer beleuchteten Glasvitrine, jeder auf einem Sockel mit Schild. Es passen jetzt sechs statt drei hinein.",
          "Ein Klick auf einen Platz zeigt Stufe und Fortschritt. Mit „Nach vorn“ und „Nach hinten“ änderst du die Reihenfolge; auf einem freien Platz stellst du direkt einen Erfolg hinein.",
          "Auf deinem Profil sehen Kolleginnen und Kollegen dieselbe Vitrine in klein.",
          "Im Ticketverlauf steht das Symbol bei „Weiterleiten“ jetzt mittig neben dem Text.",
        ],
      },
    ],
  },
  {
    version: "0.225.2",
    date: "2026-12-04",
    summary: "Im Verlauf der Budget-Statistik bleiben die Linien im gewählten Monat sichtbar.",
    sections: [
      {
        area: "IT-Budget",
        entries: [
          "Fährst du im Verlauf mit der Maus über einen Monat oder wählst ihn, verschwanden dort die Linien. Jetzt bleiben Ist, Vorjahr und Erwartet sichtbar.",
          "„Als Tabelle“ steht jetzt rechts in der Zeile mit den Werten des Monats.",
        ],
      },
    ],
  },
  {
    version: "0.225.1",
    date: "2026-12-04",
    summary: "Kleine Aufräumarbeiten an Farben und Statistik, ohne sichtbare Änderung.",
    sections: [
      {
        area: "Überall",
        entries: [
          "Die Farben in Codeblöcken der Doku und die Größen der Budget-Statistik sind aufgeräumt; sichtbar ändert sich nichts.",
        ],
      },
    ],
  },
  {
    version: "0.225.0",
    date: "2026-12-04",
    summary: "Import-Zeilen prüfst du jetzt im Blatt von rechts.",
    sections: [
      {
        area: "IT-Budget",
        entries: [
          "Im Import-Vorgang stehen die Zeilen als Liste. „Offene Zeilen prüfen“ oder ein Klick auf eine Zeile öffnet sie als Blatt von rechts; nach „Übernehmen und weiter“ oder „Überspringen“ kommt die nächste.",
        ],
      },
    ],
  },
  {
    version: "0.224.0",
    date: "2026-12-04",
    summary: "Eingabemasken sehen überall gleich aus.",
    sections: [
      {
        area: "Überall",
        entries: [
          "Felder in Einstellungen, Tickets, Budget, IT-Bestand, M365, Evergreen, IT-Projekten, IT-Tools und Doku haben dieselbe Beschriftung, Hinweise darunter und Pflichtfelder mit Stern.",
          "Wo es Pflichtfelder gibt, steht oben „Felder mit * sind Pflicht.“",
        ],
      },
    ],
  },
  {
    version: "0.223.0",
    date: "2026-12-04",
    summary: "Mehr Personen mit Bild und Profil, Kopieren überall als kleines Symbol.",
    sections: [
      {
        area: "Microsoft 365",
        entries: [
          "Bei „Geändert von“ stehen Personen mit Bild und Link zum Profil. Änderungen durch eine Anwendung stehen weiter als „Anwendung: …“ da.",
        ],
      },
      {
        area: "Doku",
        entries: ["Im Live-Baustein Tickets steht die zuständige Person mit Bild."],
      },
      {
        area: "IT-Budget und Geräte",
        entries: [
          "„Link kopieren“ im IT-Budget und „Request-ID kopieren“ bei der Gerätezuordnung sind jetzt das kleine Kopier-Symbol hinter dem Wert.",
        ],
      },
    ],
  },
  {
    version: "0.222.0",
    date: "2026-12-04",
    summary:
      "Rückmeldungen lassen sich wieder flüssig tippen, und die Standorte öffnen dort, wo du zuletzt warst.",
    sections: [
      {
        area: "Überall",
        entries: [
          "Beim Schreiben einer Rückmeldung sprang der Cursor nach jedem Buchstaben aus dem Feld. Das ist behoben, auch in anderen Fenstern.",
        ],
      },
      {
        area: "IT-Bestand",
        entries: [
          "Unter „Standorte“ landest du beim zuletzt besuchten Standort, Raum oder Gebäudeabschnitt. Dein Browser merkt ihn sich.",
        ],
      },
    ],
  },
  {
    version: "0.221.0",
    date: "2026-12-04",
    summary: "Tickets, Audit-Log und weitere Listen lassen sich sortieren und gruppieren.",
    sections: [
      {
        area: "Tickets",
        entries: [
          "Neben der Suche wählst du unter „Sortieren“ zum Beispiel Betreff, Priorität oder Frist und unter „Gruppieren“ Status, Priorität, Bereich, Zuständig oder Kategorie. Das gilt für alle Treffer, nicht nur die angezeigten.",
          "Am PC sortiert auch ein Klick auf eine Spaltenüberschrift. Deine Wahl steht in der Adresse und bleibt in diesem Browser gemerkt.",
        ],
      },
      {
        area: "Überall",
        entries: [
          "Auch das Audit-Log, die Zertifikate und Secrets, die M365-Empfehlungen, die Rückmeldungen und der DNS-Abgleich lassen sich jetzt sortieren und gruppieren.",
        ],
      },
    ],
  },
  {
    version: "0.220.1",
    date: "2026-12-04",
    summary: "Lange Tabellen behalten beim Scrollen ihre Spaltenüberschriften.",
    sections: [
      {
        area: "Überall",
        entries: [
          "In langen Listen wie Tickets, Audit-Log, Lizenzen, Budget-Konten und -Importen, NetBird, FortiGate, M365-Snapshots und Zugangsdaten bleibt die Kopfzeile beim Scrollen oben stehen.",
        ],
      },
    ],
  },
  {
    version: "0.220.0",
    date: "2026-12-03",
    summary: "Kopieren geht jetzt überall über ein kleines Symbol direkt hinter dem Wert.",
    sections: [
      {
        area: "Überall",
        entries: [
          "Statt des Knopfs „Kopieren“ steht hinter Werten wie Anmeldename, Gruppenname oder DNS-Werten ein kleines Kopier-Symbol. Zeigst du darauf, steht dort, was kopiert wird.",
          "Nach dem Klick erscheint kurz ein Haken mit „Kopiert“. Klappt es nicht, siehst du ein Warnzeichen.",
          "Auch die IT-Tools kopieren so.",
        ],
      },
    ],
  },
  {
    version: "0.219.1",
    date: "2026-12-03",
    summary: "Kleine Korrektur an Suchfeldern mit Vorschlägen.",
    sections: [
      {
        area: "Überall",
        entries: [
          "Hast du in einem Suchfeld etwas gewählt, zum Beispiel einen Melder oder eine Stelle, steht „Ändern“ jetzt mittig im Feld und nicht mehr oben am Rand.",
        ],
      },
    ],
  },
  {
    version: "0.219.0",
    date: "2026-12-03",
    summary: "Änderungen am Tenant bewertest du jetzt im einheitlichen Blatt.",
    sections: [
      {
        area: "Microsoft 365",
        entries: [
          "Eine Änderung öffnet sich als Blatt von rechts mit Vorher und Nachher nebeneinander; die Liste bleibt ganz zu sehen. Mit ↑↓ blätterst du.",
          "Vor jeder Bewertung fragt die Werkbank kurz nach, danach springt das Blatt zur nächsten Änderung.",
        ],
      },
    ],
  },
  {
    version: "0.218.0",
    date: "2026-12-03",
    summary:
      "Im DNS-Abgleich prüfst du Einträge im einheitlichen Blatt und kannst gewollte Abweichungen bewusst so lassen.",
    sections: [
      {
        area: "IT-Monitoring",
        entries: [
          "Ein Klick auf einen Eintrag im DNS-Abgleich öffnet ein Blatt von rechts: NetBox und öffentlich nebeneinander, Name und Werte zum Kopieren und der Weg nach NetBox.",
          "Admins lassen eine gewollte Abweichung mit einem Grund bewusst so. Sie zählt dann nicht mehr als Problem und meldet sich nicht in der Glocke, bis sich etwas ändert.",
          "Unter „Bewusst so gelassen“ findest du diese Einträge wieder und kannst sie wieder öffnen.",
        ],
      },
    ],
  },
  {
    version: "0.217.0",
    date: "2026-12-03",
    summary:
      "FortiGate-Befunde prüfst du jetzt im einheitlichen Blatt, Ausnahmen heißen „Bewusst so lassen“.",
    sections: [
      {
        area: "FortiGate",
        entries: [
          "Ein Befund öffnet sich als Blatt von rechts, die Liste bleibt ganz zu sehen. Mit ↑↓ blätterst du durch die Befunde.",
          "Eine Ausnahme legst du unter „Bewusst so lassen“ mit Grund und Frist an; danach springt das Blatt zum nächsten Befund.",
          "Bewusst so gelassene Befunde zeigt der Schalter „Bewusst so gelassene zeigen“; dort hebst du sie mit „Wieder öffnen“ auf.",
        ],
      },
    ],
  },
  {
    version: "0.216.0",
    date: "2026-12-03",
    summary: "Änderungen an NetBird-Gruppen und -Policies prüfst du jetzt im einheitlichen Blatt.",
    sections: [
      {
        area: "NetBird",
        entries: [
          "Eine Änderung unter „Gruppen & Policies“ öffnet sich als Blatt von rechts, die Liste bleibt ganz zu sehen. Mit ↑↓ blätterst du durch die Änderungen.",
          "Nach dem Bestätigen springt das Blatt zur nächsten Änderung.",
        ],
      },
    ],
  },
  {
    version: "0.215.0",
    date: "2026-12-03",
    summary:
      "Vorgänge im IT-Bestand arbeitest du jetzt im selben Blatt ab wie in der Lizenzverwaltung.",
    sections: [
      {
        area: "IT-Bestand",
        entries: [
          "Ein Vorgang öffnet sich als Blatt von rechts, die Liste bleibt dabei ganz zu sehen. Mit ↑↓ blätterst du durch die Vorgänge.",
          "Nach einer Entscheidung springt das Blatt zum nächsten Vorgang. Vorher fragt die Werkbank kurz nach, was passieren wird.",
          "Die Adresse zeigt auf den geöffneten Vorgang, so kannst du ihn weitergeben.",
        ],
      },
    ],
  },
  {
    version: "0.214.0",
    date: "2026-12-03",
    summary:
      "Abweichungen und Vorgänge der Lizenzverwaltung prüfst du jetzt in einem einheitlichen Blatt.",
    sections: [
      {
        area: "Lizenzverwaltung",
        entries: [
          "Abgleich und Vorgänge öffnen sich als Blatt von rechts mit immer gleichem Aufbau: was nicht stimmt, die Gegenüberstellung, wer betroffen ist und was du tun kannst.",
          "Die Adresse zeigt auf den geöffneten Eintrag, so kannst du ihn weitergeben. Zurück im Browser schließt das Blatt.",
          "Nach einer Entscheidung springt das Blatt zum nächsten offenen Eintrag.",
          "Bei Vorgängen „Nicht in der Personalliste“ gibst du für „Bewusst so lassen“ einen Grund an.",
        ],
      },
    ],
  },
  {
    version: "0.213.0",
    date: "2026-12-01",
    summary:
      "M365: mehrere Einstellungen auf einmal pflegen, Notiz und „gelesen“ für mehrere Neuerungen.",
    sections: [
      {
        area: "Microsoft 365",
        entries: [
          "Unter „Einstellungen“ hakst du mehrere Eigenschaften an und setzt für alle auf einmal Kritikalität oder Verantwortlich oder schreibst den heutigen Wert als Soll-Wert fest. Vorher zeigt ein Fenster, was sich ändert.",
          "Die Einstellungen lassen sich als Excel-Datei herunterladen, alle Treffer oder nur die gewählten.",
          "Bei den Neuerungen fügst du mehreren Einträgen dieselbe Notiz an oder markierst neue als gelesen.",
        ],
      },
    ],
  },
  {
    version: "0.212.0",
    date: "2026-12-01",
    summary:
      "Abgleich der Lizenzen: Details im Blatt, Plan mit einem Klick anpassen, bewusst so lassen.",
    sections: [
      {
        area: "Lizenzverwaltung",
        entries: [
          "Im Abgleich öffnet ein Klick auf eine Abweichung ein Blatt rechts, die Liste bleibt stehen. Dort siehst du nebeneinander, was geplant ist und in welchen Gruppen die Person in Entra ist.",
          "Mit einem Klick passt du den Plan der Stelle an Entra an. Soll Entra angepasst werden, kopierst du Gruppe und Anmeldenamen und öffnest das Entra Admin Center.",
          "Ist eine Abweichung gewollt, lässt du sie mit einem Grund bewusst so. Sie verschwindet aus den offenen, bis sich an ihr etwas ändert.",
          "Mit den Pfeiltasten ↑↓ gehst du im Blatt von Abweichung zu Abweichung.",
        ],
      },
    ],
  },
  {
    version: "0.211.0",
    date: "2026-12-01",
    summary: "Lizenzen: Abgleich mit der Personalliste und Vorgänge zum Durcharbeiten.",
    sections: [
      {
        area: "Lizenzverwaltung",
        entries: [
          "Statt der alten Lizenzliste gleichst du die Stellen jetzt mit der Personalliste ab. Personen werden über Vorname und Nachname einzeln in Entra gesucht, auch mit „von“ oder „van“.",
          "Was eindeutig ist, übernimmt der Abgleich selbst. Alles, was eine Entscheidung braucht, landet als Vorgang unter „Vorgänge“: Person nicht eindeutig, Bezeichnung fehlt oder Person nicht mehr in der Liste.",
          "In den Vorgängen klickst du eine Zeile an und entscheidest rechts, zum Beispiel welches Konto passt oder ob die Person ausgetragen wird. Mehrere gleiche Vorgänge erledigst du auf einmal.",
        ],
      },
    ],
  },
  {
    version: "0.210.1",
    date: "2026-12-01",
    summary: "Neues Ticket: Melder-Suche überarbeitet, Suche auch nach Mailadresse.",
    sections: [
      {
        area: "Tickets",
        entries: [
          "Bei „Neues Ticket“ erscheinen die Vorschläge aus Entra jetzt in einem Fenster über der Maske, mit Bild, Mailadresse und Abteilung. Mit den Pfeiltasten wählst du, Enter übernimmt, Esc schließt.",
          "Du kannst den Namen weiter frei eintragen; Enter übernimmt nie ungefragt einen Vorschlag.",
        ],
      },
      {
        area: "Allgemein",
        entries: ["Die Personensuche in Entra findet jetzt auch über die Mailadresse."],
      },
    ],
  },
  {
    version: "0.210.0",
    date: "2026-12-01",
    summary: "Projekte und Doku-Verwaltung: sortieren, gruppieren, durchsuchen.",
    sections: [
      {
        area: "IT-Projekte",
        entries: [
          "Die Projektliste sortierst du nach offenen Punkten, Kosten oder dem letzten Jour Fixe und gruppierst sie nach Status.",
        ],
      },
      {
        area: "Dokumentation",
        entries: [
          "In der Verwaltung lassen sich Arbeitsbereiche, Seiten mit eigenen Rechten und der Papierkorb durchsuchen und sortieren; Rechte und Papierkorb gruppierst du nach Arbeitsbereich.",
        ],
      },
    ],
  },
  {
    version: "0.209.0",
    date: "2026-12-01",
    summary: "IT-Monitoring: Befunde, Peers und Hosts sortieren und gruppieren.",
    sections: [
      {
        area: "IT-Monitoring",
        entries: [
          "FortiGate-Befunde sortierst du nach Stufe, Gerät oder Datum und gruppierst sie nach Gerät, Befund oder Stufe. Unbenutzte Objekte lassen sich ebenfalls sortieren.",
          "NetBird-Peers und Zabbix-Hosts lassen sich sortieren und gruppieren, zum Beispiel nach Status, Betriebssystem oder Standort.",
          "Die Spaltennamen bleiben beim Scrollen stehen, über den Listen steht die Zahl der Treffer.",
        ],
      },
    ],
  },
  {
    version: "0.208.0",
    date: "2026-12-01",
    summary:
      "Änderungen und Neuerungen: mehrere auf einmal bearbeiten, sortieren und als Excel exportieren.",
    sections: [
      {
        area: "Microsoft 365",
        entries: [
          "Änderungen bewertest du jetzt über die Leiste unter der Liste. Vorher zeigt ein Fenster, was passiert; Änderungen mit Kritikalität „hoch“ ohne Kommentar werden übersprungen.",
          "Die Liste der Änderungen lässt sich sortieren, ohne Gruppen anzeigen und als Excel herunterladen.",
          "In den Neuerungen schließt du mehrere Einträge auf einmal ab, öffnest sie wieder oder setzt ihre Kategorie. Auch hier gibt es Sortieren und Excel-Export.",
        ],
      },
    ],
  },
  {
    version: "0.207.0",
    date: "2026-12-01",
    summary: "IT-Budget: Verträge und Partner sortieren, gruppieren und durchsuchen.",
    sections: [
      {
        area: "IT-Budget",
        entries: [
          "Verträge sortierst du nach Kündigung, Kosten, Soll, Ist oder AVV und gruppierst sie nach Vertragspartner, Zahlweise oder AVV. Der Gruppenkopf zeigt die Summe des Solls.",
          "Partner haben jetzt eine Suche, einen Filter „aktiv“ oder „stillgelegt“ und lassen sich sortieren und gruppieren.",
        ],
      },
    ],
  },
  {
    version: "0.206.0",
    date: "2026-12-01",
    summary:
      "„Neues Ticket“ neu aufgebaut: wie bei einem Anruf, mit Anhängen und Hinweis auf offene Tickets.",
    sections: [
      {
        area: "Tickets",
        entries: [
          "„Neues Ticket“ beginnt jetzt mit der Person, die sich meldet. Wählst du sie aus Entra, siehst du eine Karte mit Bild, Abteilung, Mailadresse und Telefon.",
          "Hat die Person schon offene Tickets, zeigt ein Hinweis sie gleich an, damit nichts doppelt angelegt wird.",
          "Anhänge, zum Beispiel ein Foto der Fehlermeldung, hängst du gleich beim Anlegen an.",
          "Bereich, Kategorie, Priorität, Eingangsweg und Zuständigkeit stehen am PC rechts daneben. Neu sind der Eingangsweg „Persönlich“ und die Wahl einer anderen zuständigen Person.",
          "„Anlegen und nächstes“ leert die Maske für den nächsten Anruf.",
        ],
      },
    ],
  },
  {
    version: "0.205.0",
    date: "2026-12-01",
    summary:
      "IT-Bestand: Listen sortieren, gruppieren, exportieren und mehrere Einträge auf einmal ändern.",
    sections: [
      {
        area: "IT-Bestand",
        entries: [
          "Hardware, Stellen, Arbeitsplätze und Vorgänge lassen sich sortieren und gruppieren, auch per Klick auf die Spaltenüberschrift. Die Spaltennamen bleiben beim Scrollen stehen, die Spaltenbreiten kannst du ziehen.",
          "Jede Liste hat „Excel-Export“, auch Ausgaben, Verleih und Rückgaben. Dort wählst du außerdem die Sortierung.",
          "Mehrere Stellen auf einmal: Abteilung setzen oder löschen. Mehrere Arbeitsplätze: Raum oder Vorlage setzen oder löschen. Mehrere Vorgänge: übernehmen oder Status setzen.",
          "Unter langen Listen steht jetzt „Weitere 50 anzeigen“.",
        ],
      },
    ],
  },
  {
    version: "0.204.0",
    date: "2026-12-01",
    summary: "Große Mehrfachaktionen laufen im Hintergrund.",
    sections: [
      {
        area: "Überall",
        entries: [
          "Änderst oder löschst du 500 oder mehr Einträge auf einmal, läuft das im Hintergrund weiter, auch wenn du die Seite verlässt. Die Glocke meldet dir, wenn es fertig ist, und nennt, was übersprungen wurde und warum.",
        ],
      },
    ],
  },
  {
    version: "0.203.0",
    date: "2026-12-01",
    summary: "Bild und Profil jetzt bei allen Personen.",
    sections: [
      {
        area: "Überall",
        entries: [
          "Vor jedem Personennamen steht jetzt ihr Bild oder ihre Initialen, auch in der Doku, im IT-Bestand, im IT-Budget, bei Rückmeldungen und in den Verläufen.",
          "Ein Klick auf den Namen öffnet ihr Profil. Bei älteren Einträgen, die nur den Namen kennen, stehen nur die Initialen.",
        ],
      },
    ],
  },
  {
    version: "0.202.0",
    date: "2026-12-01",
    summary: "Tickets: Anhänge an Antworten und Notizen.",
    sections: [
      {
        area: "Tickets",
        entries: [
          "An Antworten und interne Notizen hängst du jetzt Dateien: unter „Anhänge“ hineinziehen oder auswählen.",
          "Eine Antwort schickt die Dateien als Anhang an die Empfänger mit.",
          "Erlaubt sind dieselben Dateitypen und Größen wie beim Eingang des Bereichs.",
        ],
      },
    ],
  },
  {
    version: "0.201.0",
    date: "2026-12-01",
    summary: "Snapshots: Stand eines Abrufs als Excel.",
    sections: [
      {
        area: "Microsoft 365",
        entries: [
          "Den Stand eines Abrufs lädst du jetzt als JSON oder Excel herunter; CSV entfällt.",
        ],
      },
    ],
  },
  {
    version: "0.200.0",
    date: "2026-12-01",
    summary: "Personen mit Bild und Profilseite.",
    sections: [
      {
        area: "Überall",
        entries: [
          "Vor dem Namen einer Person steht jetzt ihr Bild oder ihre Initialen, zum Beispiel bei Tickets, im Audit-Log und in der Lizenzverwaltung.",
          "Ein Klick auf den Namen öffnet ihr Profil mit Funktion, Abteilung, E-Mail und Telefon.",
          "Dort siehst du auch gemeinsame Ticket-Bereiche mit ihren offenen Tickets und, wenn sie das freigegeben hat, ihre Vitrine.",
        ],
      },
    ],
  },
  {
    version: "0.199.1",
    date: "2026-12-01",
    summary: "Tickets: „Angezeigte wählen“ steht wieder an der richtigen Stelle.",
    sections: [
      {
        area: "Tickets",
        entries: [
          "In „Alle Tickets“ stehen die Trefferzahl links und „Angezeigte wählen“ rechts in einer Zeile.",
        ],
      },
    ],
  },
  {
    version: "0.199.0",
    date: "2026-12-01",
    summary: "Exporte kommen jetzt als Excel-Datei.",
    sections: [
      {
        area: "Überall",
        entries: [
          "FortiGate, NetBird, Zabbix-Berichte und das Audit-Log exportierst du jetzt als Excel-Datei statt als CSV; der Knopf heißt „Excel-Export“.",
          "Zahlen wie Verfügbarkeit und Stunden sind in Excel gleich als Zahlen nutzbar.",
        ],
      },
    ],
  },
  {
    version: "0.198.0",
    date: "2026-12-01",
    summary: "Dateien überall per Ziehen oder Auswählen hochladen.",
    sections: [
      {
        area: "Überall",
        entries: [
          "Wo du eine Datei hochlädst, ziehst du sie jetzt auf eine Fläche oder wählst sie über „Datei auswählen“: beim Budget-Import, Rechnungsbeleg, Grundriss, Jour Fixe, Bildschirmfoto in der Rückmeldung, Branding und in den IT-Tools.",
          "Passt eine Datei nicht (Typ oder Größe), steht der Hinweis direkt an der Fläche.",
        ],
      },
    ],
  },
  {
    version: "0.197.0",
    date: "2026-12-01",
    summary:
      "Kontingente: mehrere Personen auf einmal verschieben oder entfernen, Export als Excel.",
    sections: [
      {
        area: "Lizenzverwaltung",
        entries: [
          "In einem Kontingent hakst du mehrere Personen an und entfernst sie auf einmal oder verschiebst sie in ein anderes Kontingent.",
          "Vorher siehst du, was passiert; wer im Ziel schon steht, wird übersprungen. In Entra ändert sich nichts.",
          "„Excel-Export“ lädt alle Kontingente der Organisation mit Belegung und Personen herunter.",
        ],
      },
    ],
  },
  {
    version: "0.196.0",
    date: "2026-12-01",
    summary: "Tickets: freie Tickets direkt an Kolleginnen und Kollegen zuweisen.",
    sections: [
      {
        area: "Tickets",
        entries: [
          "Ein freies Ticket kannst du jetzt bei „Zuständig“ gleich einer anderen Person des Bereichs zuweisen, ohne es vorher selbst zu übernehmen.",
          "Tickets, für die schon jemand anderes zuständig ist, gibt weiterhin nur diese Person oder die Bereichsverwaltung weiter.",
        ],
      },
    ],
  },
  {
    version: "0.195.0",
    date: "2026-12-01",
    summary: "Tickets: mehrere auf einmal übernehmen, lösen oder umsortieren.",
    sections: [
      {
        area: "Tickets",
        entries: [
          "Unter „Alle Tickets“ hakst du mehrere Tickets an und setzt für alle denselben Status, dieselbe Zuständigkeit, Priorität oder Kategorie.",
          "Vorher siehst du, was sich ändert und was nicht geht, zum Beispiel Tickets, die nur die Bereichsverwaltung weitergeben darf.",
          "Die Melder bekommen dabei keine Mail.",
          "Die Bereichsverwaltung kann die Auswahl als Excel exportieren.",
        ],
      },
    ],
  },
  {
    version: "0.194.0",
    date: "2026-12-01",
    summary: "Verträge und Partner: mehrere auf einmal bearbeiten, löschen und exportieren.",
    sections: [
      {
        area: "IT-Budget",
        entries: [
          "In der Liste „Verträge“ hakst du mehrere an und setzt für alle denselben Vertragspartner, Rechnungssteller oder AVV-Stand, oder du löschst sie. Ihre Budgetposten bleiben.",
          "Unter „Partner“ legst du mehrere Firmen auf einmal still, aktivierst sie oder änderst ihre Rolle. Löschen geht nur bei Partnern ohne Verträge, Rechnungen und Budgetposten.",
          "Beide Listen haben jetzt einen „Excel-Export“.",
        ],
      },
    ],
  },
  {
    version: "0.193.0",
    date: "2026-12-01",
    summary: "Rechnungen: mehrere auf einmal buchen, löschen und als Excel exportieren.",
    sections: [
      {
        area: "IT-Budget",
        entries: [
          "In der Liste „Rechnungen“ hakst du mehrere an und buchst sie zusammen, zum Beispiel alle zu prüfenden. Vorher siehst du, was passiert; schon gebuchte bleiben, wie sie sind.",
          "Mehrere Rechnungen lassen sich auch zusammen löschen. Gebuchte löscht nur der Budgetverwalter.",
          "„Excel-Export“ lädt die Rechnungen des Geschäftsjahrs mit einem Blatt für die Positionen.",
        ],
      },
    ],
  },
  {
    version: "0.192.1",
    date: "2026-12-01",
    summary: "Zusatzpakete wieder ordentlich dargestellt.",
    sections: [
      {
        area: "Lizenzverwaltung",
        entries: [
          "Bei „Zusatzpakete“ an der Stelle steht das Kästchen wieder links neben dem Namen, wie bei anderen Auswahl-Chips auch.",
        ],
      },
    ],
  },
  {
    version: "0.192.0",
    date: "2026-12-01",
    summary: "Lizenzverwaltung: mehrere Pakete je Stelle, Import ohne doppelte Stellen.",
    sections: [
      {
        area: "Lizenzverwaltung",
        entries: [
          "Eine Stelle kann jetzt mehrere Pakete planen: ein Basispaket wie E3 oder F3 und dazu Zusatzpakete wie Entra ID P2. Die Art stellst du unter „Pakete“ ein.",
          "Bei mehreren Stellen fügst du ein Paket hinzu, entfernst es oder stellst auf „Keine Lizenz“.",
          "Der Abgleich prüft jedes geplante Paket. Basis- und Zusatzpaket zusammen sind keine Warnung mehr.",
          "Beim Import wählst du für jedes Blatt eine vorhandene Organisation; neue legst du vorher unter „Pakete“ an.",
          "Mehrere Lizenzen in einer Zelle, zum Beispiel „E3, P2“, werden zu mehreren Paketen.",
          "Ein erneuter Import legt Personen nicht mehr doppelt an und überschreibt keine Stelle, auf der schon jemand anderes sitzt.",
        ],
      },
    ],
  },
  {
    version: "0.191.0",
    date: "2026-12-01",
    summary: "Hardware: mehrere Geräte auf einmal bearbeiten, ausmustern und exportieren.",
    sections: [
      {
        area: "IT-Bestand",
        entries: [
          "In der Liste „Hardware“ hakst du mehrere Geräte an und setzt für alle denselben Raum, dieselbe Art, dasselbe Modell oder dasselbe Anschaffungsdatum.",
          "Mehrere Geräte lassen sich zusammen ausmustern. Vorher siehst du, was nicht geht, zum Beispiel ein verliehenes Gerät; die übrigen werden trotzdem ausgemustert.",
          "„Excel-Export“ über der Liste lädt alle Geräte, die zu Suche und Filter passen.",
        ],
      },
    ],
  },
  {
    version: "0.190.0",
    date: "2026-12-01",
    summary: "Import: Lizenzwerte je Organisation einem Paket zuordnen.",
    sections: [
      {
        area: "Lizenzverwaltung",
        entries: [
          "Beim Import ordnest du die Werte der Lizenzspalte (zum Beispiel E3 oder F3) jetzt für jede Organisation einzeln einem Paket zu. So kann „E3“ in einer Organisation „E3 full“ sein und in der anderen „E3 limited“.",
          "Unter „Pakete“ sind die Spalten wieder lesbar: Knöpfe wie „Bearbeiten“ brechen nicht mehr mitten im Wort um.",
        ],
      },
    ],
  },
  {
    version: "0.189.0",
    date: "2026-12-01",
    summary: "Budgetposten: mehrere auf einmal bearbeiten, abschließen, löschen und exportieren.",
    sections: [
      {
        area: "IT-Budget",
        entries: [
          "In der Liste der Budgetposten hakst du mehrere an und änderst für alle Konto, Partner, IT-Projekt oder Tags, legst sie still, schließt sie für das Geschäftsjahr ab, exportierst sie als Excel oder löschst sie.",
          "Vorher siehst du, was passiert und was nicht geht, zum Beispiel Posten mit Rechnung beim Löschen. Die übrigen werden trotzdem bearbeitet.",
          "„Excel-Export“ über der Liste lädt alle Budgetposten, die zu deiner Suche passen.",
        ],
      },
    ],
  },
  {
    version: "0.188.0",
    date: "2026-12-01",
    summary: "Stellen: mehrere auf einmal bearbeiten, löschen und als Excel exportieren.",
    sections: [
      {
        area: "Microsoft 365",
        entries: [
          "In der Lizenzverwaltung hakst du mehrere Stellen an und änderst für alle auf einmal Paket, Abteilung, Gruppe, Kostenstelle oder Beschäftigungsgruppe, exportierst sie oder löschst sie. Vorher siehst du, was passiert: wie viele sich ändern, die ersten mit vorher und nachher und die ganze Liste als Excel.",
          "Löschst du 50 oder mehr Stellen, tippst du zur Bestätigung die Zahl ein.",
          "„Excel-Export“ über der Liste lädt alle Stellen, die zu deiner Suche passen.",
        ],
      },
    ],
  },
  {
    version: "0.187.0",
    date: "2026-12-01",
    summary: "Lizenz-Import in klaren Schritten.",
    sections: [
      {
        area: "Microsoft 365",
        entries: [
          "Der Import der Lizenzliste läuft jetzt in vier Schritten, oben siehst du, wo du bist. Jedes Blatt steht als Karte mit Kurzfassung da, die Spalten klappst du bei Bedarf auf. Nach dem Übernehmen siehst du das Ergebnis.",
          "Die Excel-Datei ziehst du in eine Fläche oder wählst sie aus; danach steht sie als Karte mit Name und Größe da.",
        ],
      },
    ],
  },
  {
    version: "0.186.0",
    date: "2026-12-01",
    summary: "Gekaufte Lizenzen: kostenlose zählen nicht mehr mit.",
    sections: [
      {
        area: "Microsoft 365",
        entries: [
          "Bei den gekauften Lizenzen zählen „Gekauft“ und „Zugewiesen“ nur noch Lizenzen mit Stichtag. Lizenzen ohne Stichtag, etwa kostenlose, stehen weiter in der Liste, mit dem Hinweis „ohne Stichtag, nicht mitgezählt“.",
        ],
      },
    ],
  },
  {
    version: "0.185.0",
    date: "2026-12-01",
    summary: "Tabellen passen auf den Bildschirm, Spalten lassen sich breiter ziehen.",
    sections: [
      {
        area: "Allgemein",
        entries: [
          "Breite Listen wie die Policies der FortiGates machen die Seite nicht mehr breiter als den Bildschirm. Lange Werte brechen um, bei wenig Platz rücken Nebenspalten unter eine Hauptspalte.",
          "In großen Listen ziehst du Spalten am rechten Rand des Spaltenkopfs breiter oder schmaler, auch mit den Pfeiltasten. Dein Browser merkt sich die Breiten; „Spaltenbreiten zurücksetzen“ stellt sie zurück.",
        ],
      },
    ],
  },
  {
    version: "0.184.0",
    date: "2026-12-01",
    summary: "Lizenz-Import: Paket je Organisation vorgeben.",
    sections: [
      {
        area: "Microsoft 365",
        entries: [
          "Beim Import der Excel-Liste gibst du je Organisation ein Paket vor. Alle Zeilen ohne eigenen Lizenzwert bekommen dieses Paket, zum Beispiel wenn die Liste keine Lizenzspalte hat.",
        ],
      },
    ],
  },
  {
    version: "0.183.0",
    date: "2026-12-01",
    summary: "Tickets: Beteiligte über An und Cc.",
    sections: [
      {
        area: "Tickets",
        entries: [
          "Beim Melder gibt es kein eigenes Feld mehr, um Beteiligte hinzuzufügen. Neue Beteiligte trägst du beim Antworten in „An“ oder „Cc“ ein. Herausnehmen kannst du sie weiter beim Melder.",
        ],
      },
    ],
  },
  {
    version: "0.182.2",
    date: "2026-12-01",
    summary: "Lange Listen ohne zweiten Scrollbalken, Stellen als Blatt.",
    sections: [
      {
        area: "Allgemein",
        entries: [
          "Lange Tabellen, etwa die Policies der FortiGates, haben keinen eigenen Scrollbalken mehr. Du scrollst die Seite, die Spaltennamen bleiben oben stehen.",
        ],
      },
      {
        area: "Microsoft 365",
        entries: [
          "Lizenzverwaltung: Eine Stelle anlegen oder ansehen öffnet sich jetzt als Blatt von rechts über der Liste. Esc oder ein Klick daneben schließt es.",
        ],
      },
    ],
  },
  {
    version: "0.182.1",
    date: "2026-12-01",
    summary: "Lizenzverwaltung: Import wieder übersichtlich.",
    sections: [
      {
        area: "Microsoft 365",
        entries: [
          "Beim Import der Excel-Liste stehen die Blätter, ihre Spalten und der Knopf „Prüfen“ wieder untereinander in voller Breite, statt gequetscht nebeneinander.",
        ],
      },
    ],
  },
  {
    version: "0.182.0",
    date: "2026-12-01",
    summary: "Nachrichtencenter: Die KI schlägt Texte für die Bewertung vor.",
    sections: [
      {
        area: "M365-Nachrichtencenter",
        entries: [
          "Neu: Im Reiter „Unsere Bewertung“ schlägt die KI Kurzfassung, Änderung für Mitarbeitende und Schulung vor. Du übernimmst einzelne Texte oder alle leeren Felder, prüfst sie und speicherst. Von selbst landet nichts in der Bewertung.",
          "Zur Mitbestimmung gibt die KI nur einen Hinweis mit Begründung. Ob eine Neuerung mitbestimmungsrelevant ist, entscheidest weiter du.",
          "Mit „Vorschlag neu anfordern“ fragst du die KI erneut, mit „Verwerfen“ entfernst du den Vorschlag.",
        ],
      },
    ],
  },
  {
    version: "0.181.0",
    date: "2026-12-01",
    summary: "Lizenzen: neue Leserolle, gekaufte Lizenzen in der Lizenzverwaltung.",
    sections: [
      {
        area: "Microsoft 365",
        entries: [
          "Neu: Lizenz-Leser. Mit dieser Rolle siehst du die ganze Lizenzverwaltung und die gekauften Lizenzen, änderst aber nichts. Oben auf jeder Seite steht dann „Nur Lesezugriff“.",
          "Die gekauften Lizenzen stehen jetzt in der Lizenzverwaltung unter „Gekaufte Lizenzen“ statt unter Tenant. Wer nur den Tenant lesen darf, sieht sie nicht mehr.",
          "Die Benachrichtigung zu knappen Lizenzen bekommen jetzt Lizenz-Leser und Lizenz-Verwalter.",
        ],
      },
    ],
  },
  {
    version: "0.180.0",
    date: "2026-12-01",
    summary: "Lizenzpakete übersichtlicher, Doku-Startseite heißt „Übersicht“.",
    sections: [
      {
        area: "Microsoft 365",
        entries: [
          "Bei den Lizenzpaketen siehst du zuerst, wie viele Dienste an sind und welche aus. „Alle Dienste“ zeigt die ganze Liste nach Gruppen, technische Namen stehen eingeklappt am Ende. Mehr Dienste haben jetzt einen verständlichen Namen.",
        ],
      },
      {
        area: "Dokumentation",
        entries: ["Die Startseite der Dokumentation heißt jetzt „Übersicht“."],
      },
    ],
  },
  {
    version: "0.179.1",
    date: "2026-12-01",
    summary: "FortiAnalyzer: Geduld mit langsamen Suchen.",
    sections: [
      {
        area: "FortiGate",
        entries: [
          "Ist der FortiAnalyzer langsam, wartet die Werkbank jetzt länger auf das Ergebnis der Log-Suche, statt nach wenigen Sekunden aufzugeben. „FortiAnalyzer prüfen“ zeigt, wie weit die Suche schon ist.",
          "Die Hinweise zu den nötigen Rechten im FortiAnalyzer sind korrigiert: „Log View/FortiView“ braucht Lesen und Schreiben, „Device Manager“ Lesen.",
        ],
      },
    ],
  },
  {
    version: "0.179.0",
    date: "2026-12-01",
    summary: "IT-Bestand: Lizenz an der Stelle.",
    sections: [
      {
        area: "IT-Bestand",
        entries: [
          "In der Übersicht einer Stelle steht jetzt der Block „Lizenz“: welches Microsoft-365-Paket geplant ist, in welcher Lizenzgruppe die Person in Entra ist, welche Dienste sie hat und ob alles zusammenpasst.",
        ],
      },
      {
        area: "Microsoft 365",
        entries: [
          "In der Lizenzverwaltung verknüpfst du freie Stellen von Hand mit einer Stelle im IT-Bestand; besetzte verknüpft die Werkbank über die Person.",
        ],
      },
    ],
  },
  {
    version: "0.178.0",
    date: "2026-12-01",
    summary: "FortiAnalyzer: Geräte von Hand zuordnen.",
    sections: [
      {
        area: "FortiGate",
        entries: [
          "Heißt eine FortiGate im FortiAnalyzer anders als ihr Hostname, ordnest du in der Verwaltung unter „Geräte im FortiAnalyzer“ das passende Gerät zu. „Geändert von“ und „FortiAnalyzer prüfen“ finden sie dann.",
          "Fehlt eine FortiGate im FortiAnalyzer, nennt „FortiAnalyzer prüfen“ die Geräte, die es dort gibt.",
        ],
      },
      {
        area: "Berechtigungen",
        entries: [
          "Das Recht „Evergreen“ heißt jetzt „M365-Nachrichtencenter“, so wie die Seite. An den Rollen ändert sich nichts.",
        ],
      },
    ],
  },
  {
    version: "0.177.0",
    date: "2026-12-01",
    summary: "Lizenzverwaltung: Kontingente.",
    sections: [
      {
        area: "Microsoft 365",
        entries: [
          "Für Organisationen, die feste Mengen je Bereich bekommen, gibt es jetzt „Kontingente“: Bereich, Paket und Menge festlegen und die Personen aus Entra zuordnen. Je Person siehst du, ob sie in der richtigen Lizenzgruppe ist; ein überbuchtes Kontingent erscheint im Abgleich.",
        ],
      },
    ],
  },
  {
    version: "0.176.0",
    date: "2026-12-01",
    summary: "Lizenzverwaltung: Import aus Excel.",
    sections: [
      {
        area: "Microsoft 365",
        entries: [
          "Neu in der Lizenzverwaltung: der Import. Du liest deine bisherige Excel-Liste ein, ordnest die Spalten zu und entscheidest je Zeile. Personen sucht die Werkbank über Vor- und Nachname in Entra; Eindeutiges ist vorausgewählt, alles andere bestätigst du.",
          "Doppelte Personen und Zeilen sowie schon vorhandene Stellen werden erkannt. Bei einer neueren Liste übernimmst du nur Neues oder aktualisierst mit einer Liste der Änderungen. Die Datei wird nicht gespeichert.",
        ],
      },
    ],
  },
  {
    version: "0.175.0",
    date: "2026-12-01",
    summary: "Lizenzverwaltung: Abgleich mit Entra.",
    sections: [
      {
        area: "Microsoft 365",
        entries: [
          "Die Lizenzverwaltung vergleicht jetzt stündlich die Planung mit den Lizenzgruppen in Entra. Die neue Seite „Abgleich“ zeigt, wo etwas nicht passt, zum Beispiel wenn jemand in der falschen Gruppe ist, eine Lizenz ohne Stelle hat oder das Konto deaktiviert ist.",
          "Neue Abweichungen meldet die Glocke, und auf der Startseite steht eine Aufgabe, solange es Warnungen gibt. In der Liste der Stellen findest du betroffene Stellen über „Mit Abweichung“.",
        ],
      },
    ],
  },
  {
    version: "0.174.0",
    date: "2026-12-01",
    summary: "Microsoft 365: neue Lizenzverwaltung für Lizenz-Verwalter.",
    sections: [
      {
        area: "Microsoft 365",
        entries: [
          "Neu: die Lizenzverwaltung. Mit der Rolle Lizenz-Verwalter planst du, welche Stelle welches Lizenzpaket bekommt, statt in einer Tabelle. Pakete sind die Lizenzgruppen aus Entra mit ihren Diensten; die Übersicht zeigt je Lizenzart, wie viele geplant, gekauft und zugewiesen sind. Die Werkbank plant nur und ändert nichts in Entra.",
          "Als Lizenz-Verwalter siehst du unter Tenant auch Lizenzen, Benutzer, Dienststatus und Nutzung und bekommst die Benachrichtigungen zu Lizenzen und Störungen.",
        ],
      },
      {
        area: "Handy",
        entries: [
          "Das Detail neben Listen (zum Beispiel bei NetBird-Peers) rutscht nicht mehr nach unten; der letzte Knopf liegt nicht mehr unter der Leiste unten.",
        ],
      },
    ],
  },
  {
    version: "0.173.2",
    date: "2026-12-01",
    summary: "FortiAnalyzer prüfen zeigt, woran es hakt.",
    sections: [
      {
        area: "FortiGate",
        entries: [
          "„FortiAnalyzer prüfen“ in der Verwaltung geht jetzt Schritt für Schritt vor: Anmelden, Geräte lesen, in den Logs suchen. Du siehst, welcher Schritt klappt und welcher nicht, mit einem Hinweis, was auf dem FortiAnalyzer einzustellen ist.",
        ],
      },
    ],
  },
  {
    version: "0.173.1",
    date: "2026-12-01",
    summary: "FortiAnalyzer: verständliche Fehlermeldungen.",
    sections: [
      {
        area: "FortiGate",
        entries: [
          "Lehnt der FortiAnalyzer eine Abfrage ab (zum Beispiel, weil dem API-Benutzer ein Recht fehlt oder die ADOM nicht stimmt), zeigt die Werkbank jetzt seine Fehlermeldung mit einem Hinweis, woran es liegt, statt nur „Unerwartete Antwort“.",
        ],
      },
    ],
  },
  {
    version: "0.173.0",
    date: "2026-11-30",
    summary: "IT-Budget: Kündigungserinnerung nennt den Ansprechpartner.",
    sections: [
      {
        area: "IT-Budget",
        entries: [
          "Steht ein Kündigungstermin an, nennt die Erinnerung in der Glocke den Ansprechpartner des Vertrags oder den Hauptkontakt des Partners, mit E-Mail oder Telefon. Beim Vertrag steht dazu ein Hinweis, an wen du dich wendest.",
        ],
      },
    ],
  },
  {
    version: "0.172.0",
    date: "2026-11-30",
    summary: "IT-Budget: Rechnungen und Budgetposten sortieren und gruppieren.",
    sections: [
      {
        area: "IT-Budget",
        entries: [
          "Rechnungen: Neben der Suche sortierst du jetzt auch danach, wann eine Rechnung eingetragen wurde, nach Betrag oder Rechnungssteller, und gruppierst nach Eingang, Monat, Rechnungssteller, Konto oder Status. Eine neue Spalte zeigt, wann und von wem eingetragen.",
          "Budgetposten: Sortieren und Gruppieren stehen jetzt neben der Suche. Neu sind „Angelegt“ und die Gruppen nach Status, IT-Projekt und Monat des Anlegens.",
          "Gruppen klappst du mit einem Klick auf den Kopf zu oder auf. Deine Wahl bleibt gemerkt und steht in der Adresse, sodass du sie teilen kannst.",
        ],
      },
    ],
  },
  {
    version: "0.171.0",
    date: "2026-11-30",
    summary: "IT-Budget: Ansprechpartner bei Partnern.",
    sections: [
      {
        area: "IT-Budget",
        entries: [
          "Bei jedem Partner kannst du Ansprechpartner eintragen: Personen oder Teams mit Funktion, Zuständigkeit, E-Mail, Telefon und Notiz. E-Mail und Telefon lassen sich direkt anklicken.",
          "Einer ist der Hauptkontakt. Er steht in der Partnerliste und bei den Verträgen; einem Vertrag kannst du auch einen eigenen Ansprechpartner geben.",
          "Ausgeschiedene markierst du als „früher“. Die Suche oben findet Ansprechpartner nach Name und E-Mail.",
        ],
      },
    ],
  },
  {
    version: "0.170.0",
    date: "2026-11-30",
    summary: "FortiGate und NetBird: Details schließbar, Kopf der Policies bleibt stehen.",
    sections: [
      {
        area: "Start",
        entries: [
          "„Was ist passiert?“: In der Budget-Verwaltung siehst du neue Budgetposten und Rechnungen, die andere angelegt haben.",
        ],
      },
      {
        area: "IT-Monitoring",
        entries: [
          "FortiGate Policies: Beim Scrollen bleiben die Spaltennamen oben stehen.",
          "Bei FortiGate › Adressen & Dienste und Befunde sowie NetBird › Peers und Gruppen & Policies schließt du die Angaben rechts mit „×“ oder Esc. Die Tabelle nutzt dann die ganze Breite.",
        ],
      },
      {
        area: "Verwaltung",
        entries: [
          "FortiGate: Auch beim FortiAnalyzer kannst du sein Zertifikat prüfen und bestätigen, zum Beispiel ein selbst signiertes.",
        ],
      },
    ],
  },
  {
    version: "0.169.0",
    date: "2026-11-30",
    summary: "FortiGate: Policies übersichtlicher.",
    sections: [
      {
        area: "IT-Monitoring",
        entries: [
          "FortiGate Policies: Oben wählst du das Gerät. Die Policies stehen nach Weg gruppiert (zum Beispiel lan → wan1) oder als durchgehende Reihenfolge, Position und ID haben eine eigene Spalte.",
          "Mit „Zeigen“ findest du schnell Policies mit Befunden, ohne Treffer, deaktivierte oder solche mit „all“.",
          "Die Angaben einer Policy öffnen sich als Blatt von rechts. Du blätterst mit „Vorherige“ und „Nächste“ und schließt mit Esc oder einem Klick daneben.",
        ],
      },
    ],
  },
  {
    version: "0.168.0",
    date: "2026-11-30",
    summary:
      "NetBird: Setup-Keys und Richtlinien übersichtlicher. FortiGate: Internet & Topologie neu aufgebaut.",
    sections: [
      {
        area: "IT-Monitoring",
        entries: [
          "NetBird › Richtlinien & Ereignisse: Oben stehen nur die gültigen Setup-Keys, der nächste Ablauf zuerst. Abgelaufene, widerrufene und aufgebrauchte stehen getrennt darunter zum Aufklappen.",
          "Die Richtlinien lassen sich gruppieren, nach dem Anfang des Namens, nach Ziel- oder Quell-Gruppe oder nach Status, oder als ganze Liste mit verschiedenen Sortierungen zeigen. Die Suche findet Namen, Gruppen, Ports und Posture Checks.",
          "FortiGate › Internet & Topologie: Oben stehen die wichtigsten Zahlen, danach die Topologie und erst dann die Netze. In der Skizze überschneiden sich die Beschriftungen nicht mehr; mehrere Verbindungen zwischen zwei Geräten stehen auf einem Schild.",
          "Die Netze sind nach Gerät gruppiert. Du filterst nach „Ins Internet“ oder „Ohne Internet“ und nach Gerät, auch mit einem Klick auf das Gerät in der Skizze.",
        ],
      },
    ],
  },
  {
    version: "0.167.0",
    date: "2026-11-30",
    summary: "FortiGate-Policies: Detail schließbar, lange Listen übersichtlicher.",
    sections: [
      {
        area: "IT-Monitoring",
        entries: [
          "Bei den Policies schließt du die Angaben rechts mit „×“ oder der Esc-Taste. Ohne gewählte Policy nutzt die Tabelle die ganze Breite.",
          "Quelle, Ziel und Dienst stehen untereinander statt als lange Zeile. Die Tabelle zeigt die ersten drei Einträge und „+ N weitere“, Treffer deiner Suche stehen vorn und sind hervorgehoben. Rechts steht die ganze Liste mit ihrer Zahl, ab zwölf Einträgen zum Aufklappen.",
          "Gewählte Zeilen in der Kartenansicht sind jetzt als ganze Karte markiert.",
          "NetBird › Gruppen & Policies: „Überwacht“ zeigt Gruppen, Policies und Policies über Gruppe als Kacheln mit Zahl und Präfix; unter „Namen zeigen“ stehen die überwachten Namen.",
        ],
      },
    ],
  },
  {
    version: "0.166.0",
    date: "2026-11-29",
    summary: "In Tabellen öffnet jetzt ein Klick irgendwo in die Zeile die Einzelheiten.",
    sections: [
      {
        area: "Bedienung",
        entries: [
          "In Tabellen mit Einzelheiten, zum Beispiel Tickets, Policies und Peers, Geräte, Projekte, Lizenzen, Partner oder Änderungen, genügt jetzt ein Klick irgendwo in die Zeile, nicht nur auf den Titel.",
          "Knöpfe und Links in der Zeile tun weiter, was sie tun. Mit Strg (am Mac Cmd) oder der mittleren Maustaste öffnest du die Zeile in einem neuen Tab. Markierst du Text in einer Zeile, öffnet sich nichts.",
        ],
      },
    ],
  },
  {
    version: "0.165.0",
    date: "2026-11-29",
    summary: "FortiGate: Geräte mit eigenem Zertifikat lassen sich jetzt sicher anbinden.",
    sections: [
      {
        area: "Verwaltung",
        entries: [
          "Unter Verwaltung › FortiGate zeigt „Zertifikat prüfen“ das Zertifikat eines Geräts mit seinem Fingerabdruck. Nach deiner Bestätigung vertraut die Werkbank bei diesem Gerät nur noch genau diesem Zertifikat, auch wenn es selbst signiert ist.",
          "Ändert sich das Zertifikat, schlägt der Abruf fehl, bis du das neue prüfst und bestätigst. „Bestätigung aufheben“ schaltet zurück auf die übliche Prüfung.",
        ],
      },
    ],
  },
  {
    version: "0.164.0",
    date: "2026-11-29",
    summary:
      "Neue Startseite und „Was ist passiert?“: auf einen Blick, was seit deinem letzten Besuch neu ist.",
    sections: [
      {
        area: "Startseite",
        entries: [
          "„Braucht dich“ zeigt, was gerade für dich zu tun ist. Neu dabei: Änderungen in NetBird, die du bestätigen sollst, dir zugewiesene Tickets und offene Kommentare in der Doku, an denen du beteiligt bist.",
          "„Seit deinem letzten Besuch“ zeigt je Bereich, wie viel Neues es gibt und wie viel davon dich braucht oder wichtig ist. Es ersetzt „Letzte Aktivitäten“.",
          "Die neue Seite „Was ist passiert?“ sortiert alles nach „Braucht dich“, „Wichtig“ und „Zur Info“ und fasst gleiche Meldungen zusammen. Du wählst den Zeitraum und den Bereich; mit „Alles gesehen“ fängst du neu an.",
          "Du siehst nur, was du auch öffnen darfst.",
        ],
      },
    ],
  },
  {
    version: "0.163.1",
    date: "2026-11-29",
    summary: "Sicherheit: FortiGate-Gegenprüfung zeigt keine technischen Fehlerdetails mehr.",
    sections: [
      {
        area: "Sicherheit",
        entries: [
          "Schlägt beim Pfad-Check die Gegenprüfung an der FortiGate fehl, steht dort jetzt ein fester Hinweis. Den genauen Grund zeigt „Verbindung prüfen“ in der Verwaltung.",
        ],
      },
    ],
  },
  {
    version: "0.163.0",
    date: "2026-11-29",
    summary: "Neue Übersicht in der Dokumentation und ein verstellbares Seitenmenü.",
    sections: [
      {
        area: "Dokumentation",
        entries: [
          "Die Übersicht zeigt oben eine Suche über alle Arbeitsbereiche, unter „Für dich“ Erwähnungen, offene Kommentare und offene Aufgaben auf deinen Seiten und unter „Zuletzt geändert“ die jüngsten Änderungen.",
          "Die Arbeitsbereiche stehen als Kacheln mit Zahl der Seiten, letzter Änderung und deiner Rolle da.",
          "Über dem Seitenbaum klappst du mit zwei Knöpfen alles auf oder alles zu. Der Weg zur offenen Seite bleibt sichtbar.",
        ],
      },
      {
        area: "Bedienung",
        entries: [
          "Das Seitenmenü links lässt sich breiter oder schmaler ziehen: am kleinen Anfasser mit Punkten am rechten Rand. Ein Doppelklick setzt die Breite zurück.",
        ],
      },
    ],
  },
  {
    version: "0.162.0",
    date: "2026-11-28",
    summary: "NetBird erkennt jetzt Änderungen an Gruppen und Policies.",
    sections: [
      {
        area: "IT-Monitoring",
        entries: [
          "Unter „Gruppen & Policies“ siehst du jede Änderung an überwachten Gruppen und Policies mit Vorher und Nachher und wer sie ausgelöst hat.",
          "Nutzt eine überwachte Policy plötzlich eine fremde Gruppe oder „All“, ist das ein kritischer Hinweis.",
          "Mit dem neuen Recht „NetBird: Bestätigen“ bestätigst du Änderungen einzeln mit Kommentar oder alle offenen auf einmal. Bis dahin bleiben sie als Hinweis offen.",
        ],
      },
      {
        area: "Verwaltung",
        entries: [
          "Unter NetBird legst du fest, welche Gruppen und Policies überwacht werden, was die Glocke meldet, wie lange Änderungen aufbewahrt werden und wann an offene erinnert wird.",
        ],
      },
    ],
  },
  {
    version: "0.161.0",
    date: "2026-11-28",
    summary: "NetBird zeigt jetzt, was CrowdSec am Reverse Proxy abweist.",
    sections: [
      {
        area: "IT-Monitoring",
        entries: [
          "Unter „Netze & Dienste“ siehst du je Dienst, ob CrowdSec aus ist, nur beobachtet oder sperrt, und wie viele Anfragen in den letzten 24 Stunden abgewiesen wurden.",
          "Die Kachel CrowdSec zeigt die aktiven Sperren und wie viele davon die eigene CrowdSec-Instanz erkannt hat.",
          "Ist ein öffentlicher Dienst ohne CrowdSec, bekommst du einen Hinweis.",
        ],
      },
      {
        area: "Verwaltung",
        entries: [
          "Unter NetBird trägst du die Local API von CrowdSec mit einem eigenen Bouncer-Schlüssel ein und legst fest, welche Dienste bewusst ohne CrowdSec laufen.",
        ],
      },
    ],
  },
  {
    version: "0.160.0",
    date: "2026-11-28",
    summary: "NetBird prüft jetzt die Richtlinien und zeigt das Ereignisprotokoll.",
    sections: [
      {
        area: "IT-Monitoring",
        entries: [
          "Unter „Richtlinien & Ereignisse“ prüft die Werkbank die Richtlinien von NetBird, z. B. auf Freigaben von allen zu allen auf allen Ports, leere Gruppen und lange ausgeschaltete Richtlinien.",
          "Du siehst die Setup-Keys mit Ablauf und bekommst einen Hinweis, wenn einer in 30 oder 7 Tagen abläuft.",
          "Das Ereignisprotokoll zeigt, was in NetBird geändert wurde und von wem, filterbar nach Art und Zeitraum. Die letzten fünf Ereignisse stehen auf der Übersicht.",
          "Im Detail eines Peers siehst du, welche Ziele das Gerät laut den Richtlinien erreichen darf.",
          "Neue Hinweise meldet die Glocke. Trifft ein Hinweis nicht mehr zu, gilt die Meldung als gelesen.",
        ],
      },
      {
        area: "Verwaltung",
        entries: [
          "Unter NetBird trägst du die Server-Gruppen ein, damit die Werkbank Zugriffe ohne Posture Check auf Server erkennt.",
        ],
      },
    ],
  },
  {
    version: "0.159.0",
    date: "2026-11-28",
    summary: "NetBird zeigt jetzt Netze und die Dienste am Reverse Proxy.",
    sections: [
      {
        area: "IT-Monitoring",
        entries: [
          "Unter „Netze & Dienste“ siehst du, ob jedes Netz über NetBird erreichbar ist und ob es einen Ausfallweg gibt, also mehr als einen verbundenen Routing-Peer.",
          "Die Werkbank ruft die Dienste am Reverse Proxy alle fünf Minuten auf und zeigt Antwort, Antwortzeit, Verfügbarkeit über 30 Tage und wann das Zertifikat abläuft.",
          "Antwortet ein Dienst nicht oder fällt ein Netz aus, steht das als kritischer Hinweis auf der Übersicht.",
        ],
      },
      {
        area: "Verwaltung",
        entries: [
          "Unter NetBird trägst du die Adressen von Signal und Relay ein, damit die Werkbank sie prüft.",
        ],
      },
    ],
  },
  {
    version: "0.158.0",
    date: "2026-11-28",
    summary: "Neu im IT-Monitoring: NetBird mit Übersicht und Peers.",
    sections: [
      {
        area: "IT-Monitoring",
        entries: [
          "Unter NetBird siehst du, wie viele Geräte verbunden sind, welche Client-Versionen laufen und was du prüfen solltest, z. B. Anmeldungen, die bald ablaufen, oder Geräte, die lange nicht da waren.",
          "„Peers“ listet alle Geräte mit Person, Status und Version. Rechts siehst du Gruppen, die Verbindungen der letzten sieben Tage und, wenn vorhanden, das passende Gerät im IT-Bestand.",
          "Den Bereich siehst du mit dem neuen Recht „NetBird“. Die Werkbank liest NetBird nur und ändert nichts.",
        ],
      },
      {
        area: "Verwaltung",
        entries: ["Unter NetBird trägst du Adresse und API-Token ein und prüfst die Verbindung."],
      },
    ],
  },
  {
    version: "0.157.0",
    date: "2026-11-28",
    summary:
      "FortiGate zeigt den Weg einer Verbindung, den Internet-Ausgang je Netz und alle Änderungen.",
    sections: [
      {
        area: "IT-Monitoring",
        entries: [
          "Die Pfad-Analyse zeigt, welche Firewalls eine Verbindung passiert und welche Policy jeweils greift, mit NAT, Profilen und Befunden. Auf Wunsch prüft jedes Gerät das Ergebnis selbst gegen.",
          "„Internet & Topologie“ zeigt, über welche Firewall jedes interne Netz ins Internet kommt, und wie die Geräte verbunden sind.",
          "„Änderungen“ listet, was sich an der Konfiguration geändert hat, mit den Werten vorher und nachher. Zwei beliebige Abrufe kannst du vergleichen. Mit FortiAnalyzer steht dabei, wer geändert hat.",
          "Geänderte Konfigurationen meldet die Glocke.",
        ],
      },
      {
        area: "Verwaltung",
        entries: [
          "Unter FortiGate prüfst du mit „FortiAnalyzer prüfen“, ob der Zugang zum FortiAnalyzer klappt.",
        ],
      },
    ],
  },
  {
    version: "0.156.0",
    date: "2026-11-28",
    summary:
      "FortiGate prüft die Policies und zeigt Befunde, die du als Ausnahme hinnehmen kannst.",
    sections: [
      {
        area: "IT-Monitoring",
        entries: [
          "Neu unter FortiGate ist die Seite „Befunde“: Sie zeigt Policies, die zu viel erlauben, die nie greifen oder lange keinen Treffer hatten, sowie Objekte, die sich zwischen den Firewalls unterscheiden. Jeder Befund hat eine Stufe (hoch, mittel, Hinweis) und führt zur Policy oder zum Objekt.",
          "Ist ein Befund gewollt, nimmst du ihn mit Begründung und Frist als Ausnahme hin. Ändert sich die Policy, gilt die Ausnahme nicht mehr.",
          "Neue Befunde der Stufe hoch oder mittel meldet die Glocke.",
        ],
      },
      {
        area: "Verwaltung",
        entries: [
          "Unter FortiGate › Prüfregeln schaltest du einzelne Regeln ab, trägst schützenswerte Zonen ein und legst fest, ab wann eine Policy ohne Treffer auffällt.",
        ],
      },
    ],
  },
  {
    version: "0.155.0",
    date: "2026-11-28",
    summary: "FortiGate zeigt jetzt den Fabric-Sync und unbenutzte Objekte.",
    sections: [
      {
        area: "IT-Monitoring",
        entries: [
          "Die Leiste „Objekt-Synchronisierung“ zeigt je Firewall, ob sie Objekte aus der Security Fabric übernimmt, und wie viele Objekte synchron, abweichend oder nur lokal sind. In „Adressen & Dienste“ kannst du danach filtern.",
          "Neu ist die Seite „Unbenutzte Objekte“: Adressen, Gruppen, Dienste, VIPs und IP-Pools, auf die nichts mehr verweist, mit dem Datum, seit dem sie unbenutzt sind. Ausgewählte Objekte lädst du als Aufräumliste herunter. Gelöscht wird nichts.",
        ],
      },
    ],
  },
  {
    version: "0.154.0",
    date: "2026-11-28",
    summary: "Neu im IT-Monitoring: FortiGate mit Policies, Adressen und Diensten aller Firewalls.",
    sections: [
      {
        area: "IT-Monitoring",
        entries: [
          "Unter FortiGate siehst du die Policies aller Firewalls in der Reihenfolge, in der sie greifen. Offene Angaben wie „all“ oder „ALL“ sind markiert. Die Suche findet zu einer IP auch die Netze und Gruppen, in denen sie liegt, und zu einer Zahl den Port oder die Policy-ID.",
          "„Adressen & Dienste“ fasst die Objekte aller Geräte nach Namen zusammen und zeigt, wo sie verwendet werden und ob sie sich zwischen den Geräten unterscheiden.",
          "Den Bereich siehst du mit dem neuen Recht „FortiGate“. Die Werkbank liest die Firewalls nur und ändert nichts an ihnen.",
        ],
      },
      {
        area: "Verwaltung",
        entries: [
          "Unter Verwaltung › FortiGate trägst du die Geräte ein, prüfst die Verbindung und legst fest, wie oft abgerufen wird und wie lange die Daten bleiben.",
        ],
      },
    ],
  },
  {
    version: "0.153.0",
    date: "2026-11-27",
    summary: "Neuer Baustein in der Dokumentation: Verweise auf Zugänge in Bitwarden.",
    sections: [
      {
        area: "Dokumentation",
        entries: [
          "Mit dem Baustein „Bitwarden-Einträge“ setzt du auf einer Seite Verweise auf die passenden Zugänge im Passwort-Tresor. Ein Klick auf „Öffnen“ bringt dich direkt zum Eintrag. Passwörter stehen dabei nie in der Werkbank.",
          "Die Doku-Verwaltung trägt dafür unter „Versionen“ die Adresse des Tresors ein.",
        ],
      },
    ],
  },
  {
    version: "0.152.0",
    date: "2026-11-27",
    summary: "Seiten in der Dokumentation über das Plus im Baum anlegen, mit Emoji vor dem Titel.",
    sections: [
      {
        area: "Dokumentation",
        entries: [
          "Im Seitenbaum steht rechts an jedem Arbeitsbereich und jeder Seite ein kleines Plus. Damit legst du eine Seite oder Unterseite an und tippst den Titel direkt im Baum ein. Enter legt an und öffnet die Seite, Esc bricht ab.",
          "Seiten und Arbeitsbereiche können ein Emoji vor dem Namen haben. Du wählst es beim Anlegen oder über das Feld vor dem Titel einer Seite; es steht dann im Baum, in der Suche und im Pfad.",
        ],
      },
    ],
  },
  {
    version: "0.151.1",
    date: "2026-11-27",
    summary: "Abgeschlossene Rückmeldungen werden nach 30 Tagen gelöscht.",
    sections: [
      {
        area: "Werkbank",
        entries: [
          "Ist eine Rückmeldung erledigt oder nicht umgesetzt, löscht die Werkbank sie 30 Tage später ganz, mit Antworten und Bildschirmfoto. Offene Rückmeldungen bleiben.",
        ],
      },
    ],
  },
  {
    version: "0.151.0",
    date: "2026-11-27",
    summary: "Fehler melden und Ideen geben, direkt aus jeder Seite.",
    sections: [
      {
        area: "Werkbank",
        entries: [
          "Neu: der Daumen oben rechts. Damit meldest du einen Fehler oder gibst eine Idee zur Seite, auf der du gerade bist. Am Handy findest du „Rückmeldung geben“ im Kontomenü.",
          "Bei einem Fehler kannst du ein Bildschirmfoto mitschicken: aufnehmen, auswählen oder mit Strg + V einfügen. Vor dem Senden siehst du, welche technischen Angaben mitgehen.",
          "Unter „Meine Rückmeldungen“ im Kontomenü siehst du den Stand und die Antworten der IT. Bei einer Antwort meldet sich die Glocke.",
          "Für die Verwaltung gibt es die neue Seite „Rückmeldungen“ zum Bearbeiten und Antworten.",
        ],
      },
    ],
  },
  {
    version: "0.150.1",
    date: "2026-11-27",
    summary: "Der Abruf der M365-Einstellungen fragt große Dienste wie Intune in Teilen ab.",
    sections: [
      {
        area: "M365-Konfiguration",
        entries: [
          "Dienste mit vielen Einstellungstypen, zum Beispiel Intune, werden jetzt in mehreren Teilen abgefragt, damit die Antworten nicht zu groß werden. Klappt ein Teil nicht, werden die übrigen trotzdem übernommen.",
          "Fehlermeldungen nennen dabei auch den Teil, zum Beispiel „Intune · Teil 2/3“.",
        ],
      },
    ],
  },
  {
    version: "0.150.0",
    date: "2026-11-27",
    summary: "Im IT-Bestand gibt es jetzt Ausgabe und Rückgabe von Geräten.",
    sections: [
      {
        area: "IT-Bestand",
        entries: [
          "Neu: „Ausgabe“. Damit bekommt eine Person Geräte dauerhaft für ihre Arbeit. Erst bereitest du alles mit einer Checkliste vor, dann bekommt die Person eine Mail (auf Wunsch auch in Teams), dass ihre Geräte bereit sind.",
          "Die Person bestätigt den Empfang mit ihrer Unterschrift bei der IT oder über einen Link in der Mail, ohne Anmeldung. Danach steht das Übergabeprotokoll bei der Ausgabe und lässt sich drucken.",
          "Neu: „Rückgabe“. Sie zeigt alle Geräte einer Person auf einen Blick, auch aus Verleihen. Wird das Konto der Person deaktiviert, legt die Werkbank die Rückgabe selbst an.",
          "In den Stammdaten pflegst du unter „Ausgabe“ das Zubehör je Hardware-Art, die Vorlagen der Checkliste und die Nutzungsregeln.",
        ],
      },
      {
        area: "Tickets",
        entries: [
          "Die Vorschläge in „An“ und „Cc“ sind übersichtlicher: getrennt nach Beteiligten und Personen aus dem Firmenverzeichnis, mit Name, Mailadresse und Abteilung untereinander.",
        ],
      },
    ],
  },
  {
    version: "0.149.0",
    date: "2026-11-27",
    summary: "Die Einstellungen eines Ticket-Bereichs sind in vier Reiter geordnet.",
    sections: [
      {
        area: "Tickets",
        entries: [
          "Die Einstellungen eines Bereichs haben jetzt vier Reiter: Allgemein, E-Mail, Arbeit und Pflege. Jeder Reiter zeigt seine Schritte nummeriert untereinander.",
          "Neue Bereiche, alle Bereiche im Überblick, Rollen und das Protokoll findest du unter „Bereiche verwalten“. Alte Lesezeichen führen automatisch an die richtige Stelle.",
          "Die erlaubten Dateitypen für Anhänge sind in Gruppen sortiert, ein Häkchen wählt eine ganze Gruppe.",
          "In „An“ und „Cc“ findest du jetzt auch Personen aus dem Firmenverzeichnis, nicht nur die Beteiligten des Tickets.",
          "„Gelöst“ beim Abschließen eines Tickets sieht jetzt aus wie die übrigen Eingabefelder.",
        ],
      },
    ],
  },
  {
    version: "0.148.0",
    date: "2026-11-26",
    summary: "Antworten in Tickets haben jetzt „An“ und „Cc“ wie im Mailprogramm.",
    sections: [
      {
        area: "Tickets",
        entries: [
          "Beim Antworten stehen oben die Felder „An“ und „Cc“. Mit dem × nimmst du jemanden heraus, auch den Melder. Beim Klick ins Feld siehst du die Beteiligten, eine andere Adresse tippst du einfach ein.",
          "„Antworten an alle“ setzt alle Beteiligten in Cc. Neue Adressen werden Beteiligte des Tickets, und im Verlauf steht, wer die Antwort in An und Cc bekommen hat.",
          "Antworten, Antworten an alle, Weiterleiten und interne Notizen haben Symbole wie im Mailprogramm.",
          "Die Felder für eine Erinnerung sehen jetzt aus wie alle anderen Eingabefelder.",
        ],
      },
    ],
  },
  {
    version: "0.147.0",
    date: "2026-11-26",
    summary:
      "Live-Bausteine, Verweise und Tabellen fügst du in der Doku jetzt über ein ruhiges Fenster ein.",
    sections: [
      {
        area: "Dokumentation",
        entries: [
          "Live-Baustein, Verweis und Tabelle öffnen ein Fenster in der Mitte, am Handy von unten. Es steht immer an derselben Stelle und springt nicht mehr.",
          "Titel, „Abbrechen“ und „Einfügen“ bleiben immer sichtbar; ist der Inhalt länger, scrollt nur er.",
        ],
      },
    ],
  },
  {
    version: "0.146.0",
    date: "2026-11-26",
    summary: "Code in der Doku wird farbig hervorgehoben.",
    sections: [
      {
        area: "Dokumentation",
        entries: [
          "Bei einem Codeblock wählst du oben die Sprache, zum Beispiel PowerShell, Bash, YAML, JSON oder SQL. Befehle, Texte und Kommentare erscheinen dann in eigenen Farben, in hell und dunkel.",
          "Beim Lesen steht die Sprache oben am Block. Mit „Kopieren“ landet der ganze Code in der Zwischenablage.",
        ],
      },
    ],
  },
  {
    version: "0.145.0",
    date: "2026-11-26",
    summary: "Die Meldungen unter Microsoft 365 › Neuerungen sind besser voneinander getrennt.",
    sections: [
      {
        area: "Microsoft 365",
        entries: [
          "Jede Meldung steht jetzt als eigene Karte mit etwas Abstand zur nächsten. So siehst du auf einen Blick, wo eine Meldung aufhört.",
          "Die Liste ist ruhiger: weniger Farbe, der Status steht als kurzer Text mit Punkt. Nur eine Frist („Handeln bis …“) ist noch farbig hervorgehoben.",
        ],
      },
    ],
  },
  {
    version: "0.144.1",
    date: "2026-11-26",
    summary: "Der Abruf der M365-Einstellungen funktioniert wieder.",
    sections: [
      {
        area: "Microsoft 365",
        entries: [
          "Seit 0.141.0 scheiterte der Abruf der Einstellungen schon beim Start, weil Microsoft die Namen der Abrufaufträge zu lang fand. Die Namen sind jetzt kürzer.",
          "Lehnt Microsoft eine Anfrage ab, nennt der Fehlertext jetzt auch, welche Angabe nicht gepasst hat.",
        ],
      },
    ],
  },
  {
    version: "0.144.0",
    date: "2026-11-26",
    summary:
      "Die Neuerungen von Microsoft 365 stehen jetzt unter Microsoft 365, geordnet nach Kategorien.",
    sections: [
      {
        area: "Microsoft 365",
        entries: [
          "Die Meldungen aus dem Nachrichtencenter findest du jetzt unter Microsoft 365 › Neuerungen › Nachrichtencenter, gleich neben der Konfiguration. Der eigene Bereich Evergreen entfällt vorerst; alte Links und angeheftete Seiten führen automatisch auf die neue Seite.",
          "Die Liste ist nach Kategorien geordnet, zum Beispiel Exchange & Outlook, Teams oder Copilot & KI. Jede Kategorie lässt sich auf- und zuklappen und zeigt, wie viele Meldungen neu sind oder eine Frist haben. Über „Kategorie“ in der Filterzeile siehst du nur eine davon.",
          "Ein Eintrag öffnet sich jetzt als eigene Seite mit Pfad oben. Unten blätterst du zur vorherigen oder nächsten Meldung derselben Kategorie.",
          "Die Kategorie wählt die Werkbank aus dem Dienst der Meldung. Passt sie nicht, änderst du sie mit „Kategorie ändern“; deine Wahl bleibt, auch wenn Microsoft die Meldung aktualisiert.",
        ],
      },
    ],
  },
  {
    version: "0.143.0",
    date: "2026-11-26",
    summary: "Neu bei den Tickets: freiwillige Erfolge mit Abzeichen in sieben Stilen.",
    sections: [
      {
        area: "Tickets",
        entries: [
          "Unter Tickets › Meine Erfolge kannst du Erfolge einschalten. Sie sind freiwillig und zählen erst ab dem Einschalten, zum Beispiel beschriebene Lösungen, Übergaben mit Notiz oder zusammengeführte Tickets. Es gibt keine Rangliste und keine Zeitmessung.",
          "Jeder Erfolg hat 30 Stufen; mit jeder Stufe wird das Abzeichen prächtiger. Den Stil wählst du selbst: Wappen, Neon, Fantasy, Pixel, Flach, Rangabzeichen oder Sammelkarte.",
          "Bis zu drei Erfolge stellst du in deine Vitrine. Wenn du willst, sehen Kolleginnen und Kollegen aus deinen Bereichen sie auf der Ticketseite. Neue Stufen blendet die Werkbank kurz ein.",
          "Schaltest du die Erfolge wieder aus, löscht die Werkbank alles Gesammelte.",
        ],
      },
    ],
  },
  {
    version: "0.142.1",
    date: "2026-11-26",
    summary: "Die Farbpunkte der Bereiche in der Ticketliste sind wieder zu sehen.",
    sections: [
      {
        area: "Tickets",
        entries: [
          "In der Ticketliste stehen die Farbpunkte jetzt neben den Namen der Bereiche, und die Zeile „Bereiche:“ hat wieder Abstand zum Rand.",
        ],
      },
    ],
  },
  {
    version: "0.142.0",
    date: "2026-11-26",
    summary: "Tickets: Bereiche in Farbe, deine Tickets hervorgehoben und ein klarerer Verlauf.",
    sections: [
      {
        area: "Tickets",
        entries: [
          "Jeder Bereich hat eine Farbe. In der Liste steht sie als Streifen am Anfang der Zeile und als Punkt neben dem Namen des Bereichs. Die Ticket-Verwaltung wählt die Farbe in den Einstellungen.",
          "Tickets, für die du zuständig bist, sind in der Liste hervorgehoben: getönte Zeile, fetter Betreff und „Du“.",
          "Bei „Offen“, „Mir zugewiesen“ und „Nicht zugewiesen“ siehst du gleich, wie viele Tickets es dort gibt.",
          "Im Verlauf steht bei jedem Eintrag, von wem an wen er ging. Eingänge stehen links, Antworten rechts in Blau, interne Notizen gelb. Weiterleitungen nach außen sind türkis mit gestricheltem Rand, damit du sie nicht mit Notizen verwechselst.",
          "„Verschieben nach“ und „Beteiligte“ rechts beim Ticket haben mehr Platz und werden nicht mehr abgeschnitten.",
        ],
      },
    ],
  },
  {
    version: "0.141.0",
    date: "2026-11-26",
    summary: "Der Abruf der Microsoft-365-Einstellungen klappt zuverlässiger.",
    sections: [
      {
        area: "Microsoft 365",
        entries: [
          "Die Einstellungen werden jetzt je Dienst getrennt gelesen (zum Beispiel Entra, Exchange, Teams). Hakt ein Dienst, fehlen nur seine Einstellungen; der Abruf heißt dann „Teilweise“ und die übrigen Dienste kommen trotzdem an.",
          "Antwortet Microsoft nur kurz nicht, versucht die Werkbank es von selbst noch einige Male. Waren die Daten bei Microsoft schon fertig, holt sie der nächste Abruf ab.",
          "Bei den Snapshots siehst du bei jedem Fehler, welcher Dienst und welcher Schritt betroffen war. Ein Info-Symbol erklärt, was „Teilweise“ bedeutet.",
          "SharePoint und OneDrive werden auch dann gelesen, wenn der übrige Abruf scheitert.",
        ],
      },
    ],
  },
  {
    version: "0.140.0",
    date: "2026-11-26",
    summary: "Die Doku springt nicht mehr, wenn die Verbindung kurz abreißt.",
    sections: [
      {
        area: "Doku",
        entries: [
          "Reißt die Verbindung kurz ab, bleibt die Seite, wo sie ist, und du kannst weiterschreiben. Oben steht „Verbindung unterbrochen – Änderungen werden nachgereicht“; danach wird alles abgeglichen.",
        ],
      },
      {
        area: "Überall",
        entries: ["Der Stern bei Pflichtfeldern steht wieder direkt neben der Beschriftung."],
      },
    ],
  },
  {
    version: "0.139.0",
    date: "2026-11-26",
    summary: "Ab fünf Möglichkeiten suchst du direkt im Feld; lange Texte passen in die Karten.",
    sections: [
      {
        area: "Überall",
        entries: [
          "Bis vier Möglichkeiten wählst du auf Karten oder mit Knöpfen, ab fünf in einem Suchfeld: Beim Antippen öffnet ein Fenster mit allen Einträgen, jedes Zeichen grenzt ein.",
          "Lange Bezeichnungen brechen in Karten, Knöpfen und Treffern um, statt herauszulaufen.",
        ],
      },
      {
        area: "Doku",
        entries: ["Das Fenster „Verweis einfügen“ passt am Tablet wieder ganz auf den Bildschirm."],
      },
    ],
  },
  {
    version: "0.138.0",
    date: "2026-11-25",
    summary: "Die IT-Tools wählen wie der Rest der Werkbank.",
    sections: [
      {
        area: "IT-Tools",
        entries: [
          "Statt Auswahllisten gibt es Knöpfe für wenige Möglichkeiten, Karten für einige und ein Suchfeld für viele, zum Beispiel bei Präfix oder Zeitzone.",
          "„Zeitzone hinzufügen“ fügt die gewählte Zeitzone sofort hinzu.",
        ],
      },
    ],
  },
  {
    version: "0.137.0",
    date: "2026-11-25",
    summary:
      "Einheitliche Masken auch im IT-Bestand, in der Doku, bei Projekten und in der Verwaltung.",
    sections: [
      {
        area: "IT-Bestand",
        entries: [
          "Geräte, Stellen und Arbeitsplätze erfasst du in Masken mit Beschriftung über dem Feld und Stern für Pflichtfelder. Fehlt etwas, steht oben eine Liste mit Links zu den Feldern.",
          "Art, Modell, Abteilung, Zweck und Vorlage wählst du auf Karten oder, bei vielen Einträgen, in einem Suchfeld.",
        ],
      },
      {
        area: "Doku",
        entries: [
          "Im Live-Baustein wählst du Bereich, Etage, Raum, Art und Projekt auf Karten oder im Suchfeld; Status und Zeitraum mit Knöpfen.",
          "„Neue Seite“ fragt den Arbeitsbereich genauso ab.",
        ],
      },
      {
        area: "IT-Projekte und Verwaltung",
        entries: [
          "Status und feste Auswahlen sind Knöpfe statt Auswahllisten.",
          "Die Knöpfe sagen, was passiert, z. B. „Rechte speichern“ oder „Eintrag speichern“.",
        ],
      },
    ],
  },
  {
    version: "0.136.0",
    date: "2026-11-25",
    summary: "Personen und Verweise suchst du wie alle anderen Auswahlen.",
    sections: [
      {
        area: "Überall",
        entries: [
          "Bei Stellen, Verleih und Vorgängen suchst du Personen aus Entra direkt im Feld. Ab zwei Zeichen erscheinen die Treffer in einem Fenster darunter, mit den Pfeiltasten wählst du, Enter übernimmt.",
          "In der Doku funktionieren „Personen hinzufügen“ und „Verweis einfügen“ genauso; die Art des Verweises wählst du auf Karten.",
        ],
      },
    ],
  },
  {
    version: "0.135.0",
    date: "2026-11-25",
    summary: "Einheitliche Masken im IT-Budget und bei Tickets.",
    sections: [
      {
        area: "IT-Budget",
        entries: [
          "Posten, Verträge, Rechnungen und Konten sehen gleich aus: Beschriftung über dem Feld, Pflichtfelder mit Stern. Fehlt etwas, steht oben eine Liste mit Links direkt zu den Feldern.",
          "Konto, IT-Projekt und Partner wählst du bei wenigen Einträgen auf Karten, bei vielen in einem Suchfeld mit Treffern beim Tippen. Den Budgetposten einer Rechnungsposition suchst du direkt im Feld.",
          "Die Knöpfe sagen, was passiert: „Posten anlegen“, „Vertrag anlegen“, „Rechnung erfassen“.",
        ],
      },
      {
        area: "Tickets",
        entries: [
          "„Neues Ticket“ ist in drei Abschnitte gegliedert. Bereich und Kategorie wählst du auf Karten, Eingangsweg und Priorität mit Knöpfen.",
          "Die Knöpfe in den Einstellungen heißen nach dem, was sie speichern, z. B. „Fristen speichern“.",
        ],
      },
    ],
  },
  {
    version: "0.134.0",
    date: "2026-11-25",
    summary: "Suchen über Listen zeigen die Treffer sofort in einem Fenster.",
    sections: [
      {
        area: "Überall",
        entries: [
          "Tippst du in die Suche über einer Liste, erscheinen die besten Treffer sofort in einem Fenster darunter. Ein Klick oder Enter öffnet den Eintrag, mit den Pfeiltasten wählst du, Esc schließt.",
          "Das gilt für Hardware, Arbeitsplätze, Verleih, Vorgänge, Budgetposten, Verträge, Rechnungen, Evergreen, Zabbix-Hosts, Tickets, Projekte, Gerätezuordnung und Berechtigungen.",
          "Die Suchfelder heißen überall „Suchen“; im Feld steht, wonach du suchen kannst.",
        ],
      },
    ],
  },
  {
    version: "0.133.0",
    date: "2026-11-25",
    summary: "Einheitlichere Suche und Auswahl.",
    sections: [
      {
        area: "Überall",
        entries: [
          "Felder, in denen du aus vielen Einträgen wählst (zum Beispiel Raum, Stelle, Gerät, Partner oder Vertrag), öffnen ein Fenster über der Seite. Oben steht, wie viele Einträge es gibt; jedes Zeichen grenzt sofort ein.",
          "Das Fenster schiebt die Seite nicht mehr nach unten und schließt, sobald du daneben klickst.",
          "Suchfelder über Listen haben eine Lupe und ein „✕“ zum Leeren.",
          "Pflichtfelder sind mit „*“ markiert.",
        ],
      },
    ],
  },
  {
    version: "0.132.1",
    date: "2026-11-25",
    summary: "Snapshots exportieren nur noch Admins.",
    sections: [
      {
        area: "Microsoft 365",
        entries: [
          "Den Stand eines Snapshots als JSON oder CSV herunterladen können nur noch Admins der Werkbank. Alle anderen sehen die Spalte „Export“ nicht mehr.",
        ],
      },
    ],
  },
  {
    version: "0.132.0",
    date: "2026-11-25",
    summary: "Mehr Hardware-Daten aus NinjaOne, Vorschau für Live-Bausteine.",
    sections: [
      {
        area: "IT-Bestand",
        entries: [
          "Im Reiter „Technik“ stehen jetzt auch Prozessor und Laufwerke aus NinjaOne.",
          "Die Daten von Lenovo (PSREF) stehen darunter und sind zuerst eingeklappt. Sie zeigen nur noch, was NinjaOne nicht weiß, zum Beispiel Grafik, WLAN, Garantie ab Werk und Support-Ende.",
        ],
      },
      {
        area: "Dokumentation",
        entries: [
          "Beim Einfügen eines Live-Bausteins siehst du gleich eine Vorschau, die sich beim Tippen und Umstellen anpasst.",
          "Die Auswahlfelder dort sehen aus wie überall in der Werkbank.",
          "Im Menü für Bausteine gibt es nur noch eine Scrollleiste; das Suchfeld bleibt oben stehen.",
        ],
      },
    ],
  },
  {
    version: "0.131.0",
    date: "2026-11-25",
    summary: "IT-Bestand: technische Daten von Lenovo sind zurück.",
    sections: [
      {
        area: "IT-Bestand",
        entries: [
          "Für Lenovo-Rechner holt die Werkbank wieder die technischen Daten von Lenovo (PSREF), jetzt über die offizielle Schnittstelle. Ein Admin schaltet das in der Verwaltung bei NinjaOne ein.",
          "Im Reiter „Technik“ stehen die Eckdaten wie Prozessor, Arbeitsspeicher, Speicher, Garantie ab Werk und Support-Ende bei Lenovo, dazu alle Merkmale und ein Link zur Lenovo-Seite.",
          "Mit „Bei PSREF abrufen“ holst du die Daten eines Geräts sofort neu.",
        ],
      },
    ],
  },
  {
    version: "0.130.0",
    date: "2026-11-25",
    summary: "Tabellen in der Dokumentation lassen sich viel leichter bearbeiten.",
    sections: [
      {
        area: "Dokumentation",
        entries: [
          "Beim Einfügen einer Tabelle wählst du die Größe in einem Raster und ob die erste Zeile eine Kopfzeile ist.",
          "Über der Tabelle steht eine eigene Leiste: Zeilen und Spalten einfügen oder löschen, Kopfzeile an oder aus, Tabelle löschen (mit Rückfrage).",
          "Die Zelle, in der du schreibst, ist umrandet; ihre Zeile und Spalte sind leicht hinterlegt. Unter und neben der Tabelle hängst du mit „+“ Zeilen und Spalten an.",
          "Am Handy findest du die Tabellen-Knöpfe unten am Bildschirm, alles Weitere unter „Mehr …“.",
          "Das Menü für Bausteine bleibt kompakt und öffnet sich unter der Zeile, statt sich über die ganze Seite zu strecken.",
        ],
      },
    ],
  },
  {
    version: "0.129.1",
    date: "2026-11-25",
    summary: "Evergreen erkennt mehr Rollout-Zeiten aus Microsoft-Meldungen.",
    sections: [
      {
        area: "Evergreen",
        entries: [
          "Die Rollout-Phasen werden jetzt auch erkannt, wenn Microsoft den Zeitplan unter „Rollout Schedule“ nennt oder nur Zeilen wie „Worldwide: … August 2026 …“ schreibt.",
          "Frühere Termine in Klammern („previously …“) zählen nicht mehr mit.",
          "Bestehende Meldungen bekommen beim nächsten Abruf neue Vorschläge. Was du schon geprüft hast, bleibt.",
        ],
      },
    ],
  },
  {
    version: "0.129.0",
    date: "2026-11-25",
    summary: "Töne für Benachrichtigungen und eine eigene Seite zum Einstellen.",
    sections: [
      {
        area: "Benachrichtigungen",
        entries: [
          "Die Einstellungen haben eine eigene Seite: im Kontomenü unter „Benachrichtigungen“ oder in der Glocke unter „Einstellungen“.",
          "Neu sind Töne: Wenn du sie einschaltest, erklingt bei einer neuen Benachrichtigung ein Ton. Den Ton wählst du je Bereich und kannst ihn vorher anhören.",
          "Kommen mehrere Benachrichtigungen auf einmal, hörst du nur einen Ton. Auf Wunsch bleibt es von 18 bis 7 Uhr still oder klingt nur, wenn die Werkbank im Hintergrund ist.",
          "Am Handy ist die Seite übersichtlicher: je Art eine Zeile, tippen klappt die Schalter auf.",
        ],
      },
    ],
  },
  {
    version: "0.128.1",
    date: "2026-11-25",
    summary: "Baustein-Menü ohne Springen, Grundriss-Auswahl aufgeräumt.",
    sections: [
      {
        area: "Dokumentation",
        entries: [
          "Das Menü für Bausteine öffnet sich jetzt, ohne dass die Seite springt: unter der Zeile oder, wenn unten kein Platz ist, darüber.",
          "Das Menü bleibt offen, wenn du kurz in ein anderes Fenster wechselst.",
        ],
      },
      {
        area: "IT-Bestand",
        entries: ["Die Auswahl der Ausrichtung des Grundrisses sieht aus wie die anderen Felder."],
      },
    ],
  },
  {
    version: "0.128.0",
    date: "2026-11-25",
    summary: "IT-Bestand: Grundrisse drehen.",
    sections: [
      {
        area: "IT-Bestand",
        entries: [
          "Liegt ein Grundriss quer oder auf dem Kopf, drehst du ihn unter „Etage bearbeiten“ bei „Ausrichtung des Grundrisses“ in Vierteldrehungen. Räume und Arbeitsplätze drehen mit, die Namen bleiben gut lesbar.",
        ],
      },
      {
        area: "Navigation",
        entries: [
          "Die Namen in der Leiste links werden nicht mehr abgeschnitten, auch wenn wenig Platz in der Höhe ist.",
        ],
      },
    ],
  },
  {
    version: "0.127.0",
    date: "2026-11-25",
    summary: "Handbuch und Verwaltung im Kontomenü.",
    sections: [
      {
        area: "Navigation",
        entries: [
          "Das Handbuch und – für Admins – die Verwaltung öffnest du jetzt über dein Kontomenü oben rechts. Die Leiste links zeigt nur noch die Bereiche, mit denen du arbeitest.",
          "Bist du in der Verwaltung oder im Handbuch, stehen deren Seiten wie gewohnt links im Menü.",
        ],
      },
    ],
  },
  {
    version: "0.126.1",
    date: "2026-11-25",
    summary: "Dokumentation: Bausteine einfügen ohne Springen.",
    sections: [
      {
        area: "Dokumentation",
        entries: [
          "Das Menü für Bausteine erscheint jetzt direkt unter der Stelle, an der du schreibst. Die Seite springt beim Einfügen nicht mehr ganz nach oben.",
          "Die Liste der Bausteine ist wieder ordentlich: Name und Beschreibung stehen sauber untereinander.",
        ],
      },
    ],
  },
  {
    version: "0.126.0",
    date: "2026-11-25",
    summary: "Neu: Datensicherung in der Verwaltung.",
    sections: [
      {
        area: "Verwaltung",
        entries: [
          "Neue Seite „Datensicherung“: Die Werkbank sichert täglich zur gewählten Uhrzeit alle Daten und Dateien verschlüsselt auf den Server. Du legst fest, wie viele Sicherungen bleiben, und kannst mit „Jetzt sichern“ sofort eine anlegen.",
          "Die Seite zeigt, ob alles eingerichtet ist, welche Sicherungen da sind und wie die letzten Läufe ausgegangen sind. Schlägt eine Sicherung fehl, bekommst du eine Benachrichtigung.",
          "Unten auf der Seite steht die Anleitung zum Einrichten und zum Zurückspielen einer Sicherung.",
        ],
      },
    ],
  },
  {
    version: "0.125.1",
    date: "2026-11-24",
    summary: "Sicherheit: frische Anmeldung beim Vergeben von Rechten, Links strenger geprüft.",
    sections: [
      {
        area: "Tickets",
        entries: [
          "Rollen in einem Bereich vergeben oder entziehen und neue Bereiche anlegen geht nur mit frischer Anmeldung, wie in der Verwaltung. Liegt deine letzte Anmeldung länger als 15 Minuten zurück, bietet die Werkbank oben die erneute Anmeldung an.",
        ],
      },
      {
        area: "Dokumentation",
        entries: [
          "Personen eines Arbeitsbereichs hinzufügen, entfernen oder ihre Rolle ändern geht nur mit frischer Anmeldung. Name und Beschreibung änderst du weiter ohne.",
          "Links auf Seiten der Werkbank dürfen keinen umgekehrten Schrägstrich (\\) mehr enthalten. Solche Links sahen intern aus, führten aber auf eine fremde Seite.",
        ],
      },
    ],
  },
  {
    version: "0.125.0",
    date: "2026-11-24",
    summary: "Dokumentation: Seiten verschieben.",
    sections: [
      {
        area: "Dokumentation",
        entries: [
          "Mit „Verschieben“ rechts unter „Seite“ legst du eine Seite an einen anderen Platz im Arbeitsbereich, ganz oben oder unter eine andere Seite. Unterseiten wandern mit.",
        ],
      },
    ],
  },
  {
    version: "0.124.2",
    date: "2026-11-24",
    summary: "Aufräumarbeiten im Hintergrund.",
    sections: [
      {
        area: "Dokumentation",
        entries: [
          "Sehr große Seiten (über eine Million Zeichen) nimmt die Werkbank jetzt nicht mehr an. Teile solche Seiten bitte auf.",
        ],
      },
    ],
  },
  {
    version: "0.124.1",
    date: "2026-11-24",
    summary: "Konto zeigt deine Rechte je Bereich.",
    sections: [
      {
        area: "Konto und Handbuch",
        entries: [
          "Unter Konto › Meine Rechte siehst du je Bereich deine Stufe, zum Beispiel „IT-Budget · Verwalten“, so wie sie unter Verwaltung › Berechtigungen vergeben ist.",
          "Das Handbuch nennt bei jedem Thema Bereich und Stufe statt technischer Rollennamen.",
        ],
      },
    ],
  },
  {
    version: "0.124.0",
    date: "2026-11-24",
    summary: "Tickets: Favoriten und zuletzt geöffnete Tickets im Menü.",
    sections: [
      {
        area: "Tickets",
        entries: [
          "Unter „Neues Ticket“ stehen jetzt deine Favoriten und die zuletzt geöffneten Tickets mit Status. Mit dem Stern hältst du ein Ticket fest, mit dem X nimmst du es aus der Liste. Am Handy findest du beides im Menü.",
          "Unter Konto › Tickets stellst du ein, wie viele Tickets die Liste höchstens zeigt und ob sie kompakt oder normal aussieht. Das gilt auf allen deinen Geräten.",
          "Ein Ticket öffnet direkt bei der letzten Mitteilung.",
          "Antwortet jemand per Mail, landet das Logo aus unseren Mails nicht mehr als Anhang im Ticket.",
        ],
      },
    ],
  },
  {
    version: "0.123.1",
    date: "2026-11-24",
    summary: "IT-Monitoring nur mit eigener Berechtigung.",
    sections: [
      {
        area: "IT-Monitoring",
        entries: [
          "Die Admin-Gruppe sieht das IT-Monitoring nur noch mit der Berechtigung IT-Monitoring „Lesen“.",
          "Die Einrichtung von Zabbix steht jetzt unter Verwaltung › Zabbix.",
        ],
      },
    ],
  },
  {
    version: "0.123.0",
    date: "2026-11-24",
    summary: "Dokumentation: Kommentare, Verweise und Live-Bausteine.",
    sections: [
      {
        area: "Dokumentation",
        entries: [
          "Text markieren und kommentieren, antworten und als erledigt markieren. Mit @ erwähnst du jemanden; die Person bekommt eine Benachrichtigung.",
          "Verweise auf Tickets, Geräte, Stellen, Arbeitsplätze, Räume, IT-Projekte und Verträge mit „#“. Titel und Status siehst du nur, wenn du das Objekt sehen darfst.",
          "Live-Bausteine: Ticketliste, Geräteliste, Projektstand und Vertragsfristen bleiben von selbst aktuell.",
        ],
      },
      {
        area: "Tickets, IT-Bestand, IT-Projekte, IT-Budget",
        entries: [
          "Neuer Abschnitt „In der Dokumentation“ zeigt die Seiten, die auf das Objekt verweisen.",
        ],
      },
    ],
  },
  {
    version: "0.122.1",
    date: "2026-11-24",
    summary: "HTML-Editor startet leer.",
    sections: [
      {
        area: "IT-Tools",
        entries: [
          "Der HTML-Editor öffnet jetzt mit einem leeren Feld. Die Vorlage „Mail-Signatur“ gibt es nicht mehr; die Vorlage „Tabelle“ bleibt.",
        ],
      },
    ],
  },
  {
    version: "0.122.0",
    date: "2026-11-24",
    summary: "Neues IT-Tool: HTML-Editor mit Vorschau.",
    sections: [
      {
        area: "IT-Tools",
        entries: [
          "Neuer HTML-Editor unter Formatter: HTML eingeben und sofort als Vorschau sehen, in der Breite von PC, Tablet oder Handy. Mit Vorlagen für Mail-Signatur und Tabelle, Formatieren, Kopieren und Herunterladen.",
        ],
      },
    ],
  },
  {
    version: "0.121.0",
    date: "2026-11-24",
    summary: "Rechte vergibt die IT jetzt direkt in der Werkbank.",
    sections: [
      {
        area: "Verwaltung",
        entries: [
          "Neue Seite „Berechtigungen“ statt „Rollen“: Für jede Person legst du je Bereich eine Stufe fest, etwa Lesen, Bearbeiten oder Verwalten. Änderungen wirken sofort, ohne neue Anmeldung.",
          "Wer sich anmelden darf und wer in die Verwaltung kommt, regeln zwei Gruppen in Microsoft Entra. Die bisherigen Rollen werden bei der nächsten Anmeldung einmal übernommen.",
          "Personen, die sich noch nie angemeldet haben, kannst du über „Person hinzufügen“ vorab aufnehmen.",
        ],
      },
    ],
  },
  {
    version: "0.120.0",
    date: "2026-11-24",
    summary: "Tickets: Melder sehen, wer ihnen antwortet.",
    sections: [
      {
        area: "Tickets",
        entries: [
          "In Antworten an den Melder steht jetzt dein Name über dem Text und im Kasten unter „Bearbeitet von“. Bei automatischen Mails steht dort die zuständige Person, wenn eine vergeben ist.",
        ],
      },
    ],
  },
  {
    version: "0.119.0",
    date: "2026-11-24",
    summary: "Dokumentation: gemeinsam in Echtzeit schreiben.",
    sections: [
      {
        area: "Dokumentation",
        entries: [
          "Mehrere Personen schreiben gleichzeitig auf derselben Seite. Was die anderen tippen, erscheint sofort, ihr Cursor steht mit Namen im Text.",
          "Oben rechts siehst du, wer gerade auf der Seite ist und ob die Verbindung steht. Bricht sie ab, schreibst du weiter; deine Änderungen werden nachgereicht.",
          "„Rückgängig“ nimmt nur deine eigenen Änderungen zurück.",
        ],
      },
    ],
  },
  {
    version: "0.118.0",
    date: "2026-11-24",
    summary: "Neu: Dokumentation mit Seiten, Rechten und Versionen.",
    sections: [
      {
        area: "Dokumentation",
        entries: [
          "Neuer Bereich „Doku“: Seiten und Unterseiten in Arbeitsbereichen, zum Beispiel für deine Abteilung. Links im Menü stehen alle Seiten als Baum, mit Suche.",
          "Du schreibst einfach los, alles wird automatisch gespeichert. Mit „+ Baustein“ oder „/“ fügst du Überschriften, Listen, Aufgaben, Hinweise, Tabellen und mehr ein.",
          "Unter „Rechte und Teilen“ gibst du einer Seite eigene Rechte, auch für Personen außerhalb des Arbeitsbereichs. Seiten lassen sich sperren.",
          "Versionen entstehen von selbst; wichtige Stände kannst du benennen und alte Stände wiederherstellen.",
          "Gemeinsames Schreiben in Echtzeit, Kommentare und Lese-Links für Externe folgen in den nächsten Schritten.",
        ],
      },
    ],
  },
  {
    version: "0.117.1",
    date: "2026-11-24",
    summary: "Tickets: Mails an Melder werden wieder richtig angezeigt.",
    sections: [
      {
        area: "Tickets",
        entries: [
          "Mails aus den Tickets kamen in Outlook mit seltsamen Zeichen im Text (zum Beispiel „=tatus“) und ohne Logo an. Das ist behoben.",
        ],
      },
    ],
  },
  {
    version: "0.117.0",
    date: "2026-11-24",
    summary: "IT-Bestand: Standortbaum kompakt oder ausführlich.",
    sections: [
      {
        area: "IT-Bestand",
        entries: [
          "Den Standortbaum stellst du oben auf „Kompakt“ oder „Ausführlich“. Kompakt steht jeder Eintrag in einer Zeile, lange Namen siehst du ganz, wenn du darauf zeigst. Ausführlich steht der ganze Name da und darunter Etagen, Räume und freie Plätze.",
          "Jede Ebene hat ein eigenes Symbol, und „Alles einklappen“ klappt den Baum mit einem Klick zu.",
        ],
      },
    ],
  },
  {
    version: "0.116.0",
    date: "2026-11-24",
    summary: "Tickets: Bilder in Mails und Vorschau von Anhängen.",
    sections: [
      {
        area: "Tickets",
        entries: [
          "Bilder, die in einer Mail stehen, zeigt das Ticket jetzt unter „Bilder in der Nachricht“. Im Text steht an ihrer Stelle „Bild 1“, „Bild 2“ und so weiter; ein Klick zeigt das Bild groß.",
          "Anhänge haben eine Vorschau: Bilder öffnen groß und du blätterst mit den Pfeilen, PDF-Dateien öffnen in einem neuen Tab, Textdateien als Auszug. Alles andere lädst du wie bisher herunter.",
        ],
      },
    ],
  },
  {
    version: "0.115.0",
    date: "2026-11-24",
    summary: "Tickets: Lösung beim Wechsel auf „Gelöst“.",
    sections: [
      {
        area: "Tickets",
        entries: [
          "Stellst du ein Ticket auf „Gelöst“, kannst du eine Lösungsart wählen und kurz beschreiben, was gemacht wurde. Beides ist freiwillig.",
          "Du entscheidest, ob die Lösung in der Mail an den Melder steht oder nur intern bleibt.",
          "Die Lösungsarten pflegt die Bereichsverwaltung in den Einstellungen. Die Übersicht zeigt, wie Tickets in den letzten 30 Tagen gelöst wurden.",
        ],
      },
    ],
  },
  {
    version: "0.114.0",
    date: "2026-11-24",
    summary: "Alle Mails im gleichen Aussehen, mit Logo, Fußzeile und Datenschutz-Link.",
    sections: [
      {
        area: "Mails",
        entries: [
          "Alle Mails der Werkbank sehen jetzt gleich aus: Logo und Name oben, darunter der Text und unten eine Fußzeile. Das gilt für Tickets, Weiterleitungen, Benachrichtigungen und den Verleih.",
          "Unter Verwaltung › Allgemein legst du ein eigenes Logo für Mails (PNG), eine Fußzeile und einen Link zur Datenschutzerklärung fest. Beides ist freiwillig.",
        ],
      },
      {
        area: "Tickets",
        entries: [
          "Die eigene „E-Mail-Gestaltung“ in den Ticket-Einstellungen gibt es nicht mehr. Was dort eingestellt war, steht jetzt im Branding.",
          "Mails an Melder zeigen unter dem Text die Ticketnummer, den Betreff und den Status. Die Werkbank wird dort nicht erwähnt, Melder antworten einfach per Mail.",
        ],
      },
    ],
  },
  {
    version: "0.113.0",
    date: "2026-11-24",
    summary: "IT-Bestand: Standortbaum mit einstellbaren Abständen.",
    sections: [
      {
        area: "IT-Bestand",
        entries: [
          "Im Standortbaum stellst du oben unter „Abstände im Baum“ ein, wie dicht die Einträge stehen: kompakt, normal oder weiträumig. Dein Browser merkt sich die Wahl.",
          "Die gewählte Etage im Baum ist wieder farbig hinterlegt, und lange Namen brechen nicht mehr seltsam um.",
        ],
      },
    ],
  },
  {
    version: "0.112.0",
    date: "2026-11-24",
    summary: "Evergreen: Status als Auswahl.",
    sections: [
      {
        area: "Evergreen",
        entries: [
          "Den Status der Einträge wählst du jetzt in einer Auswahl unter der Suche. So musst du in der Liste nicht mehr zur Seite scrollen.",
        ],
      },
    ],
  },
  {
    version: "0.111.0",
    date: "2026-11-24",
    summary: "IT-Bestand: technische Daten von Lenovo vorerst entfernt.",
    sections: [
      {
        area: "IT-Bestand",
        entries: [
          "Die technischen Daten von der Lenovo-Seite PSREF sind vorerst entfernt. Im Reiter „Technik“ stehen nur noch die Daten aus NinjaOne, und in der Verwaltung gibt es die Einstellungen dazu nicht mehr.",
        ],
      },
    ],
  },
  {
    version: "0.110.1",
    date: "2026-11-24",
    summary: "IT-Bestand: Suchfeld und Auswahl in der Raumliste im gewohnten Aussehen.",
    sections: [
      {
        area: "IT-Bestand",
        entries: [
          "„Raum suchen“ und „Zeigen“ neben dem Grundriss sehen jetzt aus wie die übrigen Such- und Auswahlfelder, auch im dunklen Design.",
        ],
      },
    ],
  },
  {
    version: "0.110.0",
    date: "2026-11-23",
    summary: "IT-Bestand: Pool-Arbeitsplätze ohne feste Stelle.",
    sections: [
      {
        area: "IT-Bestand",
        entries: [
          "Neu ist der Pool-Arbeitsplatz für Plätze, die absichtlich keiner Stelle gehören, etwa beim Desk-Sharing, für Gäste oder Schulungen. Du wählst einen Zweck und auf Wunsch eine verantwortliche Abteilung.",
          "Pool-Arbeitsplätze zählen nicht als frei. In der Liste findest du sie mit dem Filter „Pool“.",
          "Die Zwecke pflegst du in den Stammdaten unter „Zwecke für Pool-Arbeitsplätze“.",
        ],
      },
    ],
  },
  {
    version: "0.109.0",
    date: "2026-11-23",
    summary: "IT-Bestand: übersichtlichere Raumliste neben dem Grundriss.",
    sections: [
      {
        area: "IT-Bestand",
        entries: [
          "Neben dem Grundriss siehst du je Raum Beschreibung, belegte und freie Arbeitsplätze und Geräte.",
          "Mit „Raum suchen“ findest du Räume auch über die Person am Arbeitsplatz, mit „Zeigen“ nur Räume mit freien Plätzen, mit Geräten oder ohne Geräte.",
          "Bei vielen Räumen ordnet die Werkbank sie nach der Raumnummer in Gruppen, die du zuklappen kannst.",
          "Am Raum kannst du eine Nutzung oder Beschreibung eintragen, zum Beispiel Besprechung oder Technik.",
        ],
      },
    ],
  },
  {
    version: "0.108.0",
    date: "2026-11-23",
    summary: "IT-Bestand: PSREF wieder abrufbar, und du siehst, warum ein Abruf scheitert.",
    sections: [
      {
        area: "IT-Bestand",
        entries: [
          "Lenovo lässt Abrufe aus PSREF zurzeit nur zu, wenn sie sich als Browser melden. In der Verwaltung bei NinjaOne gibt es dafür das neue Feld „Absenderkennung für PSREF“.",
          "Klappt ein Abruf nicht, steht im Reiter „Technik“ und im Protokoll jetzt der Grund.",
        ],
      },
    ],
  },
  {
    version: "0.107.0",
    date: "2026-11-23",
    summary: "Nur noch ein Scrollbalken neben Listen und Auswahllisten, die sich scrollen lassen.",
    sections: [
      {
        area: "Alle Bereiche",
        entries: [
          "Die Ansicht rechts neben einer Liste hat keinen eigenen Scrollbalken mehr. Sie scrollt mit der Seite mit und bleibt stehen, sobald ihr Ende zu sehen ist.",
          "Auswahllisten mit Suche, zum Beispiel für Stelle oder Arbeitsplatz am Gerät, lassen sich jetzt scrollen und werden nicht mehr abgeschnitten.",
        ],
      },
      {
        area: "IT-Budget",
        entries: [
          "Die Schnellwahl 19 %, 7 % und 0 % beim Steuersatz ist weg. Das Feld steht weiter auf 19 %; einen anderen Satz trägst du einfach ein.",
        ],
      },
    ],
  },
  {
    version: "0.106.0",
    date: "2026-11-23",
    summary: "IT-Budget: Beträge netto oder brutto, PDF-Symbol und Links zum Weitergeben.",
    sections: [
      {
        area: "IT-Budget",
        entries: [
          "Bei Budgetposten, Verträgen und Rechnungspositionen trägst du den Betrag wahlweise netto oder brutto ein, mit beliebigem Steuersatz. Den anderen Wert siehst du sofort darunter.",
          "Bestehende Budgetposten haben 19 % Steuer bekommen; ihr Brutto bleibt gleich.",
          "Im Vertrag stehen Budgetposten, die schon zu einem anderen Vertrag gehören, nicht mehr zur Wahl.",
          "Gibt es zu einer Rechnung ein PDF, öffnet ein rotes Symbol am Budgetposten, an der Rechnung und an der Position es direkt.",
          "Budgetposten, Rechnungen und Verträge haben einen eigenen Link. Mit „Link kopieren“ schickst du ihn jemandem; unter „Verknüpft“ springst du zwischen Posten, Rechnung und Vertrag hin und her.",
        ],
      },
    ],
  },
  {
    version: "0.105.0",
    date: "2026-11-23",
    summary: "IT-Monitoring: neue Zabbix-Übersicht mit dem aktuellen Stand auf einen Blick.",
    sections: [
      {
        area: "IT-Monitoring",
        entries: [
          "Oben in der Zabbix-Übersicht zeigt eine farbige Karte sofort, ob alles in Ordnung ist oder schwere Probleme offen sind, und welcher Standort am meisten betroffen ist.",
          "Die offenen Probleme stehen als Balken nach Schweregrad da. Ein Klick auf einen Schweregrad filtert die Liste.",
          "Jeder Standort hat eine Kachel mit einem Kästchen je Host. Die Farbe zeigt, wie es dem Host geht. Ein Klick auf die Kachel zeigt nur die Probleme dieses Standorts.",
          "Neu ist der Verlauf der letzten 24 Stunden. Er füllt sich ab dem Update.",
        ],
      },
    ],
  },
  {
    version: "0.104.2",
    date: "2026-11-23",
    summary: "Zabbix: keine Meldungen mehr zu abgeschalteten Checks.",
    sections: [
      {
        area: "IT-Monitoring",
        entries: [
          "Probleme von Checks, Triggern oder Hosts, die du in Zabbix abgeschaltet hast, tauchen in der Werkbank nicht mehr auf.",
        ],
      },
    ],
  },
  {
    version: "0.104.1",
    date: "2026-11-23",
    summary: "Die Werkbank spricht dich überall mit du an.",
    sections: [
      {
        area: "Allgemein",
        entries: [
          "Die Startseite begrüßt dich mit deinem Vornamen.",
          "Hinweise, Fehlermeldungen und die Schritte im Handbuch sprechen dich jetzt durchgehend mit du an.",
          "In Ticket-Mails steht über dem Text „Bitte antworte oberhalb dieser Zeile.“",
        ],
      },
    ],
  },
  {
    version: "0.104.0",
    date: "2026-11-23",
    summary: "Lange Listen laden schneller, Tabellen ohne eigenen Scrollbalken, Auswahl mit Suche.",
    sections: [
      {
        area: "Allgemein",
        entries: [
          "Tabellen mit einer Ansicht daneben, zum Beispiel die Vorgänge, stehen jetzt in voller Länge und scrollen mit der Seite. Die Spaltenköpfe bleiben oben stehen.",
          "Lange Listen zeigen zuerst einen Teil, mit „Weitere anzeigen“ kommt der Rest dazu, zum Beispiel bei den Rollen je Person, den Importen im Budget und den Subdomains im DNS-Werkzeug.",
        ],
      },
      {
        area: "IT-Bestand",
        entries: [
          "Hardware, Stellen und Arbeitsplätze zeigen zuerst 50 Einträge, mit „Mehr anzeigen“ kommen weitere dazu. Die Suche durchsucht immer den ganzen Bestand.",
          "Arbeitsplätze lassen sich jetzt durchsuchen, nach Nummer, Raum oder Stelle.",
          "Am Gerät wählst du Raum, Stelle und Arbeitsplatz über eine Suche statt aus einer langen Liste.",
        ],
      },
      {
        area: "IT-Budget",
        entries: [
          "Vertragspartner, Rechnungssteller, Vertrag am Posten und Partner beim Import wählst du über eine Suche.",
        ],
      },
      {
        area: "Geräte",
        entries: ["Die Gerätezuordnung sagt, wenn nur die neuesten 500 Geräte angezeigt werden."],
      },
    ],
  },
  {
    version: "0.103.0",
    date: "2026-11-22",
    summary: "Tickets: neue Ticketseite, Antworten an alle und Weiterleiten.",
    sections: [
      {
        area: "Tickets",
        entries: [
          "Die Ticketseite ist neu aufgebaut: Oben stehen Status, Zuständig und die Aktionen, rechts die Angaben in Karten. Auf Tablet und Handy klappst du die Angaben unter dem Kopf auf.",
          "Du antwortest nur dem Melder oder mit „Antworten an alle“ auch den Beteiligten in Kopie. Beim Eintrag im Verlauf steht, an wen die Antwort ging.",
          "Mit „Weiterleiten“ schickst du eine Nachricht weiter, zum Beispiel an einen Dienstleister. Der Melder bekommt davon nichts mit, und die Antwort landet im Ticket.",
          "Die Rolle „Nur lesen“ gibt es nicht mehr.",
          "Geräte werden nicht mehr mit Tickets verknüpft. Die Geräte des Melders siehst du weiterhin unter „Im IT-Bestand“.",
        ],
      },
    ],
  },
  {
    version: "0.102.0",
    date: "2026-11-22",
    summary: "Tickets: Einstellungen in Reitern, Melder im IT-Bestand und Melder aus Entra.",
    sections: [
      {
        area: "Tickets",
        entries: [
          "Die Einstellungen sind jetzt in Reiter aufgeteilt: Bereiche, Kategorien und Fristen, E-Mail-Eingang, E-Mail-Gestaltung, Textbausteine, Aufbewahrung und Rollen. Den Bereich wählst du oben.",
          "Rollen und Protokoll findest du jetzt im Reiter „Rollen“ der Einstellungen.",
          "Mit Rechten im IT-Bestand siehst du am Ticket die Stelle des Melders mit Arbeitsplatz, Geräten und offenen Verleihen.",
          "Auf der Seite einer Stelle im IT-Bestand stehen die Tickets der Person.",
          "Geräte verknüpfst du jetzt in jedem Bereich, sobald du Rechte im IT-Bestand hast; die Einstellung je Bereich entfällt.",
          "Beim Anlegen eines Tickets schlägt die Werkbank Melder aus Entra vor und trägt die Mailadresse mit ein. Du kannst Name und Mailadresse auch frei eintragen.",
        ],
      },
    ],
  },
  {
    version: "0.101.0",
    date: "2026-11-22",
    summary: "Tickets: Übersicht, Excel-Export, Aufbewahrung und Protokoll.",
    sections: [
      {
        area: "Tickets",
        entries: [
          "Die neue Übersicht zeigt auf einen Blick, was ansteht: offene, dir zugewiesene und neue freie Tickets, dazu Eingang und Kategorien.",
          "Die Bereichsverwaltung lädt die Ticketliste als Excel-Datei herunter, ohne Nachrichten.",
          "Geschlossene Tickets können nach einer Frist automatisch anonymisiert oder gelöscht werden. Ausgeschaltet bleibt alles erhalten. Vor dem Speichern siehst du, welche Tickets betroffen wären.",
          "Muss ein Ticket länger bleiben, setzt die Bereichsverwaltung eine Ausnahme mit Begründung.",
          "Unter „Rollen und Protokoll“ siehst du, wer welche Rolle hat und was in den Bereichen geändert wurde.",
          "Landet eine Mail unter „Zu prüfen“, bekommt die Bereichsverwaltung eine Benachrichtigung. Bleibt sie liegen, wird sie nach einer einstellbaren Zahl von Tagen verworfen.",
          "Einträge in „Letzte Eingänge“, die zu keinem Ticket gehören, werden nach einer einstellbaren Zahl von Tagen gelöscht.",
        ],
      },
    ],
  },
  {
    version: "0.100.0",
    date: "2026-11-22",
    summary: "Tickets: Kategorien, Fristen, Erinnerungen, Textbausteine und mehr.",
    sections: [
      {
        area: "Tickets",
        entries: [
          "Tickets lassen sich einer Kategorie zuordnen. Beim Anlegen schlägt die Kategorie eine Priorität vor.",
          "Bereiche können Fristen einschalten. Am Ticket steht dann, bis wann es gelöst sein soll, und in der Liste siehst du, was überfällig ist. Kurz vorher bekommst du eine Benachrichtigung.",
          "Mit dem Status „Erinnerung“ legst du ein Ticket bis zu einem Zeitpunkt beiseite. Dann meldet es sich wieder.",
          "Gibst du ein Ticket an jemand anderen, wird die Person auf Wunsch benachrichtigt.",
          "Doppelte Tickets führst du zusammen. Der Verlauf landet im anderen Ticket.",
          "Im Antwortfeld fügst du Textbausteine mit einem Schrägstrich und dem Kürzel ein, zum Beispiel /drucker.",
          "Tickets lassen sich mit einem Gerät aus dem IT-Bestand verknüpfen. Beim Gerät siehst du dann seine Tickets.",
        ],
      },
    ],
  },
  {
    version: "0.99.0",
    date: "2026-11-22",
    summary: "Tickets: Mails werden zu Tickets, und du antwortest direkt aus dem Ticket.",
    sections: [
      {
        area: "Tickets",
        entries: [
          "Mails an das Postfach eines Bereichs werden automatisch zu Tickets. Antworten landen im selben Ticket.",
          "Unten im Ticket schreibst du eine Antwort an den Melder. Sie geht aus dem Postfach des Bereichs raus; mit „Status danach“ setzt du gleich „Wartet auf Rückmeldung“ oder „Gelöst“.",
          "Im Verlauf steht nur der neue Text einer Mail. Zitate klappst du bei Bedarf auf, Anhänge lädst du herunter.",
          "In den Einstellungen legst du je Bereich fest, wie mit externen Absendern und Anhängen umgegangen wird, und welche Mails der Melder bekommt.",
        ],
      },
    ],
  },
  {
    version: "0.98.0",
    date: "2026-11-22",
    summary: "Verwaltung: Berechtigungen für den Abruf aus dem Tenant prüfen.",
    sections: [
      {
        area: "Verwaltung",
        entries: [
          "Unter „Verbindungen“ prüft „Berechtigungen prüfen“, ob für den Abruf aus dem Tenant alle Rechte vergeben sind. Fehlt etwas, steht dabei, welche Typen betroffen sind.",
        ],
      },
    ],
  },
  {
    version: "0.97.0",
    date: "2026-11-22",
    summary: "Neu: Tickets für Anliegen aus den Abteilungen, zuerst von Hand erfasst.",
    sections: [
      {
        area: "Tickets",
        entries: [
          "Neuer Bereich „Tickets“: Jede Abteilung kann einen eigenen Bereich mit eigenen Mitgliedern bekommen. Du siehst nur die Tickets deiner Bereiche.",
          "Unter „Neues Ticket“ erfasst du Anliegen, die zum Beispiel per Telefon ankommen.",
          "Status und Zuständigkeit änderst du oben im Ticket. Gespeichert wird erst mit „Bestätigen“; vorher siehst du, was sich ändert.",
          "Interne Notizen sieht nur, wer im Bereich Mitglied ist.",
          "Unter „Einstellungen“ legst du fest, wer in einem Bereich mitarbeitet und wie neue Tickets verteilt werden.",
        ],
      },
    ],
  },
  {
    version: "0.96.0",
    date: "2026-11-22",
    summary: "M365-Konfiguration: Die Snapshot-Seite ist übersichtlicher.",
    sections: [
      {
        area: "M365-Konfiguration",
        entries: [
          "Die Snapshots zeigen zuerst die letzten 10 Abrufe. Ältere holst du mit „Weitere 10 anzeigen“ dazu.",
          "Bei den Quellen steht nur noch, wie viele vollständig gelesen wurden und wie viele einen Fehler hatten. Aufgeklappt siehst du die Fehler, zusammengefasst nach der fehlenden Berechtigung.",
          "Alte Abrufe ohne Änderungen löscht die Werkbank nach einiger Zeit. Abrufe mit Änderungen und die letzten 10 bleiben erhalten.",
        ],
      },
    ],
  },
  {
    version: "0.95.0",
    date: "2026-11-22",
    summary: "IT-Bestand: Die Statistik ist neu aufgebaut.",
    sections: [
      {
        area: "IT-Bestand",
        entries: [
          "Die Statistik beginnt mit sechs Kennzahlen; ein Klick darauf öffnet den passenden Bereich.",
          "Die Auswertungen sind in Bereiche aufgeteilt: Überblick, Alter & Erneuerung, Standorte & Arbeitsplätze, Verleih, Ausmusterung und Datenqualität.",
          "Du kannst nach Hersteller, Art, Standort und Abteilung filtern. Ein Klick auf einen Balken bei Art, Hersteller oder Standort filtert die ganze Seite.",
          "Neu sind unter anderem der Erneuerungsbedarf je Geschäftsjahr, die Ausstattung der Arbeitsplätze, freie Geräte im Lager, die Pünktlichkeit beim Verleih und fehlende Angaben.",
          "In den Stammdaten legst du bei den Hardware-Arten fest, nach wie vielen Jahren ein Gerät erneuert werden sollte.",
        ],
      },
    ],
  },
  {
    version: "0.94.0",
    date: "2026-11-22",
    summary: "IT-Bestand: Hardware über Arbeitsplätze bei der Stelle und Verleih mit Startdatum.",
    sections: [
      {
        area: "IT-Bestand",
        entries: [
          "Bei einer Stelle siehst du unter „Hardware“ jetzt auch die Geräte an ihren Arbeitsplätzen. Sie stehen getrennt unter „Über Arbeitsplätze“, so erkennst du sofort, was direkt an der Stelle hängt.",
          "Ein Verleih kann jetzt später beginnen: Unter „Ab“ wählst du das Startdatum. Bis dahin sind die Geräte reserviert, die Nachricht an die Person geht am Startdatum raus.",
          "Ein geplanter Verleih lässt sich mit „Reservierung aufheben“ wieder lösen.",
          "Im Standortbaum werden lange Namen nicht mehr mitten im Wort neben der Zahl umgebrochen.",
        ],
      },
    ],
  },
  {
    version: "0.93.0",
    date: "2026-11-22",
    summary: "Meldungen wie „Gespeichert“ siehst du jetzt immer.",
    sections: [
      {
        area: "Bedienung",
        entries: [
          "Meldungen nach dem Speichern, Löschen oder bei Fehlern erscheinen jetzt unten am Bildschirm, auch wenn die Seite lang ist und du gerade woanders bist.",
          "Erfolgsmeldungen verschwinden nach ein paar Sekunden von selbst. Fehler bleiben stehen, bis du sie mit „×“ schließt.",
        ],
      },
    ],
  },
  {
    version: "0.92.0",
    date: "2026-11-22",
    summary: "IT-Monitoring: Berichte zur Verfügbarkeit aus Zabbix.",
    sections: [
      {
        area: "IT-Monitoring",
        entries: [
          "Neu: Berichte zeigen, wie verfügbar die überwachten Hosts im Geschäftsjahr waren, je Standort oder Hostgruppe und je Monat, mit Zielwert.",
          "Die Berichte lassen sich als CSV herunterladen oder drucken und als PDF speichern.",
          "Mit der neuen Rolle „Monitoring Berichte“ siehst du nur die Berichte, ohne Hostnamen.",
          "Die Werkbank sammelt die Daten ab jetzt; ältere Zeiträume bleiben leer.",
          "Klappt die Verbindung zu Zabbix nicht, erklärt die Meldung jetzt besser, ob ein Proxy davor die Anfrage umleitet oder ablehnt.",
          "Admins können für „In Zabbix öffnen“ eine eigene Adresse eintragen, falls die Werkbank Zabbix über einen anderen Weg erreicht.",
        ],
      },
      {
        area: "Bedienung",
        entries: ["Auf dem Handy wird der gewählte Filter nicht mehr abgeschnitten."],
      },
    ],
  },
  {
    version: "0.91.0",
    date: "2026-11-22",
    summary: "IT-Monitoring: Zabbix und IT-Bestand werden über die Seriennummer abgeglichen.",
    sections: [
      {
        area: "IT-Monitoring",
        entries: [
          "Neu: Jeder Host aus Zabbix zeigt das passende Gerät aus dem IT-Bestand, erkannt über die Seriennummer.",
          "Unter „Zu erledigen“ und als Filter bei den Hosts: Geräte, die in Zabbix fehlen, Hosts ohne Bestandseintrag und Hosts ohne Seriennummer.",
          "Wer den IT-Bestand pflegt, kann ein Gerät mit Begründung als „bewusst nicht überwacht“ markieren und einen Host ohne Seriennummer von Hand einem Gerät zuordnen. Beides steht im Verlauf des Geräts.",
          "Admins legen auf der Seite „Verbindung“ fest, welche Hardware-Arten in Zabbix überwacht werden sollen.",
        ],
      },
    ],
  },
  {
    version: "0.90.0",
    date: "2026-11-22",
    summary: "IT-Monitoring: Zabbix ist da, mit Übersicht, Hosts und Wartungen.",
    sections: [
      {
        area: "IT-Monitoring",
        entries: [
          "Neu: Zabbix im IT-Monitoring. Die Übersicht zeigt offene Probleme nach Schweregrad, nicht erreichbare Hosts, Wartungen und was zu erledigen ist, zum Beispiel lange offene Probleme.",
          "Unter „Hosts“ findest du alle Hosts mit Zustand, Standort und Problemen; ein Klick zeigt die Einzelheiten. „In Zabbix öffnen“ springt direkt in Zabbix.",
          "Oben steht immer, wie aktuell die Daten sind. Ist Zabbix nicht erreichbar, siehst du den letzten Stand.",
          "Das Menü von IT-Monitoring hat jetzt die Gruppen „Zabbix“ und „NetBox“; der DNS-Abgleich steht unter NetBox.",
        ],
      },
    ],
  },
  {
    version: "0.89.0",
    date: "2026-11-22",
    summary: "IT-Tools: Der Bild-Konverter kann jetzt auch PDF, in beide Richtungen.",
    sections: [
      {
        area: "IT-Tools",
        entries: [
          "Bilder zu einer PDF: Wähle als Zielformat „PDF“, dann werden alle Bilder der Liste eine PDF mit einem Bild je Seite. Die Seite ist A4 oder so groß wie das Bild; auf Wunsch gibt es je Bild eine eigene PDF.",
          "PDF zu Bildern: Füge eine PDF wie ein Bild hinzu. Jede Seite wird ein Bild, mehrere Seiten kommen als ZIP. Auflösung und Seiten (zum Beispiel „1-3, 5“) wählst du selbst.",
          "Auch PDFs werden nur in deinem Browser verarbeitet und nirgends hochgeladen.",
        ],
      },
    ],
  },
  {
    version: "0.88.1",
    date: "2026-11-22",
    summary: "Info-Blasen, Abstände und lange Texte an vielen Stellen korrigiert.",
    sections: [
      {
        area: "Behoben",
        entries: [
          "Info-Blasen werden nicht mehr abgeschnitten, zum Beispiel im IT-Budget auf der Übersicht. Ist unten kein Platz, öffnen sie nach oben.",
          "Die Statistik im IT-Bestand wird wieder richtig angezeigt.",
          "In der Verwaltung stehen die Felder für Logos und Favicon wieder ordentlich in ihrer Karte.",
          "Das Suchfeld in den IT-Tools sieht wieder wie ein Eingabefeld aus.",
          "Auf dem Handy stehen „Bearbeiten“ und „Löschen“ nebeneinander unter dem Titel statt übereinander.",
          "Lange Namen und Begriffe laufen nicht mehr aus ihren Kästen, etwa bei Räumen, im Audit-Log und in „Begriffe A–Z“.",
        ],
      },
    ],
  },
  {
    version: "0.88.0",
    date: "2026-11-21",
    summary:
      "Bevor etwas mit Folgen passiert, fragt die Werkbank jetzt in einem eigenen Fenster nach.",
    sections: [
      {
        area: "Bedienung",
        entries: [
          "Löschen, Buchen, Abschließen, Freigeben, Verwerfen und andere Aktionen mit Folgen fragen jetzt in einem eigenen Fenster nach. Dort steht, was genau passiert.",
          "Lässt sich etwas nicht rückgängig machen, ist der Knopf rot und es steht ein Hinweis dabei.",
          "Am Computer und Tablet erscheint das Fenster in der Mitte, auf dem Handy als Blatt von unten mit großen Knöpfen. „Abbrechen“, Esc, ein Klick daneben oder Wischen nach unten brechen ab.",
          "Neu mit Rückfrage sind zum Beispiel: Rechnung buchen, Posten und Evergreen-Einträge abschließen, Geräte freigeben und andere Geräte im Konto abmelden.",
        ],
      },
    ],
  },
  {
    version: "0.87.0",
    date: "2026-11-21",
    summary: "Konto: Du siehst, wo du angemeldet bist, und kannst andere Geräte abmelden.",
    sections: [
      {
        area: "Konto",
        entries: [
          "Unter „Angemeldete Geräte“ im Konto siehst du alle Geräte, auf denen du gerade angemeldet bist, etwa „Edge unter Windows“ oder „Safari auf dem iPhone“, mit Anmeldezeit und letzter Aktivität.",
          "Ein anderes Gerät meldest du dort einzeln ab, mit „Auf allen anderen Geräten abmelden“ alle außer diesem. Das hilft, wenn du ein Gerät verloren oder weitergegeben hast.",
        ],
      },
    ],
  },
  {
    version: "0.86.1",
    date: "2026-11-21",
    summary:
      "Sicherheit: Das Programmpaket der Werkbank wird bei jeder Änderung auf bekannte Lücken geprüft.",
    sections: [
      {
        area: "Sicherheit",
        entries: [
          "Das Programmpaket der Werkbank wird bei jeder Änderung und jede Woche auf bekannte Sicherheitslücken geprüft. Es enthält jetzt die aktuellen Sicherheitsupdates und weniger Teile, die nicht gebraucht werden. In der Bedienung ändert sich nichts.",
        ],
      },
    ],
  },
  {
    version: "0.86.0",
    date: "2026-11-21",
    summary:
      "IT-Budget: Die Statistik ist neu, mit Überblick, Jahresvergleich der Konten und Tags.",
    sections: [
      {
        area: "IT-Budget",
        entries: [
          "Die Statistik hat jetzt drei Reiter: Überblick, Konten und Partner, Nach Tags. Oben wählst du das Jahr und ein früheres Jahr zum Vergleich.",
          "Der Überblick zeigt Geplant, Ist, Verfügbar, Ausschöpfung und die Veränderung zum Vergleichsjahr im selben Zeitraum, dazu den Verlauf über die Monate, die Ausgaben je Monat und die nächsten Kündigungstermine.",
          "Im Jahresvergleich siehst du je Konto oder je Art mehrere Jahre nebeneinander. Du wählst die Jahre selbst, vergleichst „Bis heute“ oder das ganze Jahr und stellst sie als Säulen oder Balken dar.",
          "Die Auswertung nach Tags zeigt je Tag dieselben Jahre wie der Jahresvergleich.",
        ],
      },
    ],
  },
  {
    version: "0.85.0",
    date: "2026-11-21",
    summary:
      "Evergreen: Die KI liest Rollout-Phasen und Steckbrief aus den Meldungen von Microsoft.",
    sections: [
      {
        area: "Evergreen",
        entries: [
          "Die KI liest aus jeder neuen Meldung von Microsoft die Rollout-Phasen und den Steckbrief: wer betroffen ist, ob die Funktion von selbst eingeschaltet wird und ob ihr sie steuern könnt. Das geht auch bei unterschiedlich geschriebenen Meldungen.",
          "Solche Werte sind violett als „KI-Vorschlag, ungeprüft“ markiert, bis du die Bewertung speicherst. Was du schon geprüft hast, überschreibt die KI nicht.",
          "Mit „KI-Vorschlag holen“ im Eintrag fragst du die KI sofort.",
          "Ändert Microsoft den Zeitplan, liest die KI ihn neu; der alte Plan bleibt schraffiert sichtbar.",
        ],
      },
      {
        area: "Verwaltung",
        entries: [
          "Unter KI-Texte gibt es den neuen Schalter „Vorschläge für Evergreen einschalten“. Er ist anfangs aus.",
        ],
      },
    ],
  },
  {
    version: "0.84.0",
    date: "2026-11-21",
    summary:
      "Kurze Erklärungen hinter einem „i“, „Hilfe“ an jeder Seite und ein neu geordnetes Handbuch mit eigenem Menü.",
    sections: [
      {
        area: "Alle Bereiche",
        entries: [
          "Neben Fachbegriffen und Kennzahlen steht ein kleines „i“. Ein Klick darauf zeigt eine kurze Erklärung als Blase, „Mehr im Handbuch“ führt zum passenden Thema.",
          "Neben dem Titel jeder Seite steht „Hilfe“. Damit öffnest du das Thema im Handbuch, das zu dieser Seite passt.",
        ],
      },
      {
        area: "Handbuch",
        entries: [
          "Das Handbuch hat ein eigenes Menü: die Bereiche wie in der Bereichsleiste zum Aufklappen, darin die Themen. Oben im Menü suchst du in allen Themen.",
          "Jedes Thema hat jetzt eine eigene Seite, mit Verweis auf die passende Seite der Werkbank, weiteren Themen und vor und zurück.",
          "Neu ist „Begriffe A–Z“ mit allen Erklärungen hinter den „i“.",
          "Am Handy öffnest du alle Themen über „Alle Themen“.",
          "Ältere Links auf Kapitel des Handbuchs führen nicht mehr ans Ziel. Such das Thema einfach im Menü.",
        ],
      },
    ],
  },
  {
    version: "0.83.0",
    date: "2026-11-21",
    summary:
      "Evergreen übersichtlicher: Liste mit Gruppen, Steckbrief und Zeitstrahl auf einen Blick, eigene Bewertung getrennt vom Text von Microsoft.",
    sections: [
      {
        area: "Evergreen",
        entries: [
          "Links steht jetzt eine Liste, rechts der gewählte Eintrag. Offene Einträge sind gruppiert: zuerst die mit Frist, dann neue, dann die in Bearbeitung.",
          "Neu sind der Filter „Mit Frist“ und der Schalter „Reine Info-Meldungen ausblenden“. Dein Browser merkt sich, wie du ihn stellst.",
          "Oben im Eintrag steht ein Steckbrief: wer betroffen ist, ob die Funktion eingeschaltet wird, ob wir sie steuern können und bis wann zu handeln ist.",
          "Der Rollout erscheint als Zeitstrahl mit einer Linie für heute. Verschiebt Microsoft den Zeitplan, siehst du den alten Plan schraffiert daneben.",
          "Darunter gibt es drei Reiter: „Unsere Bewertung“, „Text von Microsoft“ (nach Abschnitten zum Aufklappen) und „Notizen und Verlauf“.",
          "In „Unsere Bewertung“ hältst du Kurzfassung, Änderungen für Mitarbeitende, Schulung und Mitbestimmung fest und kannst eine Einstellung aus der M365-Konfiguration verknüpfen. Jede Änderung steht im Verlauf.",
          "Rollout-Phasen und Betroffene liest die Werkbank aus der Meldung und markiert sie als „Vorschlag, ungeprüft“, bis du die Bewertung speicherst.",
        ],
      },
      {
        area: "Alle Bereiche",
        entries: [
          "Auf mittelgroßen Bildschirmen haben Seiten mit Liste und Ansicht (Verleih, Evergreen) mehr Platz: Das Seitenmenü ist dort eingeklappt; mit „Menü ausklappen“ in der Bereichsleiste holst du es zurück.",
          "Blaue Kennzeichen wie „Neu“ haben einen feinen Rahmen und sind dadurch auch in einer gewählten Zeile gut zu sehen.",
        ],
      },
    ],
  },
  {
    version: "0.82.0",
    date: "2026-11-21",
    summary:
      "IT-Budget neu aufgebaut: Nummern für Budgetposten, Liste mit Ansicht daneben, Monatsposten aus Verträgen; Filter und Listen am Handy überall einfacher.",
    sections: [
      {
        area: "IT-Budget",
        entries: [
          "Jeder Budgetposten hat jetzt eine feste Nummer wie BP-2026-012. Du findest ihn darüber in der Liste und in der Suche.",
          "Budgetposten, Rechnungen und Verträge öffnen sich rechts neben der Liste. Dort legst du auch neue an und bearbeitest sie. Die Masken sind in nummerierte Abschnitte gegliedert und zeigen eine Zusammenfassung in Worten.",
          "Budgetposten lassen sich über die Spaltenköpfe sortieren und nach Konto oder Partner gruppieren. Das Feld heißt jetzt „Betrag (Brutto)“.",
          "Status in Farben wie überall: offen orange, Rechnung liegt vor blau, abgeschlossen grün.",
          "Rechnung erfassen: Erst den Rechnungssteller wählen, dann stehen seine Budgetposten oben in der Auswahl.",
          "Verträge: Kennzahlen oben, Filter wie „Kündigung bald“ oder „AVV fehlt“. Bei monatlichen Verträgen legst du mit „Monatsposten anlegen“ je Monat einen Budgetposten an.",
          "Die Übersicht zeigt oben, was zu erledigen ist, und das Budget nach Konten mit Auslastung.",
        ],
      },
      {
        area: "Alle Bereiche",
        entries: [
          "Auf dem Handy wählst du den Status einer Liste aus einer Auswahl. Weitere Filter öffnest du mit „Weitere Filter“.",
          "Auf dem Handy steht jeder Eintrag einer Liste als eigene Karte, gut voneinander getrennt.",
        ],
      },
    ],
  },
  {
    version: "0.81.0",
    date: "2026-11-21",
    summary: "IT-Budget: Import abbrechen und offene Zeilen löschen.",
    sections: [
      {
        area: "IT-Budget",
        entries: [
          "Import aus Excel: Mit „Import abbrechen“ löschst du alle offenen und übersprungenen Zeilen eines Vorgangs. Übernommene Zeilen und ihre Budgetposten bleiben, der Vorgang steht dann als „abgebrochen“ in der Liste.",
          "Einzelne offene oder übersprungene Zeilen lassen sich jetzt auch löschen.",
        ],
      },
    ],
  },
  {
    version: "0.80.0",
    date: "2026-11-21",
    summary: "IT-Budget: Partner am Budgetposten, Import ohne Rechnungen.",
    sections: [
      {
        area: "IT-Budget",
        entries: [
          "Budgetposten haben jetzt einen Partner (Pflicht). Bei älteren Posten steht „Partner fehlt“, bis du ihn beim nächsten Bearbeiten wählst. Die Suche findet Posten auch über den Partner.",
          "Die Liste der Budgetposten zeigt keine Prognose und keine Abweichung mehr.",
          "Der Import aus Excel legt beim Übernehmen nur noch den Budgetposten mit Partner an, keine Rechnung. Rechnungsnummer und Datum aus der Datei stehen in der Notiz des Postens.",
        ],
      },
    ],
  },
  {
    version: "0.79.0",
    date: "2026-11-21",
    summary: "IT-Budget: Budgetposten abhaken, Verträge mit Soll und Ist je Geschäftsjahr.",
    sections: [
      {
        area: "IT-Budget",
        entries: [
          "Budgetposten lassen sich jetzt mit „Abschließen“ abhaken, auch wenn keine Rechnung sie abschließt. „Wieder öffnen“ nimmt das zurück.",
          "Verträge zeigen je Geschäftsjahr das Soll (fällige Zahlungen) und das Ist (Rechnungen der abgeschlossenen Budgetposten). Das Geschäftsjahr wählst du oben.",
          "Bei monatlichen Verträgen steht neben dem Monatsbetrag auch die Summe eines vollen Jahres. Nach einer Kündigung zählt das Soll nur noch bis zum Kündigungstag.",
        ],
      },
    ],
  },
  {
    version: "0.78.0",
    date: "2026-11-21",
    summary: "IT-Budget: Der Excel-Import legt je Zeile einen eigenen Budgetposten an.",
    sections: [
      {
        area: "IT-Budget",
        entries: [
          "Import aus Excel: Du musst beim Übernehmen keinen Budgetposten mehr auswählen. Jede übernommene Zeile wird ein eigener Posten mit dem Betrag als erwarteten Kosten, die Rechnung schließt ihn ab. Gibt es den Namen im Konto schon, bekommt der neue Posten eine Nummer.",
          "Beim Start des Imports entsteht kein Posten „Allgemein“ mit dem Konto-Budget mehr.",
          "„Vorschläge für die Planung“ verlängert den Posten einer Zeile mit „Jährlich“ ins nächste Geschäftsjahr, statt einen zweiten anzulegen. Die Kosten je Jahr kannst du dabei ändern.",
        ],
      },
    ],
  },
  {
    version: "0.77.0",
    date: "2026-11-21",
    summary: "Neu: Gerätezuordnung – neue Windows-Geräte per QR-Code dem Tenant zuordnen.",
    sections: [
      {
        area: "Microsoft 365",
        entries: [
          "Neue Seite „Gerätezuordnung“ unter Geräte: Den QR-Code aus der Windows-Einrichtung mit dem Handy oder am PC scannen, Gerät prüfen und dem Tenant zuordnen. Geht die Kamera nicht, reicht ein Foto des Codes.",
          "Zum Zuordnen meldest du dich zusätzlich mit deinem Admin-Konto an. Ohne Admin-Konto kannst du das Gerät zur Freigabe senden; freigeben kann dann jemand anderes oder du selbst später am PC. Wartende Geräte stehen als Aufgabe auf der Startseite.",
          "Die Werkbank verfolgt jedes Gerät bis zur Registrierung in Intune und meldet sich in der Glocke, wenn es zugeordnet und registriert ist. Bei Fehlern steht dabei, was zu tun ist, und die Request-ID für den Support von Microsoft.",
        ],
      },
      {
        area: "IT-Tools",
        entries: [
          "CSR erzeugen: Der angezeigte OpenSSL-Befehl stimmt jetzt auch, wenn im Namen ein Backslash oder ein Plus vorkommt.",
        ],
      },
    ],
  },
  {
    version: "0.76.0",
    date: "2026-11-21",
    summary: "Evergreen: Einträge je Software mit Notizen, nur für die IT.",
    sections: [
      {
        area: "Evergreen",
        entries: [
          "Evergreen ist jetzt nur noch für die IT. Den Ablauf mit Fachabteilungen, Betriebsrat und Geschäftsführung gibt es nicht mehr.",
          "Je Software gibt es einen eigenen Abschnitt, zuerst Microsoft 365.",
          "Jede Meldung von Microsoft wird ein Eintrag. Eingang und Vorgänge sind dafür zusammengelegt.",
          "Ein Eintrag ist neu, bearbeitet oder abgeschlossen. Bearbeiter fügen Notizen an, auch mehrere Personen nacheinander. Mit der ersten Notiz ist er bearbeitet, abgeschlossene Einträge lassen sich wieder öffnen.",
          "Die Einträge stehen in einer Tabelle wie die Vorgänge im IT-Bestand; die Ansicht öffnet rechts daneben.",
          "Aufgaben und Benachrichtigungen zu neuen Einträgen bekommen nur Bearbeiter.",
        ],
      },
      {
        area: "Anmeldung",
        entries: [
          "Der Hinweis „Sitzung abgelaufen“ hat wieder Abstand zum Knopf „Mit Microsoft anmelden“.",
        ],
      },
    ],
  },
  {
    version: "0.75.0",
    date: "2026-11-21",
    summary: "IT-Bestand: Vorgänge mit einstellbarer Breite und kompakter Entscheidung.",
    sections: [
      {
        area: "IT-Bestand",
        entries: [
          "Die Tabelle der Vorgänge nutzt gleich die ganze Breite, nicht erst nach dem ersten Klick.",
          "Die Breite von Tabelle und Ansicht stellst du am Trenner dazwischen ein; die Werkbank merkt sie sich.",
          "Die Möglichkeiten bei „Was soll mit dem Gerät passieren?“ brauchen weniger Platz und stehen in Gruppen. Die Erklärung siehst du über das kleine „i“ und zur gewählten Möglichkeit darunter.",
        ],
      },
    ],
  },
  {
    version: "0.74.0",
    date: "2026-11-20",
    summary: "IT-Bestand: Vorgänge als kompakte Tabelle.",
    sections: [
      {
        area: "IT-Bestand",
        entries: [
          "„Vorgänge“ braucht oben weniger Platz: Suche, Status und Art stehen in einer Zeile, der Stand des Abgleichs mit NinjaOne steht neben der Überschrift.",
          "Die Vorgänge stehen in einer Tabelle mit Nummer, Titel, Art, Eingang, Bearbeiter und Status. Ein Klick auf eine Zeile öffnet den Vorgang rechts daneben, mit „×“ schließt du ihn wieder.",
          "Auf dem Handy siehst du eine kurze Zeile je Vorgang; den Status wählst du in einer Zeile zum Wischen.",
        ],
      },
    ],
  },
  {
    version: "0.73.1",
    date: "2026-11-20",
    summary: "Technik: neuere Python-Version.",
    sections: [
      {
        area: "Technik",
        entries: [
          "Die Werkbank läuft jetzt mit einer neueren Python-Version. Für dich ändert sich nichts.",
        ],
      },
    ],
  },
  {
    version: "0.73.0",
    date: "2026-11-20",
    summary: "IT-Bestand: Auswahl mit Suche, Standorte neu aufgebaut, übersichtlichere Listen.",
    sections: [
      {
        area: "IT-Bestand",
        entries: [
          "Stelle, Arbeitsplatz, Raum oder Gerät wählst du jetzt über ein Suchfeld: ein paar Buchstaben oder Ziffern tippen und den Treffer antippen. Das gilt zum Beispiel, wenn du im Vorgang einen neuen PC einer Stelle zuordnest.",
          "Beim Anlegen eines Arbeitsplatzes ist der Raum Pflicht. Hat die Etage einen Grundriss, erscheint er gleich darunter, und ein Klick setzt den Platz.",
          "„Standorte“ ist neu aufgebaut: Links klappst du jede Ebene auf und zu und blendest den Baum bei Bedarf aus. Rechts steht immer genau das, was du gewählt hast, und dort legst du auch Neues an.",
          "Wählst du einen Raum, stehen seine Angaben und Arbeitsplätze neben dem Grundriss.",
          "Bei Vorgängen und Verleih scrollt die Liste für sich, und die Ansicht bleibt stehen. Bei den Vorgängen kannst du nach der Art filtern, zum Beispiel nur Rückgaben.",
          "Auf dem Handy und dem Tablet im Hochformat siehst du erst die Liste und öffnest einen Eintrag über die ganze Breite.",
        ],
      },
      {
        area: "Navigation",
        entries: [
          "„Verwaltung“ hat ein neues Symbol, damit es nicht mehr wie der Schalter für die helle Darstellung aussieht.",
        ],
      },
    ],
  },
  {
    version: "0.72.0",
    date: "2026-11-20",
    summary: "Neue Navigation: Bereichsleiste, Seitenmenü, Anheften und Schnellsuche.",
    sections: [
      {
        area: "Navigation",
        entries: [
          "Ganz links steht jetzt eine schmale Leiste mit einem Symbol für jeden Bereich. Daneben siehst du die Seiten des Bereichs, in Gruppen, die du auf- und zuklappen kannst.",
          "Ein Punkt an einem Symbol zeigt dir, dass in diesem Bereich Aufgaben auf dich warten.",
          "Mit dem Stern heftest du Seiten an, die du oft brauchst. Du findest sie im Bereich Start und auf der Startseite, zusammen mit den Seiten, die du zuletzt besucht hast.",
          "Mit Strg+K (am Mac ⌘K) oder dem Suchfeld oben findest du jede Seite schnell nach ihrem Namen.",
          "Konto, Release Notes, hell oder dunkel und Abmelden findest du jetzt oben rechts in deinem Kontomenü.",
          "Auf dem Handy hast du unten eine Leiste mit Start, Suche, Aufgaben und Menü.",
        ],
      },
      {
        area: "IT-Bestand",
        entries: [
          "Wenn du den Bestand pflegst, stehen offene Vorgänge jetzt als Aufgabe auf deiner Startseite.",
        ],
      },
    ],
  },
  {
    version: "0.71.0",
    date: "2026-11-20",
    summary: "IT-Bestand: Info-Fenster an den Plätzen im Grundriss.",
    sections: [
      {
        area: "IT-Bestand",
        entries: [
          "Fährst du im Grundriss mit der Maus über einen Platz, siehst du die Stellen, Personen und Hardware des Arbeitsplatzes. Ein Klick öffnet ihn.",
          "Auf Tablet und Handy öffnet das erste Antippen das Info-Fenster, das zweite den Arbeitsplatz.",
          "Die Plätze siehst du jetzt auch unter „Standorte“.",
        ],
      },
    ],
  },
  {
    version: "0.70.0",
    date: "2026-11-20",
    summary: "IT-Bestand: Ort und Platz im Grundriss.",
    sections: [
      {
        area: "IT-Bestand",
        entries: [
          "Bei Stelle, Arbeitsplatz und Gerät steht jetzt unter dem Titel, wo sie sich befinden.",
          "Im Reiter „Standort“ siehst du den Grundriss mit dem Raum und dem Platz des Arbeitsplatzes. Bei einer Stelle sind es alle Räume ihrer Arbeitsplätze.",
          "Den Platz eines Arbeitsplatzes setzt du mit einem Klick in den Grundriss.",
          "Arbeitsplätze brauchen keinen Namen mehr. Sie heißen nach ihrer Nummer, in Listen steht der Raum dabei.",
        ],
      },
    ],
  },
  {
    version: "0.69.0",
    date: "2026-11-20",
    summary: "IT-Bestand: Statistik und Anschaffungsdatum.",
    sections: [
      {
        area: "IT-Bestand",
        entries: [
          "Neu unter „Statistik“: Geräte je Art, Modell, Alter, Standort und Betriebssystem, wo die Geräte gerade sind, der Verleih und die Ausmusterungen je Jahr. Du kannst nach Hersteller filtern und zwischen Balken und Kreis wechseln.",
          "Am Gerät kannst du jetzt das Anschaffungsdatum eintragen. Daraus berechnet die Statistik das Alter.",
          "Die Suchfelder bei „Vorgänge“, „Verleih“ und „Standorte“ sehen jetzt aus wie die anderen Eingabefelder.",
        ],
      },
    ],
  },
  {
    version: "0.68.0",
    date: "2026-11-20",
    summary: "IT-Bestand: Abgleich der Personen mit Entra.",
    sections: [
      {
        area: "IT-Bestand",
        entries: [
          "Einmal in der Stunde prüft die Werkbank die Personen an Stellen und in Verleihen gegen Entra. Neue Namen und Anmeldenamen übernimmt sie selbst.",
          "Ist ein Konto deaktiviert oder gelöscht, entsteht ein Vorgang „Person nicht mehr aktiv“. Bei einer Stelle kannst du sie frei machen, eine neue Person eintragen oder alles so lassen.",
          "Wird das Konto wieder aktiv oder ist der Verleih zurück, schließt sich der Vorgang selbst.",
        ],
      },
    ],
  },
  {
    version: "0.67.1",
    date: "2026-11-20",
    summary: "IT-Bestand: Personensuche funktioniert wieder.",
    sections: [
      {
        area: "IT-Bestand",
        entries: [
          "Die Suche nach Personen beim Besetzen einer Stelle und beim Verleih meldete, dass die Anmeldedaten für Entra nicht lesbar seien. Das ist behoben.",
        ],
      },
    ],
  },
  {
    version: "0.67.0",
    date: "2026-11-20",
    summary: "IT-Bestand: Suche und „Mehr anzeigen“ bei Vorgängen und Verleih.",
    sections: [
      {
        area: "IT-Bestand",
        entries: [
          "Über den Listen „Vorgänge“ und „Verleih“ gibt es eine Suche. Die Treffer erscheinen schon beim Tippen.",
          "Lange Listen zeigen zuerst 50 Einträge. Mit „Mehr anzeigen“ kommen weitere dazu.",
        ],
      },
    ],
  },
  {
    version: "0.66.0",
    date: "2026-11-20",
    summary: "IT-Bestand: Verleih.",
    sections: [
      {
        area: "IT-Bestand",
        entries: [
          "Neu unter „Verleih“: Du verleihst ein oder mehrere Geräte an eine Person, mit Rückgabedatum und eigener Verleihnummer.",
          "Die Person bekommt per Mail und Teams eine Nachricht bei der Ausgabe, eine Erinnerung zwei Tage vorher, eine Mahnung bei Verspätung und eine Bestätigung, wenn alles zurück ist. Darin stehen nur Verleihnummer und Datum.",
          "Rückgaben trägst du beim Verleih ein, auch einzeln. Danach erinnert dich ein Vorgang daran, die Geräte zu prüfen. Ist ein Verleih überfällig, entsteht ebenfalls ein Vorgang.",
          "Beim Gerät siehst du, an wen es gerade verliehen ist.",
        ],
      },
    ],
  },
  {
    version: "0.65.0",
    date: "2026-11-20",
    summary: "IT-Bestand: Monitore aus NinjaOne und technische Daten von Lenovo.",
    sections: [
      {
        area: "IT-Bestand",
        entries: [
          "Monitore, die ein Skript in NinjaOne einträgt, kommen jetzt in den Bestand. Hängt ein neuer Monitor an einem PC mit Arbeitsplatz, landet er direkt an diesem Arbeitsplatz.",
          "Hängt ein neuer Monitor an einem Notebook, entsteht ein Vorgang „Neuer Monitor“ mit einem Vorschlag für den Arbeitsplatz.",
          "Im Reiter „Technik“ siehst du beim Monitor, an welchem Rechner er hängt, und beim Rechner seine Monitore.",
          "Für Lenovo-Rechner und Lenovo-Monitore holt die Werkbank auf Wunsch die technischen Daten von der Lenovo-Seite PSREF. Im Reiter „Technik“ stehen dann zum Beispiel Kamera, Mikrofon und Lautsprecher und ein Link zur Lenovo-Seite.",
        ],
      },
    ],
  },
  {
    version: "0.64.0",
    date: "2026-11-20",
    summary: "IT-Bestand: Abgleich mit NinjaOne und Vorgänge.",
    sections: [
      {
        area: "IT-Bestand",
        entries: [
          "Die Werkbank gleicht PCs und Notebooks alle 30 Minuten mit NinjaOne ab. Hostname und technische Daten kommen von dort und stehen beim Gerät im neuen Reiter „Technik“.",
          "Neu unter „Vorgänge“: Taucht in NinjaOne ein neues Gerät auf oder fehlt ein Gerät dort, entsteht ein Vorgang. Du entscheidest, ob das Gerät an eine Stelle, an einen Arbeitsplatz oder ins Lager kommt, ob es dasselbe ist wie ein Gerät im Bestand oder ob es nicht in den Bestand soll.",
          "Mit „Ich übernehme“ und Notizen siehst du, wer sich gerade um einen Vorgang kümmert.",
          "Über neue Vorgänge informiert dich die Glocke, wenn du das in deinem Konto eingeschaltet hast.",
          "In der Verwaltung lässt sich festlegen, aus welchen Organisationen und mit welchen Geräterollen neue Geräte aus NinjaOne in die Vorgänge kommen.",
          "Standorte: Die Liste der Standorte ist aufgeräumter, Namen werden nicht mehr mitten im Wort umgebrochen.",
        ],
      },
    ],
  },
  {
    version: "0.63.0",
    date: "2026-11-20",
    summary: "IT-Bestand: Stellen, Arbeitsplätze und Vorlagen für die Ausstattung.",
    sections: [
      {
        area: "IT-Bestand",
        entries: [
          "Neu unter „Stellen“: Jede Stelle hat eine Nummer, eine Abteilung und wird von einer Person besetzt, die du aus Entra auswählst. Hardware und Arbeitsplätze hängen an der Stelle, nicht an der Person.",
          "Neu unter „Arbeitsplätze“: einzelne oder geteilte Arbeitsplätze in einem Raum, mit den Stellen, die sie nutzen.",
          "Unter „Stammdaten“ legst du Vorlagen für die Ausstattung an, zum Beispiel ein Rechner und zwei Monitore. Am Arbeitsplatz siehst du dann, was noch fehlt.",
          "Ein Gerät ordnest du unter „Bearbeiten“ einer Stelle oder einem Arbeitsplatz zu.",
          "Stellen und Arbeitsplätze bekommen fortlaufende Nummern und haben einen Verlauf.",
        ],
      },
    ],
  },
  {
    version: "0.62.0",
    date: "2026-11-20",
    summary: "IT-Bestand: Standorte mit Grundrissen und Räumen.",
    sections: [
      {
        area: "IT-Bestand",
        entries: [
          "Neu unter „Standorte“: Städte, Standorte, Gebäudeabschnitte und Etagen als aufklappbarer Baum mit Suche.",
          "Je Etage lädst du einen Grundriss als Bild hoch und zeichnest die Räume darauf ein. Ohne Maus trägst du die Lage eines Raums als Zahlen ein.",
          "Geräte lassen sich einem Raum zuordnen. Der Reiter „Standort“ im Gerät zeigt den Raum auf dem Grundriss.",
          "Die Geräteliste hat eine Spalte „Standort“, und die Suche findet Geräte und Räume auch über den Standort.",
        ],
      },
    ],
  },
  {
    version: "0.61.0",
    date: "2026-11-20",
    summary: "Neu: Bereich IT-Bestand mit Hardware, Inventurnummer und Ausmustern.",
    sections: [
      {
        area: "IT-Bestand",
        entries: [
          "Neuer Bereich IT-Bestand: Unter „Hardware“ stehen alle Geräte mit Art, Hersteller und Modell, Seriennummer und Inventurnummer. Die Suche findet Geräte über alle Nummern.",
          "Geräte erfasst du von Hand. Vor dem Setzen oder Ändern einer Inventurnummer fragt die Werkbank noch einmal nach.",
          "Geräte werden ausgemustert statt gelöscht: mit Grund, Verbleib und Datum, bei Notebooks und PCs mit Bestätigung, dass der Datenträger gelöscht oder vernichtet ist. Ausgemusterte Geräte bleiben mit ihrem Verlauf erhalten.",
          "Jedes Gerät hat einen Verlauf mit allen Änderungen.",
          "Unter „Stammdaten“ pflegst du Hardware-Arten, Hersteller und Modelle sowie die Gründe fürs Ausmustern.",
          "Auf kleinen Bildschirmen wird die Geräteliste zu übersichtlichen Karten.",
        ],
      },
      {
        area: "Werkbank",
        entries: ["Die Suche oben findet jetzt auch Geräte aus dem IT-Bestand."],
      },
    ],
  },
  {
    version: "0.60.0",
    date: "2026-11-18",
    summary: "Neu: Abstände im Menü einstellbar.",
    sections: [
      {
        area: "Werkbank",
        entries: [
          "Im Konto unter Darstellung stellst du das Menü auf kompakt, normal oder weiträumig. Das gilt für diesen Browser.",
        ],
      },
    ],
  },
  {
    version: "0.59.1",
    date: "2026-11-18",
    summary: "Korrektur: KI-Texte mit Anthropic funktionieren mit neueren Claude-Modellen.",
    sections: [
      {
        area: "Werkbank",
        entries: [
          "KI-Texte: Der Verbindungstest mit Anthropic scheiterte bei neueren Claude-Modellen. Das ist behoben.",
        ],
      },
    ],
  },
  {
    version: "0.59.0",
    date: "2026-11-18",
    summary: "KI-Texte: Anthropic lässt sich direkt anbinden.",
    sections: [
      {
        area: "Werkbank",
        entries: [
          "Verwaltung › KI-Texte: Als Art der Schnittstelle lässt sich jetzt „Anthropic (Claude)“ wählen.",
          "Schlägt der Verbindungstest fehl, steht die Meldung des Anbieters mit dabei.",
        ],
      },
    ],
  },
  {
    version: "0.58.0",
    date: "2026-11-18",
    summary: "Neu: Schriftgröße im Menü einstellbar.",
    sections: [
      {
        area: "Werkbank",
        entries: [
          "Im Konto unter Darstellung wählst du die Schriftgröße im Menü: klein, normal, groß oder sehr groß. Sie gilt für diesen Browser.",
        ],
      },
    ],
  },
  {
    version: "0.57.1",
    date: "2026-11-18",
    summary: "Korrektur: Die Nutzung der Dienste wird wieder abgerufen.",
    sections: [
      {
        area: "Microsoft 365",
        entries: [
          "Nutzung: Der Abruf scheiterte, wenn Microsoft die Berichte von einem regionalen Server liefert. Das ist behoben.",
        ],
      },
    ],
  },
  {
    version: "0.57.0",
    date: "2026-11-18",
    summary: "Diagramme zeigen jetzt auch kleine Änderungen.",
    sections: [
      {
        area: "Werkbank",
        entries: [
          "Verläufe bei Lizenzen, Benutzern, Nutzung und DNS-Abgleich: Jede Linie hat ihr eigenes Feld mit eigener Achse. Kleine Änderungen sind damit zu sehen statt einer geraden Linie.",
        ],
      },
    ],
  },
  {
    version: "0.56.0",
    date: "2026-11-17",
    summary: "Neu: Nutzung der Microsoft-365-Dienste.",
    sections: [
      {
        area: "Microsoft 365",
        entries: [
          "Nutzung: Unter Tenant siehst du, wie viele Benutzer Exchange, OneDrive, SharePoint, Teams und Viva Engage in den letzten 7, 30, 90 oder 180 Tagen genutzt haben, und den Verlauf je Dienst.",
          "Die Werkbank liest dafür nur Summen, nie, wer etwas genutzt hat.",
        ],
      },
    ],
  },
  {
    version: "0.55.0",
    date: "2026-11-17",
    summary: "Neu: Snapshots vergleichen und als JSON oder CSV exportieren.",
    sections: [
      {
        area: "Microsoft 365",
        entries: [
          "Snapshots: Wähle zwei Abrufe und sieh, welche Einstellungen neu sind, sich geändert haben oder weggefallen sind, jeweils mit Wert vorher und nachher.",
          "Den Stand eines Abrufs lädst du als JSON oder CSV herunter.",
        ],
      },
      {
        area: "Werkbank",
        entries: ["Die Rolle Werkbank.Auditor gibt es nicht mehr. Das Audit-Log sehen nur Admins."],
      },
    ],
  },
  {
    version: "0.54.0",
    date: "2026-11-17",
    summary: "Neu: Push aufs Handy für deine Benachrichtigungen.",
    sections: [
      {
        area: "Werkbank",
        entries: [
          "Push: Im Konto schaltest du Push je Gerät ein und wählst je Art, wofür. Die Nachricht nennt nur Bereich und Anzahl; ein Tippen öffnet die Benachrichtigungen.",
          "Auf iPhone und iPad geht Push nur, wenn die Werkbank als App auf dem Home-Bildschirm liegt.",
          "Für Admins: Push wird unter Verwaltung › Mail & Teams eingeschaltet.",
        ],
      },
    ],
  },
  {
    version: "0.53.0",
    date: "2026-11-17",
    summary: "Microsoft 365: Intune-Richtlinien lassen sich jetzt mit überwachen.",
    sections: [
      {
        area: "Microsoft 365",
        entries: [
          "Intune: Compliance-Richtlinien, Konfigurationsprofile, Endpunktsicherheit, App-Schutz und Registrierung erscheinen mit verständlichen Namen unter Einstellungen › Intune, sobald die Verwaltung sie im Abruf einträgt.",
        ],
      },
    ],
  },
  {
    version: "0.52.0",
    date: "2026-11-17",
    summary:
      "Microsoft 365: Einstellungen von Teams und SharePoint lassen sich jetzt mit überwachen.",
    sections: [
      {
        area: "Microsoft 365",
        entries: [
          "SharePoint und OneDrive: Die Mandanteneinstellungen, etwa die Freigabe nach außen, stehen unter Einstellungen › SharePoint, sobald die Verwaltung den Abruf einschaltet.",
          "Teams: Die organisationsweiten Richtlinien für Besprechungen, Chat, Gäste, externen Zugriff und Apps erscheinen mit verständlichen Namen, sobald sie im Abruf eingetragen sind.",
        ],
      },
    ],
  },
  {
    version: "0.51.0",
    date: "2026-11-17",
    summary: "Dienststatus: Der 90-Tage-Kalender steht nur noch im Würfel der Kachel.",
    sections: [
      {
        area: "Microsoft 365",
        entries: [
          "Dienststatus: Die Punkte-Übersicht der letzten 90 Tage unten ist weg; den Kalender zeigt der Würfel in jeder Kachel, jetzt mit Legende. Unten bleibt die Liste der Meldungen.",
        ],
      },
    ],
  },
  {
    version: "0.50.0",
    date: "2026-11-17",
    summary: "DNS-Abgleich: Filter je Stand und ein aufgeräumtes Layout.",
    sections: [
      {
        area: "IT-Monitoring",
        entries: [
          "DNS-Abgleich: Ein Klick auf eine Kachel oben, etwa „Abweichend“, zeigt nur diese Einträge.",
          "Über der Liste gibt es Filter für jeden Stand mit Anzahl.",
          "Suchfeld, Zonen und Werte sind übersichtlicher angeordnet; abweichende Werte sind markiert.",
        ],
      },
    ],
  },
  {
    version: "0.49.0",
    date: "2026-11-17",
    summary: "Dienststatus mit 90-Tage-Würfel in jeder Kachel und klarer gegliederten Meldungen.",
    sections: [
      {
        area: "Microsoft 365",
        entries: [
          "Dienststatus: Das Würfel-Symbol in jeder Kachel zeigt die letzten 90 Tage des Dienstes, mit der Maus beim Darüberfahren, auf dem Handy durch Antippen.",
          "Die Meldungen sind klarer gegliedert: Art, Dienst und Stand oben, darunter Titel, Zeitraum und Dauer.",
          "Von den beendeten Meldungen stehen zuerst die fünf neuesten; „Alle anzeigen“ zeigt den Rest.",
          "Zertifikate und Secrets: Gibt es keinen Handlungsbedarf, öffnet die Seite gleich mit den Waben.",
        ],
      },
    ],
  },
  {
    version: "0.48.0",
    date: "2026-11-17",
    summary:
      "Die Verwaltung ist ein eigener Bereich; auf der Startseite stehen die letzten Aktivitäten.",
    sections: [
      {
        area: "Werkbank",
        entries: [
          "Neu für Admins: der Bereich „Verwaltung“ mit den Seiten Allgemein, Rollen, Mail & Teams, Verbindungen und Audit-Log statt einer langen Seite.",
          "Die Startseite zeigt unter „Letzte Aktivitäten“ die neuesten Meldungen der Glocke.",
          "Der leere Eintrag „Reports“ ist aus der Navigation verschwunden.",
          "Auf dem Handy steht „Abmelden“ jetzt unten im Menü. So bleibt oben Platz für das Logo, das zuletzt unter Glocke und Aufgaben gerutscht war.",
        ],
      },
      {
        area: "IT-Budget",
        entries: [
          "Wenn du im Budgetposten schon etwas eingetragen hast, fragt „Tags verwalten“ jetzt nach, bevor die Eingaben verloren gehen.",
        ],
      },
    ],
  },
  {
    version: "0.47.0",
    date: "2026-11-17",
    summary:
      "Microsoft 365: Einstellungen als Baum nach Dienst, Bereich und Objekt; Änderungen nach Bereich gegliedert.",
    sections: [
      {
        area: "Microsoft 365",
        entries: [
          "Einstellungen: Statt einer langen Liste aller Eigenschaften gibt es einen Baum. Dienst, Bereich und Objekt klappst du auf; erst im Objekt stehen die Eigenschaften mit ihrem Wert.",
          "An jedem Dienst, Bereich und Objekt siehst du, wie viele Änderungen offen sind und wie viele Werte vom Soll-Wert abweichen.",
          "Änderungen: Die Liste ist nach Dienst und Bereich gegliedert. Über „Dienst und Bereich“ zeigst du nur einen davon, mit „Alle auswählen“ bewertest du einen Bereich auf einmal.",
        ],
      },
    ],
  },
  {
    version: "0.46.0",
    date: "2026-11-17",
    summary:
      "Dienststatus: der Grund steht in der Kachel, die letzten 90 Tage als lesbarer Kalender. Tags am Budgetposten sind sichtbar.",
    sections: [
      {
        area: "Microsoft 365",
        entries: [
          "Dienststatus: Jede Kachel nennt die offenen Störungen und Hinweise. Ein Klick springt zur Meldung mit den Mitteilungen von Microsoft.",
          "Die Kachel richtet sich jetzt nach den offenen Meldungen. Bereits behobene Meldungen machen einen Dienst nicht mehr gelb.",
          "„Letzte 90 Tage“ ist ein Kalender mit größeren Feldern, darunter alle Meldungen des Zeitraums mit Dauer.",
          "Behoben: Die Stunden mit Störung waren zu hoch, weil gleichzeitige Störungen doppelt und Fehlalarme mitzählten.",
          "Behoben: Unter „Änderungen“ ließ sich die Detailansicht auf großen Bildschirmen nicht bis zum Ende scrollen.",
        ],
      },
      {
        area: "IT-Budget",
        entries: [
          "Die Tags stehen im Formular des Budgetpostens jetzt sichtbar. Als Budgetverwalter findest du dort den Weg zu Einstellungen › Tags.",
        ],
      },
      {
        area: "Werkbank",
        entries: [
          "Behoben: Auf dem Handy passte „Abmelden“ bei offenem Menü nicht ganz auf den Bildschirm.",
        ],
      },
    ],
  },
  {
    version: "0.45.0",
    date: "2026-11-17",
    summary:
      "IT-Budget: alte Budgetdateien aus Excel Zeile für Zeile übernehmen. Dazu ein neues Symbol.",
    sections: [
      {
        area: "IT-Budget",
        entries: [
          "Neu für den Budgetverwalter: der Import aus Excel. Jede Datei wird ein Vorgang, jede Zeile prüfst du einzeln: Partner, Datum, Nummern, Konto, Betrag und Steuersatz. Danach übernimmst du sie als gebuchte Rechnung oder überspringst sie.",
          "Fehlende Konten legt der Import an, dazu je Konto einen Posten „Allgemein“ mit dem Budget aus der Datei.",
          "Zeilen mit „Jährlich“ werden auf Wunsch Budgetposten für das folgende Geschäftsjahr.",
          "Offene Vorgänge stehen als Aufgabe auf deiner Startseite.",
        ],
      },
      {
        area: "Werkbank",
        entries: [
          "Neues Symbol im Browser-Tab, auf dem Startbildschirm und links oben in der Kopfzeile: eine Werkbank mit Schraubenschlüssel und Hammer. Auf dem Handy erscheint es, wenn du die App neu hinzufügst.",
          "Behoben: Breite Tabellen machten Seiten auf Handy und Tablet manchmal breiter als den Bildschirm.",
        ],
      },
    ],
  },
  {
    version: "0.44.0",
    date: "2026-11-17",
    summary: "Neu: der Bereich IT-Projekte mit Budget, Jour Fixe und Aufgaben.",
    sections: [
      {
        area: "IT-Projekte",
        entries: [
          "Neu: der Bereich IT-Projekte. Jedes Projekt hat eine Übersicht mit Budget, offenen Punkten, internen und externen Ansprechpartnern, wichtigen Links und dem letzten Jour Fixe.",
          "Budget: Du trägst das veranschlagte Budget im Projekt ein. Geplante Kosten und Rechnungen kommen aus dem IT-Budget, sobald dort beim Budgetposten das Projekt ausgewählt ist.",
          "Jour Fixe: Einträge mit Datum und Protokoll, mit einer Leiste für Überschriften, Listen, Punkte zum Abhaken und Links, mit Vorschau und PDF-Anhängen.",
          "Aufgaben: eine einfache Liste zur groben Orientierung, mit zuständiger Person und Datum.",
        ],
      },
      {
        area: "IT-Budget",
        entries: [
          "Beim Budgetposten wählst du jetzt das IT-Projekt, zu dem er gehört. In der Liste der Budgetposten filterst du nach Projekt.",
        ],
      },
      {
        area: "Verwaltung",
        entries: [
          "Unter „Rollen“ zeigt die neue Ansicht „Nach Person“, wer sich angemeldet hat und mit welchen Rollen, mit Suche und dem Filter „Nur Personen ohne Rolle“.",
        ],
      },
    ],
  },
  {
    version: "0.43.0",
    date: "2026-11-16",
    summary: "IT-Tools: Favoriten auf jedem Gerät, zuletzt genutzte Tools und ein Verlauf.",
    sections: [
      {
        area: "IT-Tools",
        entries: [
          "Deine Favoriten gelten jetzt für dein Konto, also auf jedem Gerät. Darüber zeigt die Übersicht die Tools, die du zuletzt genutzt hast.",
          "Neu: der Verlauf. Die Werkbank merkt sich die Einstellungen deiner Tools und öffnet sie mit einem Klick wieder, auf der Seite des Tools oder unter „Verlauf“. Kennwörter und eingegebene Texte werden nie gespeichert. Den Verlauf kannst du löschen oder ausschalten.",
        ],
      },
    ],
  },
  {
    version: "0.42.0",
    date: "2026-11-16",
    summary: "Neu: der Bereich IT-Monitoring mit dem DNS-Abgleich mit NetBox.",
    sections: [
      {
        area: "IT-Monitoring",
        entries: [
          "Neu: der Bereich IT-Monitoring. Alle 4 Stunden prüft die Werkbank, ob die DNS-Einträge aus NetBox öffentlich genau so im DNS stehen, und zeigt Abweichungen, fehlende Einträge und den Verlauf der letzten 90 Tage.",
          "Kommen neue Abweichungen dazu, meldet die Glocke das.",
        ],
      },
      {
        area: "Verwaltung",
        entries: ["Neu: Unter „Allgemein“ lässt sich NetBox anbinden und die Verbindung prüfen."],
      },
    ],
  },
  {
    version: "0.41.0",
    date: "2026-11-16",
    summary: "Benachrichtigungen jetzt auch per Mail und in Teams.",
    sections: [
      {
        area: "Benachrichtigungen",
        entries: [
          "Neu: Benachrichtigungen auch per Mail und in Teams. Im Konto stellst du je Art ein, ob du sie in der Glocke, per Mail oder in Teams bekommst. Mail und Teams sind anfangs aus.",
          "Per Mail und in Teams kommt höchstens alle 15 Minuten eine kurze Sammelnachricht mit einem Link in die Werkbank.",
          "Die Einstellungen zu den Benachrichtigungen findest du jetzt im Konto.",
        ],
      },
      {
        area: "Verwaltung",
        entries: [
          "Neu: Unter „Allgemein“ lässt sich ein Workflow für Teams eintragen und mit einer Testnachricht prüfen.",
        ],
      },
    ],
  },
  {
    version: "0.40.1",
    date: "2026-11-16",
    summary: "Zähler in der Navigation bleiben auch in der App am Handy aktuell.",
    sections: [
      {
        area: "Navigation",
        entries: [
          "Behoben: Die Zahlen an der Navigation konnten einen alten Stand zeigen, obwohl die Aufgabe schon erledigt war. Sie werden jetzt auch neu geladen, wenn du die App am Handy wieder öffnest.",
        ],
      },
    ],
  },
  {
    version: "0.40.0",
    date: "2026-11-16",
    summary: "Neu: das Handbuch.",
    sections: [
      {
        area: "Handbuch",
        entries: [
          "Neu: das Handbuch. Es erklärt Schritt für Schritt, wie du mit der Werkbank arbeitest, und zeigt dir die Kapitel, die zu deinen Rollen passen. Du findest es unten in der Navigation und auf der Seite „Konto“.",
          "Die Suche findet jetzt auch passende Abschnitte im Handbuch.",
        ],
      },
    ],
  },
  {
    version: "0.39.0",
    date: "2026-11-16",
    summary:
      "Neu: Benachrichtigungen mit Glocke. Der Dienststatus zeigt Diagramme und führt ins Admin Center.",
    sections: [
      {
        area: "Benachrichtigungen",
        entries: [
          "Neu: die Glocke oben rechts. Sie meldet, was sich in deinen Bereichen getan hat, zum Beispiel eine neue Rechnung zur Prüfung, ein Vorgang, der auf dich wartet, eine Störung bei Microsoft 365 oder ein Zertifikat, das bald abläuft. Die Zahl an der Glocke zeigt, wie viele du noch nicht gelesen hast.",
          "Unter „Alle anzeigen“ findest du alle Benachrichtigungen der letzten 90 Tage. Dort kannst du auch einstellen, welche Benachrichtigungen du bekommen möchtest.",
        ],
      },
      {
        area: "Microsoft 365",
        entries: [
          "Dienststatus: neue Diagramme mit den letzten 90 Tagen je Dienst, der Ausfalldauer je Dienst und den Störungen pro Monat.",
          "Jede Störung und jeder Hinweis lässt sich direkt im Microsoft 365 Admin Center öffnen.",
        ],
      },
    ],
  },
  {
    version: "0.38.0",
    date: "2026-11-16",
    summary: "Microsoft 365: Dienststatus. Zähler in der Navigation bleiben aktuell.",
    sections: [
      {
        area: "Microsoft 365",
        entries: [
          "Neu: Dienststatus. Zeigt, ob Exchange Online, Teams, SharePoint und Entra laufen, mit Störungen, Hinweisen und den Mitteilungen von Microsoft. Dazu eine Übersicht der Ausfälle je Dienst und Jahr.",
        ],
      },
      {
        area: "Navigation",
        entries: [
          "Die Zähler an der Navigation verschwinden jetzt, sobald eine Aufgabe erledigt ist, und nicht erst beim nächsten Seitenwechsel.",
        ],
      },
    ],
  },
  {
    version: "0.37.0",
    date: "2026-11-16",
    summary: "IT-Tools: DNS, Mail-Check, RDAP und Passwort prüfen; Tools in der Suche.",
    sections: [
      {
        area: "IT-Tools",
        entries: [
          "Neu: DNS Lookup. Fragt Einträge bei Cloudflare, Google oder Quad9 ab, vergleicht die Antworten und findet Subdomains.",
          "Neu: DNS-/Mail-Check. Prüft MX, SPF, DMARC, DKIM, MTA-STS, DNSSEC und CAA einer Domain und erklärt, was fehlt.",
          "Neu: RDAP (WHOIS). Zeigt, wem eine Domain, ein Netz oder eine AS-Nummer gehört, mit Ablaufdatum und Abuse-Kontakt.",
          "Neu: Passwort prüfen. Schätzt die Stärke und prüft auf Knopfdruck, ob das Kennwort in Datenlecks vorkommt. Das Kennwort selbst verlässt deinen Browser nie.",
          "Diese Abfragen stellt die Werkbank für dich. Ein Admin kann sie in der Verwaltung ausschalten.",
        ],
      },
      {
        area: "Suche",
        entries: ["Die Suche zeigt passende IT-Tools sofort an."],
      },
    ],
  },
  {
    version: "0.36.0",
    date: "2026-11-16",
    summary: "IT-Budget: Den Vertrag wählst du am Budgetposten.",
    sections: [
      {
        area: "IT-Budget",
        entries: [
          "Rechnungspositionen buchst du nur noch auf einen Budgetposten. Den Vertrag gibt der Posten vor; er steht an der Position zur Information.",
          "Am Budgetposten wählst du jetzt den Vertrag. Ein Posten hat höchstens einen Vertrag; am Vertrag kannst du die Posten weiterhin zuordnen.",
          "Einen Vertrag kannst du auch ohne Budgetposten anlegen.",
          "Die Kündigungsfrist wählst du am Vertrag aus einer Liste bis 12 Monate.",
          "Hat der Posten einen Vertrag, ist „Schließt den Budgetposten ab“ an der Position zuerst aus.",
        ],
      },
    ],
  },
  {
    version: "0.35.0",
    date: "2026-11-16",
    summary: "IT-Tools: QR-Code, Bild-Konverter und Zertifikate.",
    sections: [
      {
        area: "IT-Tools",
        entries: [
          "Neu: QR-Code-Generator für Links, Texte, WLAN-Zugang, Kontakte, E-Mail, Telefon und SMS. Auf Wunsch mit Kürzel oder Logo in der Mitte, als SVG oder PNG.",
          "Neu: Bild-Konverter. Wandelt Bilder in PNG, JPEG, WebP, ICO oder ein Favicon-Paket um und verkleinert sie, auch viele auf einmal.",
          "Neue Kategorie Zertifikate: Zertifikate, Ketten, Schlüssel und PFX-Dateien ansehen und umwandeln, und eine Zertifikatsanforderung (CSR) samt Schlüssel erstellen.",
          "Alles bleibt in deinem Browser. Inhalte, Bilder, Schlüssel und Kennwörter stehen nie in der Adresszeile.",
        ],
      },
    ],
  },
  {
    version: "0.34.0",
    date: "2026-11-16",
    summary: "IT-Tools: Planungs-Tools und E-Mail-Header.",
    sections: [
      {
        area: "IT-Tools",
        entries: [
          "Neue Kategorie Planung mit Amortisation, Backup-Planer, Netzplan (kritischer Pfad) und Nutzwertanalyse.",
          "Neu: E-Mail-Header und Rückläufer. Zeigt Zustellweg, Verzögerungen, SPF, DKIM und DMARC und erklärt Rückläufer. Du kannst auch .eml- und Outlook-.msg-Dateien öffnen; alles bleibt in deinem Browser.",
        ],
      },
    ],
  },
  {
    version: "0.33.0",
    date: "2026-11-16",
    summary:
      "IT-Budget: Budgetposten als Vorgang mit Status, Verträge für mehrere Posten, Tag-Liste, Mehrjahresübersicht und Excel-Export.",
    sections: [
      {
        area: "IT-Budget",
        entries: [
          "Ein Budgetposten wird jetzt in einem Schritt hinzugefügt: Konto, Bezeichnung, erwartete Kosten und Laufzeit. Die erwarteten Kosten sind der Plan und gelten in jedem Jahr der Laufzeit.",
          "Plan bearbeiten und die Freigabe des Plans gibt es nicht mehr. Auch der Partner am Budgetposten entfällt; er steht an der Rechnung.",
          "Jeder Budgetposten hat je Jahr einen Status: offen, Rechnung liegt vor oder abgeschlossen. Abgeschlossen ist er, sobald eine gebuchte Rechnungsposition mit dem Haken „Schließt den Budgetposten ab“ auf ihm liegt.",
          "Bei Positionen mit Vertrag ist der Haken aus, sonst an. Für Abschlagsrechnungen nimmst du ihn heraus.",
          "Statt „Frei“ steht jetzt die Abweichung der Prognose von den erwarteten Kosten. Bei abgeschlossenen Posten zählt nur noch das Ist.",
          "Ein Vertrag lässt sich mehreren Budgetposten zuordnen. Verträge binden kein Budget mehr; ihre Kosten kommen über die Rechnungen ins Budget.",
          "Tags pflegt der Budgetverwalter jetzt unter Einstellungen. Am Budgetposten wählst du sie aus dieser Liste aus.",
          "In der Rechnung findest du den Budgetposten über ein Suchfeld; die Auswahl ist nach Status sortiert.",
          "Die Mehrjahresplanung heißt jetzt Mehrjahresübersicht: erwartete Kosten, Ist und Status über fünf Jahre, als Ausblick oder Rückblick. Sie lässt sich als Excel-Datei herunterladen.",
          "Die Masken für Budgetposten, Rechnung und Vertrag sind in Abschnitte gegliedert; Seltenes steht unter „Weitere Angaben“.",
          "Deine bisherigen Pläne werden übernommen. Wo Beträge je Jahr verschieden waren, steht der alte Plan in der Notiz des Postens.",
        ],
      },
    ],
  },
  {
    version: "0.32.0",
    date: "2026-11-16",
    summary: "IT-Budget: Eine Rechnung kann auf mehrere Budgetposten verteilt werden.",
    sections: [
      {
        area: "IT-Budget",
        entries: [
          "Rechnungen haben jetzt Positionen. Jede Position gehört zu einem Budgetposten, so lässt sich eine Rechnung auf mehrere Posten verteilen.",
          "Jede Position hat ihren eigenen Steuersatz. Rechnungen mit 19 % und 7 % lassen sich damit in einem Stück erfassen.",
          "Trägst du den Rechnungsbetrag vom Beleg ein, zeigt die Werkbank, wie viel noch nicht verteilt ist.",
          "Deine bisherigen Rechnungen bleiben erhalten; jede hat jetzt genau eine Position.",
        ],
      },
    ],
  },
  {
    version: "0.31.0",
    date: "2026-11-16",
    summary: "IT-Budget: Tags am Budgetposten und eine Statistik nach Tags.",
    sections: [
      {
        area: "IT-Budget",
        entries: [
          "Budgetposten können Tags bekommen, zum Beispiel „Cloud“ oder „Lizenzen“. Schon vergebene Tags werden beim Eintragen vorgeschlagen.",
          "Die Seite Budgetposten lässt sich durchsuchen und nach Tag filtern. Ein Klick auf einen Tag in der Liste filtert ebenfalls.",
          "Die Suche oben findet jetzt auch Budgetposten, über ihren Namen und ihre Tags.",
          "Neue Seite „Statistik“: Du wählst einen oder mehrere Tags und siehst Plan und Ist der passenden Posten über fünf Jahre, als Rückblick oder Ausblick.",
          "Eine Auswahl von Tags lässt sich unter einem Namen speichern. Gespeicherte Statistiken sehen alle, die das Budget sehen dürfen.",
        ],
      },
    ],
  },
  {
    version: "0.30.1",
    date: "2026-11-16",
    summary: "M365: keine Schein-Änderungen mehr bei umsortierten Listen.",
    sections: [
      {
        area: "Microsoft 365",
        entries: [
          "Behoben: Einstellungen, deren Werte nur in anderer Reihenfolge geliefert wurden, erscheinen nicht mehr als Änderung.",
          "Die Snapshot-Liste zeigt jetzt den Fehlertext, wenn ein Bereich nicht gelesen werden konnte.",
          "Behoben: Das Diagramm „Änderungen je Tag“ und die Verlaufsdiagramme bei Lizenzen und Benutzern werden wieder richtig dargestellt.",
        ],
      },
    ],
  },
  {
    version: "0.30.0",
    date: "2026-11-16",
    summary: "IT-Budget: Belege als PDF an der Rechnung.",
    sections: [
      {
        area: "IT-Budget",
        entries: [
          "Neu: An jede Rechnung lässt sich der Beleg als PDF hängen und von allen mit Budget-Rolle herunterladen.",
          "Ein Beleg lässt sich ersetzen und wieder entfernen; bei gebuchten Rechnungen nur durch den Budgetverwalter.",
        ],
      },
    ],
  },
  {
    version: "0.29.0",
    date: "2026-11-16",
    summary: "IT-Budget: mehrere Jahre im Voraus planen, mit Entwurf und Freigabe.",
    sections: [
      {
        area: "IT-Budget",
        entries: [
          "Neu: Die Seite „Mehrjahresplanung“ zeigt den Plan aller Budgetposten für sechs Jahre. Leere Felder lassen sich aus den Verträgen füllen.",
          "Der Plan eines Jahrs ist Entwurf oder freigegeben. Im Entwurf planen IT und Budgetverwalter, nach der Freigabe ist der Plan gesperrt.",
          "Beim Anlegen eines Budgetpostens lassen sich Plan und üblicher Partner gleich mit eintragen.",
        ],
      },
    ],
  },
  {
    version: "0.28.0",
    date: "2026-11-16",
    summary: "IT-Budget mit Rechnungen, Ist und Prognose.",
    sections: [
      {
        area: "IT-Budget",
        entries: [
          "Neu: Rechnungen erfassen, prüfen und buchen. Erst gebuchte Rechnungen zählen zum Ist.",
          "Übersicht und Budgetposten zeigen jetzt Ist und Prognose; „Frei“ ist der Plan abzüglich der Prognose.",
          "Ein Klick auf einen Partner zeigt seine Verträge, Budgetposten und Rechnungen. Doppelt angelegte Partner lassen sich zusammenlegen.",
        ],
      },
    ],
  },
  {
    version: "0.27.0",
    date: "2026-11-15",
    summary: "IT-Budget: aufgeräumte Seiten und Detailansicht für Verträge.",
    sections: [
      {
        area: "IT-Budget",
        entries: [
          "Neu: Ein Klick auf einen Vertrag zeigt seine Daten, Fristen und die Zuordnung zum Budget.",
          "Formulare erscheinen erst über „… anlegen“ oder „Bearbeiten“ und stehen dann über der Tabelle.",
          "Alle Seiten zeigen oben Kostenstelle und laufendes Geschäftsjahr; das gewählte Jahr gilt für alle Seiten.",
        ],
      },
    ],
  },
  {
    version: "0.26.0",
    date: "2026-11-15",
    summary: "IT-Budget mit Budgetposten und Netto am Vertrag.",
    sections: [
      {
        area: "IT-Budget",
        entries: [
          "Neu: Budgetposten unter den Konten. Geplant wird je Posten auf der neuen Seite „Budgetposten“, das Konto zeigt die Summe.",
          "Verträge laufen jetzt auf einen Budgetposten und werden mit Nettobetrag und Steuersatz erfasst; das Brutto rechnet die Werkbank.",
          "Bisherige Pläne und Verträge stehen im Posten „Allgemein“ ihres Kontos. Bei vorhandenen Verträgen bitte Netto und Steuersatz nachtragen.",
        ],
      },
    ],
  },
  {
    version: "0.25.0",
    date: "2026-11-15",
    summary: "IT-Budget mit Partnern, Verträgen und neuer Übersicht.",
    sections: [
      {
        area: "IT-Budget",
        entries: [
          "Neu: Partner und Verträge. Zu jedem Vertrag stehen Jahreskosten, der nächste Kündigungstermin und der Stand des AVV.",
          "Die Übersicht zeigt jetzt, wie viel vom Plan durch Verträge gebunden und wie viel noch frei ist, als Karten und als Balken je Konto.",
          "Kündigungstermine der nächsten 120 Tage und Handlungsbedarf stehen direkt in der Übersicht; kurz vor dem Termin erscheint eine Aufgabe auf der Startseite.",
        ],
      },
    ],
  },
  {
    version: "0.24.0",
    date: "2026-11-15",
    summary: "Neuer Bereich IT-Budget mit Konten und Plan je Geschäftsjahr.",
    sections: [
      {
        area: "IT-Budget",
        entries: [
          "Neu: Der Bereich „IT-Budget“ zeigt das geplante Budget je Konto für ein Geschäftsjahr, mit dem Vorjahr zum Vergleich.",
          "Konten lassen sich anlegen, ändern und stilllegen, getrennt nach laufenden Kosten und Investitionen.",
          "Der Budgetverwalter trägt den Plan direkt in der Übersicht ein und legt Beginn und Bezeichnung des Geschäftsjahrs fest.",
        ],
      },
    ],
  },
  {
    version: "0.23.0",
    date: "2026-11-15",
    summary: "Zertifikate und Secrets als Waben auf einen Blick.",
    sections: [
      {
        area: "Microsoft 365",
        entries: [
          "Neu: Die Seite „Zertifikate & Secrets“ hat eine Wabenansicht. Jede Wabe zeigt Anwendung, Restlaufzeit und Ablaufdatum, das Dringendste zuerst.",
          "Ein Klick auf eine Wabe zeigt die Einzelheiten. Lange Namen werden umbrochen oder gekürzt, der volle Name steht in den Einzelheiten.",
        ],
      },
    ],
  },
  {
    version: "0.22.0",
    date: "2026-11-15",
    summary: "Ablaufende Zertifikate und Secrets im Tenant im Blick.",
    sections: [
      {
        area: "Microsoft 365",
        entries: [
          "Neu: Die Seite „Zertifikate & Secrets“ zeigt, wann Zertifikate und Secrets der Anwendungen im Tenant ablaufen, das Dringendste zuerst.",
          "Was bald abläuft oder schon abgelaufen ist, steht als Aufgabe auf der Startseite.",
          "Wie früh die Werkbank hinweist, lässt sich in der Verwaltung unter „Allgemein“ einstellen (Standard: 60, 30 und 7 Tage).",
        ],
      },
    ],
  },
  {
    version: "0.21.0",
    date: "2026-11-15",
    summary: "IT-Tools: Werkzeuge für Active Directory und Microsoft 365, weitere Generatoren.",
    sections: [
      {
        area: "IT-Tools",
        entries: [
          "Neue Kategorie „AD und M365“: AD-Zeitstempel, DN-Zerleger, ImmutableID ↔ objectGUID, LDAP-Escaper und userAccountControl.",
          "Neue Generatoren: Passphrasen aus einer deutschen Wortliste, Passwort-Hashes für htpasswd und /etc/shadow, Prüfsummen für Text und Dateien, HMAC und Lorem ipsum.",
          "Kennwörter, Schlüssel und Dateien bleiben im Browser und stehen nie in der Adresszeile.",
        ],
      },
    ],
  },
  {
    version: "0.20.0",
    date: "2026-11-15",
    summary: "IT-Tools: Rechner für Speicher, Strom, USV, Verfügbarkeit und mehr.",
    sections: [
      {
        area: "IT-Tools",
        entries: [
          "Neue Kategorie „Rechner“: RAID, Speichereinheiten, Speicherbedarf, Übertragungsdauer, Verfügbarkeit, Stromkosten, USV und VoIP-Bandbreite.",
          "Neu unter „Linux und Server“: Cron-Ausdruck erklären, mit den nächsten Ausführungen.",
          "Die Zahlen eines Rechners stehen in der Adresszeile; so lässt sich eine Rechnung als Link teilen.",
        ],
      },
      {
        area: "Microsoft 365",
        entries: [
          "Die Diagramme bei Lizenzen und Benutzern sind größer und besser lesbar, auch auf schmalen Bildschirmen.",
        ],
      },
    ],
  },
  {
    version: "0.19.0",
    date: "2026-11-15",
    summary: "Lizenzen und Benutzerzahlen des Tenants, Kategorien der IT-Tools in der Navigation.",
    sections: [
      {
        area: "Microsoft 365",
        entries: [
          "Neu: Lizenzen des Tenants mit gekauft, zugewiesen, frei und Stichtag. Ein Klick auf eine Lizenz zeigt den Verlauf als Diagramm.",
          "Neu: Benutzerzahlen (Mitglieder, Gäste, aktiv, deaktiviert, mit Lizenz) mit Verlauf. Es werden nur Summen gespeichert, keine Namen.",
          "Beide Seiten brauchen die neue Rolle „Tenant Leser“ und stehen im Bereich Microsoft 365 unter „Tenant“.",
        ],
      },
      {
        area: "IT-Tools",
        entries: [
          "Die Kategorien stehen jetzt in der Navigation, jede mit eigener Seite.",
          "Die Suche in der Kopfzeile findet auch IT-Tools.",
        ],
      },
      {
        area: "Allgemein",
        entries: [
          "Behoben: Auf langen Seiten bleibt die Kopfzeile stehen, und die Navigation reicht bis zum unteren Rand.",
        ],
      },
    ],
  },
  {
    version: "0.18.0",
    date: "2026-11-15",
    summary: "IT-Tools: Konverter und Werkzeuge für Text.",
    sections: [
      {
        area: "IT-Tools",
        entries: [
          "Neue Kategorie „Konverter“: CSV ↔ JSON, JSON ↔ YAML ↔ TOML, Zahlensysteme, Unix-Zeitstempel und Zeitzonen-Umrechner.",
          "Neue Kategorie „Text“: Schreibweise ändern, Listen bereinigen und vergleichen, Regex-Tester, Zeichen zählen und Text-Diff.",
          "SQL: Abfragen formatieren und JOINs an Beispieltabellen ausprobieren.",
          "Eingegebene Texte bleiben im Browser und stehen nie in der Adresszeile.",
        ],
      },
    ],
  },
  {
    version: "0.17.1",
    date: "2026-11-15",
    summary: "Updates der Werkbank lassen sich einfacher einspielen.",
    sections: [
      {
        area: "Allgemein",
        entries: [
          "Für die Arbeit mit der Werkbank ändert sich nichts. Neue Versionen kommen jetzt als fertiges Paket auf den Server.",
        ],
      },
    ],
  },
  {
    version: "0.17.0",
    date: "2026-11-15",
    summary: "IT-Tools: Encoding und Formatter.",
    sections: [
      {
        area: "IT-Tools",
        entries: [
          "URL-Encoder: Text für Adressen kodieren und dekodieren, eine URL in ihre Bestandteile zerlegen.",
          "HTML-Entities: Sonderzeichen umwandeln und zurück.",
          "JWT-Decoder: Token lesen, Ablauf sehen und die Signatur prüfen.",
          "SAML-Decoder: Anmeldenachrichten lesen, mit Attributen, Gültigkeit und Zertifikat.",
          "Neue Kategorie „Formatter“: JSON, YAML und XML prüfen und sauber formatieren.",
          "Token, Schlüssel und eingegebene Texte bleiben im Browser und stehen nie in der Adresszeile.",
        ],
      },
      {
        area: "Allgemein",
        entries: [
          "Behoben: Ein offenes Fenster bemerkt eine neue Version jetzt von selbst und zeigt den Hinweis „Neu laden“. Bisher kam er erst nach einem Neuladen der Seite.",
        ],
      },
    ],
  },
  {
    version: "0.16.0",
    date: "2026-11-15",
    summary: "IT-Tools: fünf weitere Werkzeuge fürs Netzwerk.",
    sections: [
      {
        area: "IT-Tools",
        entries: [
          "Neu: Subnetting-Bits, Netze zusammenfassen, Firewall-Regeln prüfen, MAC-Adressen und das Port-Nachschlagewerk.",
          "MAC-Adressen: Der Hersteller wird aus einer eingebauten Liste nachgeschlagen. Es geht keine Anfrage nach außen.",
          "Regelwerke, Listen von Netzen und MAC-Adressen bleiben auf der Seite und stehen nie im Link.",
        ],
      },
    ],
  },
  {
    version: "0.15.0",
    date: "2026-11-15",
    summary: "Neuer Bereich IT-Tools mit den ersten fünf Werkzeugen.",
    sections: [
      {
        area: "IT-Tools",
        entries: [
          "In der Navigation gibt es den neuen Bereich „IT-Tools“ mit Suche und Favoriten. Du siehst ihn, wenn dir die Rolle dafür zugewiesen ist.",
          "Zum Start dabei: Subnetz-Rechner, chmod-Rechner, Base64, UUID-Generator und Passwort-Generator. Weitere Tools folgen.",
          "Alle Tools rechnen in deinem Browser. Deine Eingaben werden nicht übertragen.",
          "Die Einstellungen eines Tools stehen in der Adresszeile; so kannst du einen Link teilen. Kennwörter und eingegebene Texte stehen dort nie.",
        ],
      },
    ],
  },
  {
    version: "0.14.0",
    date: "2026-11-15",
    summary: "Exchange Online kann dazukommen, und Bereiche haben verständliche Namen.",
    sections: [
      {
        area: "Microsoft 365",
        entries: [
          "Die Werkbank kann jetzt auch Einstellungen von Exchange Online zeigen, zum Beispiel Transportregeln und die Richtlinien gegen Spam und Phishing. Sie erscheinen, sobald Exchange für eure Installation eingerichtet ist.",
          "Bereiche heißen jetzt so, wie man sie kennt: „Bedingter Zugriff“ statt „conditionalaccesspolicy“.",
        ],
      },
    ],
  },
  {
    version: "0.13.0",
    date: "2026-11-15",
    summary: "Microsoft 365 und Evergreen haben jetzt je einen eigenen Bereich in der Navigation.",
    sections: [
      {
        area: "Allgemein",
        entries: [
          "Oben in der Navigation wechselst du zwischen „Werkbank“ (Start, Suche und Allgemeines), „Microsoft 365“ und „Evergreen“. Links stehen immer nur die Seiten des gewählten Bereichs.",
          "Gibt es in einem anderen Bereich offene Aufgaben, steht die Zahl am Umschalter.",
        ],
      },
    ],
  },
  {
    version: "0.12.0",
    date: "2026-11-15",
    summary: "Empfehlungen von Microsoft: was offen ist und was schon erfüllt.",
    sections: [
      {
        area: "M365-Konfiguration",
        entries: [
          "Neue Seite „Empfehlungen“: Sie zeigt die Empfehlungen aus Microsoft Secure Score mit dem Stand in deinem Tenant. Du siehst, was offen ist, was Microsoft zur Umsetzung rät und wie viele Punkte es bringt. Die Texte kommen von Microsoft und sind auf Englisch.",
          "Mit der Rolle Reviewer ordnest du einer Empfehlung die passenden Einstellungen zu. Die Empfehlung steht dann auch direkt bei der Einstellung.",
          "Die Seite füllt sich erst, wenn der Abruf für eure Installation eingeschaltet ist.",
        ],
      },
    ],
  },
  {
    version: "0.11.0",
    date: "2026-11-15",
    summary:
      "Logos passen sich beim Hochladen selbst an, und die Werkbank sagt klar, wenn du dich neu anmelden musst.",
    sections: [
      {
        area: "Verwaltung",
        entries: [
          "Branding: Zu große Bilder verkleinert die Werkbank jetzt selbst. Ein Favicon muss nicht mehr quadratisch sein, und JPEG-Dateien gehen auch. Wer das nicht möchte, wählt „Original behalten“.",
          "Braucht eine Änderung eine frische Anmeldung, erscheint oben ein deutlicher Hinweis mit dem Knopf „Erneut anmelden“. Danach landest du wieder auf derselben Seite.",
        ],
      },
      {
        area: "Allgemein",
        entries: [
          "Ist deine Sitzung abgelaufen, zeigt die Werkbank gleich die Anmeldeseite und bringt dich nach der Anmeldung zurück auf die Seite, auf der du warst.",
        ],
      },
    ],
  },
  {
    version: "0.10.0",
    date: "2026-11-15",
    summary: "Beschreibungen per KI: als Vorschlag, klar gekennzeichnet.",
    sections: [
      {
        area: "M365-Konfiguration",
        entries: [
          "Einstellungen ohne eigene Beschreibung bekommen einen kurzen Text von einer KI, wenn das in der Verwaltung eingeschaltet ist. Er ist als „KI-generiert, ungeprüft“ gekennzeichnet, bis ihn jemand freigibt.",
          "Mit der Rolle Reviewer kannst du einen KI-Text freigeben oder verwerfen. Das gilt für alle Einstellungen derselben Art. Eine eigene Beschreibung hat immer Vorrang.",
          "Im Baum zeigt das Kennzeichen „KI“, wo noch ein ungeprüfter Text steht.",
        ],
      },
      {
        area: "Verwaltung",
        entries: [
          "Unter „Allgemein“ gibt es den Bereich „KI-Texte“: Dort trägst du den Anbieter ein, schaltest die Texte ein oder aus und prüfst die Verbindung. An den Anbieter gehen nur technische Namen, keine Werte aus dem Tenant.",
        ],
      },
    ],
  },
  {
    version: "0.9.0",
    date: "2026-11-15",
    summary: "Eigenes Logo, eigener Name, eigene Farbe – und eine Werkbank als Zeichen.",
    sections: [
      {
        area: "Verwaltung",
        entries: [
          "Unter „Allgemein“ gibt es den neuen Bereich „Branding“: Dort legst du den Namen der Anwendung, eine Akzentfarbe, Logos für hellen und dunklen Hintergrund und ein eigenes Favicon fest.",
          "Die Akzentfarbe wird automatisch so angepasst, dass alles gut lesbar bleibt, in der hellen und in der dunklen Darstellung.",
        ],
      },
      {
        area: "Allgemein",
        entries: [
          "Das Zeichen im Browser-Tab, auf dem Startbildschirm und oben links zeigt jetzt eine Werkbank.",
        ],
      },
    ],
  },
  {
    version: "0.8.0",
    date: "2026-11-15",
    summary: "Einstellungen als Baum: links auswählen, rechts lesen.",
    sections: [
      {
        area: "M365-Konfiguration",
        entries: [
          "Einstellungen: Links steht der Baum nach Workload, rechts die gewählte Einstellung mit Wert, Beschreibung und Verlauf. So wechselst du schnell zwischen Einstellungen.",
          "Kennzeichen im Baum zeigen auf einen Blick, wo es offene Änderungen gibt, wo ein Wert vom Soll-Wert abweicht und was durch einen Beschluss geregelt ist (BR).",
        ],
      },
      {
        area: "Allgemein",
        entries: [
          "Solange du in einer Liste noch nichts gewählt hast, zeigt der Bereich daneben eine schraffierte Fläche mit einem Hinweis. Das gilt für Einstellungen, Änderungen und Vorgänge.",
        ],
      },
    ],
  },
  {
    version: "0.7.0",
    date: "2026-11-15",
    summary: "Die Navigation hat Symbole und lässt sich einklappen.",
    sections: [
      {
        area: "Allgemein",
        entries: [
          "Jeder Menüpunkt hat ein Symbol. Mit dem Doppelpfeil unten in der Navigation klappst du die Leiste ein; dann siehst du nur noch die Symbole und hast mehr Platz.",
          "Unten in der Navigation findest du zwei Schnellzugriffe: die Neuigkeiten und einen Umschalter zwischen heller und dunkler Darstellung. Ein Punkt am Symbol zeigt, dass es eine neue Version gibt.",
          "Der Menüpunkt „Neuigkeiten“ ist dafür entfallen.",
          "Auf langen Seiten erscheint unten rechts ein Knopf, der dich zurück nach oben bringt.",
        ],
      },
    ],
  },
  {
    version: "0.6.0",
    date: "2026-11-15",
    summary: "Verwaltung: Mailversand einrichten und Aufbewahrung des Audit-Logs festlegen.",
    sections: [
      {
        area: "Verwaltung",
        entries: [
          "Neuer Bereich „Allgemein“ für Einstellungen der Werkbank.",
          "Mailversand: Admins tragen dort den SMTP-Server ein und können sich eine Testmail schicken. Das Passwort wird verschlüsselt gespeichert und nie angezeigt. Benachrichtigungen per Mail folgen mit einer späteren Version.",
          "Audit-Log: Einträge werden nach 90 Tagen gelöscht. Die Frist lässt sich in der Verwaltung ändern.",
        ],
      },
    ],
  },
  {
    version: "0.5.0",
    date: "2026-11-15",
    summary: "Neu: Suche über Einstellungen, Änderungen und Vorgänge.",
    sections: [
      {
        area: "Allgemein",
        entries: [
          "Suche: Oben in der Kopfzeile kannst du nach Einstellungen, Änderungen und Evergreen-Vorgängen suchen. Auf dem Handy findest du die Suche in der Navigation.",
          "Du findest nur, was du auch sonst sehen darfst. Vorgänge erscheinen für Betriebsrat und Geschäftsführung erst, wenn sie vorgelegt wurden.",
          "Vorgänge findest du auch über ihre Nummer, zum Beispiel EV-2026-014.",
        ],
      },
    ],
  },
  {
    version: "0.4.0",
    date: "2026-11-15",
    summary: "Evergreen hat ein neues Aussehen.",
    sections: [
      {
        area: "Evergreen",
        entries: [
          "Vorgänge erscheinen als Karten. Die Filter zeigen, wie viele Vorgänge offen sind, auf dich warten oder abgeschlossen sind.",
          "Auf großen Bildschirmen steht der geöffnete Vorgang neben der Liste, sodass du schnell zwischen Vorgängen wechseln kannst.",
          "Im Vorgang siehst du oben Status und Frist, darunter eine Schrittleiste mit dem Stand im Ablauf. Die Entscheidung steht in einem hervorgehobenen Bereich, das Protokoll als übersichtliche Liste.",
        ],
      },
    ],
  },
  {
    version: "0.3.0",
    date: "2026-11-14",
    summary: "Neue Seite „Konto“ und Profilbilder.",
    sections: [
      {
        area: "Allgemein",
        entries: [
          "Neue Seite „Konto“: Ein Klick auf deinen Namen oben rechts zeigt deine Angaben, deine Rollen und was sie erlauben, deine Sitzung und die Version der Werkbank.",
          "Die Auswahl für den hellen und dunklen Modus findest du jetzt auf der Seite „Konto“.",
          "Profilbild: Ist die Funktion eingeschaltet, zeigt die Werkbank dein Bild aus Microsoft Entra ID. Es wird bei jeder Anmeldung aktualisiert und ist für alle Angemeldeten sichtbar. Ohne Bild erscheinen deine Initialen.",
        ],
      },
    ],
  },
  {
    version: "0.2.0",
    date: "2026-11-14",
    summary: "Die M365-Konfiguration hat ein neues Aussehen und zeigt mehr auf einen Blick.",
    sections: [
      {
        area: "M365-Konfiguration",
        entries: [
          "Übersicht mit Kennzahlen: offene Änderungen und wie viele davon kritisch sind, Änderungen der letzten 7 und 30 Tage, ein Diagramm der Änderungen pro Tag und die letzten Änderungen.",
          "Änderungen: Filter mit Anzahl je Bewertung. Ein Klick auf eine Änderung zeigt daneben Vorher und Nachher, die Beschreibung der Einstellung und die Bewertung mit Vorschlägen für den Kommentar.",
          "Einstellungen sind nach Workload gruppiert.",
          "Die Seite einer Einstellung zeigt Wert, Gültigkeit, Kritikalität und Soll-Wert auf einen Blick, den Verlauf als Zeitleiste und einen Hinweis, wenn der Soll-Wert aus einem Evergreen-Vorgang stammt.",
        ],
      },
    ],
  },
  {
    version: "0.1.0",
    date: "2026-11-14",
    summary: "Erste Version der Werkbank mit den Modulen M365-Konfiguration und Evergreen.",
    sections: [
      {
        area: "Allgemein",
        entries: [
          "Anmeldung mit dem Firmenkonto. Was du siehst und tun darfst, richtet sich nach deinen Rollen.",
          "Startseite mit deinen Aufgaben aus allen Modulen und einer Kachel je Modul.",
          "Heller und dunkler Modus. „Automatisch“ folgt der Einstellung deines Geräts; die Auswahl findest du unten in der Navigation.",
          "Die Werkbank lässt sich auf Handy, Tablet und Rechner wie eine App installieren. Gibt es eine neue Version, erscheint ein Hinweis „Neu laden“.",
          "Audit-Log mit Filtern und CSV-Export sowie eine Übersicht der Rollen in der Verwaltung.",
        ],
      },
      {
        area: "M365-Konfiguration",
        entries: [
          "Die Werkbank liest einmal täglich die überwachten Einstellungen aus dem Tenant und erkennt, was neu ist, geändert oder entfernt wurde – wenn möglich mit der Angabe, wer es geändert hat.",
          "Änderungen lassen sich einzeln oder gesammelt als gewollt oder ungewollt bewerten.",
          "Zu jeder Einstellung gibt es den Verlauf sowie Beschreibung, Begründung, Kritikalität, Verantwortliche und einen Soll-Wert. Weicht der gelesene Wert vom Soll-Wert ab, erscheint eine Aufgabe.",
        ],
      },
      {
        area: "Evergreen",
        entries: [
          "Vorgänge führen neue Funktionen von Microsoft von der IT-Bewertung über Fachabteilungen, Betriebsrat und Geschäftsführung bis zur Umsetzung.",
          "Meldungen aus dem Nachrichtencenter von Microsoft landen im Eingang. Größere Änderungen und Meldungen mit Frist werden automatisch zu Vorgängen.",
          "Beschlüsse des Betriebsrats und der Geschäftsführung können im Auftrag erfasst werden, mit Sitzungsdatum und Inhalt.",
          "Geplante Umsetzung mit Soll-Werten: Die Werkbank prüft am Tenant, ob umgesetzt wurde, und schließt den Vorgang dann von selbst.",
        ],
      },
    ],
  },
];

// Für ältere Importe; neue Stellen nutzen releaseInfo.ts (lädt die Texte nicht mit)
export { CURRENT_VERSION, hasUnseenRelease, markReleaseSeen } from "./releaseInfo";
