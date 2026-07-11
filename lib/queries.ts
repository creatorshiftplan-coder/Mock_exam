// All DB access lives here. Everything sensitive goes through Postgres RPCs
// (security definer) — the client never selects the questions table directly
// and never computes a score.

import { supabase } from './supabase';
import type {
  AnswerInput,
  AttemptResult,
  LeaderboardRow,
  StartTestResponse,
  TestConfig,
} from '../types';

// ---------------------------------------------------------------------------
// Auth
// ---------------------------------------------------------------------------

export async function signUp(email: string, password: string, displayName: string) {
  const { data, error } = await supabase.auth.signUp({
    email,
    password,
    // The on_auth_user_created trigger reads this to create the profile row.
    options: { data: { display_name: displayName } },
  });
  if (error) throw error;
  return data;
}

export async function signIn(email: string, password: string) {
  const { data, error } = await supabase.auth.signInWithPassword({ email, password });
  if (error) throw error;
  return data;
}

export async function signOut() {
  const { error } = await supabase.auth.signOut();
  if (error) throw error;
}

// ---------------------------------------------------------------------------
// RPC wrappers
// ---------------------------------------------------------------------------

/** Resolve config -> fixed shared test, open (or resume) an attempt. */
export async function startTest(config: TestConfig): Promise<StartTestResponse> {
  const { data, error } = await supabase.rpc('start_test', {
    p_subject: config.subject,
    p_difficulty: config.difficulty,
    p_num_questions: config.numQuestions,
  });
  if (error) throw error;
  return data as StartTestResponse;
}

/** Authoritative submit — server validates timer and computes the score. */
export async function submitTest(
  attemptId: string,
  answers: AnswerInput[]
): Promise<AttemptResult> {
  const { data, error } = await supabase.rpc('submit_test', {
    p_attempt_id: attemptId,
    p_answers: answers,
  });
  if (error) throw error;
  return data as AttemptResult;
}

/** Re-fetch a finished attempt's result (Results screen reopened later). */
export async function getAttemptResult(attemptId: string): Promise<AttemptResult> {
  const { data, error } = await supabase.rpc('get_attempt_result', {
    p_attempt_id: attemptId,
  });
  if (error) throw error;
  return data as AttemptResult;
}

/** Per-test leaderboard (best attempt per user; score desc, faster wins ties). */
export async function getLeaderboard(
  testId: string,
  limit = 100
): Promise<LeaderboardRow[]> {
  const { data, error } = await supabase.rpc('get_leaderboard', {
    p_test_id: testId,
    p_limit: limit,
  });
  if (error) throw error;
  return (data ?? []) as LeaderboardRow[];
}
