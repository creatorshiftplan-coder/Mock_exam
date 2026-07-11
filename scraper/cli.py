"""Command-line interface for the TrickySSC PYQ scraper."""

from __future__ import annotations

import argparse
import logging
import sys
from typing import Sequence

from .config import (
    ScrapeConfig, EXAMS, SUBJECTS, TIERS, DIFFICULTIES, LANGUAGES,
)
from .pipeline import Pipeline
from .storage import QuestionStore


def _parse_years(tokens: Sequence[str]) -> list[int]:
    """Accept '2023', '2019-2023', and mixed lists -> sorted unique ints."""
    years: set[int] = set()
    for tok in tokens:
        tok = tok.strip()
        if "-" in tok:
            lo, hi = tok.split("-", 1)
            years.update(range(int(lo), int(hi) + 1))
        elif tok:
            years.add(int(tok))
    return sorted(years)


def build_parser() -> argparse.ArgumentParser:
    p = argparse.ArgumentParser(
        prog="scrape_trickyssc",
        description=(
            "Scrape previous-year questions (year, subject, difficulty, "
            "explanation, options, answer) from trickyssc.com into SQLite/JSONL/CSV."
        ),
        formatter_class=argparse.RawDescriptionHelpFormatter,
        epilog=(
            "examples:\n"
            "  # one year, everything\n"
            "  python -m scraper --exam ssc-cgl --year 2023\n\n"
            "  # a range of years, only Reasoning, English, hard, English medium\n"
            "  python -m scraper --exam ssc-cgl --year 2019-2023 \\\n"
            "      --subject 'General Intelligence & Reasoning' --subject English \\\n"
            "      --difficulty hard --language en \\\n"
            "      --jsonl data/reasoning.jsonl --csv data/reasoning.csv\n\n"
            "  # list known filter values\n"
            "  python -m scraper --list\n"
        ),
    )
    p.add_argument("--exam", default="ssc-cgl", help=f"exam slug (default: ssc-cgl). Known: {', '.join(EXAMS)}")
    p.add_argument("--year", action="append", default=[], metavar="Y|Y-Y",
                   help="year or inclusive range (repeatable), e.g. --year 2023 --year 2019-2021")
    p.add_argument("--tier", choices=TIERS, help="restrict to a tier")
    p.add_argument("--subject", action="append", default=[], metavar="NAME",
                   help=f"restrict to subject(s), repeatable. Known: {'; '.join(SUBJECTS)}")
    p.add_argument("--difficulty", choices=DIFFICULTIES, help="restrict to a difficulty")
    p.add_argument("--language", choices=LANGUAGES, help="restrict to a language (en/hi)")
    p.add_argument("--shift", help="restrict to a shift, e.g. 'Shift-1'")

    p.add_argument("--db", default="data/trickyssc.db", help="SQLite path (default: data/trickyssc.db)")
    p.add_argument("--jsonl", help="also export the selection to this JSONL file")
    p.add_argument("--csv", help="also export the selection to this CSV file")
    p.add_argument("--keep-html", action="store_true",
                   help="store explanation/concept/trick as raw HTML instead of stripped text")

    p.add_argument("--page-size", type=int, default=300, help="Firestore page size (default: 300)")
    p.add_argument("--rate-limit", type=float, default=0.4, help="min seconds between requests (default: 0.4)")
    p.add_argument("--max-retries", type=int, default=5, help="retries per request on transient errors (default: 5)")
    p.add_argument("--no-resume", action="store_true", help="ignore saved checkpoints and re-scrape from scratch")

    p.add_argument("--log-level", default="INFO",
                   choices=["DEBUG", "INFO", "WARNING", "ERROR"], help="console log level")
    p.add_argument("--log-file", help="also write logs to this file")
    p.add_argument("--list", action="store_true", help="print known exams/subjects/tiers/difficulties and exit")
    return p


def _configure_logging(level: str, log_file: str | None) -> None:
    handlers: list[logging.Handler] = [logging.StreamHandler(sys.stderr)]
    if log_file:
        handlers.append(logging.FileHandler(log_file, encoding="utf-8"))
    logging.basicConfig(
        level=getattr(logging, level),
        format="%(asctime)s %(levelname)-7s %(name)s: %(message)s",
        handlers=handlers,
    )


def _print_catalog() -> None:
    print("Exams:")
    for e in EXAMS:
        print(f"  {e}")
    print("\nSubjects (SSC CGL):")
    for s in SUBJECTS:
        print(f"  {s}")
    print(f"\nTiers:        {', '.join(TIERS)}")
    print(f"Difficulties: {', '.join(DIFFICULTIES)}")
    print(f"Languages:    {', '.join(LANGUAGES)}")
    print("\nNote: available years/tiers vary per exam; SSC CGL Tier-1 spans "
          "roughly 2017–2025 in the source.")


def main(argv: Sequence[str] | None = None) -> int:
    args = build_parser().parse_args(argv)

    if args.list:
        _print_catalog()
        return 0

    if not args.year:
        print("error: at least one --year is required (or use --list).", file=sys.stderr)
        return 2

    _configure_logging(args.log_level, args.log_file)

    try:
        years = _parse_years(args.year)
    except ValueError as exc:
        print(f"error: bad --year value: {exc}", file=sys.stderr)
        return 2

    config = ScrapeConfig(
        exam=args.exam,
        years=years,
        tier=args.tier,
        subjects=args.subject or None,
        difficulty=args.difficulty,
        language=args.language,
        shift=args.shift,
        db_path=args.db,
        export_jsonl=args.jsonl,
        export_csv=args.csv,
        strip_html=not args.keep_html,
        page_size=args.page_size,
        rate_limit_delay=args.rate_limit,
        max_retries=args.max_retries,
        resume=not args.no_resume,
        log_level=args.log_level,
        log_file=args.log_file,
    )

    try:
        config.validate()
    except ValueError as exc:
        print(f"error: {exc}", file=sys.stderr)
        return 2

    log = logging.getLogger("trickyssc")
    log.info("starting scrape: exam=%s years=%s", config.exam, years)

    with QuestionStore(config.db_path) as store:
        pipeline = Pipeline(config, store=store)
        try:
            stats = pipeline.run()
        except Exception as exc:  # surfaced cleanly; checkpoint already saved
            log.error("scrape failed: %s", exc)
            return 1
        total = store.count(exam=config.exam)

    print(stats.summary())
    print(f"database now holds {total} '{config.exam}' questions at {config.db_path}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
