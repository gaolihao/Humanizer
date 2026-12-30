"""Sentence splitting with character spans for stitch-back rewrites."""

from __future__ import annotations

import re
from dataclasses import dataclass


@dataclass
class SentenceSpan:
    text: str
    start: int
    end: int


# End punctuation plus closing quotes/brackets, then whitespace or the end of the
# text. "3.5" and "example.com" never match because no whitespace follows the dot.
_END_RE = re.compile(r"""[.!?]+["'\u201d\u2019)\]]*(?=\s|$)""")
_BREAK_RE = re.compile(r"[ \t]*\r?\n\s*")
_LIST_MARKER_RE = re.compile(r"\s*(?:[-*•–]|\d{1,3}[.)])\s+")
_LAST_WORD_RE = re.compile(r"[\w.]+$")

_TITLES = frozenset(
    "dr mr mrs ms prof rev st sr jr gen col sgt fig figs eq no vol pp vs e.g i.e cf approx".split()
)
# Lines at least this long were probably wrapped mid-sentence.
_WRAPPED_LINE_CHARS = 60


def split_sentences(text: str) -> list[SentenceSpan]:
    raw = text or ""
    spans: list[SentenceSpan] = []
    for start, end in _blocks(raw):
        spans.extend(_split_block(raw, start, end))
    return spans


def _blocks(raw: str) -> list[tuple[int, int]]:
    """Split at blank lines, list items and headings, so a rewrite can't merge them."""
    blocks: list[tuple[int, int]] = []
    start = 0
    for match in _BREAK_RE.finditer(raw):
        line_start = max(start, raw.rfind("\n", 0, match.start()) + 1)
        line = raw[line_start : match.start()].strip()
        following = raw[match.end() : match.end() + 8]
        blank_line = match.group().count("\n") > 1
        heading = len(line) < _WRAPPED_LINE_CHARS and following[:1].isupper()
        if blank_line or heading or _LIST_MARKER_RE.match(following):
            blocks.append((start, match.start()))
            start = match.end()
    blocks.append((start, len(raw)))
    return blocks


def _split_block(raw: str, start: int, end: int) -> list[SentenceSpan]:
    # Leave the marker out of the span, so a rewrite can't drop the bullet or number.
    marker = _LIST_MARKER_RE.match(raw, start, end)
    if marker:
        start = marker.end()
    spans: list[SentenceSpan] = []
    sentence_start = start
    for match in _END_RE.finditer(raw, start, end):
        if _ends_sentence(raw, sentence_start, match, end):
            _append(spans, raw, sentence_start, match.end())
            sentence_start = match.end()
    _append(spans, raw, sentence_start, end)
    return spans


def _ends_sentence(raw: str, sentence_start: int, match: re.Match[str], end: int) -> bool:
    if not match.group().startswith(".") or match.group().startswith(".."):
        return True
    rest = raw[match.end() : end].lstrip()
    if rest[:1].islower():
        return False  # "etc. and", "e.g. using"
    before = raw[sentence_start : match.start()].lstrip()
    word = _LAST_WORD_RE.search(before)
    if not word or not rest:
        return True
    last = word.group()
    initial = len(last) == 1 and last.isupper() and last != "I"
    return not (initial or last.lower() in _TITLES)


def _append(spans: list[SentenceSpan], raw: str, start: int, end: int) -> None:
    chunk = raw[start:end]
    text = chunk.strip()
    if text:
        first = start + len(chunk) - len(chunk.lstrip())
        spans.append(SentenceSpan(text=text, start=first, end=first + len(text)))
