import { useCallback, useState } from 'react';
import { View, Text, TouchableOpacity, StyleSheet } from 'react-native';
import { useFocusEffect, useRouter } from 'expo-router';
import { SafeAreaView } from 'react-native-safe-area-context';
import { TabScrollView } from '../../src/components/TabBarChrome';
import Ionicons from '@expo/vector-icons/Ionicons';
import { useTheme, spacing, fontSize, radius, elevation, type Theme } from '../../src/theme';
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
export default function HomeScreen() {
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

  /**
   * Headline progress, over memory components rather than words.
   *
   * A word is not one thing to remember but up to six — meaning, form, spelling, sound
   * and so on — and they mature independently. Counting words "done" would jump to 100%
   * while most of what the scheduler tracks was still unlearned. `locked` components are
   * included in the denominator because they are work not yet started, not work absent.
   */
  const counts = [lifecycle?.words, lifecycle?.chunks].filter(Boolean) as LifecycleBreakdown[];
  const learned = counts.reduce((n, c) => n + c.review + c.dormant, 0);
  const tracked = counts.reduce((n, c) => n + c.learning + c.review + c.dormant + c.locked, 0);
  const progressPct = tracked > 0 ? Math.round((learned / tracked) * 100) : 0;

  return (
    <SafeAreaView edges={['top', 'left', 'right']} style={{ flex: 1, backgroundColor: t.bg }}>
      <TabScrollView contentContainerStyle={{ padding: spacing.lg, gap: spacing.lg }}>
        {/* ── Masthead ────────────────────────────────────────────── */}
        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
          <Text style={{ color: t.text, fontSize: fontSize.xxl, fontWeight: '900', letterSpacing: -0.5 }}>
            Learn
          </Text>
          {/*
            * Where a habit app would put a streak.
            *
            * This screen documents why it has no streak — attendance is not acquisition —
            * so the slot shows what is actually actionable instead: how much is due.
            */}
          <View style={[styles.chip, due > 0 && { backgroundColor: t.accentSoft, borderColor: t.accent }]}>
            <Ionicons
              name={due > 0 ? 'flame' : 'checkmark-circle'}
              size={15}
              color={due > 0 ? t.accent : t.green}
            />
            <Text style={{ color: due > 0 ? t.accent : t.green, fontWeight: '800', fontSize: fontSize.sm }}>
              {due > 0 ? `${due} due` : 'All caught up'}
            </Text>
          </View>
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
              Import a batch file to begin. Each word starts with its meaning only — the
              other five memory components unlock as that one strengthens.
            </Text>
          </View>
        )}

        {/* ── Today's session ─────────────────────────────────────── */}
        <View style={styles.hero}>
          <View style={styles.heroBadge}>
            <Text style={{ color: t.accent, fontSize: fontSize.xs, fontWeight: '800', letterSpacing: 0.8 }}>
              TODAY&apos;S SESSION
            </Text>
          </View>

          <Text style={{ color: t.text, fontSize: fontSize.xxl, fontWeight: '900', letterSpacing: -0.5 }}>
            {due > 0 ? `${due} due to review` : total > 0 ? 'Nothing due' : 'No words yet'}
          </Text>
          <Text style={{ color: t.muted, fontSize: fontSize.sm }}>
            {total} word{total === 1 ? '' : 's'} · {learned} learned
          </Text>

          <View style={{ gap: 6, marginTop: spacing.xs }}>
            <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
              <Text style={{ color: t.muted, fontSize: fontSize.xs, fontWeight: '700' }}>Overall progress</Text>
              <Text style={{ color: t.text, fontSize: fontSize.xs, fontWeight: '800' }}>{progressPct}%</Text>
            </View>
            <View style={styles.track}>
              <View style={[styles.fill, { width: `${progressPct}%` }]} />
            </View>
          </View>

          <TouchableOpacity
            style={[styles.primaryBtn, { opacity: total === 0 ? 0.5 : 1 }]}
            disabled={total === 0}
            onPress={() => router.push('/acquisition-session' as never)}
            activeOpacity={0.85}
          >
            <Text style={{ color: '#fff', fontWeight: '800', fontSize: fontSize.lg }}>
              {due > 0 ? 'Continue Learning' : 'Practise Anyway'}
            </Text>
            <Ionicons name="arrow-forward" size={18} color="#fff" />
          </TouchableOpacity>
        </View>

        {/* ── Import ──────────────────────────────────────────────── */}
        <TouchableOpacity
          style={styles.contrastCard}
          onPress={() => router.push('/acquisition-import' as never)}
          activeOpacity={0.85}
        >
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.sm }}>
            <Ionicons name="download-outline" size={18} color={t.accent} />
            <Text style={{ color: t.contrastText, fontWeight: '800', fontSize: fontSize.md }}>
              Add vocabulary
            </Text>
          </View>
          <Text style={{ color: 'rgba(242,244,251,0.65)', fontSize: fontSize.sm }}>
            Import a batch file to bring in new words and chunks.
          </Text>
          <View style={styles.contrastBtn}>
            <Text style={{ color: '#fff', fontWeight: '800', fontSize: fontSize.md }}>Import</Text>
          </View>
        </TouchableOpacity>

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
      </TabScrollView>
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
      backgroundColor: t.surface, borderRadius: radius.xl, padding: spacing.lg,
      borderWidth: 1, borderColor: t.border,
      ...elevation.card,
    },
    sectionTitle: {
      color: t.muted, fontSize: fontSize.xs, fontWeight: '800', letterSpacing: 1,
    },
    /** The one card per screen that is allowed to shout. */
    hero: {
      backgroundColor: t.surface, borderRadius: radius.xxl, padding: spacing.xl,
      borderWidth: 1, borderColor: t.border, gap: spacing.sm,
      ...elevation.raised,
    },
    heroBadge: {
      alignSelf: 'flex-start', backgroundColor: t.accentSoft,
      borderRadius: radius.full, paddingHorizontal: spacing.md, paddingVertical: 5,
    },
    chip: {
      flexDirection: 'row', alignItems: 'center', gap: 6,
      backgroundColor: t.surface, borderWidth: 1, borderColor: t.border,
      borderRadius: radius.full, paddingHorizontal: spacing.md, paddingVertical: 7,
      ...elevation.card,
    },
    track: {
      height: 10, borderRadius: radius.full, backgroundColor: t.surface3, overflow: 'hidden',
    },
    fill: {
      height: '100%', borderRadius: radius.full, backgroundColor: t.green,
    },
    /**
     * The dark panel. One per screen at most — it works by being the only thing on the
     * page that inverts, and a second would cancel the first.
     */
    contrastCard: {
      backgroundColor: t.contrast, borderRadius: radius.xxl, padding: spacing.xl,
      gap: spacing.sm, ...elevation.raised,
    },
    contrastBtn: {
      backgroundColor: t.accent, borderRadius: radius.lg,
      paddingVertical: spacing.md, alignItems: 'center', marginTop: spacing.xs,
    },
    primaryBtn: {
      backgroundColor: t.accent, borderRadius: radius.lg,
      paddingVertical: spacing.lg, marginTop: spacing.xs,
      flexDirection: 'row', gap: spacing.sm,
      alignItems: 'center', justifyContent: 'center',
      ...elevation.card,
    },
    row: {
      flexDirection: 'row', alignItems: 'center', paddingVertical: 5,
      borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: t.border,
    },
  });
}
