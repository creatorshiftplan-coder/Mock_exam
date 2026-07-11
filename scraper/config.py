"""Configuration objects and known-value catalogs for the scraper.

The Firestore project id and web API key below are the *public* client
credentials that trickyssc.com ships in its front-end JavaScript (an
`EXPO_PUBLIC_`-style anon key). They only grant the same read access any
visitor's browser already has; nothing here bypasses authentication or access
controls. Override them via the environment if the site rotates them.
"""

from __future__ import annotations

import os
from dataclasses import dataclass, field
from typing import Sequence

# --- Public Firestore backend (as used by the site's own front-end) ----------
PROJECT_ID = os.environ.get("TRICKYSSC_PROJECT_ID", "trickyssc-17bb3")
API_KEY = os.environ.get("TRICKYSSC_API_KEY", "AIzaSyC4kjEYEZ6Zit9su9V5xpUhMd7vLhE90zA")
COLLECTION = "questions"

# --- Known filter values (for validation, --list, and helpful errors) --------
# The server query is always exam+year (the only fields the collection is
# indexed on); tier / subject / difficulty / language / shift are applied
# client-side, so these lists are for guidance and validation, not hard limits.
EXAMS: Sequence[str] = (
    "ssc-cgl",
    "ssc-chsl",
    "ssc-mts",
    "ssc-gd",
    "ssc-cpo",
    "ssc-jht",
    "ssc-je",
)

SUBJECTS: Sequence[str] = (
    "Quantitative Aptitude",
    "General Intelligence & Reasoning",
    "English",
    "General Awareness",
)

TIERS: Sequence[str] = ("tier1", "tier2")
DIFFICULTIES: Sequence[str] = ("easy", "medium", "hard")
LANGUAGES: Sequence[str] = ("en", "hi")


@dataclass
class ScrapeConfig:
    """Everything a scrape run needs. Filters left as None mean 'no filter'."""

    # Selection --------------------------------------------------------------
    exam: str = "ssc-cgl"
    years: Sequence[int] = field(default_factory=lambda: [2023])
    tier: str | None = None
    subjects: Sequence[str] | None = None
    difficulty: str | None = None
    language: str | None = None
    shift: str | None = None

    # Networking / politeness ------------------------------------------------
    page_size: int = 300            # docs per Firestore runQuery page
    request_timeout: float = 30.0   # seconds per HTTP request
    max_retries: int = 5            # attempts per request on transient errors
    backoff_base: float = 1.0       # exponential backoff base (seconds)
    backoff_cap: float = 30.0       # max single backoff sleep
    rate_limit_delay: float = 0.4   # min seconds between successful requests

    # Storage / output -------------------------------------------------------
    db_path: str = "data/trickyssc.db"
    export_jsonl: str | None = None
    export_csv: str | None = None
    strip_html: bool = True         # store plain-text explanation alongside raw

    # Behavior ---------------------------------------------------------------
    resume: bool = True             # use saved cursors to continue interrupted runs
    log_level: str = "INFO"
    log_file: str | None = None
    user_agent: str = (
        "trickyssc-pyq-scraper/1.0 (+educational; contact via repo)"
    )

    def normalized_subjects(self) -> set[str] | None:
        if not self.subjects:
            return None
        return {s.strip().lower() for s in self.subjects}

    def validate(self) -> None:
        if self.exam not in EXAMS:
            raise ValueError(
                f"unknown exam {self.exam!r}; known exams: {', '.join(EXAMS)}"
            )
        if not self.years:
            raise ValueError("at least one year is required")
        for y in self.years:
            if not (2000 <= int(y) <= 2100):
                raise ValueError(f"implausible year: {y}")
        if self.tier and self.tier not in TIERS:
            raise ValueError(f"unknown tier {self.tier!r}; known: {', '.join(TIERS)}")
        if self.difficulty and self.difficulty.lower() not in DIFFICULTIES:
            raise ValueError(
                f"unknown difficulty {self.difficulty!r}; known: {', '.join(DIFFICULTIES)}"
            )
        if self.language and self.language.lower() not in LANGUAGES:
            raise ValueError(
                f"unknown language {self.language!r}; known: {', '.join(LANGUAGES)}"
            )
        if self.page_size < 1 or self.page_size > 1000:
            raise ValueError("page_size must be between 1 and 1000")
