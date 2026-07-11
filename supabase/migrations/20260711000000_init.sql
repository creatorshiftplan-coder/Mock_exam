-- ============================================================================
-- PYQ Mock Test — initial migration
-- Covers: schema, signup trigger, RLS policies, leaderboard, and the three
-- authoritative RPC functions (start_test / submit_test / finalize_stale_attempts).
--
-- Security model: the client is untrusted. All writes to attempts/answers and
-- all reads of questions go through `security definer` RPCs. Raw table access
-- is read-only and scoped by RLS; `questions` has NO client-facing policy at
-- all so `correct_option` can never leak pre-submit.
-- ============================================================================

create extension if not exists pgcrypto;

-- ----------------------------------------------------------------------------
-- Schema
-- ----------------------------------------------------------------------------

-- Questions bank
create table public.questions (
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

create index questions_subject_difficulty_idx on public.questions (subject, difficulty);

-- Profile extension of auth.users
create table public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  display_name text,
  created_at timestamptz default now()
);

-- Auto-create a profile row on signup (no client insert needed)
create function public.handle_new_user()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  insert into public.profiles (id, display_name)
  values (new.id, coalesce(new.raw_user_meta_data->>'display_name', split_part(new.email, '@', 1)));
  return new;
end; $$;

create trigger on_auth_user_created
  after insert on auth.users for each row execute function public.handle_new_user();

-- A test definition (fixed, shared question set)
create table public.tests (
  id uuid primary key default gen_random_uuid(),
  title text not null,
  subject text,
  difficulty text check (difficulty in ('easy','medium','hard','mixed')),
  num_questions int not null,
  time_limit_seconds int not null,
  marks_correct numeric not null default 1,
  negative_marks numeric not null default 0.25,
  created_by uuid references public.profiles(id),
  is_public boolean default true,
  created_at timestamptz default now()
);

-- Reuse lookup: config -> existing shared test
create index tests_config_idx on public.tests (subject, difficulty, num_questions) where is_public;

-- Which questions belong to which test (fixed set, ordered)
create table public.test_questions (
  test_id uuid references public.tests(id) on delete cascade,
  question_id uuid references public.questions(id),
  question_order int not null,
  primary key (test_id, question_id)
);

-- A user's attempt at a test
create table public.test_attempts (
  id uuid primary key default gen_random_uuid(),
  test_id uuid references public.tests(id),
  user_id uuid references public.profiles(id),
  started_at timestamptz not null default now(),   -- server-set, source of truth for the timer
  submitted_at timestamptz,
  time_taken_seconds int,
  score numeric,
  correct_count int,
  wrong_count int,
  unattempted_count int,
  status text default 'in_progress' check (status in ('in_progress','submitted','abandoned'))
);

create index test_attempts_leaderboard_idx on public.test_attempts (test_id, status);
create index test_attempts_user_idx on public.test_attempts (user_id, status);

-- Individual answers within an attempt (written only by submit_test)
create table public.attempt_answers (
  attempt_id uuid references public.test_attempts(id) on delete cascade,
  question_id uuid references public.questions(id),
  selected_option char(1) check (selected_option in ('A','B','C','D')), -- null = unattempted
  is_correct boolean,          -- computed server-side only
  time_spent_seconds int,
  primary key (attempt_id, question_id)
);

-- ----------------------------------------------------------------------------
-- Row Level Security
-- ----------------------------------------------------------------------------

alter table public.questions enable row level security;
alter table public.profiles enable row level security;
alter table public.tests enable row level security;
alter table public.test_questions enable row level security;
alter table public.test_attempts enable row level security;
alter table public.attempt_answers enable row level security;

-- questions: NO policies. Clients can never select this table directly, so
-- correct_option/explanation are only reachable through the RPCs below
-- (which omit them pre-submit). Seeding uses the service role, which bypasses RLS.

-- profiles: users manage their own row. Other users' names are exposed only
-- through the leaderboard function (non-sensitive columns).
create policy "profiles: read own" on public.profiles
  for select using (id = (select auth.uid()));
create policy "profiles: update own" on public.profiles
  for update using (id = (select auth.uid()));

-- tests: public tests are browsable; private ones only by their creator.
create policy "tests: read public or own" on public.tests
  for select using (is_public or created_by = (select auth.uid()));

-- test_questions: only ids/order, no answer data — safe to read for visible tests.
create policy "test_questions: read for visible tests" on public.test_questions
  for select using (
    exists (
      select 1 from public.tests t
      where t.id = test_id and (t.is_public or t.created_by = (select auth.uid()))
    )
  );

-- test_attempts / attempt_answers: users can only READ their own rows.
-- There are deliberately no insert/update policies: all writes go through the
-- security definer RPCs so scores/timers can't be tampered with.
create policy "test_attempts: read own" on public.test_attempts
  for select using (user_id = (select auth.uid()));

create policy "attempt_answers: read own" on public.attempt_answers
  for select using (
    exists (
      select 1 from public.test_attempts ta
      where ta.id = attempt_id and ta.user_id = (select auth.uid())
    )
  );

-- ----------------------------------------------------------------------------
-- RPC 3: finalize_stale_attempts
-- A closed app can't auto-submit at timer-zero, so expired in_progress attempts
-- are finalized lazily whenever the leaderboard is read (and can also be run on
-- a schedule via pg_cron). Answers are only ever written at submit time, so a
-- stale attempt scores 0 with everything unattempted.
-- ----------------------------------------------------------------------------

create function public.finalize_stale_attempts(p_test_id uuid default null)
returns int
language plpgsql security definer set search_path = public as $$
declare
  v_count int;
begin
  update public.test_attempts ta
  set status = 'submitted',
      submitted_at = ta.started_at + make_interval(secs => t.time_limit_seconds),
      time_taken_seconds = t.time_limit_seconds,
      score = 0,
      correct_count = 0,
      wrong_count = 0,
      unattempted_count = t.num_questions
  from public.tests t
  where t.id = ta.test_id
    and ta.status = 'in_progress'
    and ta.started_at + make_interval(secs => t.time_limit_seconds) < now()
    and (p_test_id is null or ta.test_id = p_test_id);
  get diagnostics v_count = row_count;
  return v_count;
end; $$;

-- ----------------------------------------------------------------------------
-- RPC 1: start_test
-- Resolves a config (subject / difficulty / count) to a FIXED shared test:
-- reuses the oldest public test matching the config, else creates one by
-- sampling the question bank ONCE. Everyone with the same config takes the
-- identical question set, so per-test leaderboards compare like with like.
-- Returns the attempt (server-set started_at) + ordered questions WITHOUT
-- correct_option/explanation.
-- ----------------------------------------------------------------------------

create function public.start_test(
  p_subject text,
  p_difficulty text,
  p_num_questions int
) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_user uuid := auth.uid();
  v_test public.tests%rowtype;
  v_attempt public.test_attempts%rowtype;
  v_available int;
  v_questions jsonb;
begin
  if v_user is null then
    raise exception 'not authenticated' using errcode = '42501';
  end if;
  if p_difficulty not in ('easy','medium','hard','mixed') then
    raise exception 'invalid difficulty: %', p_difficulty;
  end if;
  if p_num_questions not in (10, 25, 50, 100) then
    raise exception 'invalid question count: % (allowed: 10/25/50/100)', p_num_questions;
  end if;

  -- Reuse an existing shared test for this config. Oldest wins so the mapping
  -- is deterministic; the lock prevents two users creating duplicates at once.
  perform pg_advisory_xact_lock(hashtext('start_test' || p_subject || p_difficulty || p_num_questions::text));

  select * into v_test
  from public.tests
  where is_public
    and subject = p_subject
    and difficulty = p_difficulty
    and num_questions = p_num_questions
  order by created_at
  limit 1;

  if v_test.id is null then
    select count(*) into v_available
    from public.questions q
    where q.subject = p_subject
      and (p_difficulty = 'mixed' or q.difficulty = p_difficulty);

    if v_available < p_num_questions then
      raise exception 'not enough questions for % / % (need %, have %)',
        p_subject, p_difficulty, p_num_questions, v_available;
    end if;

    insert into public.tests (title, subject, difficulty, num_questions, time_limit_seconds, created_by)
    values (
      format('%s — %s — %s questions', p_subject, initcap(p_difficulty), p_num_questions),
      p_subject,
      p_difficulty,
      p_num_questions,
      p_num_questions * 60,   -- 1 minute per question
      v_user
    )
    returning * into v_test;

    -- Random sampling happens HERE, once, at test-creation time only.
    -- The resulting set is fixed for every future attempt.
    insert into public.test_questions (test_id, question_id, question_order)
    select v_test.id, q.id, row_number() over ()
    from (
      select id from public.questions q
      where q.subject = p_subject
        and (p_difficulty = 'mixed' or q.difficulty = p_difficulty)
      order by random()
      limit p_num_questions
    ) q;
  end if;

  -- Resume a live in-progress attempt if one exists (e.g. app was killed),
  -- otherwise open a fresh attempt with a SERVER-SET started_at.
  select * into v_attempt
  from public.test_attempts
  where test_id = v_test.id
    and user_id = v_user
    and status = 'in_progress'
    and started_at + make_interval(secs => v_test.time_limit_seconds) > now()
  order by started_at desc
  limit 1;

  if v_attempt.id is null then
    -- Expired leftovers become scored-as-is submissions first.
    perform public.finalize_stale_attempts(v_test.id);
    insert into public.test_attempts (test_id, user_id)
    values (v_test.id, v_user)
    returning * into v_attempt;
  end if;

  select coalesce(jsonb_agg(jsonb_build_object(
    'id', q.id,
    'question_order', tq.question_order,
    'question_text', q.question_text,
    'option_a', q.option_a,
    'option_b', q.option_b,
    'option_c', q.option_c,
    'option_d', q.option_d,
    'subject', q.subject,
    'topic', q.topic,
    'difficulty', q.difficulty,
    'exam_name', q.exam_name,
    'exam_year', q.exam_year
  ) order by tq.question_order), '[]'::jsonb) into v_questions
  from public.test_questions tq
  join public.questions q on q.id = tq.question_id
  where tq.test_id = v_test.id;

  return jsonb_build_object(
    'attempt', jsonb_build_object(
      'id', v_attempt.id,
      'test_id', v_attempt.test_id,
      'started_at', v_attempt.started_at,
      'status', v_attempt.status
    ),
    'test', jsonb_build_object(
      'id', v_test.id,
      'title', v_test.title,
      'subject', v_test.subject,
      'difficulty', v_test.difficulty,
      'num_questions', v_test.num_questions,
      'time_limit_seconds', v_test.time_limit_seconds,
      'marks_correct', v_test.marks_correct,
      'negative_marks', v_test.negative_marks
    ),
    'questions', v_questions,
    'server_now', now()   -- lets the client compute clock skew for its display countdown
  );
end; $$;

-- ----------------------------------------------------------------------------
-- Result payload shared by submit_test and get_attempt_result.
-- Only callable for the caller's own SUBMITTED attempts — this is the single
-- place correct_option/explanation are revealed, post-submit.
-- ----------------------------------------------------------------------------

create function public.attempt_result_json(p_attempt_id uuid)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_user uuid := auth.uid();
  v_attempt public.test_attempts%rowtype;
  v_test public.tests%rowtype;
  v_rank bigint;
  v_review jsonb;
begin
  select * into v_attempt from public.test_attempts where id = p_attempt_id;
  if v_attempt.id is null or v_attempt.user_id is distinct from v_user then
    raise exception 'attempt not found' using errcode = 'P0002';
  end if;
  if v_attempt.status <> 'submitted' then
    raise exception 'attempt not submitted yet';
  end if;

  select * into v_test from public.tests where id = v_attempt.test_id;

  -- Rank among each user's BEST attempt on this test (score desc, faster wins ties)
  with best as (
    select distinct on (ta.user_id) ta.user_id, ta.score, ta.time_taken_seconds
    from public.test_attempts ta
    where ta.test_id = v_attempt.test_id and ta.status = 'submitted'
    order by ta.user_id, ta.score desc, ta.time_taken_seconds asc
  ), ranked as (
    select user_id, rank() over (order by score desc, time_taken_seconds asc) as rnk
    from best
  )
  select rnk into v_rank from ranked where user_id = v_user;

  select coalesce(jsonb_agg(jsonb_build_object(
    'question_id', q.id,
    'question_order', tq.question_order,
    'question_text', q.question_text,
    'option_a', q.option_a,
    'option_b', q.option_b,
    'option_c', q.option_c,
    'option_d', q.option_d,
    'correct_option', q.correct_option,
    'explanation', q.explanation,
    'selected_option', aa.selected_option,
    'is_correct', aa.is_correct,
    'time_spent_seconds', aa.time_spent_seconds
  ) order by tq.question_order), '[]'::jsonb) into v_review
  from public.test_questions tq
  join public.questions q on q.id = tq.question_id
  left join public.attempt_answers aa
    on aa.attempt_id = v_attempt.id and aa.question_id = q.id
  where tq.test_id = v_attempt.test_id;

  return jsonb_build_object(
    'attempt_id', v_attempt.id,
    'test_id', v_attempt.test_id,
    'test_title', v_test.title,
    'score', v_attempt.score,
    'max_score', v_test.num_questions * v_test.marks_correct,
    'correct_count', v_attempt.correct_count,
    'wrong_count', v_attempt.wrong_count,
    'unattempted_count', v_attempt.unattempted_count,
    'time_taken_seconds', v_attempt.time_taken_seconds,
    'time_limit_seconds', v_test.time_limit_seconds,
    'marks_correct', v_test.marks_correct,
    'negative_marks', v_test.negative_marks,
    'rank', v_rank,
    'submitted_at', v_attempt.submitted_at,
    'review', v_review
  );
end; $$;

-- Re-fetch a result later (e.g. reopening the Results screen)
create function public.get_attempt_result(p_attempt_id uuid)
returns jsonb
language sql security definer set search_path = public as $$
  select public.attempt_result_json(p_attempt_id);
$$;

-- ----------------------------------------------------------------------------
-- RPC 2: submit_test — THE authoritative endpoint.
-- p_answers: jsonb array of {question_id, selected_option, time_spent_seconds}.
-- The client countdown is display-only; the elapsed time is computed here from
-- the server-set started_at. Submissions arriving within a small grace window
-- after the limit are scored (covers network latency / auto-submit races);
-- anything later is finalized as fully unattempted. Idempotent: re-submitting
-- an already-submitted attempt just returns the stored result (offline retry).
-- ----------------------------------------------------------------------------

create function public.submit_test(p_attempt_id uuid, p_answers jsonb default '[]'::jsonb)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_user uuid := auth.uid();
  v_attempt public.test_attempts%rowtype;
  v_test public.tests%rowtype;
  v_elapsed int;
  v_grace constant int := 60;
  v_accept boolean;
  v_correct int;
  v_wrong int;
begin
  if v_user is null then
    raise exception 'not authenticated' using errcode = '42501';
  end if;

  select * into v_attempt
  from public.test_attempts
  where id = p_attempt_id
  for update;

  if v_attempt.id is null or v_attempt.user_id is distinct from v_user then
    raise exception 'attempt not found' using errcode = 'P0002';
  end if;

  -- Idempotent retry: already finalized -> return the stored result.
  if v_attempt.status = 'submitted' then
    return public.attempt_result_json(p_attempt_id);
  end if;

  select * into v_test from public.tests where id = v_attempt.test_id;

  -- Server-side timer validation (the client clock is never trusted)
  v_elapsed := floor(extract(epoch from (now() - v_attempt.started_at)))::int;
  v_accept := v_elapsed <= v_test.time_limit_seconds + v_grace;

  delete from public.attempt_answers where attempt_id = v_attempt.id;

  -- One row per question in the test. Answers for question ids that aren't in
  -- this test are silently ignored; invalid options are treated as unattempted.
  insert into public.attempt_answers (attempt_id, question_id, selected_option, is_correct, time_spent_seconds)
  select
    v_attempt.id,
    tq.question_id,
    ans.selected_option,
    case when ans.selected_option is null then null
         else ans.selected_option = q.correct_option end,
    ans.time_spent_seconds
  from public.test_questions tq
  join public.questions q on q.id = tq.question_id
  left join lateral (
    select
      case when v_accept and upper(a->>'selected_option') in ('A','B','C','D')
           then upper(a->>'selected_option')::char(1) end as selected_option,
      nullif(a->>'time_spent_seconds', '')::int as time_spent_seconds
    from jsonb_array_elements(coalesce(p_answers, '[]'::jsonb)) a
    where (a->>'question_id')::uuid = tq.question_id
    limit 1
  ) ans on true
  where tq.test_id = v_test.id;

  select
    count(*) filter (where is_correct),
    count(*) filter (where is_correct = false)
  into v_correct, v_wrong
  from public.attempt_answers
  where attempt_id = v_attempt.id;

  update public.test_attempts
  set status = 'submitted',
      submitted_at = now(),
      time_taken_seconds = least(v_elapsed, v_test.time_limit_seconds),
      correct_count = v_correct,
      wrong_count = v_wrong,
      unattempted_count = v_test.num_questions - v_correct - v_wrong,
      score = v_correct * v_test.marks_correct - v_wrong * v_test.negative_marks
  where id = v_attempt.id;

  return public.attempt_result_json(p_attempt_id);
end; $$;

-- ----------------------------------------------------------------------------
-- Leaderboard.
-- Exposed as a security definer FUNCTION rather than a view: it's parameterized
-- per test, returns only non-sensitive columns (rank, name, score, time), and
-- lazily finalizes expired attempts so abandoned tests still settle. One row
-- per user (their best attempt); ties broken by faster time.
-- ----------------------------------------------------------------------------

create function public.get_leaderboard(p_test_id uuid, p_limit int default 100)
returns table (
  rank bigint,
  user_id uuid,
  display_name text,
  score numeric,
  time_taken_seconds int
)
language plpgsql security definer set search_path = public as $$
begin
  perform public.finalize_stale_attempts(p_test_id);

  return query
  with best as (
    select distinct on (ta.user_id)
      ta.user_id, ta.score, ta.time_taken_seconds
    from public.test_attempts ta
    where ta.test_id = p_test_id and ta.status = 'submitted'
    order by ta.user_id, ta.score desc, ta.time_taken_seconds asc
  )
  select
    rank() over (order by b.score desc, b.time_taken_seconds asc) as rank,
    b.user_id,
    coalesce(p.display_name, 'Anonymous') as display_name,
    b.score,
    b.time_taken_seconds
  from best b
  join public.profiles p on p.id = b.user_id
  order by 1
  limit least(greatest(p_limit, 1), 500);
end; $$;

-- ----------------------------------------------------------------------------
-- Grants: RPCs are for signed-in users only.
-- ----------------------------------------------------------------------------

revoke execute on function public.start_test(text, text, int) from public, anon;
revoke execute on function public.submit_test(uuid, jsonb) from public, anon;
revoke execute on function public.get_attempt_result(uuid) from public, anon;
revoke execute on function public.attempt_result_json(uuid) from public, anon;
revoke execute on function public.get_leaderboard(uuid, int) from public, anon;
revoke execute on function public.finalize_stale_attempts(uuid) from public, anon, authenticated;

grant execute on function public.start_test(text, text, int) to authenticated;
grant execute on function public.submit_test(uuid, jsonb) to authenticated;
grant execute on function public.get_attempt_result(uuid) to authenticated;
grant execute on function public.get_leaderboard(uuid, int) to authenticated;
