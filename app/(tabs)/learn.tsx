import { useCallback, useState } from 'react';
import { View, Text, ScrollView, TouchableOpacity, StyleSheet } from 'react-native';
import { useFocusEffect, useRouter } from 'expo-router';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useTheme, spacing, fontSize, radius, type Theme } from '../../src/theme';
import {
  computeRetrievabilityForAll, lifecycleBreakdown, stabilityDistribution,
  latencyByComponent, phonologicalHotspots, listeningTrend, dueCount, speechParkedCount,
  type LifecycleBreakdown,
} from '../../src/acquisitionEngine';
import {
  countConstructions, countUnresolvedChunkRefs, getBoolSetting, setBoolSetting,
} from '../../src/acquisitionDb';
import { COMPONENT_LABEL, type ComponentType, type LifecycleState } from '../../src/acquisitionConstants';

/**
 * Acquisition dashboard.
 *
 * Every metric here describes the state of memory, not the state of the user's habit.
 * There is deliberately no streak, no lesson count and no time-on-task: those measure
 * attendance, and attendance is not acquisition.
 */
export default function LearnScreen() {
  const t      = useTheme();
  const router = useRouter();

  const [total, setTotal]         = useState(0);
  const [due, setDue]             = useState(0);
  const [unresolved, setUnresolved] = useState(0);
  const [lifecycle, setLifecycle] = useState<{ words: LifecycleBreakdown; chunks: LifecycleBreakdown } | null>(null);
  const [stability, setStability] = useState<{ label: string; count: number }[]>([]);
  const [latency, setLatency]     = useState<{ componentType: string; ms: number; n: number }[]>([]);
  const [hotspots, setHotspots]   = useState<{ surfaceForm: string; rate: number; n: number }[]>([]);
  const [listening, setListening] = useState<{ label: string; accuracy: number; n: number }[]>([]);
  const [error, setError]         = useState<string | null>(null);
  const [skipSpeech, setSkipSpeech] = useState(false);
  const [parked, setParked]         = useState(0);

  useFocusEffect(useCallback(() => {
    try {
      // Retrievability decays with wall-clock time, and the unlock thresholds read it,
      // so it must be brought up to date before anything is displayed or scheduled.
      computeRetrievabilityForAll();

      setTotal(countConstructions());
      setDue(dueCount());
      setUnresolved(countUnresolvedChunkRefs());
      setLifecycle(lifecycleBreakdown());
      setStability(stabilityDistribution());
      setLatency(latencyByComponent());
      setHotspots(phonologicalHotspots());
      setListening(listeningTrend());
      setSkipSpeech(getBoolSetting('skip_speech_tasks'));
      setParked(speechParkedCount());
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }, []));

  const styles = makeStyles(t);

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: t.bg }}>
      <ScrollView contentContainerStyle={{ padding: spacing.lg, gap: spacing.lg }}>
        <View>
          <Text style={{ color: t.text, fontSize: fontSize.xl, fontWeight: '900' }}>🧠 Learn</Text>
          <Text style={{ color: t.muted, fontSize: fontSize.sm, marginTop: 2 }}>
            {total} construction{total === 1 ? '' : 's'} · {due} component{due === 1 ? '' : 's'} due
          </Text>
        </View>

        {error && (
          <View style={[styles.section, { borderColor: t.red }]}>
            <Text style={{ color: t.red, fontSize: fontSize.sm }}>{error}</Text>
          </View>
        )}

        {total === 0 && !error && (
          <View style={styles.section}>
            <Text style={{ color: t.text, fontWeight: '700', fontSize: fontSize.md }}>Nothing imported yet</Text>
            <Text style={{ color: t.muted, fontSize: fontSize.sm, marginTop: 4 }}>
              Import a batch file to begin. Each construction starts with its semantic
              component only — the other five unlock as that one strengthens.
            </Text>
          </View>
        )}

        {/* ── Actions ─────────────────────────────────────────────── */}
        <View style={{ flexDirection: 'row', gap: spacing.sm }}>
          <TouchableOpacity
            style={[styles.primaryBtn, { flex: 1, opacity: total === 0 ? 0.5 : 1 }]}
            disabled={total === 0}
            onPress={() => router.push('/acquisition-session' as never)}
          >
            <Text style={{ color: '#fff', fontWeight: '800', fontSize: fontSize.md }}>Start Session →</Text>
          </TouchableOpacity>
          <TouchableOpacity
            style={[styles.section, { flex: 1, alignItems: 'center', justifyContent: 'center' }]}
            onPress={() => router.push('/acquisition-import' as never)}
          >
            <Text style={{ color: t.accent, fontWeight: '800', fontSize: fontSize.md }}>📂 Import</Text>
          </TouchableOpacity>
        </View>

        {/* ── Speaking exercises ──────────────────────────────────── */}
        <TouchableOpacity
          style={styles.section}
          activeOpacity={0.7}
          onPress={() => {
            const next = !skipSpeech;
            setBoolSetting('skip_speech_tasks', next);
            setSkipSpeech(next);
            setParked(speechParkedCount());
          }}
        >
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.md }}>
            <Text style={{ fontSize: 22 }}>{skipSpeech ? '🔇' : '🎤'}</Text>
            <View style={{ flex: 1 }}>
              <Text style={{ color: t.text, fontWeight: '700', fontSize: fontSize.md }}>
                Speaking exercises
              </Text>
              <Text style={{ color: t.muted, fontSize: fontSize.xs, marginTop: 2 }}>
                {skipSpeech
                  ? parked > 0
                    ? `Off — ${parked} pronunciation memor${parked === 1 ? 'y is' : 'ies are'} paused, not lost`
                    : 'Off — spoken production is not scheduled'
                  : 'On — spoken production is scheduled normally'}
              </Text>
            </View>
            <View style={{
              width: 46, height: 26, borderRadius: radius.full, padding: 3,
              backgroundColor: skipSpeech ? t.border : t.accent,
              justifyContent: 'center', alignItems: skipSpeech ? 'flex-start' : 'flex-end',
            }}>
              <View style={{ width: 20, height: 20, borderRadius: 10, backgroundColor: t.surface }} />
            </View>
          </View>
        </TouchableOpacity>

        {unresolved > 0 && (
          <View style={[styles.section, { borderColor: t.yellow, backgroundColor: t.yellowSoft }]}>
            <Text style={{ color: t.yellow, fontSize: fontSize.sm, fontWeight: '700' }}>
              {unresolved} unresolved chunk reference{unresolved === 1 ? '' : 's'}
            </Text>
            <Text style={{ color: t.muted, fontSize: fontSize.xs, marginTop: 2 }}>
              Those chunks imported fine but cannot credit their component words until the
              words are imported too.
            </Text>
          </View>
        )}

        {/* ── Lifecycle ───────────────────────────────────────────── */}
        {lifecycle && (
          <View style={styles.section}>
            <Text style={styles.sectionTitle}>MEMORY COMPONENTS</Text>
            <LifecycleBar label="Words"  data={lifecycle.words}  t={t} />
            <LifecycleBar label="Chunks" data={lifecycle.chunks} t={t} />
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing.md, marginTop: spacing.sm }}>
              {(['locked', 'learning', 'review', 'dormant'] as LifecycleState[]).map(s => (
                <View key={s} style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
                  <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: lifecycleColour(s, t) }} />
                  <Text style={{ color: t.muted, fontSize: fontSize.xs }}>{s}</Text>
                </View>
              ))}
            </View>
          </View>
        )}

        {/* ── Stability ───────────────────────────────────────────── */}
        {stability.some(s => s.count > 0) && (
          <View style={styles.section}>
            <Text style={styles.sectionTitle}>STABILITY — COMPONENTS IN REVIEW</Text>
            <Text style={{ color: t.muted, fontSize: fontSize.xs, marginBottom: spacing.sm }}>
              Days until recall probability falls to 90%.
            </Text>
            {stability.map(b => (
              <BarRow
                key={b.label} label={b.label} value={b.count}
                max={Math.max(...stability.map(s => s.count), 1)}
                display={String(b.count)} colour={t.blue} t={t}
              />
            ))}
          </View>
        )}

        {/* ── Latency ─────────────────────────────────────────────── */}
        {latency.length > 0 && (
          <View style={styles.section}>
            <Text style={styles.sectionTitle}>RETRIEVAL LATENCY</Text>
            <Text style={{ color: t.muted, fontSize: fontSize.xs, marginBottom: spacing.sm }}>
              Mean response time per component, most recent 200 responses.
            </Text>
            {latency.map(l => (
              <BarRow
                key={l.componentType}
                label={COMPONENT_LABEL[l.componentType as ComponentType] ?? l.componentType}
                value={l.ms}
                max={Math.max(...latency.map(x => x.ms), 1)}
                display={`${Math.round(l.ms)} ms`}
                colour={l.ms <= 3000 ? t.green : t.yellow}
                t={t}
              />
            ))}
          </View>
        )}

        {/* ── Phonological hotspots ───────────────────────────────── */}
        {hotspots.length > 0 && (
          <View style={styles.section}>
            <Text style={styles.sectionTitle}>PHONOLOGICAL HOTSPOTS</Text>
            <Text style={{ color: t.muted, fontSize: fontSize.xs, marginBottom: spacing.sm }}>
              Highest pronunciation error rate on spoken tasks.
            </Text>
            {hotspots.map(h => (
              <View key={h.surfaceForm} style={styles.row}>
                <Text style={{ color: t.text, fontSize: fontSize.sm, flex: 1 }} numberOfLines={1}>
                  {h.surfaceForm}
                </Text>
                <Text style={{ color: t.muted, fontSize: fontSize.xs, marginRight: spacing.sm }}>
                  {h.n} attempt{h.n === 1 ? '' : 's'}
                </Text>
                <Text style={{ color: t.red, fontSize: fontSize.sm, fontWeight: '700' }}>
                  {Math.round(h.rate * 100)}%
                </Text>
              </View>
            ))}
          </View>
        )}

        {/* ── Listening trend ─────────────────────────────────────── */}
        {listening.length > 0 && (
          <View style={styles.section}>
            <Text style={styles.sectionTitle}>LISTENING COMPREHENSION</Text>
            <Text style={{ color: t.muted, fontSize: fontSize.xs, marginBottom: spacing.sm }}>
              Accuracy over the last 7 sessions, most recent last.
            </Text>
            {listening.map((d, i) => (
              <BarRow
                key={`${d.label}-${i}`} label={d.label} value={d.accuracy} max={1}
                display={`${Math.round(d.accuracy * 100)}%`}
                colour={d.accuracy >= 0.85 ? t.green : d.accuracy >= 0.6 ? t.yellow : t.red}
                t={t}
              />
            ))}
          </View>
        )}
      </ScrollView>
    </SafeAreaView>
  );
}

// ─── Pieces ───────────────────────────────────────────────────────────────────

function lifecycleColour(state: LifecycleState, t: Theme): string {
  switch (state) {
    case 'learning': return t.yellow;
    case 'review':   return t.blue;
    case 'dormant':  return t.purple;
    default:         return t.muted2;
  }
}

function LifecycleBar({ label, data, t }: { label: string; data: LifecycleBreakdown; t: Theme }) {
  const total = data.locked + data.learning + data.review + data.dormant;
  const order: LifecycleState[] = ['learning', 'review', 'dormant', 'locked'];

  return (
    <View style={{ marginTop: spacing.sm }}>
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', marginBottom: 4 }}>
        <Text style={{ color: t.text, fontSize: fontSize.sm, fontWeight: '700' }}>{label}</Text>
        <Text style={{ color: t.muted, fontSize: fontSize.xs }}>{total} components</Text>
      </View>
      <View style={{ flexDirection: 'row', height: 10, borderRadius: radius.full, overflow: 'hidden', backgroundColor: t.border }}>
        {total > 0 && order.map(state => {
          const n = data[state];
          if (n === 0) return null;
          return (
            <View key={state} style={{ flex: n, backgroundColor: lifecycleColour(state, t) }} />
          );
        })}
      </View>
      <Text style={{ color: t.muted, fontSize: fontSize.xs, marginTop: 3 }}>
        {data.learning} learning · {data.review} review · {data.dormant} dormant · {data.locked} locked
      </Text>
    </View>
  );
}

function BarRow({ label, value, max, display, colour, t }: {
  label: string; value: number; max: number; display: string; colour: string; t: Theme;
}) {
  return (
    <View style={{ marginBottom: spacing.sm }}>
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', marginBottom: 2 }}>
        <Text style={{ color: t.muted, fontSize: fontSize.xs }}>{label}</Text>
        <Text style={{ color: t.text, fontSize: fontSize.xs, fontWeight: '700' }}>{display}</Text>
      </View>
      <View style={{ height: 6, backgroundColor: t.border, borderRadius: radius.full }}>
        <View style={{
          width: `${Math.min(100, max > 0 ? (value / max) * 100 : 0)}%`,
          height: '100%', backgroundColor: colour, borderRadius: radius.full,
        }} />
      </View>
    </View>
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
      paddingVertical: spacing.lg, alignItems: 'center', justifyContent: 'center',
    },
    row: {
      flexDirection: 'row', alignItems: 'center', paddingVertical: 5,
      borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: t.border,
    },
  });
}
