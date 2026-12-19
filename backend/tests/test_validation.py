"""422-Antworten nennen Art, Ort und Meldung, aber nie die abgelehnte Eingabe."""

from werkbank.core.validation import clean_errors


def test_clean_errors_drop_input_and_survive_lone_surrogates() -> None:
    errors = [
        {
            "type": "string_unicode",
            "loc": ("body", "reason"),
            "msg": "Input should be a valid string",
            "input": "geheim\ud800",
            "ctx": {"error": ValueError("x")},
        },
        {"type": "int_parsing", "loc": ("path", "item_id", 0), "msg": "kaputt\udc00"},
    ]
    cleaned = clean_errors(errors)
    assert cleaned[0] == {
        "type": "string_unicode",
        "loc": ["body", "reason"],
        "msg": "Input should be a valid string",
    }
    assert cleaned[1]["loc"] == ["path", "item_id", 0]
    # Einzelne Ersatzzeichen werden ersetzt, damit die Antwort sich schreiben lässt
    assert str(cleaned[1]["msg"]).encode("utf-8")


def test_plain_line_rejects_invisible_and_control_characters() -> None:
    import pytest

    from werkbank.core.validation import plain_line

    assert plain_line("  Planung   Neubau ") == "Planung Neubau"
    assert plain_line(r"\\nas-a\Planung") == r"\\nas-a\Planung"
    assert plain_line("") == ""
    for bad in (
        "a\nb",
        "a\tb",
        "a\u2028b",
        "a\u2029b",
        "a\u0085b",
        "a\u009bb",
        "a\u202eb",
        "a\u200bb",
    ):
        with pytest.raises(ValueError):
            plain_line(bad)
    with pytest.raises(ValueError):
        plain_line("   ", required=True)
