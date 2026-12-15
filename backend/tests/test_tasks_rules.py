"""Regeln für alle Aufgaben (docs/design.md, Abschnitt „Aufgaben“), geprüft am Quelltext jeder
Stelle, die ``TaskItem`` anlegt: Bereich aus dem Menü, Ziel auf eine Seite der Werkbank, Titel
mit Einzahl und Mehrzahl, keine Aufgabe für Fehler eines Systems."""

import ast
import re
from pathlib import Path

from werkbank.core.tasks import AREAS, TaskItem, counted

ROOT = Path(__file__).resolve().parents[1] / "werkbank"
NAVIGATION = Path(__file__).resolve().parents[2] / "frontend" / "src" / "navigation.ts"


def _calls() -> list[tuple[Path, ast.Call, dict[str, object]]]:
    found = []
    for path in sorted(ROOT.rglob("*.py")):
        if path.name == "tasks.py" and path.parent.name == "core":
            continue
        tree = ast.parse(path.read_text(encoding="utf-8"))
        consts: dict[str, object] = {
            node.targets[0].id: node.value.value
            for node in ast.walk(tree)
            if isinstance(node, ast.Assign)
            and len(node.targets) == 1
            and isinstance(node.targets[0], ast.Name)
            and isinstance(node.value, ast.Constant)
        }
        for node in ast.walk(tree):
            if isinstance(node, ast.Call) and getattr(node.func, "id", None) == "TaskItem":
                found.append((path, node, consts))
    return found


def _strings(node: ast.expr, consts: dict[str, object]) -> list[str]:
    """Alle möglichen festen Werte eines Ausdrucks (auch „a if x else b“, f-String-Anfang)."""
    if isinstance(node, ast.Constant) and isinstance(node.value, str):
        return [node.value]
    if isinstance(node, ast.Name) and isinstance(consts.get(node.id), str):
        return [str(consts[node.id])]
    if isinstance(node, ast.IfExp):
        return _strings(node.body, consts) + _strings(node.orelse, consts)
    if isinstance(node, ast.JoinedStr):
        head = ""
        for part in node.values:
            if isinstance(part, ast.Constant):
                head += str(part.value)
            elif isinstance(part, ast.FormattedValue) and isinstance(part.value, ast.Name):
                value = consts.get(part.value.id)
                if not isinstance(value, str):
                    break
                head += value
            else:
                break
        return [head]
    return []


def _keyword(call: ast.Call, name: str) -> ast.expr | None:
    return next((k.value for k in call.keywords if k.arg == name), None)


def test_counted_picks_singular_or_plural() -> None:
    assert counted(1, "Rechnung prüfen", "Rechnungen prüfen") == "Rechnung prüfen"
    assert counted(2, "Rechnung prüfen", "Rechnungen prüfen") == "Rechnungen prüfen"
    assert TaskItem(module="Tickets", title="x", link="/tickets").area is None


def test_every_task_has_a_menu_area_and_a_page() -> None:
    routes = set(re.findall(r'"(/[a-z0-9/-]*)"', NAVIGATION.read_text(encoding="utf-8")))
    calls = _calls()
    assert len(calls) >= 20
    for path, call, consts in calls:
        where = f"{path.relative_to(ROOT)}:{call.lineno}"
        module = _keyword(call, "module")
        assert module is not None, where
        modules = _strings(module, consts)
        assert modules and all(value in AREAS for value in modules), (where, modules)
        link = _keyword(call, "link")
        assert link is not None, where
        for value in _strings(link, consts):
            base = re.split(r"[?#]", value)[0].rstrip("/")
            assert base.startswith("/"), (where, value)
            assert any(
                base == route or base.startswith(route.rstrip("/") + "/")
                for route in routes
                if route != "/"
            ), (where, value)


# Titel, die für jede Zahl passen (die Zahl steht daneben)
SAME_FOR_ANY_COUNT = ("Zusammenführung prüfen", "Zugangsdaten erneuern", "Vorschläge aus „")


def test_titles_follow_the_count_and_no_task_for_system_errors() -> None:
    for path, call, consts in _calls():
        where = f"{path.relative_to(ROOT)}:{call.lineno}"
        title = _keyword(call, "title")
        assert title is not None, where
        count = _keyword(call, "count")
        texts = _strings(title, consts)
        if count is not None and not (isinstance(count, ast.Constant) and count.value == 1):
            by_count = isinstance(title, ast.Call) and getattr(title.func, "id", "") == "counted"
            same = bool(texts) and all(text.startswith(SAME_FOR_ANY_COUNT) for text in texts)
            assert by_count or same, (where, "Titel über counted(…) in Einzahl und Mehrzahl")
        for text in texts:
            assert "fehlgeschlagen" not in text, (where, text)
