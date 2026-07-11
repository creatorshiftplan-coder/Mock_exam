"""Persistence layer: SQLite store (idempotent upserts) + JSONL/CSV export.

SQLite is the source of truth — re-running a scrape updates existing rows in
place (keyed by Firestore document id), so runs are safe to repeat and resume.
A small `scrape_checkpoints` table records the last-seen cursor per (exam, year)
so an interrupted run can continue where it stopped.
"""

from __future__ import annotations

import csv
import json
import logging
import os
import sqlite3
from contextlib import contextmanager
from typing import Iterable, Iterator

from .models import Question

log = logging.getLogger("trickyssc.storage")

_SCHEMA = """
CREATE TABLE IF NOT EXISTS questions (
    id               TEXT PRIMARY KEY,
    exam             TEXT NOT NULL,
    tier             TEXT,
    year             INTEGER,
    shift            TEXT,
    language         TEXT,
    held_on          TEXT,
    paper_id         TEXT,
    q_num            INTEGER,
    subject          TEXT,
    chapter          TEXT,
    difficulty       TEXT,
    question_text    TEXT NOT NULL,
    option_a         TEXT,
    option_b         TEXT,
    option_c         TEXT,
    option_d         TEXT,
    correct_option   TEXT,
    image_url        TEXT,
    concept_text     TEXT,
    trick_text       TEXT,
    explanation_text TEXT,
    explanation_html TEXT,
    scraped_at       TEXT
);
CREATE INDEX IF NOT EXISTS idx_questions_year       ON questions(year);
CREATE INDEX IF NOT EXISTS idx_questions_subject    ON questions(subject);
CREATE INDEX IF NOT EXISTS idx_questions_difficulty ON questions(difficulty);
CREATE INDEX IF NOT EXISTS idx_questions_exam_year  ON questions(exam, year);

CREATE TABLE IF NOT EXISTS scrape_checkpoints (
    exam        TEXT NOT NULL,
    year        INTEGER NOT NULL,
    last_cursor TEXT,
    completed   INTEGER NOT NULL DEFAULT 0,
    updated_at  TEXT,
    PRIMARY KEY (exam, year)
);
"""

_COLUMNS = [
    "id", "exam", "tier", "year", "shift", "language", "held_on", "paper_id",
    "q_num", "subject", "chapter", "difficulty", "question_text",
    "option_a", "option_b", "option_c", "option_d", "correct_option",
    "image_url", "concept_text", "trick_text", "explanation_text",
    "explanation_html", "scraped_at",
]


class QuestionStore:
    """Thin, safe wrapper around a SQLite database of questions."""

    def __init__(self, db_path: str) -> None:
        self.db_path = db_path
        parent = os.path.dirname(os.path.abspath(db_path))
        os.makedirs(parent, exist_ok=True)
        self._conn = sqlite3.connect(db_path)
        self._conn.row_factory = sqlite3.Row
        self._conn.execute("PRAGMA journal_mode=WAL")
        self._conn.execute("PRAGMA synchronous=NORMAL")
        self._conn.executescript(_SCHEMA)
        self._conn.commit()

    # -- context management --------------------------------------------------
    def __enter__(self) -> "QuestionStore":
        return self

    def __exit__(self, *exc) -> None:
        self.close()

    def close(self) -> None:
        try:
            self._conn.commit()
        finally:
            self._conn.close()

    # -- writes --------------------------------------------------------------
    def upsert_many(self, questions: Iterable[Question]) -> int:
        rows = [tuple(getattr(q, c) for c in _COLUMNS) for q in questions]
        if not rows:
            return 0
        placeholders = ", ".join("?" for _ in _COLUMNS)
        updates = ", ".join(f"{c}=excluded.{c}" for c in _COLUMNS if c != "id")
        sql = (
            f"INSERT INTO questions ({', '.join(_COLUMNS)}) "
            f"VALUES ({placeholders}) "
            f"ON CONFLICT(id) DO UPDATE SET {updates}"
        )
        with self._transaction() as cur:
            cur.executemany(sql, rows)
        return len(rows)

    def save_checkpoint(self, exam: str, year: int, cursor: str | None, completed: bool) -> None:
        with self._transaction() as cur:
            cur.execute(
                """
                INSERT INTO scrape_checkpoints (exam, year, last_cursor, completed, updated_at)
                VALUES (?, ?, ?, ?, datetime('now'))
                ON CONFLICT(exam, year) DO UPDATE SET
                    last_cursor=excluded.last_cursor,
                    completed=excluded.completed,
                    updated_at=excluded.updated_at
                """,
                (exam, year, cursor, 1 if completed else 0),
            )

    def get_checkpoint(self, exam: str, year: int) -> tuple[str | None, bool]:
        row = self._conn.execute(
            "SELECT last_cursor, completed FROM scrape_checkpoints WHERE exam=? AND year=?",
            (exam, year),
        ).fetchone()
        if not row:
            return None, False
        return row["last_cursor"], bool(row["completed"])

    # -- reads / export ------------------------------------------------------
    def count(self, exam: str | None = None, year: int | None = None) -> int:
        clauses, params = [], []
        if exam:
            clauses.append("exam=?"); params.append(exam)
        if year:
            clauses.append("year=?"); params.append(year)
        where = f" WHERE {' AND '.join(clauses)}" if clauses else ""
        return self._conn.execute(
            f"SELECT COUNT(*) AS n FROM questions{where}", params
        ).fetchone()["n"]

    def iter_rows(self, where: str = "", params: tuple = ()) -> Iterator[dict]:
        sql = "SELECT * FROM questions"
        if where:
            sql += f" WHERE {where}"
        sql += " ORDER BY year, subject, q_num"
        for row in self._conn.execute(sql, params):
            yield dict(row)

    def export_jsonl(self, path: str, where: str = "", params: tuple = ()) -> int:
        os.makedirs(os.path.dirname(os.path.abspath(path)) or ".", exist_ok=True)
        n = 0
        with open(path, "w", encoding="utf-8") as fh:
            for row in self.iter_rows(where, params):
                fh.write(json.dumps(row, ensure_ascii=False) + "\n")
                n += 1
        log.info("exported %d rows -> %s", n, path)
        return n

    def export_csv(self, path: str, where: str = "", params: tuple = ()) -> int:
        os.makedirs(os.path.dirname(os.path.abspath(path)) or ".", exist_ok=True)
        n = 0
        with open(path, "w", encoding="utf-8", newline="") as fh:
            writer = csv.DictWriter(fh, fieldnames=_COLUMNS, extrasaction="ignore")
            writer.writeheader()
            for row in self.iter_rows(where, params):
                writer.writerow(row)
                n += 1
        log.info("exported %d rows -> %s", n, path)
        return n

    # -- internals -----------------------------------------------------------
    @contextmanager
    def _transaction(self) -> Iterator[sqlite3.Cursor]:
        cur = self._conn.cursor()
        try:
            yield cur
            self._conn.commit()
        except Exception:
            self._conn.rollback()
            raise
        finally:
            cur.close()
