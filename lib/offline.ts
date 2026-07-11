// Offline resilience: answers are checkpointed to AsyncStorage while a test is
// in progress, and a failed submit is queued and retried on reconnect/app start.
// The server timer keeps running regardless — a sync that lands past the time
// limit is clamped/zeroed by submit_test, which is the intended behavior.

import AsyncStorage from '@react-native-async-storage/async-storage';
import { submitTest } from './queries';
import type { AnswerInput, AttemptResult } from '../types';

const ANSWERS_KEY = (attemptId: string) => `answers:${attemptId}`;
const PENDING_KEY = 'pending_submissions';

export interface CachedAnswerState {
  selected: Record<string, AnswerInput['selected_option']>;
  timeSpent: Record<string, number>;
  marked: string[];
  currentIndex: number;
}

interface PendingSubmission {
  attemptId: string;
  answers: AnswerInput[];
  queuedAt: string;
}

export async function saveAnswersLocal(attemptId: string, state: CachedAnswerState): Promise<void> {
  try {
    await AsyncStorage.setItem(ANSWERS_KEY(attemptId), JSON.stringify(state));
  } catch {
    // Best-effort cache; never crash the test over a storage hiccup.
  }
}

export async function loadAnswersLocal(attemptId: string): Promise<CachedAnswerState | null> {
  try {
    const raw = await AsyncStorage.getItem(ANSWERS_KEY(attemptId));
    return raw ? (JSON.parse(raw) as CachedAnswerState) : null;
  } catch {
    return null;
  }
}

export async function clearAnswersLocal(attemptId: string): Promise<void> {
  try {
    await AsyncStorage.removeItem(ANSWERS_KEY(attemptId));
  } catch {
    // ignore
  }
}

async function readPending(): Promise<PendingSubmission[]> {
  try {
    const raw = await AsyncStorage.getItem(PENDING_KEY);
    return raw ? (JSON.parse(raw) as PendingSubmission[]) : [];
  } catch {
    return [];
  }
}

/** Queue a submission that failed (e.g. no connection at timer-zero). */
export async function queuePendingSubmission(attemptId: string, answers: AnswerInput[]): Promise<void> {
  const pending = (await readPending()).filter((p) => p.attemptId !== attemptId);
  pending.push({ attemptId, answers, queuedAt: new Date().toISOString() });
  await AsyncStorage.setItem(PENDING_KEY, JSON.stringify(pending));
}

/**
 * Retry queued submissions. submit_test is idempotent (an already-submitted
 * attempt returns its stored result), so retrying is always safe. Returns the
 * results of successfully synced attempts.
 */
export async function syncPendingSubmissions(): Promise<AttemptResult[]> {
  const pending = await readPending();
  if (pending.length === 0) return [];

  const synced: AttemptResult[] = [];
  const remaining: PendingSubmission[] = [];

  for (const p of pending) {
    try {
      const result = await submitTest(p.attemptId, p.answers);
      synced.push(result);
      await clearAnswersLocal(p.attemptId);
    } catch {
      remaining.push(p); // still offline (or auth expired) — keep for next sync
    }
  }

  await AsyncStorage.setItem(PENDING_KEY, JSON.stringify(remaining));
  return synced;
}
