"""Umwandlung zwischen dem gemeinsamen Dokument (Yjs) und dem JSON des Editors (ProseMirror).

Aufbau wie im Browser (`@tiptap/y-tiptap`): Das Dokument hat ein XmlFragment `default`. Jeder
Baustein ist ein XmlElement mit dem Namen des Bausteins und seinen Eigenschaften als Attribute.
Text steht in XmlText; Auszeichnungen sind Formatierungen `{name: eigenschaften}` (bei
überlappenden Auszeichnungen mit Anhängsel `name--hash`).
"""

import re
import threading
from typing import Any

from pycrdt import Doc, XmlElement, XmlFragment, XmlText

from werkbank.modules.doku.content import DEPTH_MAX, ContentError

FIELD = "default"

# So viele Bausteine (samt Texten) enthält eine Änderung höchstens. Kommen seit dem Laden mehr
# zusammen, lädt die Seite neu; ein Dokument hat also nie mehr als das Doppelte.
TYPES_MAX = 100_000
# Beim Löschen steigt die Bibliothek rekursiv in die Tiefe ab, rund 250 Byte je Ebene. Bis zu
# dieser Zahl reicht der normale Stapelspeicher sicher, darüber gibt es einen eigenen großen.
_TYPES_NORMAL_STACK = 5_000
_STACK_BYTES = 128 * 1024 * 1024
_stack_lock = threading.Lock()
_HASHED = re.compile(r"^(.*)(--[a-zA-Z0-9+/=]{8})$")


def _mark_name(attr: str) -> str:
    match = _HASHED.match(attr)
    return match.group(1) if match else attr


def _text_nodes(text: XmlText) -> list[dict[str, Any]]:
    nodes: list[dict[str, Any]] = []
    for value, attrs in text.diff():
        if not isinstance(value, str) or not value:
            continue
        node: dict[str, Any] = {"type": "text", "text": value}
        if attrs:
            marks = []
            for name, mark_attrs in attrs.items():
                mark: dict[str, Any] = {"type": _mark_name(name)}
                if isinstance(mark_attrs, dict) and mark_attrs:
                    mark["attrs"] = _plain(dict(mark_attrs))
                marks.append(mark)
            node["marks"] = marks
        nodes.append(node)
    return nodes


def _check_depth(depth: int) -> None:
    if depth > DEPTH_MAX:
        raise ContentError("Der Inhalt ist zu tief verschachtelt.")


def _plain(value: Any, depth: int = 0) -> Any:
    """Zahlen kommen aus Yjs als Gleitkommazahl zurück; ganze Zahlen wieder als int."""
    _check_depth(depth)
    if isinstance(value, float) and value.is_integer():
        return int(value)
    if isinstance(value, list):
        return [_plain(item, depth + 1) for item in value]
    if isinstance(value, dict):
        return {key: _plain(item, depth + 1) for key, item in value.items()}
    return value


def _element(element: XmlElement, depth: int) -> dict[str, Any]:
    _check_depth(depth)
    node: dict[str, Any] = {"type": element.tag or ""}
    attrs = {
        key: _plain(value) for key, value in element.attributes.__iter__() if value is not None
    }
    if attrs:
        node["attrs"] = attrs
    children = _children(element, depth + 1)
    if children:
        node["content"] = children
    return node


def _children(parent: XmlFragment | XmlElement, depth: int) -> list[dict[str, Any]]:
    result: list[dict[str, Any]] = []
    for child in parent.children:
        if isinstance(child, XmlText):
            result.extend(_text_nodes(child))
        elif isinstance(child, XmlElement):
            result.append(_element(child, depth))
    return result


def doc_to_json(doc: Doc[Any]) -> dict[str, Any]:
    """Gemeinsames Dokument → JSON des Editors (ungeprüft; danach `clean_content`).

    Wirft ContentError, wenn es tiefer verschachtelt ist als erlaubt."""
    fragment = doc.get(FIELD, type=XmlFragment)
    return {"type": "doc", "content": _children(fragment, 1)}


def _fill(parent: XmlFragment | XmlElement, content: list[dict[str, Any]]) -> None:
    run: list[dict[str, Any]] = []

    def flush() -> None:
        if not run:
            return
        text = parent.children.append(XmlText())
        position = 0
        for node in run:
            value = str(node.get("text", ""))
            marks = {
                str(mark["type"]): dict(mark.get("attrs") or {})
                for mark in node.get("marks") or []
                if isinstance(mark, dict) and mark.get("type")
            }
            text.insert(position, value, marks or None)
            position += len(value)
        run.clear()

    for node in content:
        if node.get("type") == "text":
            run.append(node)
            continue
        flush()
        attrs = {k: v for k, v in (node.get("attrs") or {}).items() if v is not None}
        element = parent.children.append(XmlElement(str(node["type"])))
        for key, value in attrs.items():
            element.attributes[key] = value
        _fill(element, list(node.get("content") or []))
    flush()


def json_to_doc(content: dict[str, Any]) -> Doc[Any]:
    """JSON des Editors (geprüft) → neues gemeinsames Dokument."""
    doc: Doc[Any] = Doc()
    fragment = doc.get(FIELD, type=XmlFragment)
    with doc.transaction():
        _fill(fragment, list(content.get("content") or []))
    return doc


def doc_state(doc: Doc[Any]) -> bytes:
    """Vollständiger Stand zum Speichern."""
    return doc.get_update()


def apply_update(doc: Doc[Any], update: bytes, types: int) -> None:
    """Geprüfte Änderung übernehmen. `types`: Bausteine im Dokument und in der Änderung."""
    if types <= _TYPES_NORMAL_STACK:
        doc.apply_update(update)
        return
    errors: list[Exception] = []

    def run() -> None:
        try:
            doc.apply_update(update)
        except Exception as exc:
            errors.append(exc)

    thread = threading.Thread(target=run, name="doku-aenderung")
    with _stack_lock:
        before = threading.stack_size(_STACK_BYTES)
        try:
            thread.start()
        finally:
            threading.stack_size(before)
    thread.join()
    if errors:
        raise errors[0]


def doc_from_state(state: bytes, types: int) -> Doc[Any]:
    doc: Doc[Any] = Doc()
    apply_update(doc, state, types)
    return doc
