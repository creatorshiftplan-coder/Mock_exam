// Types mirroring the Supabase schema and RPC payloads.
// Note: pre-submit question payloads deliberately have NO correct_option —
// the server never sends it until the attempt is submitted.

export type Difficulty = 'easy' | 'medium' | 'hard';
export type TestDifficulty = Difficulty | 'mixed';
export type Option = 'A' | 'B' | 'C' | 'D';
export type AttemptStatus = 'in_progress' | 'submitted' | 'abandoned';

export interface Profile {
  id: string;
  display_name: string | null;
  created_at: string;
}

/** Question as served by start_test — no answer data. */
export interface TestQuestion {
  id: string;
  question_order: number;
  question_text: string;
  option_a: string;
  option_b: string;
  option_c: string;
  option_d: string;
  subject: string;
  topic: string | null;
  difficulty: Difficulty;
  exam_name: string | null;
  exam_year: number | null;
}

export interface TestSummary {
  id: string;
  title: string;
  subject: string | null;
  difficulty: TestDifficulty | null;
  num_questions: number;
  time_limit_seconds: number;
  marks_correct: number;
  negative_marks: number;
}

export interface AttemptSummary {
  id: string;
  test_id: string;
  started_at: string;
  status: AttemptStatus;
}

export interface StartTestResponse {
  attempt: AttemptSummary;
  test: TestSummary;
  questions: TestQuestion[];
  /** Server clock at response time — used to correct client clock skew for the display countdown. */
  server_now: string;
}

/** One entry of the p_answers array sent to submit_test. */
export interface AnswerInput {
  question_id: string;
  selected_option: Option | null;
  time_spent_seconds: number;
}

/** Post-submit review row — correct_option/explanation revealed only here. */
export interface ReviewItem {
  question_id: string;
  question_order: number;
  question_text: string;
  option_a: string;
  option_b: string;
  option_c: string;
  option_d: string;
  correct_option: Option;
  explanation: string | null;
  selected_option: Option | null;
  is_correct: boolean | null;
  time_spent_seconds: number | null;
}

export interface AttemptResult {
  attempt_id: string;
  test_id: string;
  test_title: string;
  score: number;
  max_score: number;
  correct_count: number;
  wrong_count: number;
  unattempted_count: number;
  time_taken_seconds: number;
  time_limit_seconds: number;
  marks_correct: number;
  negative_marks: number;
  rank: number | null;
  submitted_at: string;
  review: ReviewItem[];
}

export interface LeaderboardRow {
  rank: number;
  user_id: string;
  display_name: string;
  score: number;
  time_taken_seconds: number;
}

export interface TestConfig {
  subject: string;
  difficulty: TestDifficulty;
  numQuestions: number;
}
