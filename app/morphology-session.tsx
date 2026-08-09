import { useEffect, useMemo, useRef, useState } from 'react';
import { View, Text, ScrollView, TouchableOpacity, StyleSheet, Alert } from 'react-native';
import { useRouter, useLocalSearchParams } from 'expo-router';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useTheme, spacing, fontSize, radius } from '../src/theme';
import { speakSpanish, stopSpeaking } from '../src/audio';
import {
  buildSession, buildPreview, buildMixedSession, scoreResponse, updateLearnerState,
  PREVIEW_TASK_LABEL, type SessionResults,
} from '../src/morphologyEngine';
import { dbGetFeature } from '../src/morphologyDb';
import type { MorphPhase, MorphSession, MorphTaskType, ScoredResponse, SessionItem } from '../src/morphologyTypes';

const PHASE_LABEL: Record<MorphPhase, string> = {
  warm_up: 'Warm-up',
  structured_input: 'Structured Input',
  discourse_interpretation: 'Interpretation',
  controlled_retrieval: 'Retrieval',
  processing_speed: 'Speed',
};

const blankTally = () => ({ correct: 0, total: 0 });

/** Display name for a feature id, for the per-feature lines in the summary. */
const featureNameFor = (id: string) => dbGetFeature(id)?.display_name ?? id;

const blankTotals = () => ({
  structured: blankTally(), discourse: blankTally(),
  audio: blankTally(), reconstruction: blankTally(),
});

export default function MorphologySessionScreen() {
  const t      = useTheme();
  const router = useRouter();
  const params = useLocalSearchParams<{ featureId: string; sandbox?: string; taskType?: string; mixed?: string }>();
  const featureId = params.featureId ?? '';

  /** Interleaves every unlocked feature so the tense cannot be predicted from the run. */
  const mixed = params.mixed === '1';

  // Sandbox: one task type, every gate ignored, nothing recorded. Used to verify that a
  // task behaves as intended without the run counting as practice.
  const sandbox  = params.sandbox === '1';
  const taskType = params.taskType as MorphTaskType | undefined;

  const [session, setSession]   = useState<MorphSession | null>(null);
  const [index, setIndex]       = useState(0);
  const [result, setResult]     = useState<ScoredResponse | null>(null);
  const [loading, setLoading]   = useState(true);
  const [interventions, setInterventions] = useState<string[]>([]);

  // Discourse reveals sentences one at a time.
  const [revealed, setRevealed] = useState(0);
  // Processing speed hides the form after displayMs.
  const [formVisible, setFormVisible] = useState(true);
  // Learners may want to drill silently; the toggle persists across the session.
  const [audioOn, setAudioOn] = useState(true);
  // Held in a ref so `say` always sees the current setting without the per-item effect
  // depending on it — otherwise muting mid-item would restart the discourse reveal.
  const audioOnRef = useRef(true);
  useEffect(() => { audioOnRef.current = audioOn; }, [audioOn]);

  /** Speaks Spanish unless audio is muted. Every playback in this screen goes through it. */
  const say = (text: string) => { if (audioOnRef.current && text) speakSpanish(text); };

  const shownAt = useRef(Date.now());

  /**
   * Tallies keyed by the feature each item came from.
   *
   * A mixed session touches several features in one run, and each one's accuracy bars
   * must move only for its own items — crediting the imperfect for a preterite answer
   * would corrupt the gates every later phase depends on. A focused session simply ends
   * up with a single key, so both paths use the same accounting.
   */
  const totals  = useRef(new Map<string, ReturnType<typeof blankTotals>>());
  const msTotal = useRef({ sum: 0, n: 0 });

  const tallyFor = (id: string) => {
    let entry = totals.current.get(id);
    if (!entry) { entry = blankTotals(); totals.current.set(id, entry); }
    return entry;
  };

  const styles = makeStyles(t);

  /** Builds (or rebuilds) the session and resets every per-run accumulator. */
  const start = () => {
    try {
      const s = sandbox && taskType ? buildPreview(featureId, taskType)
              : mixed                ? buildMixedSession()
              : buildSession(featureId);
      if (!s || s.items.length === 0) {
        Alert.alert(
          'No content',
          sandbox
            ? 'This feature has nothing this task can draw from. Check the counts on the sandbox screen.'
            : mixed
              ? 'Mixed review needs at least two unlocked verb features. Keep practising a single tense first.'
              : 'This feature has no exemplars yet. Add exemplar JSON and reload.',
          [{ text: 'OK', onPress: () => router.back() }],
        );
        return;
      }
      totals.current  = new Map();
      msTotal.current = { sum: 0, n: 0 };
      setInterventions([]);
      setResult(null);
      setIndex(0);
      setSession(s);
      setLoading(false);
    } catch (e) {
      Alert.alert('Error', e instanceof Error ? e.message : String(e), [{ text: 'OK', onPress: () => router.back() }]);
    }
  };

  useEffect(start, [featureId, sandbox, taskType, mixed]);

  const item: SessionItem | undefined = session?.items[index];

  // Per-item setup: reset timers, reveal state, and play audio where relevant.
  useEffect(() => {
    if (!item) return;
    setResult(null);
    setRevealed(0);
    setFormVisible(true);
    shownAt.current = Date.now();

    // Every phase gets the phonological channel: the form is spoken as well as shown,
    // so contrasts that differ only by stress (hablo vs habló) are audible, not just
    // visible. Discourse speaks each sentence as it is revealed instead.
    if (item.taskType !== 'task_discourse') say(item.inputText);

    if (item.taskType === 'task_discourse' && item.sentences) {
      const lines = item.sentences;
      say(lines[0] ?? '');
      setRevealed(1);
      let n = 1;
      const timer = setInterval(() => {
        n += 1;
        setRevealed(n);
        say(lines[n - 1] ?? '');
        if (n >= lines.length) clearInterval(timer);
      }, 2200); // long enough for a short sentence to finish speaking
      return () => { clearInterval(timer); stopSpeaking(); };
    }

    if (item.displayMs) {
      // Automaticity check: cut the audio the instant the form disappears, otherwise
      // the learner could still decode it by ear after the visual window closes.
      const timer = setTimeout(() => { setFormVisible(false); stopSpeaking(); }, item.displayMs);
      return () => { clearTimeout(timer); stopSpeaking(); };
    }
    return () => stopSpeaking();
  }, [item?.itemId]);

  useEffect(() => () => stopSpeaking(), []);

  const answer = (choice: string) => {
    if (!item || result) return;
    const ms = Date.now() - shownAt.current;
    // Sandbox responses are never logged, so they cannot become warm-up material or
    // count as a phase's first data.
    const scored = scoreResponse(item, choice, ms, { log: !sandbox });
    setResult(scored);

    // Re-speak the target on feedback so the correct form is heard at the moment its
    // meaning lands. Discourse has no single target form to speak.
    if (item.taskType !== 'task_discourse') {
      const target = item.taskType === 'task_reconstruction' ? item.correctAnswer : item.inputText;
      setTimeout(() => say(target), 250);
    }

    // Accumulate per-phase accuracy against the item's own feature.
    const featureTotals = tallyFor(item.featureId);
    const bucket = item.taskType === 'task_discourse' ? featureTotals.discourse
                 : item.taskType === 'task_reconstruction' ? featureTotals.reconstruction
                 : item.taskType === 'task_audio_contrast' ? featureTotals.audio
                 : featureTotals.structured;
    bucket.total  += 1;
    if (scored.correct) bucket.correct += 1;

    msTotal.current.sum += ms;
    msTotal.current.n   += 1;

    if (scored.interventions.length > 0) {
      setInterventions(prev => [...new Set([...prev, ...scored.interventions])]);
    }
  };

  const next = () => {
    if (!session) return;
    if (index + 1 >= session.items.length) {
      if (sandbox) {
        let correct = 0;
        let total   = 0;
        for (const tally of totals.current.values()) {
          correct += tally.structured.correct + tally.discourse.correct + tally.audio.correct + tally.reconstruction.correct;
          total   += tally.structured.total + tally.discourse.total + tally.audio.total + tally.reconstruction.total;
        }
        const avgMs = msTotal.current.n > 0 ? Math.round(msTotal.current.sum / msTotal.current.n) : 0;
        Alert.alert(
          'Sandbox run complete',
          `${correct} / ${total} correct\nAvg response ${avgMs} ms\n\nNothing was recorded — your progress is unchanged.`,
          [
            { text: 'Run again', onPress: start },
            { text: 'Done', style: 'cancel', onPress: () => router.back() },
          ],
        );
        return;
      }
      const avgMs = msTotal.current.n > 0 ? msTotal.current.sum / msTotal.current.n : 0;

      try {
        /**
         * One state update per feature the session actually touched.
         *
         * The average response time is session-wide rather than per feature: it is a
         * measure of the learner, and splitting a dozen responses across several
         * features would make each feature's figure noise.
         */
        const lines: string[] = [];
        for (const [id, tally] of totals.current) {
          const results: SessionResults = {
            structured:     tally.structured,
            discourse:      tally.discourse,
            audio:          tally.audio,
            reconstruction: tally.reconstruction,
            averageResponseMs: avgMs,
          };
          const updated = updateLearnerState(id, results);
          lines.push(
            `${featureNameFor(id)}: ${Math.round(updated.structured_input_accuracy * 100)}% · ${updated.status}`,
          );
        }

        Alert.alert(
          'Session complete',
          [...lines, `Avg response ${Math.round(avgMs)} ms`].join('\n'),
          [{ text: 'OK', onPress: () => router.back() }],
        );
      } catch (e) {
        Alert.alert('Error saving progress', e instanceof Error ? e.message : String(e),
          [{ text: 'OK', onPress: () => router.back() }]);
      }
      return;
    }
    setIndex(i => i + 1);
  };

  const phaseProgress = useMemo(() => {
    if (!session || !item) return { pos: 0, total: 1 };
    const same = session.items.filter(i => i.phase === item.phase);
    const pos  = same.findIndex(i => i.itemId === item.itemId) + 1;
    return { pos, total: same.length };
  }, [session, item?.itemId]);

  if (loading || !session || !item) {
    return (
      <SafeAreaView style={{ flex: 1, backgroundColor: t.bg, justifyContent: 'center', alignItems: 'center' }}>
        <Text style={{ color: t.muted, fontSize: fontSize.md }}>Building your session…</Text>
      </SafeAreaView>
    );
  }

  const verdictColour = result ? (result.correct ? t.green : t.red) : t.accent;
  const discourseReady = item.taskType !== 'task_discourse' || revealed >= (item.sentences?.length ?? 0);

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: t.bg }}>
      {/* Progress */}
      <View style={{ height: 4, backgroundColor: t.border }}>
        <View style={{ height: '100%', width: `${((index + 1) / session.items.length) * 100}%`, backgroundColor: sandbox ? t.yellow : t.accent }} />
      </View>

      {sandbox && (
        <View style={{ backgroundColor: t.yellowSoft, borderBottomWidth: 1, borderBottomColor: t.yellow, paddingHorizontal: spacing.lg, paddingVertical: spacing.sm }}>
          <Text style={{ color: t.yellow, fontSize: fontSize.xs, fontWeight: '800', letterSpacing: 1 }}>
            🧪 SANDBOX · {taskType ? PREVIEW_TASK_LABEL[taskType] : 'preview'}
          </Text>
          <Text style={{ color: t.muted, fontSize: fontSize.xs, marginTop: 2 }}>
            {session.featureName} · nothing is recorded
          </Text>
        </View>
      )}

      <View style={styles.header}>
        <TouchableOpacity onPress={() => { stopSpeaking(); router.back(); }}>
          <Text style={{ color: t.muted, fontSize: fontSize.md }}>✕</Text>
        </TouchableOpacity>
        <Text style={{ color: t.muted, fontSize: fontSize.sm, fontWeight: '600' }}>
          {index + 1} / {session.items.length}
        </Text>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.md }}>
          <Text style={{ color: t.accent, fontSize: fontSize.sm, fontWeight: '800' }}>
            {PHASE_LABEL[item.phase]} {phaseProgress.pos}/{phaseProgress.total}
          </Text>
          <TouchableOpacity onPress={() => { setAudioOn(v => !v); stopSpeaking(); }}>
            <Text style={{ fontSize: fontSize.lg }}>{audioOn ? '🔊' : '🔇'}</Text>
          </TouchableOpacity>
        </View>
      </View>

      <ScrollView contentContainerStyle={{ padding: spacing.lg, gap: spacing.lg, flexGrow: 1 }}>
        {interventions.length > 0 && (
          <View style={{ padding: spacing.sm, borderRadius: radius.md, backgroundColor: t.yellowSoft, borderWidth: 1, borderColor: t.yellow }}>
            <Text style={{ color: t.yellow, fontSize: fontSize.xs }}>
              Adjusting: {interventions.join(', ').replace(/_/g, ' ')}
            </Text>
          </View>
        )}

        {/* ── Stimulus ────────────────────────────────────────────────── */}
        <View style={styles.promptCard}>
          {item.taskType === 'task_discourse' ? (
            <View style={{ gap: spacing.sm }}>
              {(item.sentences ?? []).slice(0, revealed).map((s, i) => (
                <Text key={i} style={{ color: t.text, fontSize: fontSize.lg, fontWeight: '700' }}>{s}</Text>
              ))}
              {!discourseReady && <Text style={{ color: t.muted, fontSize: fontSize.sm }}>…</Text>}
            </View>
          ) : item.taskType === 'task_reconstruction' || item.taskType === 'task_audio_contrast' ? (
            <TouchableOpacity
              onPress={() => say(item.inputText)}
              style={{
                flexDirection: 'row', alignItems: 'center', alignSelf: 'flex-start', gap: spacing.sm,
                paddingHorizontal: spacing.lg, paddingVertical: spacing.sm,
                backgroundColor: t.accentSoft, borderWidth: 1, borderColor: t.accent, borderRadius: radius.full,
              }}
            >
              <Text style={{ fontSize: fontSize.lg }}>🔊</Text>
              <Text style={{ color: t.accent, fontWeight: '700', fontSize: fontSize.md }}>Play again</Text>
            </TouchableOpacity>
          ) : (
            <View style={{ minHeight: 56, justifyContent: 'center' }}>
              {formVisible ? (
                // Tap the form to hear it again — replay is disabled once the speed
                // phase hides it, since re-hearing would defeat the automaticity check.
                <TouchableOpacity onPress={() => say(item.inputText)} disabled={!!item.displayMs}>
                  <Text style={{ color: t.text, fontSize: fontSize.xxxl, fontWeight: '900', textAlign: 'center' }}>
                    {item.inputText}
                  </Text>
                  {!item.displayMs && (
                    <Text style={{ color: t.muted, fontSize: fontSize.xs, textAlign: 'center', marginTop: 2 }}>
                      🔊 tap to hear
                    </Text>
                  )}
                </TouchableOpacity>
              ) : (
                <Text style={{ color: t.muted, fontSize: fontSize.md, textAlign: 'center', fontStyle: 'italic' }}>
                  (form hidden — answer from memory)
                </Text>
              )}
              {item.displayMs && formVisible && (
                <Text style={{ color: t.yellow, fontSize: fontSize.xs, textAlign: 'center', marginTop: 4 }}>
                  ⏱ memorise quickly
                </Text>
              )}
            </View>
          )}

          <Text style={{ color: t.muted, fontSize: fontSize.md, marginTop: spacing.md, textAlign: 'center' }}>
            {item.question}
          </Text>
        </View>

        {/* ── Options ─────────────────────────────────────────────────── */}
        {discourseReady && (
          <View style={{ gap: spacing.sm }}>
            {item.options.map((opt, i) => {
              const isCorrect = opt === item.correctAnswer;
              const style = result
                ? isCorrect
                  ? [styles.option, { borderColor: t.green, backgroundColor: t.greenSoft }]
                  : [styles.option, { opacity: 0.5 }]
                : [styles.option];
              return (
                <TouchableOpacity key={i} style={style} disabled={!!result} onPress={() => answer(opt)}>
                  <Text style={{
                    color: result && isCorrect ? t.green : t.text,
                    fontWeight: '700', fontSize: fontSize.md, textAlign: 'center',
                  }}>{opt}</Text>
                </TouchableOpacity>
              );
            })}
          </View>
        )}

        {/* ── Feedback ────────────────────────────────────────────────── */}
        {result && (
          <View style={[styles.verdictCard, { borderColor: verdictColour, backgroundColor: `${verdictColour}15` }]}>
            <Text style={{ color: verdictColour, fontSize: fontSize.lg, fontWeight: '900' }}>
              {result.correct ? '✓ Correct' : '✗ Not quite'}
            </Text>
            {/* Meaning, not just right/wrong — this is the form-to-meaning connection. */}
            <Text style={{ color: t.text, fontSize: fontSize.md, marginTop: 4 }}>{result.meaning}</Text>
            {item.taskType !== 'task_discourse' && (
              <TouchableOpacity
                onPress={() => say(item.taskType === 'task_reconstruction' ? item.correctAnswer : item.inputText)}
                style={{
                  flexDirection: 'row', alignItems: 'center', alignSelf: 'flex-start', gap: spacing.sm,
                  marginTop: spacing.sm, paddingHorizontal: spacing.md, paddingVertical: 6,
                  backgroundColor: t.accentSoft, borderWidth: 1, borderColor: t.accent, borderRadius: radius.full,
                }}
              >
                <Text style={{ fontSize: fontSize.md }}>🔊</Text>
                <Text style={{ color: t.accent, fontWeight: '700', fontSize: fontSize.sm }}>Hear the form</Text>
              </TouchableOpacity>
            )}
            <TouchableOpacity style={[styles.startBtn, { marginTop: spacing.md, backgroundColor: verdictColour }]} onPress={next}>
              <Text style={{ color: '#fff', fontWeight: '800', fontSize: fontSize.md }}>
                {index + 1 >= session.items.length ? 'Finish →' : 'Next →'}
              </Text>
            </TouchableOpacity>
          </View>
        )}
      </ScrollView>
    </SafeAreaView>
  );
}

function makeStyles(t: ReturnType<typeof useTheme>) {
  return StyleSheet.create({
    header: {
      flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
      paddingHorizontal: spacing.lg, paddingVertical: spacing.md,
    },
    promptCard: {
      backgroundColor: t.surface, borderRadius: radius.lg, padding: spacing.lg,
      borderWidth: 1, borderColor: t.border,
    },
    option: {
      backgroundColor: t.surface, borderRadius: radius.md, padding: spacing.md,
      borderWidth: 1.5, borderColor: t.border,
    },
    verdictCard: {
      borderRadius: radius.lg, padding: spacing.lg, borderWidth: 1.5,
    },
    startBtn: {
      backgroundColor: t.accent, borderRadius: radius.md,
      paddingVertical: spacing.md, alignItems: 'center',
    },
  });
}
