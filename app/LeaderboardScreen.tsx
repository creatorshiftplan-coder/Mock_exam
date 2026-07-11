import React, { useCallback, useEffect, useState } from 'react';
import {
  ActivityIndicator,
  FlatList,
  Pressable,
  RefreshControl,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';

import { getLeaderboard } from '../lib/queries';
import { supabase } from '../lib/supabase';
import type { RootStackParamList } from './navigation';
import type { LeaderboardRow } from '../types';
import { colors, formatSeconds } from './theme';

type Props = NativeStackScreenProps<RootStackParamList, 'Leaderboard'>;

export default function LeaderboardScreen({ route }: Props) {
  const { testId, testTitle } = route.params;
  const [rows, setRows] = useState<LeaderboardRow[] | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [myUserId, setMyUserId] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      setError(null);
      const [{ data: sessionData }, board] = await Promise.all([
        supabase.auth.getSession(),
        getLeaderboard(testId),
      ]);
      setMyUserId(sessionData.session?.user.id ?? null);
      setRows(board);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to load leaderboard');
    }
  }, [testId]);

  useEffect(() => {
    void load();
  }, [load]);

  const refresh = async () => {
    setRefreshing(true);
    await load();
    setRefreshing(false);
  };

  if (error) {
    return (
      <View style={styles.center}>
        <Text style={styles.errorText}>{error}</Text>
        <Pressable style={styles.retryButton} onPress={() => void load()}>
          <Text style={styles.retryText}>Retry</Text>
        </Pressable>
      </View>
    );
  }
  if (!rows) {
    return (
      <View style={styles.center}>
        <ActivityIndicator size="large" color={colors.primary} />
      </View>
    );
  }

  return (
    <FlatList
      style={styles.flex}
      contentContainerStyle={styles.container}
      data={rows}
      keyExtractor={(item) => item.user_id}
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => void refresh()} />}
      ListHeaderComponent={
        <View style={styles.header}>
          {testTitle && <Text style={styles.testTitle}>{testTitle}</Text>}
          <Text style={styles.sub}>
            Everyone below answered the exact same fixed question set. Score first, faster time
            breaks ties.
          </Text>
          <View style={styles.tableHead}>
            <Text style={[styles.headCell, styles.rankCol]}>#</Text>
            <Text style={[styles.headCell, styles.nameCol]}>Name</Text>
            <Text style={[styles.headCell, styles.scoreCol]}>Score</Text>
            <Text style={[styles.headCell, styles.timeCol]}>Time</Text>
          </View>
        </View>
      }
      ListEmptyComponent={
        <Text style={styles.empty}>No submissions yet — be the first on this test!</Text>
      }
      renderItem={({ item }) => {
        const isMe = item.user_id === myUserId;
        return (
          <View style={[styles.row, isMe && styles.rowMe]}>
            <Text style={[styles.cell, styles.rankCol, styles.rankText]}>
              {item.rank <= 3 ? ['🥇', '🥈', '🥉'][item.rank - 1] : item.rank}
            </Text>
            <Text style={[styles.cell, styles.nameCol, isMe && styles.meText]} numberOfLines={1}>
              {item.display_name}
              {isMe ? ' (you)' : ''}
            </Text>
            <Text style={[styles.cell, styles.scoreCol, styles.scoreText]}>{item.score}</Text>
            <Text style={[styles.cell, styles.timeCol]}>
              {formatSeconds(item.time_taken_seconds)}
            </Text>
          </View>
        );
      }}
    />
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1, backgroundColor: colors.background },
  container: { padding: 16, paddingBottom: 40 },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 24 },
  errorText: { color: colors.danger, marginBottom: 16, textAlign: 'center' },
  retryButton: {
    backgroundColor: colors.primary,
    borderRadius: 10,
    paddingHorizontal: 24,
    paddingVertical: 12,
  },
  retryText: { color: '#fff', fontWeight: '700' },
  header: { marginBottom: 4 },
  testTitle: { fontSize: 18, fontWeight: '800', color: colors.text },
  sub: { fontSize: 12, color: colors.textMuted, marginTop: 4, marginBottom: 14, lineHeight: 17 },
  tableHead: {
    flexDirection: 'row',
    paddingHorizontal: 12,
    paddingVertical: 8,
  },
  headCell: { fontSize: 12, fontWeight: '700', color: colors.textMuted, textTransform: 'uppercase' },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: colors.card,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 12,
    marginBottom: 8,
  },
  rowMe: { borderColor: colors.primary, backgroundColor: '#eff6ff' },
  cell: { color: colors.text, fontSize: 14 },
  rankCol: { width: 40 },
  nameCol: { flex: 1, paddingRight: 8 },
  scoreCol: { width: 64, textAlign: 'right' },
  timeCol: { width: 70, textAlign: 'right' },
  rankText: { fontWeight: '800' },
  meText: { fontWeight: '800', color: colors.primaryDark },
  scoreText: { fontWeight: '800' },
  empty: { textAlign: 'center', color: colors.textMuted, marginTop: 32 },
});
