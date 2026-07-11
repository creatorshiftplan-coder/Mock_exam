# CLAUDE.md

Project memory and conventions for this repository. Read this first.

## Repository

**Mock_exam** — a previous-year-question (PYQ) mock-test platform for Indian
government-exam aspirants, plus the tooling to populate it.

## Branching

- **`main` is the primary / main branch of this repository.** All complete,
  reviewed code lives here. Treat it as the source of truth and the base for
  new work.
- Create feature branches off `main`; open changes back into `main`.
- If `main` is not yet shown as the repository's *default* branch on GitHub,
  set it under **Settings → Branches → Default branch → `main`** (a one-time
  repo-admin action that cannot be done through the git CLI).

> History note: earlier work lived on `claude/pyq-mock-test-prompt-*` branches
> because the environment provisioned those. Their contents were consolidated
> into `main`, which is now canonical.

## What's in here

```
/                       React Native + Expo app (PYQ mock tests, Supabase backend)
  App.tsx               app shell + navigation + auth gate
  app/                  screens (Auth, TestConfig, TestTaking, Results, Leaderboard)
  lib/                  supabase client, queries/RPC wrappers, zustand store, offline sync
  supabase/migrations/  Postgres schema, RLS, leaderboard, server-authoritative RPCs
  scripts/              question-bank seeding (JSON/CSV)
  types/                TypeScript types mirroring the schema
  README.md             app setup + feature walkthrough

/scraper                Standard-library-only Python PYQ scraper (trickyssc.com)
  scraper/              config, firestore REST client, models, storage, pipeline, CLI
  scrape_trickyssc.py   convenience entry point
  scraper/README.md     scraper usage + architecture
```

## App (Expo + Supabase)

- Frontend: React Native (Expo managed), React Navigation, Zustand.
- Backend: Supabase (Postgres + Auth + RLS + `security definer` RPC functions).
- **The client is untrusted**: question selection, scoring, and timer validation
  all happen server-side in RPCs (`start_test` / `submit_test` /
  `finalize_stale_attempts`). The `questions` table has no client-facing RLS
  policy, so answers are never exposed pre-submit.
- Tests are **fixed shared question sets** per config, so per-test leaderboards
  compare users who answered identical questions.

Setup and commands: see `README.md`. Typecheck with `npm run typecheck`.

## Scraper (Python, zero dependencies)

- Pulls PYQs from trickyssc.com's public Firestore `runQuery` REST endpoint
  using only `urllib` — no third-party API/SDK, no browser automation.
- Choose exam / year(s) / tier / subject(s) / difficulty / language / shift.
- Captures year, subject, difficulty, explanation, options, and answer into
  SQLite with JSONL/CSV export; idempotent, resumable, rate-limited.

Run: `python -m scraper --exam ssc-cgl --year 2023` (see `scraper/README.md`).

## Conventions

- Match existing code style; keep the app in TypeScript strict mode.
- Never commit secrets. `.env` is git-ignored; only `EXPO_PUBLIC_*` (anon) keys
  belong in the client. The seeding service-role key is server-side only.
- Scraper output (`data/`, `*.db`) is git-ignored.
