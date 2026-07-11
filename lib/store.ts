// Zustand store for the active test session. Holds the fixed question set,
// the user's working answers, mark-for-review flags, and per-question time
// tracking. The countdown itself is derived from the SERVER-set started_at —
// the store only mirrors it for display.

import { create } from 'zustand';
import type { AnswerInput, Option, StartTestResponse, TestQuestion, TestSummary } from '../types';
import { saveAnswersLocal, type CachedAnswerState } from './offline';

interface TestSessionState {
  attemptId: string | null;
  test: TestSummary | null;
  questions: TestQuestion[];
  /** Deadline in *client* epoch ms, corrected for server clock skew. */
  deadlineMs: number | null;

  currentIndex: number;
  selected: Record<string, Option | null>;
  marked: Record<string, boolean>;
  timeSpent: Record<string, number>;

  /** Epoch ms when the current question was entered (for time tracking). */
  enteredAtMs: number;

  beginSession: (payload: StartTestResponse, cached?: CachedAnswerState | null) => void;
  goTo: (index: number) => void;
  selectOption: (questionId: string, option: Option | null) => void;
  toggleMarked: (questionId: string) => void;
  buildAnswers: () => AnswerInput[];
  endSession: () => void;
}

function flushTimeSpent(state: TestSessionState): Record<string, number> {
  const q = state.questions[state.currentIndex];
  if (!q) return state.timeSpent;
  const delta = Math.max(0, Math.round((Date.now() - state.enteredAtMs) / 1000));
  return { ...state.timeSpent, [q.id]: (state.timeSpent[q.id] ?? 0) + delta };
}

function persist(state: TestSessionState, timeSpent?: Record<string, number>) {
  if (!state.attemptId) return;
  const snapshot: CachedAnswerState = {
    selected: state.selected,
    timeSpent: timeSpent ?? state.timeSpent,
    marked: Object.keys(state.marked).filter((id) => state.marked[id]),
    currentIndex: state.currentIndex,
  };
  void saveAnswersLocal(state.attemptId, snapshot);
}

export const useTestSession = create<TestSessionState>((set, get) => ({
  attemptId: null,
  test: null,
  questions: [],
  deadlineMs: null,
  currentIndex: 0,
  selected: {},
  marked: {},
  timeSpent: {},
  enteredAtMs: Date.now(),

  beginSession: (payload, cached) => {
    // Correct for client clock skew: the server told us both started_at and
    // its own "now", so the remaining time is exact regardless of the device clock.
    const startedAt = new Date(payload.attempt.started_at).getTime();
    const serverNow = new Date(payload.server_now).getTime();
    const skew = Date.now() - serverNow;
    const deadlineMs = startedAt + payload.test.time_limit_seconds * 1000 + skew;

    set({
      attemptId: payload.attempt.id,
      test: payload.test,
      questions: payload.questions,
      deadlineMs,
      currentIndex: cached?.currentIndex ?? 0,
      selected: cached?.selected ?? {},
      marked: Object.fromEntries((cached?.marked ?? []).map((id) => [id, true])),
      timeSpent: cached?.timeSpent ?? {},
      enteredAtMs: Date.now(),
    });
  },

  goTo: (index) => {
    const state = get();
    if (index < 0 || index >= state.questions.length) return;
    const timeSpent = flushTimeSpent(state);
    set({ currentIndex: index, timeSpent, enteredAtMs: Date.now() });
    persist({ ...state, currentIndex: index }, timeSpent);
  },

  selectOption: (questionId, option) => {
    const state = get();
    const selected = { ...state.selected, [questionId]: option };
    set({ selected });
    persist({ ...state, selected });
  },

  toggleMarked: (questionId) => {
    const state = get();
    const marked = { ...state.marked, [questionId]: !state.marked[questionId] };
    set({ marked });
    persist({ ...state, marked });
  },

  buildAnswers: () => {
    const state = get();
    const timeSpent = flushTimeSpent(state);
    set({ timeSpent, enteredAtMs: Date.now() });
    return state.questions.map((q) => ({
      question_id: q.id,
      selected_option: state.selected[q.id] ?? null,
      time_spent_seconds: timeSpent[q.id] ?? 0,
    }));
  },

  endSession: () =>
    set({
      attemptId: null,
      test: null,
      questions: [],
      deadlineMs: null,
      currentIndex: 0,
      selected: {},
      marked: {},
      timeSpent: {},
    }),
}));
