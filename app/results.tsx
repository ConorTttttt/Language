import { useState } from 'react';
import { View, Text, ScrollView, TouchableOpacity, StyleSheet } from 'react-native';
import { useRouter, useLocalSearchParams } from 'expo-router';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useTheme, spacing, fontSize, radius } from '../src/theme';

interface AnswerLog {
  enLemma: string; esLemma: string; layout: string;
  verdict: string; yourAnswer: string; xpAwarded: number;
}

const LAYOUT_LABELS: Record<string, string> = {
  MULTIPLE_CHOICE:   'Multiple Choice',
  TEXT_INPUT:        'Text Input',
  AUDIO_PLAYER_INPUT:'Listening',
  AUDIO_TEXT_INPUT:  'Dictation',
  TOKEN_ORDERING:    'Sentence Build',
  SPEECH_INPUT:      'Speaking',
};

export default function ResultsScreen() {
  const t      = useTheme();
  const router = useRouter();
  const params = useLocalSearchParams<{ xp: string; correct: string; total: string; log: string }>();

  const [tab, setTab] = useState<'all' | 'wrong'>('all');

  const log: AnswerLog[] = (() => {
    try { return JSON.parse(params.log ?? '[]'); } catch { return []; }
  })();

  const total    = log.length > 0 ? log.length : parseInt(params.total ?? '0');
  const correct  = log.length > 0 ? log.filter(e => e.verdict !== 'incorrect').length : parseInt(params.correct ?? '0');
  const xp       = log.length > 0 ? log.reduce((s, e) => s + (e.xpAwarded ?? 0), 0) : parseInt(params.xp ?? '0');
  const accuracy = total > 0 ? Math.round((correct / total) * 100) : 0;

  const grade = accuracy >= 90 ? { label: 'Excellent!',       emoji: '🏆', color: '#22c55e' }
    : accuracy >= 70           ? { label: 'Good job!',        emoji: '⭐', color: '#7c6cfc' }
    : accuracy >= 50           ? { label: 'Keep going!',      emoji: '💪', color: '#f59e0b' }
    :                            { label: 'Keep practising!', emoji: '📚', color: '#ef4444' };

  const missed   = log.filter(e => e.verdict === 'incorrect');
  const displayed = tab === 'wrong' ? missed : log;
  const styles   = makeStyles(t);

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: t.bg }}>
      <ScrollView contentContainerStyle={{ padding: spacing.lg, gap: spacing.md }}>

        {/* Hero */}
        <View style={[styles.card, { alignItems: 'center', paddingVertical: spacing.xxl }]}>
          <Text style={{ fontSize: 56 }}>{grade.emoji}</Text>
          <Text style={{ color: grade.color, fontSize: fontSize.xl, fontWeight: '900', marginTop: spacing.sm }}>{grade.label}</Text>
          <Text style={{ color: grade.color, fontSize: 56, fontWeight: '900', lineHeight: 60 }}>{accuracy}%</Text>
          <Text style={{ color: t.muted, fontSize: fontSize.md }}>{correct} of {total} correct</Text>
        </View>

        {/* Stats */}
        <View style={{ flexDirection: 'row', gap: spacing.sm }}>
          {[
            { label: 'XP Earned', value: `+${xp}`, color: t.yellow },
            { label: 'Correct',   value: String(correct), color: t.green },
            { label: 'Missed',    value: String(missed.length), color: missed.length > 0 ? t.red : t.green },
          ].map(stat => (
            <View key={stat.label} style={[styles.card, { flex: 1, alignItems: 'center' }]}>
              <Text style={{ color: stat.color, fontSize: fontSize.xxl, fontWeight: '900' }}>{stat.value}</Text>
              <Text style={{ color: t.muted, fontSize: fontSize.sm }}>{stat.label}</Text>
            </View>
          ))}
        </View>

        {/* Breakdown */}
        {log.length > 0 && (
          <View style={styles.card}>
            <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: spacing.md }}>
              <Text style={{ color: t.text, fontWeight: '700', fontSize: fontSize.md }}>Answer Breakdown</Text>
              <View style={{ flexDirection: 'row', gap: spacing.sm }}>
                {(['all', 'wrong'] as const).map(tb => (
                  <TouchableOpacity
                    key={tb}
                    style={{ paddingHorizontal: spacing.md, paddingVertical: spacing.xs, borderRadius: radius.md, backgroundColor: tab === tb ? t.accent : t.surface2 }}
                    onPress={() => setTab(tb)}
                  >
                    <Text style={{ color: tab === tb ? '#fff' : t.muted, fontWeight: '600', fontSize: fontSize.sm }}>
                      {tb === 'all' ? `All (${log.length})` : `Missed (${missed.length})`}
                    </Text>
                  </TouchableOpacity>
                ))}
              </View>
            </View>

            <View style={{ gap: spacing.sm }}>
              {displayed.length === 0 ? (
                <Text style={{ color: t.green, textAlign: 'center', padding: spacing.lg, fontWeight: '700' }}>
                  🎉 Perfect session!
                </Text>
              ) : displayed.map((entry, i) => {
                const isWrong = entry.verdict === 'incorrect';
                const color   = entry.verdict === 'correct' ? t.green : entry.verdict === 'typo_adjusted' ? t.yellow : t.red;
                return (
                  <View key={i} style={[styles.answerRow, { borderColor: color, backgroundColor: `${color}12` }]}>
                    <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
                      <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.sm, flex: 1 }}>
                        <Text style={{ color, fontWeight: '900', fontSize: fontSize.lg }}>
                          {entry.verdict === 'correct' ? '✓' : entry.verdict === 'typo_adjusted' ? '~' : '✗'}
                        </Text>
                        <View>
                          <Text style={{ color: t.text, fontWeight: '700' }}>{entry.enLemma}</Text>
                          <Text style={{ color, fontWeight: '600', fontSize: fontSize.sm }}>→ {entry.esLemma}</Text>
                        </View>
                      </View>
                      <View style={{ alignItems: 'flex-end', gap: 2 }}>
                        {entry.xpAwarded > 0 && (
                          <Text style={{ color: t.yellow, fontWeight: '700', fontSize: fontSize.sm }}>+{entry.xpAwarded}</Text>
                        )}
                        <Text style={{ color: t.muted, fontSize: fontSize.xs }}>{LAYOUT_LABELS[entry.layout] ?? entry.layout}</Text>
                      </View>
                    </View>
                    {isWrong && (
                      <View style={{ marginTop: spacing.xs }}>
                        {entry.yourAnswer && (
                          <Text style={{ color: t.muted, fontSize: fontSize.sm }}>
                            You said: <Text style={{ color: t.red, fontStyle: 'italic' }}>{entry.yourAnswer}</Text>
                          </Text>
                        )}
                        <Text style={{ color: t.muted, fontSize: fontSize.sm }}>
                          Correct: <Text style={{ color: t.green, fontWeight: '600' }}>{entry.esLemma}</Text>
                        </Text>
                      </View>
                    )}
                  </View>
                );
              })}
            </View>
          </View>
        )}

        {/* Actions */}
        <View style={{ flexDirection: 'row', gap: spacing.sm }}>
          <TouchableOpacity style={[styles.btn, { flex: 2, backgroundColor: t.accent }]} onPress={() => router.replace('/(tabs)/practice' as never)}>
            <Text style={{ color: '#fff', fontWeight: '800', fontSize: fontSize.md }}>Practice Again →</Text>
          </TouchableOpacity>
          <TouchableOpacity style={[styles.btn, { flex: 1, backgroundColor: t.surface, borderWidth: 1, borderColor: t.border }]} onPress={() => router.replace('/(tabs)' as never)}>
            <Text style={{ color: t.text, fontWeight: '700', fontSize: fontSize.md }}>Home</Text>
          </TouchableOpacity>
        </View>

      </ScrollView>
    </SafeAreaView>
  );
}

function makeStyles(t: ReturnType<typeof useTheme>) {
  return StyleSheet.create({
    card:      { backgroundColor: t.surface, borderRadius: radius.lg, padding: spacing.lg, borderWidth: 1, borderColor: t.border },
    answerRow: { borderRadius: radius.md, padding: spacing.md, borderWidth: 1.5 },
    btn:       { borderRadius: radius.lg, padding: spacing.md, alignItems: 'center' },
  });
}
