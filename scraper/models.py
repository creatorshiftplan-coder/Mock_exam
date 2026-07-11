"""Normalized question schema and the Firestore-document -> Question mapping."""

from __future__ import annotations

from dataclasses import dataclass, asdict, field
from datetime import datetime, timezone
from typing import Any

from .html_utils import html_to_text


@dataclass(frozen=True)
class Question:
    """One previous-year question, flattened from a Firestore document.

    The fields the task specifically asked for — `year`, `subject`,
    `difficulty`, `explanation_text` — are first-class here, alongside the full
    context (options, correct answer, tier/shift/paper provenance) so the data
    is genuinely useful for building tests.
    """

    id: str                 # Firestore document id (stable primary key)

    # Provenance / selection
    exam: str
    tier: str
    year: int
    shift: str
    language: str
    held_on: str            # e.g. "2023-07-27"
    paper_id: str
    q_num: int | None

    # Classification (the requested axes)
    subject: str
    chapter: str
    difficulty: str

    # Question content
    question_text: str
    option_a: str
    option_b: str
    option_c: str
    option_d: str
    correct_option: str
    image_url: str

    # Learning content
    concept_text: str
    trick_text: str
    explanation_text: str   # HTML stripped to plain text (the requested field)
    explanation_html: str   # original HTML, preserved for faithful rendering

    scraped_at: str = field(
        default_factory=lambda: datetime.now(timezone.utc).isoformat()
    )

    # -- Firestore decoding --------------------------------------------------
    @staticmethod
    def _scalar(field_obj: dict[str, Any]) -> Any:
        """Unwrap a Firestore typed value ({'stringValue': 'x'} -> 'x')."""
        if not field_obj:
            return None
        (kind, value), = field_obj.items()
        if kind == "integerValue":
            try:
                return int(value)
            except (TypeError, ValueError):
                return None
        if kind == "doubleValue":
            return float(value)
        if kind == "booleanValue":
            return bool(value)
        if kind == "nullValue":
            return None
        if kind == "mapValue":
            return {
                k: Question._scalar(v)
                for k, v in value.get("fields", {}).items()
            }
        if kind == "arrayValue":
            return [Question._scalar(v) for v in value.get("values", [])]
        return value  # stringValue, timestampValue, referenceValue

    @classmethod
    def from_firestore(cls, document: dict[str, Any], strip_html: bool = True) -> "Question":
        name = document.get("name", "")
        doc_id = name.rsplit("/", 1)[-1] if name else ""
        fields = document.get("fields", {})

        def s(key: str) -> str:
            v = cls._scalar(fields.get(key, {}))
            return "" if v is None else str(v).strip()

        def i(key: str) -> int | None:
            v = cls._scalar(fields.get(key, {}))
            if v is None or v == "":
                return None
            try:
                return int(v)
            except (TypeError, ValueError):
                return None

        options = cls._scalar(fields.get("options", {})) or {}
        if not isinstance(options, dict):
            options = {}

        explanation_html = s("explanation")
        concept_html = s("concept")
        trick_html = s("trick")

        return cls(
            id=doc_id,
            exam=s("exam"),
            tier=s("tier"),
            year=i("year") or 0,
            shift=s("shift"),
            language=s("language"),
            held_on=s("heldOn"),
            paper_id=s("paperId"),
            q_num=i("qNum"),
            subject=s("subject"),
            chapter=s("chapter"),
            difficulty=s("difficulty").lower(),
            question_text=s("text"),
            option_a=str(options.get("A", "") or "").strip(),
            option_b=str(options.get("B", "") or "").strip(),
            option_c=str(options.get("C", "") or "").strip(),
            option_d=str(options.get("D", "") or "").strip(),
            correct_option=s("correct").upper(),
            image_url=s("imageUrl"),
            concept_text=html_to_text(concept_html) if strip_html else concept_html,
            trick_text=html_to_text(trick_html) if strip_html else trick_html,
            explanation_text=html_to_text(explanation_html) if strip_html else explanation_html,
            explanation_html=explanation_html,
        )

    def is_valid(self) -> bool:
        """Reject obviously incomplete rows (missing id/text/answer)."""
        return bool(self.id and self.question_text and self.correct_option)

    def to_dict(self) -> dict[str, Any]:
        return asdict(self)
