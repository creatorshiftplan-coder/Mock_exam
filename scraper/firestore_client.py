"""Low-level, dependency-free client for the public Firestore REST API.

Uses only `urllib`. Handles:
  * POST `:runQuery` with a structured query (equality on exam + year),
  * keyset pagination via `orderBy __name__` + `startAt` reference cursor,
  * retries with exponential backoff + jitter on network / 429 / 5xx errors,
  * polite rate limiting between requests.

This is exactly the request the site's own front-end makes; we simply make it
from Python and page through the full result set instead of stopping at the
first response.
"""

from __future__ import annotations

import json
import logging
import random
import time
import urllib.error
import urllib.request
from typing import Iterator

log = logging.getLogger("trickyssc.firestore")


class FirestoreError(RuntimeError):
    """Raised when the Firestore endpoint returns a non-retryable error."""


class FirestoreClient:
    _RETRYABLE_STATUS = {408, 425, 429, 500, 502, 503, 504}

    def __init__(
        self,
        project_id: str,
        api_key: str,
        *,
        collection: str = "questions",
        timeout: float = 30.0,
        max_retries: int = 5,
        backoff_base: float = 1.0,
        backoff_cap: float = 30.0,
        rate_limit_delay: float = 0.4,
        user_agent: str = "trickyssc-pyq-scraper/1.0",
    ) -> None:
        self.project_id = project_id
        self.api_key = api_key
        self.collection = collection
        self.timeout = timeout
        self.max_retries = max_retries
        self.backoff_base = backoff_base
        self.backoff_cap = backoff_cap
        self.rate_limit_delay = rate_limit_delay
        self.user_agent = user_agent
        self._last_request_ts = 0.0
        self._base = (
            f"https://firestore.googleapis.com/v1/projects/{project_id}"
            f"/databases/(default)/documents:runQuery?key={api_key}"
        )
        self._doc_prefix = (
            f"projects/{project_id}/databases/(default)/documents/{collection}/"
        )

    # -- request plumbing ----------------------------------------------------
    def _throttle(self) -> None:
        elapsed = time.monotonic() - self._last_request_ts
        wait = self.rate_limit_delay - elapsed
        if wait > 0:
            time.sleep(wait)

    def _post(self, body: dict) -> list[dict]:
        payload = json.dumps(body).encode("utf-8")
        attempt = 0
        while True:
            attempt += 1
            self._throttle()
            request = urllib.request.Request(
                self._base,
                data=payload,
                method="POST",
                headers={
                    "Content-Type": "application/json",
                    "User-Agent": self.user_agent,
                },
            )
            try:
                with urllib.request.urlopen(request, timeout=self.timeout) as resp:
                    self._last_request_ts = time.monotonic()
                    data = json.loads(resp.read().decode("utf-8"))
                    return data if isinstance(data, list) else [data]
            except urllib.error.HTTPError as exc:
                self._last_request_ts = time.monotonic()
                detail = _safe_read(exc)
                if exc.code in self._RETRYABLE_STATUS and attempt <= self.max_retries:
                    self._sleep_backoff(attempt, f"HTTP {exc.code}")
                    continue
                raise FirestoreError(
                    f"Firestore HTTP {exc.code} (non-retryable): {detail}"
                ) from exc
            except (urllib.error.URLError, TimeoutError, ConnectionError) as exc:
                self._last_request_ts = time.monotonic()
                if attempt <= self.max_retries:
                    self._sleep_backoff(attempt, f"network error: {exc}")
                    continue
                raise FirestoreError(
                    f"network failure after {self.max_retries} retries: {exc}"
                ) from exc

    def _sleep_backoff(self, attempt: int, reason: str) -> None:
        delay = min(self.backoff_cap, self.backoff_base * (2 ** (attempt - 1)))
        delay += random.uniform(0, delay * 0.25)  # jitter to avoid thundering herd
        log.warning(
            "retry %d/%d after %s — sleeping %.1fs",
            attempt, self.max_retries, reason, delay,
        )
        time.sleep(delay)

    # -- queries -------------------------------------------------------------
    def _build_query(
        self, exam: str, year: str, page_size: int, cursor: str | None
    ) -> dict:
        query: dict = {
            "from": [{"collectionId": self.collection}],
            "where": {
                "compositeFilter": {
                    "op": "AND",
                    "filters": [
                        {"fieldFilter": {
                            "field": {"fieldPath": "exam"},
                            "op": "EQUAL",
                            "value": {"stringValue": exam},
                        }},
                        {"fieldFilter": {
                            "field": {"fieldPath": "year"},
                            "op": "EQUAL",
                            "value": {"stringValue": year},
                        }},
                    ],
                }
            },
            "orderBy": [
                {"field": {"fieldPath": "__name__"}, "direction": "ASCENDING"}
            ],
            "limit": page_size,
        }
        if cursor:
            query["startAt"] = {
                "values": [{"referenceValue": cursor}],
                "before": False,  # start strictly *after* the cursor document
            }
        return {"structuredQuery": query}

    def iter_year(self, exam: str, year: int, page_size: int, start_cursor: str | None = None) -> Iterator[tuple[dict, str]]:
        """Yield (document, document_name) for every question in a given year.

        Pages via keyset cursor so arbitrarily large years stream in bounded
        memory. `start_cursor` (a full document path) resumes a prior run.
        """
        cursor = start_cursor
        while True:
            rows = self._post(self._build_query(exam, str(year), page_size, cursor))
            documents = [r["document"] for r in rows if r.get("document")]
            if not documents:
                return
            for doc in documents:
                name = doc.get("name", "")
                yield doc, name
            if len(documents) < page_size:
                return  # last (partial) page
            cursor = documents[-1].get("name")
            if not cursor:
                return


def _safe_read(exc: urllib.error.HTTPError) -> str:
    try:
        return exc.read().decode("utf-8", "replace")[:500]
    except Exception:
        return "<no body>"
