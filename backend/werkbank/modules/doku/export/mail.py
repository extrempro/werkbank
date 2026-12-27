"""Seiten der Dokumentation als Teil einer Mail (HTML und Textfassung).

Schlichtes HTML mit Angaben direkt am Element, wie core/mail_layout.py; Mailprogramme lesen keine
Stylesheets. Bilder kommen als eingebettete Teile dazu, nie als Adresse der Werkbank.
"""

import html
from dataclasses import dataclass, field

from werkbank.core.mail_layout import LINE, MUTED, SOFT
from werkbank.modules.doku.export.document import Block, ExportDocument, Picture, Run

# Breite des Texts in einer Mail in Pixeln (mail_layout.py: 600 weniger Ränder)
TEXT_PIXELS = 550
MARKS = {"bold": "strong", "italic": "em", "underline": "u", "strike": "s"}
NOTES = {"info": "#1f57c3", "warnung": "#b54708", "erfolg": "#1d7a3a"}
CODE = f"font-family:Consolas,monospace;font-size:13px;background:{SOFT}"
CELL = f"padding:6px 8px;border:1px solid {LINE};text-align:left;vertical-align:top"


@dataclass
class MailPart:
    html: str = ""
    text: str = ""
    # Content-ID (ohne spitze Klammern) → Bild
    pictures: dict[str, Picture] = field(default_factory=dict)


class _Writer:
    def __init__(self, document: ExportDocument, prefix: str) -> None:
        self.document = document
        self.prefix = prefix
        self.part = MailPart()

    def run(self, run: Run) -> str:
        if run.get("br"):
            return "<br>"
        if "line" in run:
            return "\u2026" * 6
        value = html.escape(run["x"])
        if run.get("code"):
            value = f'<code style="{CODE}">{value}</code>'
        for mark, tag in MARKS.items():
            if run.get(mark):
                value = f"<{tag}>{value}</{tag}>"
        if run.get("href"):
            value = f'<a href="{html.escape(run["href"], quote=True)}">{value}</a>'
        return value

    def runs(self, runs: list[Run]) -> str:
        return "".join(self.run(run) for run in runs)

    def blocks(self, blocks: list[Block]) -> str:
        return "".join(self.block(block) for block in blocks)

    def block(self, block: Block) -> str:
        kind = block["t"]
        if kind == "p":
            return f'<p style="margin:0 0 12px">{self.runs(block["runs"]) or "&nbsp;"}</p>'
        if kind == "h":
            size = {1: 16, 2: 15}.get(block["level"], 14)
            style = f"margin:16px 0 6px;font-size:{size}px;font-weight:700"
            return f'<p style="{style}">{self.runs(block["runs"])}</p>'
        if kind == "list":
            return self._list(block)
        if kind in ("quote", "note"):
            color = LINE if kind == "quote" else NOTES[block["kind"]]
            back = "" if kind == "quote" else f"background:{SOFT};"
            return (
                f'<div style="margin:0 0 12px;padding:9px 13px 1px;{back}'
                f'border-left:4px solid {color}">{self.blocks(block["blocks"])}</div>'
            )
        if kind == "code":
            return (
                f'<pre style="margin:0 0 12px;padding:9px 13px;white-space:pre-wrap;'
                f'word-break:break-word;{CODE}">{html.escape(block["x"])}</pre>'
            )
        if kind == "hr":
            return f'<hr style="margin:16px 0;border:0;border-top:1px solid {LINE}">'
        if kind == "image":
            return self._image(block)
        if kind == "table":
            return self._table(block)
        if kind == "live":
            head = f"{html.escape(block['title'])} (Stand {block['stand']})"
            table = self._table(block["table"]) if block["table"] else ""
            return f'<p style="margin:14px 0 6px;font-weight:700">{head}</p>{table}'
        # Inhaltsverzeichnis: in einer Mail ohne Nutzen
        return ""

    def _list(self, block: Block) -> str:
        if block["kind"] == "task":
            return "".join(
                f'<div style="margin:0 0 4px">{"&#9746;" if item["done"] else "&#9744;"} '
                f"{self.blocks(item['blocks'])}</div>"
                for item in block["items"]
            )
        start = f' start="{block["start"]}"' if block["kind"] == "ol" else ""
        items = "".join(
            f'<li style="margin:0 0 4px">{self.blocks(item["blocks"])}</li>'
            for item in block["items"]
        )
        return (
            f'<{block["kind"]}{start} style="margin:0 0 12px;padding-left:24px">{items}'
            f"</{block['kind']}>"
        ).replace(
            '<li style="margin:0 0 4px"><p style="margin:0 0 12px">',
            '<li style="margin:0 0 4px"><p style="margin:0 0 4px">',
        )

    def _image(self, block: Block) -> str:
        names = {id(picture): name for name, picture in self.part.pictures.items()}
        picture = self.document.pictures[block["key"]]
        name = names.get(id(picture)) or f"{self.prefix}{len(self.part.pictures) + 1}@doku"
        self.part.pictures[name] = picture
        width = round(TEXT_PIXELS * min(block["width"] / 17, 1))
        caption = (
            f'<p style="margin:4px 0 12px;font-size:13px;color:{MUTED}">'
            f"{html.escape(block['caption'])}</p>"
            if block["caption"]
            else ""
        )
        return (
            f'<p style="margin:0 0 {4 if caption else 12}px"><img src="cid:{name}" '
            f'width="{width}" alt="{html.escape(block["alt"], quote=True)}" '
            f'style="display:block;width:{width}px;max-width:100%;height:auto;border:0"></p>'
            f"{caption}"
        )

    def _table(self, block: Block) -> str:
        rows = []
        for y in range(block["rows"]):
            cells = ""
            for cell in (c for c in block["cells"] if c["y"] == y):
                tag = "th" if cell["head"] else "td"
                back = f";background:{SOFT}" if cell["head"] else ""
                cells += (
                    f'<{tag} colspan="{cell["colspan"]}" rowspan="{cell["rowspan"]}" '
                    f'style="{CELL}{back}">{self.blocks(cell["blocks"])}</{tag}>'
                )
            rows.append(f"<tr>{cells}</tr>")
        return (
            '<table cellpadding="0" cellspacing="0" style="margin:0 0 12px;width:100%;'
            f'border-collapse:collapse;font-size:14px">{"".join(rows)}</table>'
        ).replace('<p style="margin:0 0 12px">', '<p style="margin:0">')


def _plain(blocks: list[Block], indent: str = "") -> list[str]:
    """Textfassung, Zeile für Zeile."""
    lines: list[str] = []
    for block in blocks:
        kind = block["t"]
        if kind in ("p", "h"):
            text = "".join(
                "\n" + indent
                if run.get("br")
                else "\u2026" * 6
                if "line" in run
                else run["x"]
                + (f" ({run['href']})" if run.get("href") and run["href"] != run["x"] else "")
                for run in block["runs"]
            )
            lines.append(indent + text)
        elif kind == "list":
            for number, item in enumerate(block["items"], start=block["start"]):
                mark = {"ol": f"{number}. ", "ul": "- "}.get(
                    block["kind"], "[x] " if item["done"] else "[ ] "
                )
                inner = _plain(item["blocks"], indent + "   ")
                first = inner[0].strip() if inner else ""
                lines += [f"{indent}{mark}{first}", *inner[1:]]
        elif kind in ("quote", "note"):
            lines += _plain(block["blocks"], indent + "  ")
        elif kind == "code":
            lines += [indent + line for line in block["x"].split("\n")]
        elif kind == "image":
            lines.append(f"{indent}[Bild: {block['alt']}]")
        elif kind == "table":
            for y in range(block["rows"]):
                cells = [" ".join(_plain(c["blocks"])) for c in block["cells"] if c["y"] == y]
                lines.append(indent + " | ".join(cells))
        elif kind == "live":
            lines.append(f"{indent}{block['title']} (Stand {block['stand']})")
            lines += _plain([block["table"]], indent) if block["table"] else []
    return lines


def to_mail(document: ExportDocument, prefix: str = "bild") -> MailPart:
    """Alle Seiten nacheinander, jede mit ihrem Titel als Überschrift. `prefix` für die
    Content-IDs, falls eine Mail mehrere Teile hat."""
    writer = _Writer(document, prefix)
    texts: list[str] = []
    for page in document.pages:
        title = html.escape(page["title"])
        writer.part.html += (
            f'<p style="margin:22px 0 6px;font-size:17px;font-weight:700">{title}</p>'
            + writer.blocks(page["blocks"])
        )
        texts += [page["title"], "", *_plain(page["blocks"]), ""]
    writer.part.text = "\n".join(texts).strip()
    return writer.part
