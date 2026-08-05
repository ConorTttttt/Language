import { useEffect, useState } from 'react';
import { View, Text, ScrollView, TouchableOpacity, StyleSheet } from 'react-native';
import { useRouter } from 'expo-router';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useTheme, spacing, fontSize, radius } from '../../src/theme';
import { Logo } from '../../src/components/Logo';
import { getAllEntries, getProfile } from '../../src/vocab';
import type { VocabEntry } from '../../src/engine';

const STATE_COLORS: Record<string, string> = {
  new: '#6b7280', learning: '#f59e0b', familiar: '#60a5fa',
  mastered: '#22c55e', dormant: '#c084fc',
};

const XP_PER_LEVEL = 1000;

export default function HomeScreen() {
  const t      = useTheme();
  const router = useRouter();
  const [vocab,   setVocab]   = useState<VocabEntry[]>([]);
  const [profile, setProfile] = useState<Record<string, number>>({});

  useEffect(() => {
    try {
      setVocab(getAllEntries());
      const p = getProfile();
      setProfile(p as Record<string, number>);
    } catch (e) { console.error(e); }
  }, []);

  const total    = vocab.length;
  const mastered = vocab.filter(v => v.state === 'mastered').length;
  const learning = vocab.filter(v => v.state === 'learning').length;
  const xp       = (profile.current_xp ?? 0) as number;
  // Derived from XP rather than read from profile.level — nothing ever writes that
  // column, so it would otherwise stay at 1 forever.
  const level    = Math.floor(xp / XP_PER_LEVEL) + 1;
  const streak   = (profile.streak_days ?? 0) as number;
  const xpPct    = (xp % XP_PER_LEVEL) / XP_PER_LEVEL;

  const stateCounts = vocab.reduce((acc, v) => {
    acc[v.state] = (acc[v.state] ?? 0) + 1;
    return acc;
  }, {} as Record<string, number>);

  const styles = makeStyles(t);

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: t.bg }}>
      <ScrollView contentContainerStyle={{ padding: spacing.lg, gap: spacing.md }}>

        {/* Header */}
        <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: spacing.sm }}>
          <View>
            <Logo size={26} />
            <Text style={{ color: t.muted, fontSize: fontSize.sm, marginTop: 2 }}>
              {new Date().toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' })}
            </Text>
          </View>
          {streak > 0 && (
            <View style={{ alignItems: 'center', backgroundColor: t.yellowSoft, padding: spacing.sm, borderRadius: radius.lg, borderWidth: 1, borderColor: t.yellow }}>
              <Text style={{ fontSize: 22 }}>🔥</Text>
              <Text style={{ color: t.yellow, fontWeight: '800', fontSize: fontSize.lg }}>{streak}</Text>
              <Text style={{ color: t.yellow, fontSize: fontSize.xs, fontWeight: '700' }}>STREAK</Text>
            </View>
          )}
        </View>

        {/* Level card */}
        <View style={styles.card}>
          <View style={{ flexDirection: 'row', justifyContent: 'space-between', marginBottom: spacing.md }}>
            <View>
              <Text style={{ color: t.text, fontSize: fontSize.xxl, fontWeight: '900' }}>Level {level}</Text>
              <Text style={{ color: t.muted, fontSize: fontSize.sm }}>{mastered} mastered · {learning} in progress</Text>
            </View>
            <Text style={{ color: t.accent, fontSize: fontSize.xl, fontWeight: '800' }}>{xp} XP</Text>
          </View>
          <View style={{ height: 8, backgroundColor: t.border, borderRadius: radius.full, overflow: 'hidden' }}>
            <View style={{ height: '100%', width: `${xpPct * 100}%`, backgroundColor: t.accent, borderRadius: radius.full }} />
          </View>
          <Text style={{ color: t.muted, fontSize: fontSize.xs, marginTop: 4 }}>
            {Math.round(xpPct * XP_PER_LEVEL)} / {XP_PER_LEVEL} XP to Level {level + 1}
          </Text>
        </View>

        {/* Quick actions */}
        <View style={{ flexDirection: 'row', gap: spacing.sm }}>
          <TouchableOpacity
            style={[styles.actionBtn, { backgroundColor: t.accent, flex: 2 }]}
            onPress={() => router.push('/practice' as never)}
          >
            <Text style={{ fontSize: 28 }}>🎯</Text>
            <Text style={{ color: '#fff', fontWeight: '800', fontSize: fontSize.md }}>Start Session</Text>
            <Text style={{ color: 'rgba(255,255,255,0.7)', fontSize: fontSize.xs }}>Adaptive practice</Text>
          </TouchableOpacity>

          <TouchableOpacity
            style={[styles.actionBtn, { flex: 1, backgroundColor: t.surface }]}
            onPress={() => router.push('/conversations' as never)}
          >
            <Text style={{ fontSize: 28 }}>💬</Text>
            <Text style={{ color: t.text, fontWeight: '700', fontSize: fontSize.sm }}>Talk</Text>
          </TouchableOpacity>
        </View>

        {/* Vocab overview */}
        {total > 0 && (
          <View style={styles.card}>
            <Text style={{ color: t.text, fontWeight: '700', fontSize: fontSize.md, marginBottom: spacing.sm }}>
              Vocabulary ({total})
            </Text>

            {/* State bar */}
            <View style={{ flexDirection: 'row', height: 8, borderRadius: radius.full, overflow: 'hidden', gap: 1, marginBottom: spacing.sm }}>
              {(['new', 'learning', 'familiar', 'mastered'] as const).map(state => {
                const count = stateCounts[state] ?? 0;
                const pct   = count / total;
                return pct > 0 ? (
                  <View key={state} style={{ flex: pct, backgroundColor: STATE_COLORS[state] }} />
                ) : null;
              })}
            </View>

            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm }}>
              {(['new', 'learning', 'familiar', 'mastered'] as const).filter(s => stateCounts[s]).map(state => (
                <View key={state} style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
                  <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: STATE_COLORS[state] }} />
                  <Text style={{ color: t.muted, fontSize: fontSize.xs }}>{state} ({stateCounts[state]})</Text>
                </View>
              ))}
            </View>
          </View>
        )}

        {total === 0 && (
          <View style={[styles.card, { alignItems: 'center', paddingVertical: spacing.xl }]}>
            <Text style={{ fontSize: 40, marginBottom: spacing.sm }}>📚</Text>
            <Text style={{ color: t.text, fontWeight: '700', fontSize: fontSize.md }}>No vocabulary yet</Text>
            <Text style={{ color: t.muted, fontSize: fontSize.sm, textAlign: 'center', marginTop: 4 }}>
              Go to Settings → Import Vocabulary to add words.
            </Text>
          </View>
        )}

      </ScrollView>
    </SafeAreaView>
  );
}

function makeStyles(t: ReturnType<typeof useTheme>) {
  return StyleSheet.create({
    card: {
      backgroundColor: t.surface,
      borderRadius:    radius.lg,
      padding:         spacing.lg,
      borderWidth:     1,
      borderColor:     t.border,
    },
    actionBtn: {
      borderRadius:  radius.lg,
      padding:       spacing.lg,
      alignItems:    'center',
      gap:           spacing.xs,
      borderWidth:   1,
      borderColor:   t.border,
    },
  });
}
