# Build Prompt: PYQ Mock Test App

## Context
Build a cross-platform mobile app (React Native + Expo) for previous-year-question (PYQ) mock tests, targeting Indian government exam aspirants (SSC, Railway, banking, etc.). Think Testbook-lite, MVP scope.

**Test model (important):** Tests are **fixed, shared question sets**. When a user picks a config (subject/difficulty/count), the backend either *reuses* an existing public test matching that config or *creates one fixed question set* that all future users with the same config also take. This guarantees everyone on a given test's leaderboard answered the identical questions, so rankings are fair and comparable. Question sets are **not** re-randomized per attempt.

## Tech Stack
- **Frontend**: React Native with Expo (managed workflow, for easy iOS/Android builds)
- **Backend**: Supabase (Postgres + Auth + Row Level Security + **Postgres RPC functions**) — free tier
- **State management**: Zustand or React Context (keep simple for MVP)
- **Navigation**: React Navigation (note: `/app` below is a plain screens folder, **not** Expo Router file-based routing)

## Database Schema (Supabase/Postgres)

```sql
-- Questions bank
create table questions (
  id uuid primary key default gen_random_uuid(),
  question_text text not null,
  option_a text not null,
  option_b text not null,
  option_c text not null,
  option_d text not null,
  correct_option char(1) not null check (correct_option in ('A','B','C','D')),
  explanation text,
  subject text not null,        -- e.g. 'Reasoning', 'Quant', 'GK'
  topic text,                   -- e.g. 'Percentages'
  difficulty text not null check (difficulty in ('easy','medium','hard')),
  exam_name text,               -- e.g. 'SSC CGL'
  exam_year int,
  created_at timestamptz default now()
);

-- Users (Supabase auth.users handles login; this is profile extension)
create table profiles (
  id uuid primary key references auth.users(id),
  display_name text,
  created_at timestamptz default now()
);

-- NEW: auto-create a profile row on signup (robust; no client insert needed)
create function public.handle_new_user()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  insert into public.profiles (id, display_name)
  values (new.id, coalesce(new.raw_user_meta_data->>'display_name', split_part(new.email,'@',1)));
  return new;
end; $$;
create trigger on_auth_user_created
  after insert on auth.users for each row execute function public.handle_new_user();

-- A test definition (fixed, shared question set)
create table tests (
  id uuid primary key default gen_random_uuid(),
  title text not null,
  subject text,
  difficulty text,              -- 'easy' | 'medium' | 'hard' | 'mixed'
  num_questions int not null,
  time_limit_seconds int not null,
  marks_correct numeric not null default 1,      -- NEW: configurable scoring
  negative_marks numeric not null default 0.25,  -- NEW: configurable scoring
  created_by uuid references profiles(id),
  is_public boolean default true,
  created_at timestamptz default now()
);

-- Which questions belong to which test (fixed set, ordered)
create table test_questions (
  test_id uuid references tests(id) on delete cascade,
  question_id uuid references questions(id),
  question_order int not null,
  primary key (test_id, question_id)
);

-- A user's attempt at a test
create table test_attempts (
  id uuid primary key default gen_random_uuid(),
  test_id uuid references tests(id),
  user_id uuid references profiles(id),
  started_at timestamptz not null default now(),   -- server-set, source of truth for timer
  submitted_at timestamptz,
  time_taken_seconds int,
  score numeric,
  correct_count int,
  wrong_count int,
  unattempted_count int,
  status text default 'in_progress' check (status in ('in_progress','submitted','abandoned'))
);

-- Individual answers within an attempt
create table attempt_answers (
  attempt_id uuid references test_attempts(id) on delete cascade,
  question_id uuid references questions(id),
  selected_option char(1) check (selected_option in ('A','B','C','D')), -- CHANGED: nullable (unattempted) + constrained
  is_correct boolean,          -- computed server-side only (see RPC below)
  time_spent_seconds int,
  primary key (attempt_id, question_id)
);
```

Ranking is NOT a stored table — compute it live per test (exposed via the leaderboard view below):
```sql
select
  ta.user_id, p.display_name, ta.score, ta.time_taken_seconds,
  rank() over (order by ta.score desc, ta.time_taken_seconds asc) as rank
from test_attempts ta
join profiles p on p.id = ta.user_id
where ta.test_id = $1 and ta.status = 'submitted';
```

## Server-side logic (Postgres RPC functions — these make the app tamper-resistant)

Supabase has no app server, so all authoritative logic lives in `security definer` SQL functions the client calls via `supabase.rpc(...)`. **Implement these three:**

1. **`start_test(p_config …) returns test_attempt`** — resolves the config to a fixed test (reuse existing public test with matching subject/difficulty/num_questions, else create `tests` + `test_questions` by selecting `order by random() limit N` from `questions` matching the filters **once, at test-creation time only**). Then inserts a `test_attempts` row with a **server-set `started_at`** and returns it plus the ordered questions (**without** `correct_option`).

2. **`submit_test(p_attempt_id, p_answers jsonb) returns result`** — the authoritative endpoint:
   - Validates the attempt belongs to `auth.uid()` and is still `in_progress`.
   - **Server-side timer validation**: computes elapsed = `now() - started_at`; clamps/rejects answers beyond `time_limit_seconds` (client countdown is display-only).
   - Computes `is_correct` per answer against `questions.correct_option`, applies the test's `marks_correct` / `negative_marks`, tallies correct/wrong/unattempted, writes `attempt_answers` + finalizes `test_attempts` (score, counts, `time_taken_seconds`, `status='submitted'`).
   - Returns the full result for the Results screen.

3. **`finalize_stale_attempts()`** (or lazy handling inside reads) — since a closed app can't auto-submit at timer-zero, mark `in_progress` attempts whose `started_at + time_limit_seconds < now()` as auto-submitted (score them as-is) when they're next read. Optionally run on a schedule.

## Core Features to Build (in order)

### 1. Auth
- Supabase email/password auth (add OTP/Google later)
- Profile row is auto-created by the `on_auth_user_created` trigger (no client insert)

### 2. Test Configuration Screen
- User picks: subject, difficulty (easy/medium/hard/mixed), number of questions (10/25/50/100)
- On submit, call `start_test` RPC → reuses/creates a **fixed shared test** and opens an attempt

### 3. Test-Taking Screen
- Question navigator (grid showing answered/unanswered/marked-for-review)
- One question at a time, 4 options, single select
- **Server-authoritative timer**: `started_at` is server-set; client displays countdown from `time_limit_seconds`; final validation happens in `submit_test`
- Auto-submit when the local countdown hits zero (calls `submit_test`); server also enforces the limit and `finalize_stale_attempts` covers the app-closed case
- Track `time_spent_seconds` per question (for analytics, not scoring)

### 4. Submission & Scoring
- All scoring happens inside `submit_test` (never trust the client)
- Scheme per test: `+marks_correct` correct, `−negative_marks` wrong, `0` unattempted (defaults +1 / −0.25, configurable via the `tests` columns)

### 5. Results Screen
- Score, correct/wrong/unattempted breakdown
- Time taken vs time limit
- Rank (from the leaderboard view/function)
- Question-by-question review with correct answer + explanation (correct answers only revealed here, post-submit)

### 6. Leaderboard Screen
- Per-test leaderboard: rank, name, score, time taken
- Sort: score desc, then time_taken_seconds asc (faster wins ties)

## MVP Cut List (explicitly skip for v1)
- Skip: subscriptions/payments, admin panel UI (seed questions via SQL/script instead), social features, push notifications, multiple question types (single-select MCQ only)
- Skip persistent overall user ranking across tests — only per-test leaderboard for now

## Non-Functional Requirements
- **Row Level Security**:
  - `test_attempts` / `attempt_answers`: user can only select/insert/update rows where `user_id = auth.uid()`.
  - `questions`: readable, but **never expose `correct_option` pre-submit** — serve questions through the `start_test` RPC (which omits it) rather than a raw table select.
  - **Leaderboard**: expose via a `security definer` view/function returning only non-sensitive columns (rank, display_name, score, time_taken_seconds) so users can see others' standings without seeing others' answers.
- **Offline handling**: cache answers locally (AsyncStorage) if connection drops mid-test; sync and call `submit_test` on reconnect. Note the server timer keeps running regardless — reconnects past the limit are clamped by `submit_test`.
- **Question bank seeding**: separate Node/Python script to bulk-insert questions from CSV/JSON (reuse the ca-bot PYQ scraping pattern).

## Deliverable Structure
```
/app                  - Expo app screens (auth, test-config, test-taking, results, leaderboard) — plain folder, React Navigation
/lib/supabase.ts      - Supabase client init
/lib/queries.ts       - All DB query functions + RPC wrappers
/supabase/migrations  - SQL: schema, trigger, RLS policies, leaderboard view, RPC functions  (NEW)
/scripts/seed.ts      - Question bank seeding script
/types                - TypeScript types matching schema above
```

## Instructions for Claude Code
1. Set up Expo project with TypeScript (strict mode)
2. Provide a SQL migration file covering: schema, the `handle_new_user` trigger, RLS policies, the leaderboard view, and the three RPC functions
3. Build screens in order (Auth → Config → Test-taking → Results → Leaderboard)
4. Do all scoring/timer/question-selection server-side in RPC; treat the client as untrusted
5. Do NOT commit or push to git — I will review and commit myself
6. Keep it zero-cost: Supabase free tier, Expo free tier, no paid APIs
