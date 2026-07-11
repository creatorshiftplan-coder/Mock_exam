import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Alert,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';

import { submitTest } from '../lib/queries';
import { clearAnswersLocal, queuePendingSubmission } from '../lib/offline';
import { useTestSession } from '../lib/store';
import type { RootStackParamList } from './navigation';
import type { Option } from '../types';
import { colors, formatSeconds } from './theme';

type Props = NativeStackScreenProps<RootStackParamList, 'TestTaking'>;

const OPTIONS: Option[] = ['A', 'B', 'C', 'D'];

export default function TestTakingScreen({ navigation }: Props) {
  const {
    attemptId,
    test,
    questions,
    deadlineMs,
    currentIndex,
    selected,
    marked,
    goTo,
    selectOption,
    toggleMarked,
    buildAnswers,
    endSession,
  } = useTestSession();

  const [remaining, setRemaining] = useState(() =>
    deadlineMs ? Math.max(0, Math.round((deadlineMs - Date.now()) / 1000)) : 0
  );
  const [gridVisible, setGridVisible] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const submittedRef = useRef(false);

  const doSubmit = useCallback(
    async (auto: boolean) => {
      if (submittedRef.current || !attemptId) return;
      submittedRef.current = true;
      setSubmitting(true);
      const answers = buildAnswers();
      try {
        // Scoring + timer validation happen entirely server-side.
        const result = await submitTest(attemptId, answers);
        await clearAnswersLocal(attemptId);
        endSession();
        navigation.replace('Results', { attemptId, result });
      } catch (e) {
        // Offline (or transient) failure: queue and retry on reconnect.
        // The server timer keeps running; a late sync gets clamped by submit_test.
        await queuePendingSubmission(attemptId, answers);
        endSession();
        Alert.alert(
          auto ? 'Time up — saved offline' : 'Saved offline',
          'Could not reach the server. Your answers are stored on this device and will be submitted automatically when you are back online.'
        );
        navigation.popToTop();
      } finally {
        setSubmitting(false);
      }
    },
    [attemptId, buildAnswers, endSession, navigation]
  );

  // Display countdown (server-authoritative deadline, skew-corrected).
  useEffect(() => {
    if (!deadlineMs) return;
    const tick = () => {
      const left = Math.max(0, Math.round((deadlineMs - Date.now()) / 1000));
      setRemaining(left);
      if (left <= 0) void doSubmit(true);
    };
    tick();
    const id = setInterval(tick, 1000);
    return () => clearInterval(id);
  }, [deadlineMs, doSubmit]);

  if (!test || !attemptId || questions.length === 0) {
    // Session was cleared (e.g. after submit) — nothing to render.
    return null;
  }

  const q = questions[currentIndex];
  if (!q) return null;

  const answeredCount = questions.filter((qq) => selected[qq.id]).length;
  const optionText: Record<Option, string> = {
    A: q.option_a,
    B: q.option_b,
    C: q.option_c,
    D: q.option_d,
  };

  const confirmSubmit = () => {
    const unanswered = questions.length - answeredCount;
    Alert.alert(
      'Submit test?',
      unanswered > 0
        ? `${unanswered} question${unanswered === 1 ? '' : 's'} still unanswered. Unattempted questions score 0 (no negative marking).`
        : 'All questions answered.',
      [
        { text: 'Keep going', style: 'cancel' },
        { text: 'Submit', style: 'destructive', onPress: () => void doSubmit(false) },
      ]
    );
  };

  return (
    <View style={styles.flex}>
      {/* Header: timer + progress + navigator toggle */}
      <View style={styles.topBar}>
        <View style={[styles.timerPill, remaining <= 60 && styles.timerDanger]}>
          <Text style={[styles.timerText, remaining <= 60 && styles.timerTextDanger]}>
            ⏱ {formatSeconds(remaining)}
          </Text>
        </View>
        <Text style={styles.progressText}>
          {answeredCount}/{questions.length} answered
        </Text>
        <Pressable style={styles.gridButton} onPress={() => setGridVisible(true)}>
          <Text style={styles.gridButtonText}>Grid</Text>
        </Pressable>
      </View>

      <ScrollView style={styles.flex} contentContainerStyle={styles.body}>
        <View style={styles.questionMeta}>
          <Text style={styles.questionNumber}>
            Q{currentIndex + 1} of {questions.length}
          </Text>
          {(q.exam_name || q.topic) && (
            <Text style={styles.questionSource}>
              {[q.topic, q.exam_name, q.exam_year].filter(Boolean).join(' · ')}
            </Text>
          )}
        </View>

        <Text style={styles.questionText}>{q.question_text}</Text>

        {OPTIONS.map((opt) => {
          const isSelected = selected[q.id] === opt;
          return (
            <Pressable
              key={opt}
              style={[styles.option, isSelected && styles.optionSelected]}
              onPress={() => selectOption(q.id, isSelected ? null : opt)}
            >
              <View style={[styles.optionBadge, isSelected && styles.optionBadgeSelected]}>
                <Text style={[styles.optionBadgeText, isSelected && styles.optionBadgeTextSelected]}>
                  {opt}
                </Text>
              </View>
              <Text style={[styles.optionText, isSelected && styles.optionTextSelected]}>
                {optionText[opt]}
              </Text>
            </Pressable>
          );
        })}

        <Pressable style={styles.markButton} onPress={() => toggleMarked(q.id)}>
          <Text style={[styles.markText, marked[q.id] && styles.markTextActive]}>
            {marked[q.id] ? '★ Marked for review' : '☆ Mark for review'}
          </Text>
        </Pressable>
      </ScrollView>

      {/* Footer: prev / submit / next */}
      <View style={styles.footer}>
        <Pressable
          style={[styles.navButton, currentIndex === 0 && styles.navDisabled]}
          onPress={() => goTo(currentIndex - 1)}
          disabled={currentIndex === 0}
        >
          <Text style={styles.navButtonText}>‹ Prev</Text>
        </Pressable>
        <Pressable
          style={[styles.submitButton, submitting && styles.navDisabled]}
          onPress={confirmSubmit}
          disabled={submitting}
        >
          <Text style={styles.submitText}>{submitting ? 'Submitting…' : 'Submit'}</Text>
        </Pressable>
        <Pressable
          style={[styles.navButton, currentIndex === questions.length - 1 && styles.navDisabled]}
          onPress={() => goTo(currentIndex + 1)}
          disabled={currentIndex === questions.length - 1}
        >
          <Text style={styles.navButtonText}>Next ›</Text>
        </Pressable>
      </View>

      {/* Question navigator grid */}
      <Modal visible={gridVisible} animationType="slide" transparent>
        <View style={styles.modalOverlay}>
          <View style={styles.modalCard}>
            <Text style={styles.modalTitle}>Question Navigator</Text>
            <View style={styles.legendRow}>
              <Legend color={colors.successBg} label="Answered" />
              <Legend color={colors.warningBg} label="Marked" />
              <Legend color={colors.neutralBg} label="Unanswered" />
            </View>
            <ScrollView contentContainerStyle={styles.gridWrap}>
              {questions.map((qq, i) => {
                const isAnswered = !!selected[qq.id];
                const isMarked = !!marked[qq.id];
                const isCurrent = i === currentIndex;
                return (
                  <Pressable
                    key={qq.id}
                    style={[
                      styles.gridCell,
                      isAnswered && styles.cellAnswered,
                      isMarked && styles.cellMarked,
                      isCurrent && styles.cellCurrent,
                    ]}
                    onPress={() => {
                      goTo(i);
                      setGridVisible(false);
                    }}
                  >
                    <Text style={styles.cellText}>{i + 1}</Text>
                  </Pressable>
                );
              })}
            </ScrollView>
            <Pressable style={styles.modalClose} onPress={() => setGridVisible(false)}>
              <Text style={styles.modalCloseText}>Close</Text>
            </Pressable>
          </View>
        </View>
      </Modal>
    </View>
  );
}

function Legend({ color, label }: { color: string; label: string }) {
  return (
    <View style={styles.legendItem}>
      <View style={[styles.legendSwatch, { backgroundColor: color }]} />
      <Text style={styles.legendText}>{label}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1, backgroundColor: colors.background },
  topBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingVertical: 10,
    backgroundColor: colors.card,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
  },
  timerPill: {
    backgroundColor: colors.neutralBg,
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 999,
  },
  timerDanger: { backgroundColor: colors.dangerBg },
  timerText: { fontWeight: '800', color: colors.text, fontVariant: ['tabular-nums'] },
  timerTextDanger: { color: colors.danger },
  progressText: { color: colors.textMuted, fontWeight: '600', fontSize: 13 },
  gridButton: {
    borderWidth: 1,
    borderColor: colors.primary,
    borderRadius: 8,
    paddingHorizontal: 12,
    paddingVertical: 6,
  },
  gridButtonText: { color: colors.primary, fontWeight: '700' },
  body: { padding: 20, paddingBottom: 32 },
  questionMeta: { flexDirection: 'row', justifyContent: 'space-between', marginBottom: 10 },
  questionNumber: { fontWeight: '800', color: colors.primary, fontSize: 14 },
  questionSource: { color: colors.textMuted, fontSize: 12 },
  questionText: { fontSize: 17, lineHeight: 26, color: colors.text, marginBottom: 20 },
  option: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: colors.card,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 12,
    padding: 14,
    marginBottom: 10,
  },
  optionSelected: { borderColor: colors.primary, backgroundColor: '#eff6ff' },
  optionBadge: {
    width: 30,
    height: 30,
    borderRadius: 15,
    backgroundColor: colors.neutralBg,
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 12,
  },
  optionBadgeSelected: { backgroundColor: colors.primary },
  optionBadgeText: { fontWeight: '800', color: colors.textMuted },
  optionBadgeTextSelected: { color: '#fff' },
  optionText: { flex: 1, fontSize: 15, color: colors.text, lineHeight: 22 },
  optionTextSelected: { color: colors.primaryDark, fontWeight: '600' },
  markButton: { marginTop: 6, alignSelf: 'flex-start' },
  markText: { color: colors.textMuted, fontWeight: '600', fontSize: 14 },
  markTextActive: { color: colors.warning },
  footer: {
    flexDirection: 'row',
    gap: 10,
    padding: 14,
    backgroundColor: colors.card,
    borderTopWidth: 1,
    borderTopColor: colors.border,
  },
  navButton: {
    flex: 1,
    paddingVertical: 13,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: colors.border,
    alignItems: 'center',
    backgroundColor: colors.card,
  },
  navDisabled: { opacity: 0.4 },
  navButtonText: { fontWeight: '700', color: colors.text },
  submitButton: {
    flex: 1.2,
    paddingVertical: 13,
    borderRadius: 10,
    backgroundColor: colors.success,
    alignItems: 'center',
  },
  submitText: { color: '#fff', fontWeight: '800' },
  modalOverlay: { flex: 1, backgroundColor: 'rgba(15,23,42,0.5)', justifyContent: 'flex-end' },
  modalCard: {
    backgroundColor: colors.card,
    borderTopLeftRadius: 20,
    borderTopRightRadius: 20,
    padding: 20,
    maxHeight: '75%',
  },
  modalTitle: { fontSize: 18, fontWeight: '800', color: colors.text, marginBottom: 12 },
  legendRow: { flexDirection: 'row', gap: 16, marginBottom: 14 },
  legendItem: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  legendSwatch: { width: 14, height: 14, borderRadius: 4, borderWidth: 1, borderColor: colors.border },
  legendText: { fontSize: 12, color: colors.textMuted },
  gridWrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, paddingBottom: 8 },
  gridCell: {
    width: 44,
    height: 44,
    borderRadius: 8,
    backgroundColor: colors.neutralBg,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: colors.border,
  },
  cellAnswered: { backgroundColor: colors.successBg, borderColor: colors.success },
  cellMarked: { backgroundColor: colors.warningBg, borderColor: colors.warning },
  cellCurrent: { borderWidth: 2, borderColor: colors.primary },
  cellText: { fontWeight: '700', color: colors.text },
  modalClose: {
    marginTop: 10,
    backgroundColor: colors.primary,
    borderRadius: 10,
    paddingVertical: 12,
    alignItems: 'center',
  },
  modalCloseText: { color: '#fff', fontWeight: '700' },
});
