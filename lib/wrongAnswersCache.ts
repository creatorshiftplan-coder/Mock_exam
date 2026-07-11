/**
 * Local storage cache for the user's wrong answers.
 *
 * Backed by AsyncStorage (the local key-value store BUILD_PROMPT.md already
 * uses for offline handling). Everything here is per-user and namespaced by
 * the caller's Supabase user id so switching accounts never leaks answers.
 *
 * The cache is intentionally client-only: it is a convenience/offline mirror,
 * not a source of truth. Scoring/answers still come from `submit_test`.
 */

import AsyncStorage from '@react-native-async-storage/async-storage';
import type {
  OptionKey,
  WrongAnswer,
  WrongAnswersCache,
} from '../types/wrongAnswers';

const CACHE_VERSION = 1;
const KEY_PREFIX = 'pyq:wrongAnswers:';

/** Storage key for a given user. Guests fall back to a shared 'anon' bucket. */
function storageKey(userId?: string | null): string {
  return `${KEY_PREFIX}${userId ?? 'anon'}`;
}

function emptyCache(): WrongAnswersCache {
  return { version: CACHE_VERSION, answers: [] };
}

/** Parse + defend against corrupt/legacy payloads so a bad read never throws. */
function parseCache(raw: string | null): WrongAnswersCache {
  if (!raw) return emptyCache();
  try {
    const parsed = JSON.parse(raw) as Partial<WrongAnswersCache>;
    if (!parsed || !Array.isArray(parsed.answers)) return emptyCache();
    return { version: CACHE_VERSION, answers: parsed.answers as WrongAnswer[] };
  } catch {
    // Corrupt JSON — start clean rather than crash the review screen.
    return emptyCache();
  }
}

/**
 * Read all wrong answers for a user, newest first.
 */
export async function getWrongAnswers(
  userId?: string | null,
): Promise<WrongAnswer[]> {
  const raw = await AsyncStorage.getItem(storageKey(userId));
  const cache = parseCache(raw);
  return [...cache.answers].sort((a, b) => b.savedAt - a.savedAt);
}

/**
 * Persist a batch of wrong answers, e.g. straight after `submit_test` returns.
 *
 * De-duplicates by `questionId`: re-saving a question you got wrong again just
 * refreshes the stored snapshot (latest selection/timestamp win) instead of
 * piling up duplicates. Unattempted questions (selectedOption === null) are
 * skipped by default since they aren't "wrong answers" per se.
 */
export async function saveWrongAnswers(
  incoming: WrongAnswer[],
  userId?: string | null,
  opts: { includeUnattempted?: boolean } = {},
): Promise<WrongAnswer[]> {
  const key = storageKey(userId);
  const raw = await AsyncStorage.getItem(key);
  const cache = parseCache(raw);

  const byId = new Map<string, WrongAnswer>();
  for (const a of cache.answers) byId.set(a.questionId, a);

  for (const a of incoming) {
    if (!opts.includeUnattempted && a.selectedOption === null) continue;
    byId.set(a.questionId, { ...a, savedAt: a.savedAt || Date.now() });
  }

  const next: WrongAnswersCache = {
    version: CACHE_VERSION,
    answers: Array.from(byId.values()),
  };
  await AsyncStorage.setItem(key, JSON.stringify(next));
  return [...next.answers].sort((a, b) => b.savedAt - a.savedAt);
}

/**
 * Remove a single question from the cache — e.g. the user has revised it and
 * taps "mark as learned".
 */
export async function removeWrongAnswer(
  questionId: string,
  userId?: string | null,
): Promise<WrongAnswer[]> {
  const key = storageKey(userId);
  const cache = parseCache(await AsyncStorage.getItem(key));
  const next: WrongAnswersCache = {
    version: CACHE_VERSION,
    answers: cache.answers.filter((a) => a.questionId !== questionId),
  };
  await AsyncStorage.setItem(key, JSON.stringify(next));
  return [...next.answers].sort((a, b) => b.savedAt - a.savedAt);
}

/** Wipe every saved wrong answer for a user. */
export async function clearWrongAnswers(userId?: string | null): Promise<void> {
  await AsyncStorage.removeItem(storageKey(userId));
}

/**
 * Shape of a single reviewed question as returned by the `submit_test` result.
 * Kept loose here so it maps cleanly from the RPC payload without over-coupling.
 */
export interface ReviewedQuestion {
  question_id: string;
  question_text: string;
  option_a: string;
  option_b: string;
  option_c: string;
  option_d: string;
  correct_option: OptionKey;
  selected_option: OptionKey | null;
  is_correct: boolean;
  explanation?: string | null;
  subject: string;
  topic?: string | null;
}

/**
 * Convenience adapter: turn a `submit_test` result into `WrongAnswer[]` and
 * cache it in one call. Wire this into the Results screen so wrong answers are
 * saved locally the moment an attempt is scored.
 */
export async function cacheWrongAnswersFromResult(
  params: {
    testId: string;
    testTitle?: string | null;
    reviewed: ReviewedQuestion[];
  },
  userId?: string | null,
): Promise<WrongAnswer[]> {
  const now = Date.now();
  const wrong: WrongAnswer[] = params.reviewed
    .filter((q) => !q.is_correct && q.selected_option !== null)
    .map((q) => ({
      questionId: q.question_id,
      questionText: q.question_text,
      options: {
        A: q.option_a,
        B: q.option_b,
        C: q.option_c,
        D: q.option_d,
      },
      correctOption: q.correct_option,
      selectedOption: q.selected_option,
      explanation: q.explanation ?? null,
      subject: q.subject,
      topic: q.topic ?? null,
      testId: params.testId,
      testTitle: params.testTitle ?? null,
      savedAt: now,
    }));

  return saveWrongAnswers(wrong, userId);
}
