import type { AttemptResult } from '../types';

// Plain React Navigation stack (NOT Expo Router) — /app is just a screens folder.
export type RootStackParamList = {
  TestConfig: undefined;
  TestTaking: undefined;
  // result is passed straight after submit to avoid a refetch; when the screen
  // is reached without it (deep link / back nav), it fetches by attemptId.
  Results: { attemptId: string; result?: AttemptResult };
  Leaderboard: { testId: string; testTitle?: string };
};
