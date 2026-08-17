import { useMemo } from 'react';
import { View, Text, ScrollView, TouchableOpacity, StyleSheet } from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useTheme, spacing, fontSize, radius, type Theme } from '../src/theme';
import { COMPONENT_LABEL, type ComponentType } from '../src/acquisitionConstants';

interface ComponentTally {
  componentType: string;
  correct: number;
  total: number;
  avgMs: number;
}

interface SessionSummary {
  components: ComponentTally[];
  unlocked: { surfaceForm: string; components: ComponentType[] }[];
  dormant: string[];
  skipped: number;
}

/**
 * Session results.
 *
 * Reports accuracy and latency per memory component rather than a single session score,
 * because the six components are scheduled independently — an average across them would
 * hide the one that is actually failing.
 */
export default function AcquisitionResultsScreen() {
  const t = useTheme();
  const router = useRouter();
  const params = useLocalSearchParams<{ summary?: string }>();

  const summary = useMemo<SessionSummary>(() => {
    try {
      const parsed = JSON.parse(params.summary ?? '{}') as Partial<SessionSummary>;
      return {
        components: parsed.components ?? [],
        unlocked:   parsed.unlocked ?? [],
        dormant:    parsed.dormant ?? [],
        skipped:    parsed.skipped ?? 0,
      };
    } catch {
      return { components: [], unlocked: [], dormant: [], skipped: 0 };
    }
  }, [params.summary]);

  const styles = makeStyles(t);

  const totals = summary.components.reduce(
    (acc, c) => ({ correct: acc.correct + c.correct, total: acc.total + c.total }),
    { correct: 0, total: 0 },
  );

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: t.bg }}>
      <ScrollView contentContainerStyle={{ padding: spacing.lg, gap: spacing.lg }}>
        <View>
          <Text style={{ color: t.text, fontSize: fontSize.xl, fontWeight: '900' }}>Session complete</Text>
          <Text style={{ color: t.muted, fontSize: fontSize.sm, marginTop: 2 }}>
            {totals.correct} / {totals.total} correct
            {totals.total > 0 && ` · ${Math.round((totals.correct / totals.total) * 100)}%`}
            {summary.skipped > 0 && ` · ${summary.skipped} skipped`}
          </Text>
          {summary.skipped > 0 && (
            <Text style={{ color: t.muted, fontSize: fontSize.xs, marginTop: 4 }}>
              Skipped items were not graded and stay due — nothing was counted against them.
            </Text>
          )}
        </View>

        {/* ── Per component ───────────────────────────────────────── */}
        <View style={styles.section}>
          <Text style={styles.sectionTitle}>ACCURACY BY COMPONENT</Text>
          {summary.components.length === 0 && (
            <Text style={{ color: t.muted, fontSize: fontSize.sm, marginTop: spacing.sm }}>
              No responses recorded.
            </Text>
          )}
          {summary.components.map(c => {
            const accuracy = c.total > 0 ? c.correct / c.total : 0;
            const colour = accuracy >= 0.85 ? t.green : accuracy >= 0.6 ? t.yellow : t.red;
            return (
              <View key={c.componentType} style={{ marginTop: spacing.md }}>
                <View style={{ flexDirection: 'row', justifyContent: 'space-between', marginBottom: 3 }}>
                  <Text style={{ color: t.text, fontSize: fontSize.sm, fontWeight: '700' }}>
                    {COMPONENT_LABEL[c.componentType as ComponentType] ?? c.componentType}
                  </Text>
                  <Text style={{ color: colour, fontSize: fontSize.sm, fontWeight: '700' }}>
                    {c.correct}/{c.total} · {Math.round(accuracy * 100)}%
                  </Text>
                </View>
                <View style={{ height: 6, backgroundColor: t.border, borderRadius: radius.full }}>
                  <View style={{
                    width: `${Math.round(accuracy * 100)}%`, height: '100%',
                    backgroundColor: colour, borderRadius: radius.full,
                  }} />
                </View>
                <Text style={{ color: t.muted, fontSize: fontSize.xs, marginTop: 2 }}>
                  Average {c.avgMs} ms
                </Text>
              </View>
            );
          })}
        </View>

        {/* ── Unlocks ─────────────────────────────────────────────── */}
        {summary.unlocked.length > 0 && (
          <View style={[styles.section, { borderColor: t.purple }]}>
            <Text style={[styles.sectionTitle, { color: t.purple }]}>COMPONENTS UNLOCKED</Text>
            <Text style={{ color: t.muted, fontSize: fontSize.xs, marginTop: 2 }}>
              These memories reached the threshold that opens the next kind of practice.
            </Text>
            {summary.unlocked.map((u, i) => (
              <View key={`${u.surfaceForm}-${i}`} style={{ marginTop: spacing.sm }}>
                <Text style={{ color: t.text, fontSize: fontSize.sm, fontWeight: '700' }}>{u.surfaceForm}</Text>
                <Text style={{ color: t.purple, fontSize: fontSize.xs }}>
                  {u.components.map(c => COMPONENT_LABEL[c] ?? c).join(', ')}
                </Text>
              </View>
            ))}
          </View>
        )}

        {/* ── Dormancy ────────────────────────────────────────────── */}
        {summary.dormant.length > 0 && (
          <View style={[styles.section, { borderColor: t.blue }]}>
            <Text style={[styles.sectionTitle, { color: t.blue }]}>MOVING TO LONG-TERM STORAGE</Text>
            <Text style={{ color: t.muted, fontSize: fontSize.xs, marginTop: 2 }}>
              Stable beyond a year. These drop to a 12 / 24 / 48 month schedule.
            </Text>
            {summary.dormant.map((form, i) => (
              <Text key={`${form}-${i}`} style={{ color: t.text, fontSize: fontSize.sm, marginTop: 4 }}>{form}</Text>
            ))}
          </View>
        )}

        {/* The learning hub moved to the tab root when it became the landing screen. */}
        <TouchableOpacity style={styles.primaryBtn} onPress={() => router.replace('/' as never)}>
          <Text style={{ color: '#fff', fontWeight: '800', fontSize: fontSize.md }}>Back to dashboard</Text>
        </TouchableOpacity>
      </ScrollView>
    </SafeAreaView>
  );
}

function makeStyles(t: Theme) {
  return StyleSheet.create({
    section: {
      backgroundColor: t.surface, borderRadius: radius.lg, padding: spacing.lg,
      borderWidth: 1, borderColor: t.border,
    },
    sectionTitle: {
      color: t.muted, fontSize: fontSize.xs, fontWeight: '800', letterSpacing: 1,
    },
    primaryBtn: {
      backgroundColor: t.accent, borderRadius: radius.lg,
      paddingVertical: spacing.lg, alignItems: 'center',
    },
  });
}
