import React, { useEffect, useState } from 'react';
import {
  ActivityIndicator,
  FlatList,
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';

import { getAttemptResult } from '../lib/queries';
import type { RootStackParamList } from './navigation';
import type { AttemptResult, Option, ReviewItem } from '../types';
import { colors, formatSeconds } from './theme';

type Props = NativeStackScreenProps<RootStackParamList, 'Results'>;

export default function ResultsScreen({ route, navigation }: Props) {
  const { attemptId } = route.params;
  const [result, setResult] = useState<AttemptResult | null>(route.params.result ?? null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (result) return;
    getAttemptResult(attemptId)
      .then(setResult)
      .catch((e) => setError(e instanceof Error ? e.message : 'Failed to load result'));
  }, [attemptId, result]);

  if (error) {
    return (
      <View style={styles.center}>
        <Text style={styles.errorText}>{error}</Text>
        <Pressable style={styles.homeButton} onPress={() => navigation.popToTop()}>
          <Text style={styles.homeButtonText}>Back to Home</Text>
        </Pressable>
      </View>
    );
  }
  if (!result) {
    return (
      <View style={styles.center}>
        <ActivityIndicator size="large" color={colors.primary} />
      </View>
    );
  }

  const accuracy =
    result.correct_count + result.wrong_count > 0
      ? Math.round((result.correct_count / (result.correct_count + result.wrong_count)) * 100)
      : 0;

  return (
    <FlatList
      style={styles.flex}
      contentContainerStyle={styles.container}
      data={result.review}
      keyExtractor={(item) => item.question_id}
      ListHeaderComponent={
        <View>
          <View style={styles.scoreCard}>
            <Text style={styles.testTitle}>{result.test_title}</Text>
            <Text style={styles.scoreValue}>
              {result.score} <Text style={styles.scoreMax}>/ {result.max_score}</Text>
            </Text>
            {result.rank != null && <Text style={styles.rankText}>Rank #{result.rank}</Text>}

            <View style={styles.statRow}>
              <Stat label="Correct" value={result.correct_count} color={colors.success} />
              <Stat label="Wrong" value={result.wrong_count} color={colors.danger} />
              <Stat label="Skipped" value={result.unattempted_count} color={colors.textMuted} />
              <Stat label="Accuracy" value={`${accuracy}%`} color={colors.primary} />
            </View>

            <Text style={styles.timeText}>
              Time: {formatSeconds(result.time_taken_seconds)} of{' '}
              {formatSeconds(result.time_limit_seconds)} · +{result.marks_correct} / −
              {result.negative_marks}
            </Text>

            <View style={styles.actionRow}>
              <Pressable
                style={styles.leaderboardButton}
                onPress={() =>
                  navigation.navigate('Leaderboard', {
                    testId: result.test_id,
                    testTitle: result.test_title,
                  })
                }
              >
                <Text style={styles.leaderboardButtonText}>View Leaderboard</Text>
              </Pressable>
              <Pressable style={styles.homeButton} onPress={() => navigation.popToTop()}>
                <Text style={styles.homeButtonText}>New Test</Text>
              </Pressable>
            </View>
          </View>
          <Text style={styles.reviewHeading}>Question Review</Text>
        </View>
      }
      renderItem={({ item }) => <ReviewCard item={item} />}
    />
  );
}

function Stat({ label, value, color }: { label: string; value: number | string; color: string }) {
  return (
    <View style={styles.stat}>
      <Text style={[styles.statValue, { color }]}>{value}</Text>
      <Text style={styles.statLabel}>{label}</Text>
    </View>
  );
}

const OPTIONS: Option[] = ['A', 'B', 'C', 'D'];

function ReviewCard({ item }: { item: ReviewItem }) {
  const optionText: Record<Option, string> = {
    A: item.option_a,
    B: item.option_b,
    C: item.option_c,
    D: item.option_d,
  };
  const verdict =
    item.selected_option == null ? 'Unattempted' : item.is_correct ? 'Correct' : 'Wrong';
  const verdictColor =
    item.selected_option == null
      ? colors.textMuted
      : item.is_correct
        ? colors.success
        : colors.danger;

  return (
    <View style={styles.reviewCard}>
      <View style={styles.reviewHeader}>
        <Text style={styles.reviewNumber}>Q{item.question_order}</Text>
        <Text style={[styles.reviewVerdict, { color: verdictColor }]}>{verdict}</Text>
      </View>
      <Text style={styles.reviewQuestion}>{item.question_text}</Text>

      {OPTIONS.map((opt) => {
        const isCorrect = item.correct_option === opt;
        const isChosen = item.selected_option === opt;
        return (
          <View
            key={opt}
            style={[
              styles.reviewOption,
              isCorrect && styles.reviewOptionCorrect,
              isChosen && !isCorrect && styles.reviewOptionWrong,
            ]}
          >
            <Text style={styles.reviewOptionLabel}>
              {opt}. {isCorrect ? '✓ ' : isChosen ? '✗ ' : ''}
            </Text>
            <Text style={styles.reviewOptionText}>{optionText[opt]}</Text>
          </View>
        );
      })}

      {item.explanation && (
        <View style={styles.explanationBox}>
          <Text style={styles.explanationTitle}>Explanation</Text>
          <Text style={styles.explanationText}>{item.explanation}</Text>
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1, backgroundColor: colors.background },
  container: { padding: 16, paddingBottom: 40 },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 24 },
  errorText: { color: colors.danger, marginBottom: 16, textAlign: 'center' },
  scoreCard: {
    backgroundColor: colors.card,
    borderRadius: 16,
    padding: 20,
    borderWidth: 1,
    borderColor: colors.border,
    alignItems: 'center',
  },
  testTitle: { fontSize: 14, color: colors.textMuted, fontWeight: '600', marginBottom: 8 },
  scoreValue: { fontSize: 44, fontWeight: '900', color: colors.text },
  scoreMax: { fontSize: 20, color: colors.textMuted, fontWeight: '600' },
  rankText: { marginTop: 4, fontSize: 16, fontWeight: '800', color: colors.primary },
  statRow: { flexDirection: 'row', marginTop: 18, width: '100%' },
  stat: { flex: 1, alignItems: 'center' },
  statValue: { fontSize: 20, fontWeight: '800' },
  statLabel: { fontSize: 12, color: colors.textMuted, marginTop: 2 },
  timeText: { marginTop: 14, fontSize: 13, color: colors.textMuted },
  actionRow: { flexDirection: 'row', gap: 10, marginTop: 18, width: '100%' },
  leaderboardButton: {
    flex: 1,
    backgroundColor: colors.primary,
    borderRadius: 10,
    paddingVertical: 13,
    alignItems: 'center',
  },
  leaderboardButtonText: { color: '#fff', fontWeight: '700' },
  homeButton: {
    flex: 1,
    borderWidth: 1,
    borderColor: colors.primary,
    borderRadius: 10,
    paddingVertical: 13,
    alignItems: 'center',
  },
  homeButtonText: { color: colors.primary, fontWeight: '700' },
  reviewHeading: { fontSize: 18, fontWeight: '800', color: colors.text, marginTop: 24, marginBottom: 12 },
  reviewCard: {
    backgroundColor: colors.card,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: colors.border,
    padding: 16,
    marginBottom: 12,
  },
  reviewHeader: { flexDirection: 'row', justifyContent: 'space-between', marginBottom: 8 },
  reviewNumber: { fontWeight: '800', color: colors.primary },
  reviewVerdict: { fontWeight: '800', fontSize: 13 },
  reviewQuestion: { fontSize: 15, lineHeight: 22, color: colors.text, marginBottom: 12 },
  reviewOption: {
    flexDirection: 'row',
    padding: 10,
    borderRadius: 8,
    marginBottom: 6,
    backgroundColor: colors.neutralBg,
  },
  reviewOptionCorrect: { backgroundColor: colors.successBg },
  reviewOptionWrong: { backgroundColor: colors.dangerBg },
  reviewOptionLabel: { fontWeight: '800', color: colors.text, marginRight: 4 },
  reviewOptionText: { flex: 1, color: colors.text, lineHeight: 20 },
  explanationBox: {
    marginTop: 8,
    backgroundColor: '#eff6ff',
    borderRadius: 8,
    padding: 12,
  },
  explanationTitle: { fontWeight: '800', color: colors.primaryDark, marginBottom: 4, fontSize: 13 },
  explanationText: { color: colors.text, lineHeight: 20, fontSize: 14 },
});
