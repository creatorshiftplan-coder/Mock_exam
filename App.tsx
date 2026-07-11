import React, { useEffect, useState } from 'react';
import { AppState } from 'react-native';
import { NavigationContainer } from '@react-navigation/native';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import { StatusBar } from 'expo-status-bar';
import type { Session } from '@supabase/supabase-js';

import { supabase } from './lib/supabase';
import { syncPendingSubmissions } from './lib/offline';
import type { RootStackParamList } from './app/navigation';
import AuthScreen from './app/AuthScreen';
import TestConfigScreen from './app/TestConfigScreen';
import TestTakingScreen from './app/TestTakingScreen';
import ResultsScreen from './app/ResultsScreen';
import LeaderboardScreen from './app/LeaderboardScreen';
import { colors } from './app/theme';

const Stack = createNativeStackNavigator<RootStackParamList>();

export default function App() {
  const [session, setSession] = useState<Session | null>(null);
  const [booting, setBooting] = useState(true);

  useEffect(() => {
    supabase.auth.getSession().then(({ data }) => {
      setSession(data.session);
      setBooting(false);
    });
    const { data: sub } = supabase.auth.onAuthStateChange((_event, s) => setSession(s));
    return () => sub.subscription.unsubscribe();
  }, []);

  // Keep the auth token refreshing while foregrounded, and retry any queued
  // offline submissions whenever the app becomes active again.
  useEffect(() => {
    if (!session) return;
    void syncPendingSubmissions();
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'active') {
        supabase.auth.startAutoRefresh();
        void syncPendingSubmissions();
      } else {
        supabase.auth.stopAutoRefresh();
      }
    });
    return () => sub.remove();
  }, [session]);

  if (booting) return null;

  return (
    <NavigationContainer>
      <StatusBar style="dark" />
      {session ? (
        <Stack.Navigator
          screenOptions={{
            headerTintColor: colors.text,
            headerStyle: { backgroundColor: colors.card },
            contentStyle: { backgroundColor: colors.background },
          }}
        >
          <Stack.Screen
            name="TestConfig"
            component={TestConfigScreen}
            options={{ title: 'PYQ Mock Test' }}
          />
          <Stack.Screen
            name="TestTaking"
            component={TestTakingScreen}
            options={{ title: 'Test', headerBackVisible: false, gestureEnabled: false }}
          />
          <Stack.Screen
            name="Results"
            component={ResultsScreen}
            options={{ title: 'Results', headerBackVisible: false, gestureEnabled: false }}
          />
          <Stack.Screen
            name="Leaderboard"
            component={LeaderboardScreen}
            options={{ title: 'Leaderboard' }}
          />
        </Stack.Navigator>
      ) : (
        <AuthScreen />
      )}
    </NavigationContainer>
  );
}
