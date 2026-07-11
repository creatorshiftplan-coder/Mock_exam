"""Orchestration: fetch -> decode -> filter -> validate -> persist, with
checkpointing, batching, live stats, and graceful shutdown.

Server-side filtering is limited to exam+year (the only indexed fields), so
tier / subject / difficulty / language / shift are applied here in Python
against the decoded `Question`. This keeps the tool working regardless of which
composite indexes the site has configured.
"""

from __future__ import annotations

import logging
import signal
from dataclasses import dataclass, field
from datetime import datetime, timezone

from .config import ScrapeConfig, PROJECT_ID, API_KEY, COLLECTION
from .firestore_client import FirestoreClient, FirestoreError
from .models import Question
from .storage import QuestionStore

log = logging.getLogger("trickyssc.pipeline")

_BATCH = 200  # questions buffered before a DB flush


@dataclass
class RunStats:
    fetched: int = 0          # documents returned by Firestore
    kept: int = 0             # passed all filters and validation
    filtered_out: int = 0     # dropped by a client-side filter
    invalid: int = 0          # missing id/text/answer
    saved: int = 0            # rows written/updated in SQLite
    per_year: dict[int, int] = field(default_factory=dict)
    per_subject: dict[str, int] = field(default_factory=dict)
    started_at: str = field(default_factory=lambda: datetime.now(timezone.utc).isoformat())
    finished_at: str | None = None

    def summary(self) -> str:
        lines = [
            "─" * 52,
            "Scrape summary",
            f"  fetched from source : {self.fetched}",
            f"  kept (saved)        : {self.kept}",
            f"  filtered out        : {self.filtered_out}",
            f"  invalid/skipped     : {self.invalid}",
            f"  rows upserted       : {self.saved}",
        ]
        if self.per_year:
            lines.append("  by year:")
            for y in sorted(self.per_year):
                lines.append(f"      {y}: {self.per_year[y]}")
        if self.per_subject:
            lines.append("  by subject:")
            for s in sorted(self.per_subject):
                lines.append(f"      {s}: {self.per_subject[s]}")
        lines.append("─" * 52)
        return "\n".join(lines)


class Pipeline:
    def __init__(self, config: ScrapeConfig, store: QuestionStore | None = None) -> None:
        config.validate()
        self.config = config
        self.stats = RunStats()
        self._stop = False
        self._store = store
        self._owns_store = store is None
        self.client = FirestoreClient(
            PROJECT_ID,
            API_KEY,
            collection=COLLECTION,
            timeout=config.request_timeout,
            max_retries=config.max_retries,
            backoff_base=config.backoff_base,
            backoff_cap=config.backoff_cap,
            rate_limit_delay=config.rate_limit_delay,
            user_agent=config.user_agent,
        )

    # -- filtering -----------------------------------------------------------
    def _passes_filters(self, q: Question) -> bool:
        c = self.config
        if c.tier and q.tier.lower() != c.tier.lower():
            return False
        if c.difficulty and q.difficulty.lower() != c.difficulty.lower():
            return False
        if c.language and q.language.lower() != c.language.lower():
            return False
        if c.shift and q.shift.lower() != c.shift.lower():
            return False
        subjects = c.normalized_subjects()
        if subjects and q.subject.strip().lower() not in subjects:
            return False
        return True

    # -- main loop -----------------------------------------------------------
    def run(self) -> RunStats:
        store = self._store or QuestionStore(self.config.db_path)
        self._install_signal_handler()
        try:
            for year in self.config.years:
                if self._stop:
                    break
                self._scrape_year(store, int(year))
            self._run_exports(store)
        finally:
            self.stats.finished_at = datetime.now(timezone.utc).isoformat()
            if self._owns_store:
                store.close()
        return self.stats

    def _scrape_year(self, store: QuestionStore, year: int) -> None:
        exam = self.config.exam
        start_cursor = None
        if self.config.resume:
            cursor, completed = store.get_checkpoint(exam, year)
            if completed:
                log.info("year %s already completed — skipping (resume mode)", year)
                return
            if cursor:
                log.info("resuming year %s from saved cursor", year)
                start_cursor = cursor

        log.info("scraping %s %s …", exam, year)
        buffer: list[Question] = []
        last_name: str | None = start_cursor

        try:
            for document, name in self.client.iter_year(
                exam, year, self.config.page_size, start_cursor
            ):
                if self._stop:
                    break
                self.stats.fetched += 1
                last_name = name or last_name
                question = Question.from_firestore(document, strip_html=self.config.strip_html)

                if not question.is_valid():
                    self.stats.invalid += 1
                    continue
                if not self._passes_filters(question):
                    self.stats.filtered_out += 1
                    continue

                buffer.append(question)
                self.stats.kept += 1
                self.stats.per_year[year] = self.stats.per_year.get(year, 0) + 1
                subj = question.subject or "(unknown)"
                self.stats.per_subject[subj] = self.stats.per_subject.get(subj, 0) + 1

                if len(buffer) >= _BATCH:
                    self.stats.saved += store.upsert_many(buffer)
                    buffer.clear()
                    store.save_checkpoint(exam, year, last_name, completed=False)
                    log.info("  … %s: kept %d so far", year, self.stats.per_year[year])
        except FirestoreError:
            if buffer:
                self.stats.saved += store.upsert_many(buffer)
            store.save_checkpoint(exam, year, last_name, completed=False)
            raise

        if buffer:
            self.stats.saved += store.upsert_many(buffer)
        completed = not self._stop
        store.save_checkpoint(exam, year, last_name, completed=completed)
        log.info(
            "year %s done: kept %d (fetched %d)",
            year, self.stats.per_year.get(year, 0), self.stats.fetched,
        )

    def _run_exports(self, store: QuestionStore) -> None:
        # Export exactly what this run's selection covers.
        clauses = ["exam=?"]
        params: list = [self.config.exam]
        if self.config.years:
            placeholders = ", ".join("?" for _ in self.config.years)
            clauses.append(f"year IN ({placeholders})")
            params.extend(int(y) for y in self.config.years)
        where = " AND ".join(clauses)
        if self.config.export_jsonl:
            store.export_jsonl(self.config.export_jsonl, where, tuple(params))
        if self.config.export_csv:
            store.export_csv(self.config.export_csv, where, tuple(params))

    # -- graceful shutdown ---------------------------------------------------
    def _install_signal_handler(self) -> None:
        def handler(signum, _frame):
            if self._stop:
                return
            log.warning("received signal %s — finishing current batch and saving…", signum)
            self._stop = True

        try:
            signal.signal(signal.SIGINT, handler)
            signal.signal(signal.SIGTERM, handler)
        except (ValueError, OSError):
            # Not on the main thread (e.g. embedded use) — skip handler install.
            pass
