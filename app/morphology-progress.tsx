import { useCallback, useState } from 'react';
import { View, Text, ScrollView, TouchableOpacity, StyleSheet } from 'react-native';
import { useFocusEffect, useRouter } from 'expo-router';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useTheme, spacing, fontSize, radius } from '../src/theme';
import { getFeatureQueue } from '../src/morphologyEngine';
import { DEFAULT_MASTERY, type FeatureQueueRow } from '../src/morphologyTypes';

export default function MorphologyProgressScreen() {
  const t      = useTheme();
  const router = useRouter();
  const [rows, setRows] = useState<FeatureQueueRow[]>([]);

  useFocusEffect(useCallback(() => {
    try { setRows(getFeatureQueue()); } catch { setRows([]); }
  }, []));

  const styles = makeStyles(t);
  const active = rows.filter(r => r.state.status === 'developing' || r.state.status === 'mastered');

  // Next recommendation: lowest developmental stage that is not yet mastered.
  const recommended = [...rows]
    .filter(r => r.state.status !== 'mastered')
    .sort((a, b) => a.feature.developmental_stage.stage - b.feature.developmental_stage.stage
                 || Number(b.prerequisitesMet) - Number(a.prerequisitesMet))[0];

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: t.bg }}>
      <ScrollView contentContainerStyle={{ padding: spacing.lg, gap: spacing.lg }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.md }}>
          <TouchableOpacity onPress={() => router.back()}>
            <Text style={{ color: t.muted, fontSize: fontSize.md }}>←</Text>
          </TouchableOpacity>
          <Text style={{ color: t.text, fontSize: fontSize.xl, fontWeight: '900' }}>📈 Verb Progress</Text>
        </View>

        {active.length === 0 && (
          <View style={styles.section}>
            <Text style={{ color: t.text, fontWeight: '700', fontSize: fontSize.md }}>No sessions yet</Text>
            <Text style={{ color: t.muted, fontSize: fontSize.sm, marginTop: 4 }}>
              Complete a verb session to start tracking accuracy and response time.
            </Text>
          </View>
        )}

        {active.map(({ feature, state }) => {
          const th = { ...DEFAULT_MASTERY, ...(feature.mastery_model ?? {}) };
          const confusions = Object.entries(state.confusion_map);
          return (
            <View key={feature.feature_id} style={styles.section}>
              <Text style={{ color: t.text, fontWeight: '800', fontSize: fontSize.md }}>{feature.display_name}</Text>
              <Text style={{ color: state.status === 'mastered' ? t.green : t.yellow, fontSize: fontSize.xs, fontWeight: '800', marginTop: 2 }}>
                {state.status.toUpperCase()}
              </Text>

              <View style={{ marginTop: spacing.md, gap: spacing.sm }}>
                <Bar label="Structured input" value={state.structured_input_accuracy} target={th.structured_input_accuracy} t={t} />
                <Bar label="Discourse"        value={state.discourse_accuracy}        target={th.discourse_accuracy} t={t} />
                <Bar label="Audio"            value={state.audio_accuracy}            target={th.audio_accuracy} t={t} />
                <Bar label="Reconstruction"   value={state.reconstruction_accuracy}   target={th.reconstruction_accuracy} t={t} />
              </View>

              <View style={{ marginTop: spacing.md, flexDirection: 'row', justifyContent: 'space-between' }}>
                <Text style={{ color: t.muted, fontSize: fontSize.sm }}>Avg response</Text>
                <Text style={{
                  color: state.average_response_ms <= th.average_response_ms ? t.green : t.yellow,
                  fontSize: fontSize.sm, fontWeight: '700',
                }}>
                  {Math.round(state.average_response_ms)} ms (target ≤ {th.average_response_ms})
                </Text>
              </View>

              <View style={{ flexDirection: 'row', justifyContent: 'space-between', marginTop: 2 }}>
                <Text style={{ color: t.muted, fontSize: fontSize.sm }}>Sessions</Text>
                <Text style={{ color: t.text, fontSize: fontSize.sm }}>{state.sessions_completed}</Text>
              </View>

              {state.next_review_at && (
                <View style={{ flexDirection: 'row', justifyContent: 'space-between', marginTop: 2 }}>
                  <Text style={{ color: t.muted, fontSize: fontSize.sm }}>Next review</Text>
                  <Text style={{ color: t.text, fontSize: fontSize.sm }}>{state.next_review_at.slice(0, 10)}</Text>
                </View>
              )}

              {confusions.length > 0 && (
                <View style={{ marginTop: spacing.md }}>
                  <Text style={{ color: t.muted, fontSize: fontSize.xs, fontWeight: '800', letterSpacing: 1 }}>CONFUSED WITH</Text>
                  {confusions.map(([other, rate]) => (
                    <View key={other} style={{ flexDirection: 'row', justifyContent: 'space-between', marginTop: 2 }}>
                      <Text style={{ color: t.text, fontSize: fontSize.sm }}>{other}</Text>
                      <Text style={{ color: t.red, fontSize: fontSize.sm }}>{Math.round(Number(rate) * 100)}%</Text>
                    </View>
                  ))}
                </View>
              )}
            </View>
          );
        })}

        {recommended && (
          <View style={[styles.section, { borderColor: t.accent }]}>
            <Text style={{ color: t.muted, fontSize: fontSize.xs, fontWeight: '800', letterSpacing: 1 }}>RECOMMENDED NEXT</Text>
            <Text style={{ color: t.accent, fontWeight: '800', fontSize: fontSize.md, marginTop: 4 }}>
              {recommended.feature.display_name}
            </Text>
            <Text style={{ color: t.muted, fontSize: fontSize.sm, marginTop: 2 }}>
              Stage {recommended.feature.developmental_stage.stage}
              {recommended.recommended_first.length > 0
                ? ` · complete ${recommended.recommended_first.join(', ')} first`
                : ' · prerequisites met'}
            </Text>
          </View>
        )}
      </ScrollView>
    </SafeAreaView>
  );
}

function Bar({ label, value, target, t }: {
  label: string; value: number; target: number; t: ReturnType<typeof useTheme>;
}) {
  const met = value >= target;
  return (
    <View>
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', marginBottom: 2 }}>
        <Text style={{ color: t.muted, fontSize: fontSize.xs }}>{label}</Text>
        <Text style={{ color: met ? t.green : t.text, fontSize: fontSize.xs, fontWeight: '700' }}>
          {Math.round(value * 100)}% / {Math.round(target * 100)}%
        </Text>
      </View>
      <View style={{ height: 6, backgroundColor: t.border, borderRadius: radius.full }}>
        <View style={{
          width: `${Math.min(100, Math.round(value * 100))}%`, height: '100%',
          backgroundColor: met ? t.green : t.accent, borderRadius: radius.full,
        }} />
      </View>
    </View>
  );
}

function makeStyles(t: ReturnType<typeof useTheme>) {
  return StyleSheet.create({
    section: {
      backgroundColor: t.surface, borderRadius: radius.lg, padding: spacing.lg,
      borderWidth: 1, borderColor: t.border,
    },
  });
}
