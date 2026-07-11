# Wrong Answers — local cache feature

A "revision" window that saves every question the user answered incorrectly to
**local storage (AsyncStorage)** and lists them for later review. Fully
client-side; no backend changes required.

## Files

| File | Purpose |
|------|---------|
| `types/wrongAnswers.ts` | `WrongAnswer` / `WrongAnswersCache` types |
| `lib/wrongAnswersCache.ts` | AsyncStorage read/write/dedupe + `submit_test` adapter |
| `app/WrongAnswersScreen.tsx` | The screen (list, subject filter, per-item "mark as learned", clear all) |

## Dependency

This uses the local KV store already named in `BUILD_PROMPT.md`:

```bash
npx expo install @react-native-async-storage/async-storage
```

## Wiring it up

**1. Save wrong answers when a test is scored.** In the Results screen, right
after `submit_test` returns, call the adapter:

```ts
import { cacheWrongAnswersFromResult } from '../lib/wrongAnswersCache';

await cacheWrongAnswersFromResult(
  {
    testId: result.test_id,
    testTitle: result.title,
    reviewed: result.reviewed, // array of { question_id, correct_option, selected_option, is_correct, ... }
  },
  session.user.id,
);
```

Only wrong, *attempted* questions are stored, de-duplicated by `questionId`.

**2. Add the screen to your React Navigation stack:**

```tsx
import WrongAnswersScreen from './app/WrongAnswersScreen';

<Stack.Screen name="WrongAnswers" component={WrongAnswersScreen} />
```

Navigate with the signed-in user id so each account gets its own bucket:

```ts
navigation.navigate('WrongAnswers', { userId: session.user.id });
```

## API

```ts
getWrongAnswers(userId?)                       // WrongAnswer[], newest first
saveWrongAnswers(items, userId?, opts?)        // upsert by questionId
removeWrongAnswer(questionId, userId?)         // "mark as learned"
clearWrongAnswers(userId?)                      // wipe
cacheWrongAnswersFromResult({...}, userId?)     // submit_test result -> cache
```

## Notes

- Storage keys are namespaced per user (`pyq:wrongAnswers:<userId>`), so
  switching accounts never leaks answers. Guests use an `anon` bucket.
- The cache is a convenience mirror, **not** a source of truth — real scoring
  and correct answers still come from the server `submit_test` RPC.
- Corrupt/legacy payloads are handled gracefully (never crashes the screen).
