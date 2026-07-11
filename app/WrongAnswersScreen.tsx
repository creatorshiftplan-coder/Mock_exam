/**
 * WrongAnswersScreen — a "revision" window listing every question the user has
 * answered incorrectly, read from the local AsyncStorage cache.
 *
 * Drop this into the React Navigation stack (see BUILD_PROMPT.md deliverable
 * structure). It reads on focus so it always reflects the latest attempt.
 *
 * Usage in your navigator:
 *   <Stack.Screen name="WrongAnswers" component={WrongAnswersScreen} />
 * And pass the signed-in user's id via route params or your auth store:
 *   navigation.navigate('WrongAnswers', { userId: session.user.id })
 */

import React, { useCallback, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  FlatList,
  Pressable,
  RefreshControl,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import type { OptionKey, WrongAnswer } from '../types/wrongAnswers';
import {
  clearWrongAnswers,
  getWrongAnswers,
  removeWrongAnswer,
} from '../lib/wrongAnswersCache';

// If you use React Navigation, this hook re-runs the loader whenever the screen
// regains focus. It's imported lazily so this file still type-checks in
// isolation before the nav package is installed.
let useFocusEffect: (cb: () => void) => void;
try {
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  useFocusEffect = require('@react-navigation/native').useFocusEffect;
} catch {
  // Fallback: run once on mount if navigation isn't wired up yet.
  useFocusEffect = (cb: () => void) => React.useEffect(cb, []);
}

interface Props {
  /** Supabase user id; falls back to the shared 'anon' bucket if omitted. */
  userId?: string | null;
  route?: { params?: { userId?: string | null } };
}

export default function WrongAnswersScreen({ userId, route }: Props) {
  const uid = userId ?? route?.params?.userId ?? null;

  const [answers, setAnswers] = useState<WrongAnswer[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [subjectFilter, setSubjectFilter] = useState<string | null>(null);

  const load = useCallback(async () => {
    const data = await getWrongAnswers(uid);
    setAnswers(data);
    setLoading(false);
    setRefreshing(false);
  }, [uid]);

  useFocusEffect(
    useCallback(() => {
      let active = true;
      getWrongAnswers(uid).then((data) => {
        if (!active) return;
        setAnswers(data);
        setLoading(false);
      });
      return () => {
        active = false;
      };
    }, [uid]),
  );

  const subjects = useMemo(() => {
    const set = new Set(answers.map((a) => a.subject));
    return Array.from(set).sort();
  }, [answers]);

  const visible = useMemo(
    () =>
      subjectFilter
        ? answers.filter((a) => a.subject === subjectFilter)
        : answers,
    [answers, subjectFilter],
  );

  const onRefresh = useCallback(() => {
    setRefreshing(true);
    load();
  }, [load]);

  const onRemove = useCallback(
    (questionId: string) => {
      removeWrongAnswer(questionId, uid).then(setAnswers);
    },
    [uid],
  );

  const onClearAll = useCallback(() => {
    Alert.alert(
      'Clear all saved answers?',
      'This removes every wrong answer stored on this device. It cannot be undone.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Clear all',
          style: 'destructive',
          onPress: () => clearWrongAnswers(uid).then(() => setAnswers([])),
        },
      ],
    );
  }, [uid]);

  if (loading) {
    return (
      <View style={styles.center}>
        <ActivityIndicator size="large" />
      </View>
    );
  }

  return (
    <View style={styles.container}>
      <View style={styles.header}>
        <Text style={styles.title}>Wrong Answers</Text>
        <Text style={styles.subtitle}>
          {answers.length} saved for revision
        </Text>
      </View>

      {subjects.length > 1 && (
        <FlatList
          horizontal
          showsHorizontalScrollIndicator={false}
          data={[null, ...subjects]}
          keyExtractor={(s) => s ?? 'all'}
          style={styles.filterBar}
          contentContainerStyle={styles.filterBarContent}
          renderItem={({ item }) => {
            const active = subjectFilter === item;
            return (
              <Pressable
                onPress={() => setSubjectFilter(item)}
                style={[styles.chip, active && styles.chipActive]}
              >
                <Text style={[styles.chipText, active && styles.chipTextActive]}>
                  {item ?? 'All'}
                </Text>
              </Pressable>
            );
          }}
        />
      )}

      <FlatList
        data={visible}
        keyExtractor={(item) => item.questionId}
        contentContainerStyle={
          visible.length === 0 ? styles.emptyWrap : styles.listContent
        }
        refreshControl={
          <RefreshControl refreshing={refreshing} onRefresh={onRefresh} />
        }
        ListEmptyComponent={
          <View style={styles.center}>
            <Text style={styles.emptyTitle}>Nothing here yet 🎉</Text>
            <Text style={styles.emptyBody}>
              Wrong answers from your tests will be saved here automatically for
              revision.
            </Text>
          </View>
        }
        renderItem={({ item }) => (
          <WrongAnswerCard answer={item} onRemove={() => onRemove(item.questionId)} />
        )}
      />

      {answers.length > 0 && (
        <Pressable style={styles.clearBtn} onPress={onClearAll}>
          <Text style={styles.clearBtnText}>Clear all</Text>
        </Pressable>
      )}
    </View>
  );
}

function WrongAnswerCard({
  answer,
  onRemove,
}: {
  answer: WrongAnswer;
  onRemove: () => void;
}) {
  const optionKeys: OptionKey[] = ['A', 'B', 'C', 'D'];
  return (
    <View style={styles.card}>
      <View style={styles.cardHeaderRow}>
        <Text style={styles.badge}>{answer.subject}</Text>
        {answer.topic ? <Text style={styles.topic}>{answer.topic}</Text> : null}
      </View>

      <Text style={styles.question}>{answer.questionText}</Text>

      {optionKeys.map((key) => {
        const isCorrect = key === answer.correctOption;
        const isPicked = key === answer.selectedOption;
        return (
          <View
            key={key}
            style={[
              styles.option,
              isCorrect && styles.optionCorrect,
              isPicked && !isCorrect && styles.optionWrong,
            ]}
          >
            <Text style={styles.optionKey}>{key}</Text>
            <Text style={styles.optionText}>{answer.options[key]}</Text>
            {isCorrect ? <Text style={styles.tickCorrect}>✓ correct</Text> : null}
            {isPicked && !isCorrect ? (
              <Text style={styles.tickWrong}>✗ you</Text>
            ) : null}
          </View>
        );
      })}

      {answer.explanation ? (
        <View style={styles.explanationBox}>
          <Text style={styles.explanationLabel}>Explanation</Text>
          <Text style={styles.explanationText}>{answer.explanation}</Text>
        </View>
      ) : null}

      <View style={styles.cardFooter}>
        {answer.testTitle ? (
          <Text style={styles.fromTest}>from {answer.testTitle}</Text>
        ) : (
          <View />
        )}
        <Pressable onPress={onRemove} hitSlop={8}>
          <Text style={styles.learned}>Mark as learned</Text>
        </Pressable>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#f5f6f8' },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 24 },
  header: { paddingHorizontal: 16, paddingTop: 16, paddingBottom: 8 },
  title: { fontSize: 24, fontWeight: '700', color: '#111' },
  subtitle: { fontSize: 13, color: '#666', marginTop: 2 },

  filterBar: { flexGrow: 0, marginBottom: 4 },
  filterBarContent: { paddingHorizontal: 16, gap: 8 },
  chip: {
    paddingHorizontal: 14,
    paddingVertical: 6,
    borderRadius: 999,
    backgroundColor: '#e6e8eb',
  },
  chipActive: { backgroundColor: '#2563eb' },
  chipText: { fontSize: 13, color: '#333', fontWeight: '500' },
  chipTextActive: { color: '#fff' },

  listContent: { padding: 16, gap: 12, paddingBottom: 88 },
  emptyWrap: { flexGrow: 1 },
  emptyTitle: { fontSize: 18, fontWeight: '700', color: '#333', marginBottom: 6 },
  emptyBody: { fontSize: 14, color: '#777', textAlign: 'center', lineHeight: 20 },

  card: {
    backgroundColor: '#fff',
    borderRadius: 14,
    padding: 16,
    shadowColor: '#000',
    shadowOpacity: 0.05,
    shadowRadius: 8,
    shadowOffset: { width: 0, height: 2 },
    elevation: 2,
  },
  cardHeaderRow: { flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 8 },
  badge: {
    fontSize: 11,
    fontWeight: '700',
    color: '#2563eb',
    backgroundColor: '#e8effe',
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 6,
    overflow: 'hidden',
  },
  topic: { fontSize: 12, color: '#888' },
  question: { fontSize: 15, fontWeight: '600', color: '#111', marginBottom: 12, lineHeight: 21 },

  option: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingVertical: 8,
    paddingHorizontal: 10,
    borderRadius: 8,
    marginBottom: 6,
    backgroundColor: '#f7f8fa',
  },
  optionCorrect: { backgroundColor: '#e7f6ec' },
  optionWrong: { backgroundColor: '#fdeaea' },
  optionKey: { fontWeight: '700', color: '#555', width: 16 },
  optionText: { flex: 1, color: '#222', fontSize: 14 },
  tickCorrect: { fontSize: 11, color: '#1a8a4a', fontWeight: '700' },
  tickWrong: { fontSize: 11, color: '#c0392b', fontWeight: '700' },

  explanationBox: {
    marginTop: 6,
    padding: 10,
    borderRadius: 8,
    backgroundColor: '#fffaf0',
    borderLeftWidth: 3,
    borderLeftColor: '#f0b400',
  },
  explanationLabel: { fontSize: 11, fontWeight: '700', color: '#b07d00', marginBottom: 2 },
  explanationText: { fontSize: 13, color: '#5a4a20', lineHeight: 19 },

  cardFooter: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginTop: 12,
  },
  fromTest: { fontSize: 12, color: '#999' },
  learned: { fontSize: 13, fontWeight: '600', color: '#2563eb' },

  clearBtn: {
    position: 'absolute',
    bottom: 20,
    alignSelf: 'center',
    backgroundColor: '#fff',
    borderWidth: 1,
    borderColor: '#e0433a',
    paddingHorizontal: 24,
    paddingVertical: 10,
    borderRadius: 999,
    shadowColor: '#000',
    shadowOpacity: 0.1,
    shadowRadius: 6,
    elevation: 3,
  },
  clearBtnText: { color: '#e0433a', fontWeight: '700', fontSize: 14 },
});
