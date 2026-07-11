import React, { useState } from 'react';
import { Alert, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';

import { signOut, startTest } from '../lib/queries';
import { loadAnswersLocal } from '../lib/offline';
import { useTestSession } from '../lib/store';
import type { RootStackParamList } from './navigation';
import type { TestDifficulty } from '../types';
import { colors, formatSeconds } from './theme';

type Props = NativeStackScreenProps<RootStackParamList, 'TestConfig'>;

const SUBJECTS = ['Reasoning', 'Quant', 'GK', 'English'];
const DIFFICULTIES: TestDifficulty[] = ['easy', 'medium', 'hard', 'mixed'];
const COUNTS = [10, 25, 50, 100];

export default function TestConfigScreen({ navigation }: Props) {
  const [subject, setSubject] = useState('Reasoning');
  const [difficulty, setDifficulty] = useState<TestDifficulty>('mixed');
  const [numQuestions, setNumQuestions] = useState(10);
  const [busy, setBusy] = useState(false);
  const beginSession = useTestSession((s) => s.beginSession);

  const start = async () => {
    setBusy(true);
    try {
      // The server reuses/creates the FIXED shared test for this config, so
      // everyone picking the same config competes on identical questions.
      const payload = await startTest({ subject, difficulty, numQuestions });
      // If this resumes an interrupted attempt, restore locally cached answers.
      const cached = await loadAnswersLocal(payload.attempt.id);
      beginSession(payload, cached);
      navigation.navigate('TestTaking');
    } catch (e) {
      Alert.alert('Could not start test', e instanceof Error ? e.message : 'Please try again.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <ScrollView style={styles.flex} contentContainerStyle={styles.container}>
      <Text style={styles.heading}>Configure your mock test</Text>
      <Text style={styles.sub}>
        Fixed shared paper per config — your rank compares you against everyone who took the exact
        same questions.
      </Text>

      <Text style={styles.label}>Subject</Text>
      <View style={styles.chipRow}>
        {SUBJECTS.map((s) => (
          <Chip key={s} label={s} active={subject === s} onPress={() => setSubject(s)} />
        ))}
      </View>

      <Text style={styles.label}>Difficulty</Text>
      <View style={styles.chipRow}>
        {DIFFICULTIES.map((d) => (
          <Chip
            key={d}
            label={d[0]?.toUpperCase() + d.slice(1)}
            active={difficulty === d}
            onPress={() => setDifficulty(d)}
          />
        ))}
      </View>

      <Text style={styles.label}>Number of questions</Text>
      <View style={styles.chipRow}>
        {COUNTS.map((n) => (
          <Chip key={n} label={String(n)} active={numQuestions === n} onPress={() => setNumQuestions(n)} />
        ))}
      </View>

      <View style={styles.summaryCard}>
        <Text style={styles.summaryText}>
          {numQuestions} questions · {formatSeconds(numQuestions * 60)} · +1 correct / −0.25 wrong
        </Text>
      </View>

      <Pressable style={[styles.startButton, busy && styles.disabled]} onPress={start} disabled={busy}>
        <Text style={styles.startText}>{busy ? 'Preparing test…' : 'Start Test'}</Text>
      </Pressable>

      <Pressable style={styles.signOut} onPress={() => void signOut()}>
        <Text style={styles.signOutText}>Sign out</Text>
      </Pressable>
    </ScrollView>
  );
}

function Chip({ label, active, onPress }: { label: string; active: boolean; onPress: () => void }) {
  return (
    <Pressable style={[styles.chip, active && styles.chipActive]} onPress={onPress}>
      <Text style={[styles.chipText, active && styles.chipTextActive]}>{label}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1, backgroundColor: colors.background },
  container: { padding: 20, paddingBottom: 40 },
  heading: { fontSize: 22, fontWeight: '800', color: colors.text },
  sub: { fontSize: 13, color: colors.textMuted, marginTop: 6, marginBottom: 8, lineHeight: 18 },
  label: { fontSize: 14, fontWeight: '700', color: colors.text, marginTop: 18, marginBottom: 8 },
  chipRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  chip: {
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.card,
  },
  chipActive: { backgroundColor: colors.primary, borderColor: colors.primary },
  chipText: { fontSize: 14, fontWeight: '600', color: colors.text },
  chipTextActive: { color: '#fff' },
  summaryCard: {
    marginTop: 24,
    backgroundColor: colors.neutralBg,
    borderRadius: 12,
    padding: 14,
    alignItems: 'center',
  },
  summaryText: { color: colors.textMuted, fontWeight: '600', fontSize: 13 },
  startButton: {
    marginTop: 16,
    backgroundColor: colors.primary,
    borderRadius: 12,
    paddingVertical: 16,
    alignItems: 'center',
  },
  disabled: { opacity: 0.6 },
  startText: { color: '#fff', fontSize: 17, fontWeight: '800' },
  signOut: { marginTop: 24, alignItems: 'center' },
  signOutText: { color: colors.textMuted, fontSize: 14, textDecorationLine: 'underline' },
});
