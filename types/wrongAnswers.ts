/**
 * Types for the locally-cached "wrong answers" feature.
 *
 * These mirror the question/answer shape returned by the `submit_test` RPC
 * (see BUILD_PROMPT.md) but are trimmed to only what the review UI needs.
 */

export type OptionKey = 'A' | 'B' | 'C' | 'D';

/** A single question the user got wrong, snapshotted for offline review. */
export interface WrongAnswer {
  /** questions.id (uuid) — used as the dedupe key within a user's cache. */
  questionId: string;
  questionText: string;
  options: Record<OptionKey, string>;
  /** The correct choice, revealed post-submit only. */
  correctOption: OptionKey;
  /** What the user picked. `null` means unattempted (kept out of the cache by default). */
  selectedOption: OptionKey | null;
  explanation?: string | null;
  subject: string;
  topic?: string | null;
  /** Where this question came from, for grouping/labelling in the UI. */
  testId: string;
  testTitle?: string | null;
  /** Epoch millis when this row was saved locally. */
  savedAt: number;
}

/** The wrapper we persist under a single AsyncStorage key. */
export interface WrongAnswersCache {
  /** Schema version so we can migrate the stored shape later without data loss. */
  version: number;
  answers: WrongAnswer[];
}
