"""Tiny standard-library HTML-to-text helper.

The site stores `concept` / `trick` / `explanation` as HTML snippets (inline
styles, <div>, <br>, <strong>, …). For analysis we want clean plain text while
keeping the original HTML around for faithful rendering.
"""

from __future__ import annotations

import re
from html.parser import HTMLParser


class _TextExtractor(HTMLParser):
    _BLOCK_TAGS = {
        "div", "p", "br", "li", "tr", "table", "ul", "ol",
        "h1", "h2", "h3", "h4", "h5", "h6",
    }

    def __init__(self) -> None:
        super().__init__(convert_charrefs=True)
        self._parts: list[str] = []

    def handle_starttag(self, tag: str, attrs) -> None:
        if tag in self._BLOCK_TAGS:
            self._parts.append("\n")

    def handle_endtag(self, tag: str) -> None:
        if tag in self._BLOCK_TAGS:
            self._parts.append("\n")

    def handle_data(self, data: str) -> None:
        self._parts.append(data)

    def text(self) -> str:
        raw = "".join(self._parts)
        # Collapse runs of whitespace within lines, trim blank lines.
        lines = [re.sub(r"[ \t ]+", " ", ln).strip() for ln in raw.splitlines()]
        cleaned = [ln for ln in lines if ln]
        return "\n".join(cleaned).strip()


def html_to_text(value: str | None) -> str:
    """Return readable plain text from an HTML snippet (empty string on None)."""
    if not value:
        return ""
    if "<" not in value and "&" not in value:
        return value.strip()
    parser = _TextExtractor()
    try:
        parser.feed(value)
        parser.close()
    except Exception:
        # Never let a malformed snippet break a scrape; fall back to a naive strip.
        return re.sub(r"<[^>]+>", " ", value).strip()
    return parser.text()
