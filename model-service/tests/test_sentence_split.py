import pytest

from sentence_split import split_sentences


def texts(raw: str) -> list[str]:
    return [span.text for span in split_sentences(raw)]


@pytest.mark.parametrize(
    ("raw", "expected"),
    [
        ("", []),
        (" \n ", []),
        ("First one. Second one!", ["First one.", "Second one!"]),
        ("It costs 3.5 dollars today. Fine.", ["It costs 3.5 dollars today.", "Fine."]),
        ("See https://a.com/x.html for more. Ok.", ["See https://a.com/x.html for more.", "Ok."]),
        ("Dr. Smith uses tools, e.g. Python. Good.", ["Dr. Smith uses tools, e.g. Python.", "Good."]),
        ("We met J. K. Rowling. Nice.", ["We met J. K. Rowling.", "Nice."]),
        ("Pens, paper, etc. are here. Done.", ["Pens, paper, etc. are here.", "Done."]),
        ("He said “stop.” Then he left.", ["He said “stop.”", "Then he left."]),
        ("Wait... What? Yes", ["Wait...", "What?", "Yes"]),
        ("Intro heading\n\nFirst para. Second.", ["Intro heading", "First para.", "Second."]),
        ("Short title\nThe paragraph starts here.", ["Short title", "The paragraph starts here."]),
        ("- one item\n- two item\n\nEnd.", ["one item", "two item", "End."]),
        ("1. Install it\n2. Run it", ["Install it", "Run it"]),
        (
            "This line is wrapped by an editor at a fixed width of about\nseventy characters. Next.",
            [
                "This line is wrapped by an editor at a fixed width of about\nseventy characters.",
                "Next.",
            ],
        ),
    ],
)
def test_split(raw, expected):
    assert texts(raw) == expected


def test_spans_point_back_to_the_original_and_skip_only_bullets():
    raw = "  Title\n\nCosts $3.50, e.g. today.  Dr. No said “hi.” \r\n\r\n• a\n• b?  trailing words "
    spans = split_sentences(raw)
    leftover, position = "", 0
    for span in spans:
        assert raw[span.start : span.end] == span.text
        assert span.start >= position
        leftover += raw[position : span.start]
        position = span.end
    assert (leftover + raw[position:]).split() == ["•", "•"]
