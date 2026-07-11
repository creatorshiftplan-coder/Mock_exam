"""TrickySSC previous-year-question scraper.

A dependency-free (standard-library only) scraping system for the public
previous-year-question (PYQ) bank behind https://trickyssc.com.

The website renders questions client-side from a public Google Cloud Firestore
collection via its REST `runQuery` endpoint. This package talks to that same
endpoint directly with `urllib` — no third-party API client, SDK, or browser
automation — and persists normalized questions to SQLite with JSONL/CSV export.

Public surface:
    from scraper import ScrapeConfig, Pipeline, QuestionStore, Question
"""

from .config import ScrapeConfig, EXAMS, SUBJECTS, TIERS, DIFFICULTIES, LANGUAGES
from .models import Question
from .storage import QuestionStore
from .pipeline import Pipeline

__all__ = [
    "ScrapeConfig",
    "Pipeline",
    "QuestionStore",
    "Question",
    "EXAMS",
    "SUBJECTS",
    "TIERS",
    "DIFFICULTIES",
    "LANGUAGES",
]

__version__ = "1.0.0"
