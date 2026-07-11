# PYQ Mock Test

Cross-platform mobile app (React Native + Expo) for previous-year-question mock
tests, aimed at Indian government exam aspirants (SSC, Railway, banking, …).
Backend is Supabase (Postgres + Auth + RLS + RPC) — everything runs on free tiers.

## The test model

Tests are **fixed, shared question sets**. When a user picks a config
(subject / difficulty / question count), the `start_test` RPC either reuses the
existing public test for that config or creates one fixed question set —
sampled from the question bank **once**, at creation time. Every future user
with the same config takes the identical paper, so each test's leaderboard
compares people who answered the same questions. Question sets are never
re-randomized per attempt.

## Security model (client is untrusted)

- **Questions are never selected directly** — the `questions` table has RLS
  enabled with no client policy. `start_test` serves questions *without*
  `correct_option`/`explanation`; they are only revealed in the post-submit result.
- **Scoring is server-side only** — `submit_test` (a `security definer` RPC)
  computes `is_correct`, applies `+marks_correct` / `−negative_marks`
  (defaults +1 / −0.25), and finalizes the attempt. Clients have no
  insert/update access to `test_attempts` / `attempt_answers` at all.
- **The timer is server-authoritative** — `started_at` is set by the server;
  the client countdown is display-only (skew-corrected using the server clock).
  `submit_test` recomputes elapsed time and ignores answers arriving past the
  limit (+60 s network grace). `finalize_stale_attempts` settles attempts whose
  app was closed, and runs lazily whenever a leaderboard is read.
- **Leaderboard** is a `security definer` function exposing only rank,
  display name, score, and time.

## Project layout

```
/app                  - Expo screens (plain React Navigation, NOT Expo Router)
/lib/supabase.ts      - Supabase client init
/lib/queries.ts       - Auth helpers + RPC wrappers
/lib/store.ts         - Zustand store for the active test session
/lib/offline.ts       - AsyncStorage answer cache + offline submit queue
/supabase/migrations  - SQL: schema, signup trigger, RLS, leaderboard, RPCs
/scripts/seed.ts      - Question bank bulk-insert script (JSON/CSV)
/types                - TypeScript types matching the schema/RPC payloads
```

## Setup

### 1. Supabase

1. Create a free project at [supabase.com](https://supabase.com).
2. Run the migration: paste `supabase/migrations/20260711000000_init.sql` into
   the SQL editor (or `supabase db push` with the CLI).
3. (Optional, dev convenience) Auth → Providers → Email → disable
   "Confirm email" so sign-ups log in immediately.

### 2. Seed the question bank

```bash
npm install
SUPABASE_URL=https://YOUR-REF.supabase.co \
SUPABASE_SERVICE_ROLE_KEY=eyJ... \
npm run seed -- scripts/sample-questions.json
```

The seeder accepts JSON (array of objects) or CSV with the same column names.
The bundled sample has 48 questions (12 each across Reasoning / Quant / GK /
English), enough for 10-question mixed tests per subject — bulk-load a real
PYQ dump for larger configs.

### 3. Run the app

```bash
cp .env.example .env    # fill in EXPO_PUBLIC_SUPABASE_URL + EXPO_PUBLIC_SUPABASE_ANON_KEY
npm start               # then scan the QR with Expo Go
```

## Feature walkthrough

1. **Auth** — email/password via Supabase; a DB trigger auto-creates the
   profile row (display name from signup metadata).
2. **Config** — pick subject, difficulty (easy/medium/hard/mixed) and count
   (10/25/50/100); time limit is 1 minute per question.
3. **Test-taking** — one question at a time, single-select A–D (tap again to
   clear), mark-for-review, navigator grid (answered/marked/unanswered),
   skew-corrected countdown with auto-submit at zero, per-question time
   tracking, and local answer checkpointing (AsyncStorage) so a killed app can
   resume its attempt.
4. **Offline** — if submit fails, answers queue locally and sync when the app
   is next active; `submit_test` is idempotent so retries are safe.
5. **Results** — score, correct/wrong/unattempted, accuracy, time used, rank,
   and full question-by-question review with explanations (answers revealed
   only post-submit).
6. **Leaderboard** — per-test, best attempt per user, score desc with faster
   time breaking ties.

## Explicitly out of scope (v1)

Payments, admin UI (seed via script), social features, push notifications,
non-MCQ question types, and cross-test aggregate rankings.
