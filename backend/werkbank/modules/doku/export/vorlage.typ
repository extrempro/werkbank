// Vorlage für PDF-Dateien der Dokumentation. Inhalt nur als Daten (daten.json): Texte werden nie
// als Typst-Code gelesen, deshalb kann der Inhalt einer Seite hier nichts ausführen oder öffnen.
#let data = json("daten.json")
#let accent = rgb(data.accent)
#let ink = rgb("#171a1f")
#let muted = rgb("#4f5765")
#let line-color = rgb("#cfd4dc")
#let soft = rgb("#eef1f6")
#let notes = (info: rgb("#1f57c3"), warnung: rgb("#b54708"), erfolg: rgb("#1d7a3a"))
#let mono = ("JetBrains Mono", "Noto Emoji")

#set document(title: data.title, author: data.brand)
#set text(font: ("Inter", "Noto Emoji"), size: 10.5pt, lang: "de", fill: ink)
#set par(leading: 0.68em, spacing: 0.95em)
#set page(
  paper: "a4",
  margin: (x: 2cm, top: 2.9cm, bottom: 2.2cm),
  header: {
    set text(size: 10pt, weight: "bold")
    grid(
      columns: (auto, 1fr),
      column-gutter: 8pt,
      align: horizon,
      ..if data.logo != none { (image(data.logo, height: 0.8cm, alt: data.brand),) } else { () },
      data.brand,
    )
  },
  footer: context {
    set text(size: 8.5pt, fill: muted)
    grid(
      columns: (1fr, auto),
      column-gutter: 1cm,
      data.title,
      [Seite #counter(page).display() von #counter(page).final().first()],
    )
  },
)
#show link: set text(fill: rgb("#1f57c3"))
#show link: underline
#show heading: set text(fill: ink)
#show heading: set block(above: 1.5em, below: 0.75em, sticky: true)
#show heading.where(level: 1): set text(size: 19pt)
#show heading.where(level: 2): set text(size: 14pt)
#show heading.where(level: 3): set text(size: 12pt)
#show heading.where(level: 4): set text(size: 10.5pt)
#show raw: set text(font: mono, size: 9pt)
// Lange Wörter ohne Lücke (Adressen, Prüfsummen) dürfen umbrechen. Leere Kästchen statt
// unsichtbarer Zeichen: So bleibt ein aus dem PDF kopierter Befehl unverändert.
#let breakable(word) = word.text.clusters().chunks(4).map(part => part.join()).join(box())
#show regex("\S{28,}"): breakable

#let run(r) = {
  if "br" in r { return linebreak() }
  if "line" in r { return box(width: 3.5cm, height: 0.8em, stroke: (bottom: 0.6pt + ink)) }
  let body = if r.at("code", default: false) { raw(r.x) } else { [#r.x] }
  if r.at("bold", default: false) { body = strong(body) }
  if r.at("italic", default: false) { body = emph(body) }
  if r.at("underline", default: false) { body = underline(body) }
  if r.at("strike", default: false) { body = strike(body) }
  if "href" in r { body = link(r.href, body) }
  body
}
#let runs(parts) = parts.map(run).join()

#let block-of(b) = {
  let blocks(parts) = parts.map(block-of).join()
  if b.t == "p" {
    if b.runs.len() == 0 { v(0.5em) } else { par(runs(b.runs)) }
  } else if b.t == "h" {
    if b.id == "" { heading(level: b.level + 1, outlined: false, runs(b.runs)) } else [
      #heading(level: b.level + 1, runs(b.runs)) #label(b.id)
    ]
  } else if b.t == "list" {
    let bodies = b.items.map(i => blocks(i.blocks))
    if b.kind == "ol" { enum(start: b.start, ..bodies) } else if b.kind == "ul" {
      list(..bodies)
    } else {
      // Aufgabenliste: Kästchen als Zeichnung, für Screenreader mit Text
      for (item, body) in b.items.zip(bodies) {
        grid(
          columns: (0.55cm, 1fr),
          figure(
            alt: if item.done { "erledigt" } else { "offen" },
            box(
              width: 9pt, height: 9pt, stroke: 0.8pt + ink, radius: 1.5pt,
              if item.done { place(center + horizon, line(start: (0pt, 5pt), end: (7pt, 0pt), stroke: 1.2pt + ink)) },
            ),
          ),
          body,
        )
      }
    }
  } else if b.t == "quote" {
    block(inset: (left: 12pt, y: 2pt), stroke: (left: 2pt + line-color), blocks(b.blocks))
  } else if b.t == "note" {
    block(
      width: 100%, fill: soft, inset: (x: 12pt, y: 9pt), stroke: (left: 3pt + notes.at(b.kind)),
      blocks(b.blocks),
    )
  } else if b.t == "code" {
    block(width: 100%, fill: soft, inset: 9pt, radius: 3pt, raw(b.x, block: true))
  } else if b.t == "hr" {
    line(length: 100%, stroke: 0.6pt + line-color)
  } else if b.t == "toc" {
    for item in b.items.filter(i => i.level <= b.levels) {
      block(inset: (left: (item.level - 1) * 14pt), spacing: 0.6em, link(label(item.id), item.x))
    }
  } else if b.t == "image" {
    layout(size => {
      let width = calc.min(b.width * 1cm, size.width)
      let picture = if b.file == none {
        box(inset: 8pt, stroke: 0.6pt + line-color)[Das Bild lässt sich nicht anzeigen: #b.alt]
      } else { image(b.file, width: width, alt: b.alt) }
      block(breakable: false, {
        picture
        if b.caption != "" { block(above: 5pt, text(size: 9pt, fill: muted, b.caption)) }
      })
    })
  } else if b.t == "table" and b.columns > 0 {
    let cells(parts) = parts.map(c => table.cell(
      x: c.x, y: c.y, colspan: c.colspan, rowspan: c.rowspan,
      fill: if c.head { soft },
      if c.head { strong(blocks(c.blocks)) } else { blocks(c.blocks) },
    ))
    set text(size: 9.5pt)
    set par(leading: 0.55em, spacing: 0.7em)
    set text(hyphenate: true)
    show regex("\S{18,27}"): breakable
    table(
      columns: b.widths.map(w => w * 1fr),
      stroke: 0.6pt + line-color,
      inset: (x: 6pt, y: 5pt),
      ..if b.head > 0 { (table.header(..cells(b.cells.filter(c => c.y < b.head))),) },
      ..cells(b.cells.filter(c => c.y >= b.head)),
    )
  } else if b.t == "live" {
    block(above: 1.2em, below: 0.6em, sticky: b.table != none)[
      #strong(b.title) #text(size: 9pt, fill: muted)[Stand #b.stand]
    ]
    if b.table != none { block-of(b.table) }
    if b.note != "" { text(size: 9pt, fill: muted, b.note) }
  }
}

#if data.pages.len() > 1 {
  heading(level: 1, outlined: false, data.title)
  for page-entry in data.pages {
    block(spacing: 0.7em, link(label(page-entry.id))[#page-entry.title #box(width: 1fr) #context counter(page).at(label(page-entry.id)).first()])
  }
  // In der Vorschau: Seiten, die sie nicht mehr zeigt
  for title in data.more { block(spacing: 0.7em, title) }
  pagebreak()
}
#for (index, entry) in data.pages.enumerate() {
  if index > 0 { pagebreak() }
  [#heading(level: 1, entry.title) #label(entry.id)]
  block(below: 1.4em, text(size: 9pt, fill: muted)[Stand #entry.changed])
  entry.blocks.map(block-of).join()
}
