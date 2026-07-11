# TrickySSC PYQ Scraper

An enterprise-grade, **standard-library-only** (zero-dependency) Python system
for scraping previous-year questions (PYQ) from
[trickyssc.com](https://trickyssc.com) into SQLite, JSONL, and CSV.

Every question is captured with the fields you asked for — **year, subject,
difficulty, explanation** — plus full context (options, correct answer, tier,
shift, paper, language, concept, trick).

## How it works (and why "no API" is honoured)

trickyssc.com does **not** put questions in its HTML — the pages are empty
shells that render questions client-side by calling a **public Google Cloud
Firestore** collection (`questions`) through Firestore's REST `runQuery`
endpoint. There is no official/third-party API and no SDK involved: this tool
issues the *same* HTTP request the site's own JavaScript makes, using nothing
but Python's built-in `urllib`. No `requests`, no `firebase-admin`, no browser
automation, no scraping library.

The credentials in `config.py` (`projectId`, web `apiKey`) are the public anon
keys the site already ships in its front-end bundle; they grant only the
read-only access any visitor's browser has. Override them via the
`TRICKYSSC_PROJECT_ID` / `TRICKYSSC_API_KEY` environment variables if the site
rotates them.

## Install

Nothing to install — Python 3.9+ standard library only.

```bash
python3 --version   # 3.9 or newer
```

## Usage

Run as a module (`python -m scraper …`) or via the wrapper
(`python scrape_trickyssc.py …`). You choose **exam**, **year(s)**, **tier**,
**subject(s)**, **difficulty**, **language**, and **shift**.

```bash
# One year, everything
python -m scraper --exam ssc-cgl --year 2023

# A range of years, only Reasoning + English, hard, English-language,
# exporting the selection to JSONL and CSV
python -m scraper --exam ssc-cgl --year 2019-2023 \
    --subject "General Intelligence & Reasoning" --subject English \
    --difficulty hard --language en \
    --jsonl data/reasoning.jsonl --csv data/reasoning.csv

# Discover valid filter values
python -m scraper --list
```

`--year` accepts single years, inclusive ranges, and repeats:
`--year 2023`, `--year 2019-2021`, `--year 2017 --year 2023-2025`.

`--subject` is repeatable to select several subjects at once.

### Key options

| Option | Purpose |
| --- | --- |
| `--exam` | exam slug (default `ssc-cgl`; see `--list`) |
| `--year` | year or `lo-hi` range, repeatable (**required**) |
| `--tier` | `tier1` / `tier2` |
| `--subject` | subject name, repeatable |
| `--difficulty` | `easy` / `medium` / `hard` |
| `--language` | `en` / `hi` |
| `--shift` | e.g. `Shift-1` |
| `--db` | SQLite path (default `data/trickyssc.db`) |
| `--jsonl`, `--csv` | export the current selection |
| `--keep-html` | keep raw HTML explanations instead of stripped text |
| `--page-size` | Firestore page size (default 300) |
| `--rate-limit` | min seconds between requests (default 0.4) |
| `--max-retries` | retries per request on transient errors (default 5) |
| `--no-resume` | ignore checkpoints and re-scrape from scratch |
| `--log-file` | tee logs to a file |

## Output schema

SQLite table `questions` (also the JSONL/CSV columns):

| column | meaning |
| --- | --- |
| `id` | Firestore document id (primary key) |
| `exam`, `tier`, `year`, `shift`, `language`, `held_on`, `paper_id`, `q_num` | provenance |
| `subject`, `chapter`, `difficulty` | **classification axes** |
| `question_text` | the question |
| `option_a`–`option_d`, `correct_option` | MCQ options and answer |
| `image_url` | figure, if any |
| `concept_text`, `trick_text`, `explanation_text` | learning content as plain text |
| `explanation_html` | original explanation HTML (kept for faithful rendering) |
| `scraped_at` | UTC timestamp of capture |

## Architecture

```
scraper/
  config.py            ScrapeConfig + known exams/subjects/tiers (validation)
  html_utils.py        stdlib HTML -> clean plain text
  models.py            Question dataclass + Firestore-document decoder
  firestore_client.py  urllib REST client: retry/backoff/jitter, rate limit,
                       keyset pagination
  storage.py           SQLite store (idempotent upserts) + JSONL/CSV export
                       + resume checkpoints
  pipeline.py          orchestration: fetch -> decode -> filter -> validate ->
                       persist, live stats, graceful shutdown
  cli.py / __main__.py argparse front-end
scrape_trickyssc.py    convenience entry point
```

### Enterprise-grade behaviors

- **Resilient networking** — exponential backoff with jitter on network errors,
  429, and 5xx; configurable retries and per-request timeout.
- **Politeness** — a rate limiter enforces a minimum gap between requests.
- **Scales to large years** — keyset pagination (`orderBy __name__` + `startAt`
  cursor) streams arbitrarily large result sets (2025 alone is ~8,800 docs) in
  bounded memory.
- **Idempotent & resumable** — questions upsert by document id, and a
  per-`(exam, year)` cursor checkpoint lets an interrupted run continue; a
  completed year is skipped on re-run (disable with `--no-resume`).
- **Robust decoding** — malformed documents are counted and skipped, never
  fatal; HTML explanations are stripped to readable text while the raw HTML is
  preserved.
- **Graceful shutdown** — Ctrl-C / SIGTERM finishes the current batch, flushes
  to disk, and saves a checkpoint before exiting.
- **Observability** — structured logging (console + optional file) and an
  end-of-run summary broken down by year and subject.

## Notes on responsible use

This tool reads the same public data a browser does. Keep the default rate
limit (or raise it), scrape only what you need, and respect the site's terms of
service. The data is for personal study/practice use.
