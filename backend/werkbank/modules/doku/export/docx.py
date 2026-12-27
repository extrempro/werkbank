"""Word-Datei (docx) ohne Zusatzpaket, wie core/xlsx.py: ein ZIP mit festen XML-Teilen.

Überschriften, Listen und Tabellen sind echte Word-Bausteine und bleiben bearbeitbar. Texte
werden immer kodiert; Felder gibt es nur in der Fußzeile (Seitenzahl), nie aus dem Inhalt.
"""

import io
import re
import struct
import zipfile
from typing import Any
from xml.sax.saxutils import escape, quoteattr

from werkbank.core.mail_layout import MailBrand
from werkbank.modules.doku.export.document import TEXT_WIDTH, Block, ExportDocument, Run

DOCX_TYPE = "application/vnd.openxmlformats-officedocument.wordprocessingml.document"

_INVALID = re.compile(r"[\x00-\x08\x0b\x0c\x0e-\x1f\ufffe\uffff]")
_REL = "http://schemas.openxmlformats.org/officeDocument/2006/relationships"
_NS = (
    'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" '
    f'xmlns:r="{_REL}" '
    'xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" '
    'xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" '
    'xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"'
)
_XML = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
EXTENSIONS = {"image/png": "png", "image/jpeg": "jpg"}
# Maße: Twips (1/20 Punkt) für Text, EMU für Bilder
TWIPS_PER_CM = 567
EMU_PER_CM = 360_000
TEXT_TWIPS = round(TEXT_WIDTH * TWIPS_PER_CM)
NOTE_COLORS = {"info": "1F57C3", "warnung": "B54708", "erfolg": "1D7A3A"}
MARKS = {"bold": "<w:b/>", "italic": "<w:i/>", "strike": "<w:strike/>"}
# Word kennt höchstens neun Ebenen je Liste
LEVEL_MAX = 8


def _text(value: str) -> str:
    return escape(_INVALID.sub("", value))


def _attr(value: str) -> str:
    return quoteattr(_INVALID.sub("", value))


class _Writer:
    def __init__(self, document: ExportDocument) -> None:
        self.document = document
        self.links: dict[str, str] = {}
        self.media: dict[str, tuple[str, bytes]] = {}
        self.lists: list[tuple[str, int]] = []
        self.drawings = 0
        self.bookmarks = 0

    # --- Text ---

    def _properties(self, run: Run) -> str:
        parts = [xml for mark, xml in MARKS.items() if run.get(mark)]
        if run.get("code"):
            parts.insert(0, '<w:rStyle w:val="Code"/>')
        elif run.get("href"):
            parts.insert(0, '<w:rStyle w:val="Hyperlink"/>')
        if run.get("underline"):
            parts.append('<w:u w:val="single"/>')
        return f"<w:rPr>{''.join(parts)}</w:rPr>" if parts else ""

    def run(self, run: Run) -> str:
        if run.get("br"):
            return "<w:r><w:br/></w:r>"
        if "line" in run:
            return f"<w:r><w:t>{'_' * 22}</w:t></w:r>"
        body = "<w:tab/>".join(
            f'<w:t xml:space="preserve">{_text(part)}</w:t>' if part else ""
            for part in run["x"].split("\t")
        )
        xml = f"<w:r>{self._properties(run)}{body}</w:r>"
        if run.get("href"):
            key = self.links.setdefault(run["href"], f"link{len(self.links) + 1}")
            return f'<w:hyperlink r:id="{key}">{xml}</w:hyperlink>'
        return xml

    def paragraph(self, runs: list[Run], style: str = "", extra: str = "") -> str:
        name = f'<w:pStyle w:val="{style}"/>' if style else ""
        properties = f"<w:pPr>{name}{extra}</w:pPr>" if name or extra else ""
        return f"<w:p>{properties}{''.join(self.run(run) for run in runs)}</w:p>"

    def heading(self, runs: list[Run], level: int, anchor: str, extra: str = "") -> str:
        if not anchor:
            style = f'<w:pStyle w:val="Heading{level}"/>'
            return f"<w:p><w:pPr>{style}</w:pPr>{''.join(self.run(run) for run in runs)}</w:p>"
        self.bookmarks += 1
        return (
            f'<w:p><w:pPr><w:pStyle w:val="Heading{level}"/>{extra}</w:pPr>'
            f'<w:bookmarkStart w:id="{self.bookmarks}" w:name="{anchor}"/>'
            f"{''.join(self.run(run) for run in runs)}"
            f'<w:bookmarkEnd w:id="{self.bookmarks}"/></w:p>'
        )

    def jump(self, text: str, anchor: str, level: int = 1) -> str:
        """Zeile eines Inhaltsverzeichnisses mit Sprung zur Überschrift."""
        return (
            f'<w:p><w:pPr><w:pStyle w:val="ListParagraph"/><w:ind w:left="{(level - 1) * 280}"/>'
            f'</w:pPr><w:hyperlink w:anchor="{anchor}"><w:r><w:rPr><w:rStyle w:val="Hyperlink"/>'
            f'</w:rPr><w:t xml:space="preserve">{_text(text)}</w:t></w:r></w:hyperlink></w:p>'
        )

    # --- Blöcke ---

    def blocks(self, blocks: list[Block], width: int, style: str = "", depth: int = 0) -> str:
        return "".join(self.block(block, width, style, depth) for block in blocks)

    def block(self, block: Block, width: int, style: str, depth: int) -> str:
        """Ein Baustein. `width`: Platz in Twips, `style`: Absatzformat aus dem umgebenden Kasten,
        `depth`: Ebene der Liste."""
        kind = block["t"]
        if kind == "p":
            return self.paragraph(block["runs"], style)
        if kind == "h":
            return self.heading(block["runs"], block["level"] + 1, block["id"])
        if kind == "list":
            return self._list(block, width, depth)
        if kind == "quote":
            return self.blocks(block["blocks"], width, "Quote", depth)
        if kind == "note":
            name = f"Hinweis{block['kind'].capitalize()}"
            return self.blocks(block["blocks"], width, name, depth)
        if kind == "code":
            runs: list[Run] = []
            for index, line in enumerate(block["x"].split("\n")):
                runs += [{"br": True}] if index else []
                runs.append({"x": line})
            return self.paragraph(runs, "Codeblock")
        if kind == "hr":
            border = '<w:bottom w:val="single" w:sz="6" w:space="1" w:color="CFD4DC"/>'
            return self.paragraph([], "", f"<w:pBdr>{border}</w:pBdr>")
        if kind == "toc":
            return "".join(
                self.jump(item["x"], item["id"], item["level"])
                for item in block["items"]
                if item["level"] <= block["levels"]
            )
        if kind == "image":
            return self._image(block, width)
        if kind == "table":
            return self.table(block, width)
        return self._live(block, width)

    def _list(self, block: Block, width: int, depth: int) -> str:
        level = min(depth, LEVEL_MAX)
        numbering = ""
        if block["kind"] != "task":
            self.lists.append((block["kind"], block["start"]))
            numbering = (
                f'<w:numPr><w:ilvl w:val="{level}"/><w:numId w:val="{len(self.lists)}"/></w:numPr>'
            )
        indent = 360 * (level + 1)
        parts = []
        for item in block["items"]:
            children = item["blocks"]
            first: list[Run] = []
            if children and children[0]["t"] == "p":
                first, children = children[0]["runs"], children[1:]
            if block["kind"] == "task":
                box = {"x": "\u2612\t" if item["done"] else "\u2610\t"}
                hang = f'<w:ind w:left="{indent}" w:hanging="360"/>'
                parts.append(self.paragraph([box, *first], "ListParagraph", hang))
            else:
                parts.append(self.paragraph(first, "ListParagraph", numbering))
            for child in children:
                # Weitere Absätze stehen eingerückt unter ihrem Punkt
                parts.append(
                    self.paragraph(child["runs"], "ListParagraph", f'<w:ind w:left="{indent}"/>')
                    if child["t"] == "p"
                    else self.block(child, width, "", depth + 1)
                )
        return "".join(parts)

    def _image(self, block: Block, width: int) -> str:
        picture = self.document.pictures[block["key"]]
        known = self.media.get(block["key"])
        if known is None:
            name = f"bild{len(self.media) + 1}.{EXTENSIONS[picture.content_type]}"
            known = self.media[block["key"]] = (name, picture.data)
        self.drawings += 1
        room = width / TWIPS_PER_CM
        scale = min(1.0, room / block["width"])
        cx = round(block["width"] * scale * EMU_PER_CM)
        cy = round(block["height"] * scale * EMU_PER_CM)
        extra = "<w:keepNext/>" if block["caption"] else ""
        xml = (
            f"<w:p><w:pPr>{extra}</w:pPr><w:r>"
            + _drawing(self.drawings, known[0].replace(".", "-"), block["alt"], cx, cy)
            + "</w:r></w:p>"
        )
        if block["caption"]:
            xml += self.paragraph([{"x": block["caption"]}], "Caption")
        return xml

    def table(self, block: Block, width: int) -> str:
        if not block["columns"]:
            return ""
        total = sum(block["widths"])
        columns = [max(round(width * value / total), 1) for value in block["widths"]]
        # Word erwartet je Zeile jede Spalte: Fortsetzungen nach unten verbundener Zellen einfügen
        grid: dict[tuple[int, int], tuple[dict[str, Any], bool]] = {}
        for cell in block["cells"]:
            for down in range(cell["rowspan"]):
                grid[(cell["y"] + down, cell["x"])] = (cell, down == 0)
        rows = []
        for y in range(block["rows"]):
            cells, x = [], 0
            while x < block["columns"]:
                cell, first = grid.get((y, x), (None, True))
                wide = cell["colspan"] if cell else 1
                cells.append(self._cell(cell, first, sum(columns[x : x + wide])))
                x += wide
            head = "<w:tblHeader/>" if y < block["head"] else ""
            rows.append(f"<w:tr><w:trPr><w:cantSplit/>{head}</w:trPr>{''.join(cells)}</w:tr>")
        cols = "".join(f'<w:gridCol w:w="{value}"/>' for value in columns)
        return (
            '<w:tbl><w:tblPr><w:tblStyle w:val="TableGrid"/>'
            f'<w:tblW w:w="{sum(columns)}" w:type="dxa"/><w:tblLayout w:type="fixed"/></w:tblPr>'
            f"<w:tblGrid>{cols}</w:tblGrid>{''.join(rows)}</w:tbl>" + self.paragraph([])
            # Abstand; ohne Absatz dazwischen würde Word zwei Tabellen verbinden
        )

    def _cell(self, cell: dict[str, Any] | None, first: bool, width: int) -> str:
        properties = f'<w:tcW w:w="{width}" w:type="dxa"/>'
        body = ""
        if cell:
            if cell["colspan"] > 1:
                properties += f'<w:gridSpan w:val="{cell["colspan"]}"/>'
            if cell["rowspan"] > 1:
                properties += '<w:vMerge w:val="restart"/>' if first else "<w:vMerge/>"
            if cell["head"]:
                properties += '<w:shd w:val="clear" w:color="auto" w:fill="EEF1F6"/>'
            if first:
                style = "Tabellenkopf" if cell["head"] else "Tabellentext"
                body = self.blocks(cell["blocks"], max(width - 200, 200), style)
        # Eine Zelle muss mit einem Absatz enden
        if not body.endswith("</w:p>"):
            body += self.paragraph([], "Tabellentext")
        return f"<w:tc><w:tcPr>{properties}</w:tcPr>{body}</w:tc>"

    def _live(self, block: Block, width: int) -> str:
        title = [{"x": block["title"], "bold": True}, {"x": f"  Stand {block['stand']}"}]
        xml = self.paragraph(title, "", "<w:keepNext/>")
        if block["table"]:
            xml += self.table(block["table"], width)
        if block["note"]:
            xml += self.paragraph([{"x": block["note"]}], "Caption")
        return xml

    def body(self) -> str:
        pages = self.document.pages
        parts = []
        if len(pages) > 1:
            parts.append(self.paragraph([{"x": self.document.title}], "Title"))
            parts += [self.jump(page["title"], page["id"]) for page in pages]
        for index, page in enumerate(pages):
            fresh = "<w:pageBreakBefore/>" if index or len(pages) > 1 else ""
            parts.append(self.heading([{"x": page["title"]}], 1, page["id"], fresh))
            parts.append(self.paragraph([{"x": f"Stand {page['changed']}"}], "Caption"))
            parts.append(self.blocks(page["blocks"], TEXT_TWIPS))
        return "".join(parts)


def _drawing(number: int, rel: str, alt: str, cx: int, cy: int) -> str:
    return (
        '<w:drawing><wp:inline distT="0" distB="0" distL="0" distR="0">'
        f'<wp:extent cx="{cx}" cy="{cy}"/>'
        f'<wp:docPr id="{number}" name="Bild {number}" descr={_attr(alt)}/>'
        '<a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture">'
        f'<pic:pic><pic:nvPicPr><pic:cNvPr id="{number}" name="Bild {number}"/><pic:cNvPicPr/>'
        f'</pic:nvPicPr><pic:blipFill><a:blip r:embed="{rel}"/><a:stretch><a:fillRect/>'
        '</a:stretch></pic:blipFill><pic:spPr><a:xfrm><a:off x="0" y="0"/>'
        f'<a:ext cx="{cx}" cy="{cy}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom>'
        "</pic:spPr></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing>"
    )


def _style(
    key: str,
    name: str,
    paragraph: str = "",
    run: str = "",
    based: str = "Normal",
    kind: str = "paragraph",
) -> str:
    base = f'<w:basedOn w:val="{based}"/>' if based else ""
    default = ' w:default="1"' if key == "Normal" else ""
    return (
        f'<w:style w:type="{kind}"{default} w:styleId="{key}"><w:name w:val="{name}"/>{base}'
        "<w:qFormat/>"
        + (f"<w:pPr>{paragraph}</w:pPr>" if paragraph else "")
        + (f"<w:rPr>{run}</w:rPr>" if run else "")
        + "</w:style>"
    )


def _styles() -> str:
    fonts = '<w:rFonts w:ascii="Segoe UI" w:hAnsi="Segoe UI" w:cs="Segoe UI"/>'
    mono = '<w:rFonts w:ascii="Consolas" w:hAnsi="Consolas" w:cs="Consolas"/><w:sz w:val="18"/>'
    shade = '<w:shd w:val="clear" w:color="auto" w:fill="EEF1F6"/>'
    bar = '<w:pBdr><w:left w:val="single" w:sz="{size}" w:space="8" w:color="{color}"/></w:pBdr>'
    # Reihenfolge der Angaben im Absatz ist in Word fest: keepNext, pBdr, shd, spacing, ind, outline
    headings = "".join(
        _style(
            f"Heading{level}",
            f"heading {level}",
            f'<w:keepNext/><w:spacing w:before="{before}" w:after="100"/>'
            f'<w:outlineLvl w:val="{level - 1}"/>',
            f'<w:b/><w:sz w:val="{size}"/>',
        )
        for level, size, before in ((1, 38, 0), (2, 28, 280), (3, 24, 240), (4, 21, 200))
    )
    notes = "".join(
        _style(
            f"Hinweis{kind.capitalize()}",
            f"Hinweis {kind}",
            bar.format(size=24, color=color) + shade + '<w:ind w:left="200"/>',
        )
        for kind, color in NOTE_COLORS.items()
    )
    borders = "".join(
        f'<w:{side} w:val="single" w:sz="4" w:space="0" w:color="CFD4DC"/>'
        for side in ("top", "left", "bottom", "right", "insideH", "insideV")
    )
    return (
        f"{_XML}<w:styles {_NS}><w:docDefaults><w:rPrDefault><w:rPr>{fonts}"
        '<w:sz w:val="21"/><w:lang w:val="de-DE"/></w:rPr></w:rPrDefault></w:docDefaults>'
        + _style(
            "Normal", "Normal", '<w:spacing w:after="120" w:line="276" w:lineRule="auto"/>', "", ""
        )
        + _style("Title", "Title", '<w:spacing w:after="200"/>', '<w:b/><w:sz w:val="44"/>')
        + headings
        + _style("Caption", "caption", "", '<w:color w:val="4F5765"/><w:sz w:val="18"/>')
        + _style("ListParagraph", "List Paragraph", '<w:spacing w:after="60"/>')
        + _style("Quote", "Quote", bar.format(size=12, color="CFD4DC") + '<w:ind w:left="200"/>')
        + _style(
            "Codeblock", "Codeblock", shade + '<w:spacing w:line="240" w:lineRule="auto"/>', mono
        )
        + _style("Tabellentext", "Tabellentext", '<w:spacing w:after="0"/>', '<w:sz w:val="19"/>')
        + _style("Tabellenkopf", "Tabellenkopf", "", "<w:b/>", "Tabellentext")
        + notes
        + _style("Code", "Code", "", mono, "", "character")
        + _style(
            "Hyperlink",
            "Hyperlink",
            "",
            '<w:color w:val="1F57C3"/><w:u w:val="single"/>',
            "",
            "character",
        )
        + '<w:style w:type="table" w:styleId="TableGrid"><w:name w:val="Table Grid"/><w:tblPr>'
        f"<w:tblBorders>{borders}</w:tblBorders><w:tblCellMar>"
        '<w:top w:w="60" w:type="dxa"/><w:left w:w="100" w:type="dxa"/>'
        '<w:bottom w:w="60" w:type="dxa"/><w:right w:w="100" w:type="dxa"/>'
        "</w:tblCellMar></w:tblPr></w:style></w:styles>"
    )


def _numbering(lists: list[tuple[str, int]]) -> str:
    def levels(kind: str) -> str:
        form, text = ("decimal", "%{0}.") if kind == "ol" else ("bullet", "\u2022")
        return "".join(
            f'<w:lvl w:ilvl="{level}"><w:start w:val="1"/><w:numFmt w:val="{form}"/>'
            f'<w:lvlText w:val="{text.format(level + 1)}"/><w:pPr>'
            f'<w:ind w:left="{360 * (level + 1)}" w:hanging="360"/></w:pPr></w:lvl>'
            for level in range(LEVEL_MAX + 1)
        )

    # Jede Liste zählt für sich, auch wenn mehrere gleich aussehen
    starts = [
        f'<w:num w:numId="{number}"><w:abstractNumId w:val="{0 if kind == "ol" else 1}"/>'
        + "".join(
            f'<w:lvlOverride w:ilvl="{level}"><w:startOverride w:val="{start}"/></w:lvlOverride>'
            for level in (range(LEVEL_MAX + 1) if kind == "ol" else ())
        )
        + "</w:num>"
        for number, (kind, start) in enumerate(lists, start=1)
    ]
    return (
        f"{_XML}<w:numbering {_NS}>"
        f'<w:abstractNum w:abstractNumId="0">{levels("ol")}</w:abstractNum>'
        f'<w:abstractNum w:abstractNumId="1">{levels("ul")}</w:abstractNum>'
        f"{''.join(starts)}</w:numbering>"
    )


def _field(name: str) -> str:
    return (
        '<w:r><w:fldChar w:fldCharType="begin"/></w:r>'
        f'<w:r><w:instrText xml:space="preserve"> {name} </w:instrText></w:r>'
        '<w:r><w:fldChar w:fldCharType="separate"/></w:r><w:r><w:t>1</w:t></w:r>'
        '<w:r><w:fldChar w:fldCharType="end"/></w:r>'
    )


def _header(brand: MailBrand) -> str:
    logo = ""
    if brand.logo_png and brand.logo_png[:4] == b"\x89PNG" and len(brand.logo_png) > 24:
        width, height = struct.unpack(">II", brand.logo_png[16:24])
        if width and height:
            cy = round(0.8 * EMU_PER_CM)
            cx = min(round(cy * width / height), 6 * EMU_PER_CM)
            logo = (
                f"<w:r>{_drawing(9001, 'logo', brand.name, cx, cy)}</w:r>"
                '<w:r><w:t xml:space="preserve">  </w:t></w:r>'
            )
    name = f'<w:r><w:rPr><w:b/></w:rPr><w:t xml:space="preserve">{_text(brand.name)}</w:t></w:r>'
    return f"{_XML}<w:hdr {_NS}><w:p>{logo}{name}</w:p></w:hdr>"


def _footer(title: str) -> str:
    return (
        f'{_XML}<w:ftr {_NS}><w:p><w:pPr><w:pStyle w:val="Caption"/><w:tabs>'
        f'<w:tab w:val="right" w:pos="{TEXT_TWIPS}"/></w:tabs></w:pPr>'
        f'<w:r><w:t xml:space="preserve">{_text(title[:90])}</w:t></w:r><w:r><w:tab/></w:r>'
        f'<w:r><w:t xml:space="preserve">Seite </w:t></w:r>{_field("PAGE")}'
        f'<w:r><w:t xml:space="preserve"> von </w:t></w:r>{_field("NUMPAGES")}</w:p></w:ftr>'
    )


def _relations(items: list[tuple[str, str, str, bool]]) -> str:
    return (
        f'{_XML}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
        + "".join(
            f'<Relationship Id="{key}" Type="{_REL}/{kind}" Target={_attr(target)}'
            + (' TargetMode="External"' if external else "")
            + "/>"
            for key, kind, target, external in items
        )
        + "</Relationships>"
    )


def to_docx(document: ExportDocument, brand: MailBrand) -> bytes:
    """Die Word-Datei als Bytes. Braucht keine Datenbank und keine angemeldete Person."""
    writer = _Writer(document)
    margin = 1134
    section = (
        '<w:sectPr><w:headerReference w:type="default" r:id="kopf"/>'
        '<w:footerReference w:type="default" r:id="fuss"/><w:pgSz w:w="11906" w:h="16838"/>'
        f'<w:pgMar w:top="1701" w:right="{margin}" w:bottom="1247" w:left="{margin}" '
        'w:header="709" w:footer="567" w:gutter="0"/></w:sectPr>'
    )
    main = f"{_XML}<w:document {_NS}><w:body>{writer.body()}{section}</w:body></w:document>"
    parts = ("styles", "numbering", "header1", "footer1")
    kinds = {"header1": "header", "footer1": "footer"}
    word = "application/vnd.openxmlformats-officedocument.wordprocessingml."
    header = _header(brand)
    media = [
        (name.replace(".", "-"), "image", f"media/{name}", False)
        for name, _ in writer.media.values()
    ]
    logo = [("logo", "image", "media/logo.png", False)] if "r:embed" in header else []
    files: dict[str, str] = {
        "[Content_Types].xml": (
            f'{_XML}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">'
            '<Default Extension="rels" '
            'ContentType="application/vnd.openxmlformats-package.relationships+xml"/>'
            '<Default Extension="png" ContentType="image/png"/>'
            '<Default Extension="jpg" ContentType="image/jpeg"/>'
            f'<Override PartName="/word/document.xml" ContentType="{word}document.main+xml"/>'
            + "".join(
                f'<Override PartName="/word/{part}.xml" '
                f'ContentType="{word}{kinds.get(part, part)}+xml"/>'
                for part in parts
            )
            + "</Types>"
        ),
        "_rels/.rels": _relations([("rId1", "officeDocument", "word/document.xml", False)]),
        "word/document.xml": main,
        "word/_rels/document.xml.rels": _relations(
            [
                ("formate", "styles", "styles.xml", False),
                ("listen", "numbering", "numbering.xml", False),
                ("kopf", "header", "header1.xml", False),
                ("fuss", "footer", "footer1.xml", False),
                *media,
                *((key, "hyperlink", url, True) for url, key in writer.links.items()),
            ]
        ),
        "word/_rels/header1.xml.rels": _relations(logo),
        "word/styles.xml": _styles(),
        "word/numbering.xml": _numbering(writer.lists),
        "word/header1.xml": header,
        "word/footer1.xml": _footer(document.title),
    }
    buffer = io.BytesIO()
    with zipfile.ZipFile(buffer, "w", zipfile.ZIP_DEFLATED) as archive:
        for name, text in files.items():
            archive.writestr(name, text)
        for name, data in writer.media.values():
            archive.writestr(f"word/media/{name}", data, zipfile.ZIP_STORED)
        if logo and brand.logo_png:
            archive.writestr("word/media/logo.png", brand.logo_png, zipfile.ZIP_STORED)
    return buffer.getvalue()
