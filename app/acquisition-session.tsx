import { useEffect, useMemo, useRef, useState } from 'react';
import {
  View, Text, ScrollView, TouchableOpacity, TextInput, StyleSheet, Alert, ActivityIndicator,
} from 'react-native';
import { useRouter } from 'expo-router';
import { SafeAreaView } from 'react-native-safe-area-context';
import * as Speech from 'expo-speech';
import { useTheme, spacing, fontSize, radius, type Theme } from '../src/theme';
import {
  useSpeechEvent, stopRecognition, abortRecognition, requestMicPermission,
  speechRecognitionAvailable, SPEECH_UNAVAILABLE_MESSAGE,
} from '../src/speech';
import {
  blankWholeWord, buildSession, computeRetrievabilityForAll, updateAfterReview,
  type SessionItem,
} from '../src/acquisitionEngine';
import { getAllConstructions, setBoolSetting, type AcqConstruction, type AcqExample } from '../src/acquisitionDb';
import { evaluateResponse, buildChoices, cleanForSpeech, type EvalResult } from '../src/acquisitionEvaluator';
import {
  COMPONENT_LABEL, TASK_LABEL, getPresentationMode,
  type ComponentType, type TaskType,
} from '../src/acquisitionConstants';

/**
 * Acquisition exercise session.
 *
 * Renders all ten task types over a queue assembled by the engine. Response time is
 * measured from the moment the item is rendered to submission, because that latency —
 * not just correctness — is what separates a retrieved memory from a reconstructed one,
 * and it feeds the FSRS grade directly.
 */

// ─── Speech recognition start ─────────────────────────────────────────────────

/**
 * `src/speech.ts` provides the guarded event hooks and lifecycle calls, but its start
 * helper hardcodes es-ES. This module must honour each construction's own locale, so
 * only the start call is re-implemented here, using the same require-guard pattern —
 * the native module is absent in Expo Go and importing it directly would take down the
 * whole screen rather than just the speaking exercise.
 */
function startRecognition(locale: string): void {
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const mod = require('expo-speech-recognition').ExpoSpeechRecognitionModule as {
      start(o: { lang?: string; interimResults?: boolean; continuous?: boolean }): void;
    };
    mod.start({ lang: locale, interimResults: true, continuous: false });
  } catch {
    // Unavailable — the UI already shows the development-build message.
  }
}

// ─── Task descriptor ──────────────────────────────────────────────────────────

type InputMode = 'choice' | 'text' | 'speech';

interface TaskView {
  mode: InputMode;
  /** Large text shown as the stimulus. Empty when the item is audio-only. */
  stimulus: string;
  question: string;
  hint?: string;
  choices?: string[];
  /** Spoken automatically when the item renders. */
  speakOnRender?: string;
  /** Passed to the evaluator so it knows what a correct answer is. */
  targetForm?: string;
  expectedCompletion?: string;
  exampleSpanish?: string;
}

const PERSON_LABEL: Record<string, string> = {
  first_singular: 'yo', second_singular: 'tú', third_singular: 'él / ella',
  first_plural: 'nosotros', third_plural: 'ellos / ellas',
};

const FORM_LABEL: Record<string, string> = {
  masculine_singular: 'masculine singular', masculine_plural: 'masculine plural',
  feminine_singular: 'feminine singular', feminine_plural: 'feminine plural',
};

/**
 * The example the engine assigned to this item. `exampleIndex` cycles on the component's
 * review count, so repeat exposures walk the whole authored set rather than pinning to
 * the first one. The fallback covers a construction with no examples at all.
 */
function exampleFor(item: SessionItem): AcqExample | null {
  return item.examples[item.exampleIndex] ?? item.examples[0] ?? null;
}

/**
 * Turns a queue item into everything the renderer and the evaluator need.
 *
 * Each branch also supplies the answer key, so the two never drift: whatever the prompt
 * asks for is exactly what `evaluateResponse` is told to accept.
 */
function buildTaskView(item: SessionItem, distractors: string[]): TaskView {
  const c = item.construction;
  const example = exampleFor(item);
  const speakText = cleanForSpeech(c.audioTtsText || c.surfaceForm);

  // Contrastive retrieval: the real meaning against the English form the learner just
  // fell for. Two options only — a wider field would let the trap be eliminated rather
  // than rejected.
  if (item.isContrastive) {
    return {
      mode: 'choice',
      stimulus: c.surfaceForm,
      question: 'Which does this actually mean?',
      hint: c.cognateEnglishForm ? `Not "${c.cognateEnglishForm}" — that is the trap.` : undefined,
      choices: buildChoices(c.translationPrimary ?? '', [c.cognateEnglishForm ?? ''], 2),
      speakOnRender: speakText,
    };
  }

  switch (item.taskType) {
    case 'meaning_recall':
      return {
        mode: 'choice',
        stimulus: c.surfaceForm,
        question: 'What does this mean?',
        choices: buildChoices(c.translationPrimary ?? '', distractors),
        speakOnRender: speakText,
      };

    case 'listening_comprehension':
      return {
        // Audio only — showing the written form would turn a listening item into reading.
        mode: 'choice',
        stimulus: '',
        question: 'What did you hear?',
        choices: buildChoices(c.translationPrimary ?? '', distractors),
        speakOnRender: speakText,
      };

    case 'reverse_translation':
      return {
        mode: 'text',
        stimulus: c.translationPrimary ?? c.surfaceForm,
        question: 'Type this in Spanish',
      };

    case 'audio_transcription':
      return {
        mode: 'text',
        stimulus: '',
        question: 'Type what you hear',
        speakOnRender: speakText,
      };

    case 'sentence_completion': {
      const target = example?.targetHighlight ?? c.surfaceForm;
      // Falls back to a bare blank when the target is not present as its own word —
      // showing the sentence unblanked would give the answer away.
      const blanked = (example && blankWholeWord(example.spanish, target)) || '______';
      return {
        mode: 'text',
        stimulus: blanked,
        question: 'Type the missing word',
        hint: example?.english,
        targetForm: target,
      };
    }

    case 'chunk_completion': {
      // Show the opening word, ask for the rest.
      const words = c.surfaceForm.split(/\s+/);
      const shown = words.slice(0, Math.max(1, Math.floor(words.length / 2))).join(' ');
      const rest  = words.slice(Math.max(1, Math.floor(words.length / 2))).join(' ');
      return {
        mode: 'text',
        stimulus: `${shown} …`,
        question: 'Complete the phrase',
        hint: c.translationPrimary ?? undefined,
        expectedCompletion: rest || c.surfaceForm,
      };
    }

    case 'conjugation_retrieval': {
      const paradigm = (c.morphologicalForms as Record<string, Record<string, Record<string, string>>>)
        ?.verb_paradigm ?? {};
      const tense = Object.keys(paradigm)[0];
      const forms = tense ? paradigm[tense]! : {};
      const person = Object.keys(forms)[0];
      return {
        mode: 'text',
        stimulus: c.lemma ?? c.surfaceForm,
        question: person
          ? `${tense} · ${PERSON_LABEL[person] ?? person}`
          : 'Type the conjugated form',
        targetForm: person ? forms[person] : c.surfaceForm,
      };
    }

    case 'agreement_retrieval': {
      const forms = (c.morphologicalForms as Record<string, Record<string, string>>);
      const table = forms?.adjective_forms ?? forms?.noun_forms ?? {};
      const key = Object.keys(table).find(k => table[k] !== c.surfaceForm) ?? Object.keys(table)[0];
      return {
        mode: 'text',
        stimulus: c.surfaceForm,
        question: key ? `Type the ${FORM_LABEL[key] ?? key} form` : 'Type the agreeing form',
        targetForm: key ? table[key] : c.surfaceForm,
      };
    }

    case 'collocation_retrieval': {
      const collocation = [...c.collocations].sort(
        (a, b) => (a.priority ?? 99) - (b.priority ?? 99),
      )[0];
      return {
        mode: 'text',
        stimulus: collocation?.english ?? (c.translationPrimary ?? c.surfaceForm),
        question: 'Type the Spanish collocation',
        expectedCompletion: collocation?.spanish ?? c.surfaceForm,
      };
    }

    case 'sentence_production':
      return {
        mode: 'speech',
        stimulus: example?.english ?? (c.translationPrimary ?? c.surfaceForm),
        question: 'Say this in Spanish',
        exampleSpanish: example?.spanish ?? c.surfaceForm,
      };

    default:
      return { mode: 'choice', stimulus: c.surfaceForm, question: 'What does this mean?', choices: [] };
  }
}

// ─── Screen ───────────────────────────────────────────────────────────────────

interface Tally { correct: number; total: number; ms: number }

export default function AcquisitionSessionScreen() {
  const t = useTheme();
  const router = useRouter();

  const [items, setItems]     = useState<SessionItem[]>([]);
  const [index, setIndex]     = useState(0);
  const [loading, setLoading] = useState(true);
  const [result, setResult]   = useState<EvalResult | null>(null);
  const [typed, setTyped]     = useState('');
  const [transcript, setTranscript] = useState('');
  const [listening, setListening]   = useState(false);
  /** Shown after a false friend is missed, before advancing. */
  const [contrastive, setContrastive] = useState<AcqConstruction | null>(null);
  const [unlockNote, setUnlockNote]   = useState<ComponentType[]>([]);

  const shownAt = useRef(Date.now());
  /** One id for this sitting, so the dashboard can report trends per session. */
  const sessionId = useRef(`s-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`);
  const tallies = useRef<Record<string, Tally>>({});
  const unlockedAll = useRef<{ surfaceForm: string; components: ComponentType[] }[]>([]);
  const dormantAll  = useRef<string[]>([]);
  const skippedCount = useRef(0);

  // Distractor pool: other constructions' translations, so wrong options are plausible.
  const distractors = useMemo(() => {
    try {
      return getAllConstructions()
        .map(c => c.translationPrimary ?? '')
        .filter(Boolean);
    } catch { return []; }
  }, []);

  useEffect(() => {
    try {
      computeRetrievabilityForAll();
      const queue = buildSession();
      if (queue.length === 0) {
        Alert.alert(
          'Nothing due',
          'No components are due for review and there is nothing new to introduce. Import more constructions, or come back when reviews fall due.',
          [{ text: 'OK', onPress: () => router.back() }],
        );
        return;
      }
      setItems(queue);
      setLoading(false);
    } catch (e) {
      Alert.alert('Error', e instanceof Error ? e.message : String(e), [{ text: 'OK', onPress: () => router.back() }]);
    }
  }, []);

  const item = items[index];
  const view = useMemo(() => (item ? buildTaskView(item, distractors) : null), [item?.itemId, distractors]);

  // Per-item setup: reset input, restart the clock, auto-play audio.
  useEffect(() => {
    if (!item || !view) return;
    setResult(null);
    setTyped('');
    setTranscript('');
    setListening(false);
    setContrastive(null);
    setUnlockNote([]);
    shownAt.current = Date.now();

    if (view.speakOnRender) {
      Speech.stop();
      Speech.speak(view.speakOnRender, {
        language: item.construction.audioLocale,
        rate: item.construction.audioTtsRate,
      });
    }
    return () => { Speech.stop(); abortRecognition(); };
  }, [item?.itemId]);

  useEffect(() => () => { Speech.stop(); abortRecognition(); }, []);

  // Live transcript while the learner speaks.
  useSpeechEvent<{ results?: { transcript?: string }[] }>('result', payload => {
    const text = payload?.results?.[0]?.transcript ?? '';
    if (text) setTranscript(text);
  });
  useSpeechEvent('end', () => setListening(false));
  useSpeechEvent('error', () => setListening(false));

  const speakCurrent = () => {
    if (!item) return;
    const text = cleanForSpeech(item.construction.audioTtsText || item.construction.surfaceForm);
    Speech.stop();
    Speech.speak(text, { language: item.construction.audioLocale, rate: item.construction.audioTtsRate });
  };

  const beginListening = async () => {
    if (!item) return;
    if (!speechRecognitionAvailable) { Alert.alert('Unavailable', SPEECH_UNAVAILABLE_MESSAGE); return; }
    const granted = await requestMicPermission();
    if (!granted) { Alert.alert('Microphone needed', 'Grant microphone access to use speaking exercises.'); return; }
    setTranscript('');
    setListening(true);
    startRecognition(item.construction.audioLocale);
  };

  const submit = (raw: string) => {
    if (!item || !view || result) return;
    const responseMs = Date.now() - shownAt.current;

    const evaluation = evaluateResponse({
      taskType: item.taskType,
      construction: item.construction,
      response: raw,
      responseMs,
      isMultipleChoice: view.mode === 'choice',
      targetForm: view.targetForm,
      expectedCompletion: view.expectedCompletion,
      exampleSpanish: view.exampleSpanish,
    });
    setResult(evaluation);

    const outcome = updateAfterReview(
      item.constructionId, item.componentType, evaluation.verdict, responseMs, item.taskType,
      {
        response: raw,
        orthographicErrorRate: evaluation.orthographicErrorRate,
        phonologicalErrorRate: evaluation.phonologicalErrorRate,
        sessionId: sessionId.current,
      },
    );

    // Tally by component for the results screen.
    const key = item.componentType;
    const tally = tallies.current[key] ?? { correct: 0, total: 0, ms: 0 };
    tally.total += 1;
    tally.ms += responseMs;
    if (evaluation.verdict !== 'incorrect') tally.correct += 1;
    tallies.current[key] = tally;

    if (outcome.newlyUnlocked.length > 0) {
      setUnlockNote(outcome.newlyUnlocked);
      unlockedAll.current.push({
        surfaceForm: item.construction.surfaceForm,
        components: outcome.newlyUnlocked,
      });
    }
    if (outcome.stability >= 365) dormantAll.current.push(item.construction.surfaceForm);

    // A missed false friend gets the warning now and a forced contrastive retrieval as
    // the very next item. The guard stops a wrong answer on the contrastive item from
    // queueing another one indefinitely.
    if (outcome.contrastiveRequired && !item.isContrastive) {
      setContrastive(item.construction);
      setItems(prev => {
        const queue = [...prev];
        queue.splice(index + 1, 0, {
          ...item,
          itemId: `${item.itemId}-contrastive`,
          taskType: 'meaning_recall',
          isContrastive: true,
          isNew: false,
          isWarmUp: false,
          isFirstPresentation: false,
        });
        return queue;
      });
    }

    Speech.stop();
  };

  /**
   * Passes on an item without recording anything.
   *
   * A skip is not a lapse — grading it as one would drive down a component the learner
   * simply could not attempt right now. Nothing is logged and no FSRS state moves, so
   * the item stays due and comes back in a later session.
   */
  const skip = () => {
    skippedCount.current += 1;
    Speech.stop();
    abortRecognition();
    next();
  };

  /**
   * Turns speaking exercises off for good, then skips the current item.
   *
   * Items already queued in this session keep their own Skip button rather than being
   * pulled out from under the learner mid-run; the preference takes effect when the next
   * session is built.
   */
  const disableSpeechTasks = () => {
    try {
      setBoolSetting('skip_speech_tasks', true);
      Alert.alert(
        'Speaking exercises off',
        'Future sessions will not schedule them. Your pronunciation memories are kept and simply paused — turn this back on from the Learn tab whenever you want.',
      );
    } catch (e) {
      Alert.alert('Could not save', e instanceof Error ? e.message : String(e));
    }
    skip();
  };

  const next = () => {
    if (index + 1 >= items.length) {
      const summary = {
        components: Object.entries(tallies.current).map(([componentType, v]) => ({
          componentType,
          correct: v.correct,
          total: v.total,
          avgMs: v.total > 0 ? Math.round(v.ms / v.total) : 0,
        })),
        unlocked: unlockedAll.current,
        dormant: [...new Set(dormantAll.current)],
        skipped: skippedCount.current,
      };
      router.replace({
        pathname: '/acquisition-results',
        params: { summary: JSON.stringify(summary) },
      } as never);
      return;
    }
    setIndex(i => i + 1);
  };

  const styles = makeStyles(t);

  if (loading || !item || !view) {
    return (
      <SafeAreaView style={{ flex: 1, backgroundColor: t.bg, justifyContent: 'center', alignItems: 'center' }}>
        <ActivityIndicator color={t.accent} />
        <Text style={{ color: t.muted, fontSize: fontSize.md, marginTop: spacing.md }}>Building your session…</Text>
      </SafeAreaView>
    );
  }

  const presentation = item.isFirstPresentation
    ? getPresentationMode(item.construction.concreteness, item.construction.audioListeningFirst)
    : null;

  const verdictColour = !result ? t.accent
    : result.verdict === 'correct' ? t.green
    : result.verdict === 'typo'    ? t.yellow
    : t.red;

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: t.bg }}>
      <View style={{ height: 4, backgroundColor: t.border }}>
        <View style={{ height: '100%', width: `${((index + 1) / items.length) * 100}%`, backgroundColor: t.accent }} />
      </View>

      <View style={styles.header}>
        <TouchableOpacity onPress={() => { Speech.stop(); abortRecognition(); router.back(); }}>
          <Text style={{ color: t.muted, fontSize: fontSize.md }}>✕</Text>
        </TouchableOpacity>
        <Text style={{ color: t.muted, fontSize: fontSize.sm, fontWeight: '600' }}>
          {index + 1} / {items.length}
        </Text>
        <Text style={{ color: t.accent, fontSize: fontSize.xs, fontWeight: '800' }}>
          {COMPONENT_LABEL[item.componentType]} · {TASK_LABEL[item.taskType]}
        </Text>
      </View>

      <ScrollView contentContainerStyle={{ padding: spacing.lg, gap: spacing.lg, flexGrow: 1 }} keyboardShouldPersistTaps="handled">
        {(item.isWarmUp || item.isNew) && (
          <Text style={{ color: t.muted, fontSize: fontSize.xs, fontWeight: '800', letterSpacing: 1 }}>
            {item.isWarmUp ? '↻ WARM-UP — RECENTLY MISSED' : '✦ NEW'}
          </Text>
        )}

        {/* First presentation — how a construction is introduced depends on how
            concrete it is, and listening-first items withhold the written form. */}
        {presentation && !result && (
          <FirstPresentation mode={presentation} construction={item.construction} t={t} onReplay={speakCurrent} />
        )}

        {/* ── Stimulus ────────────────────────────────────────────── */}
        <View style={styles.promptCard}>
          {view.stimulus ? (
            <Text style={{ color: t.text, fontSize: fontSize.xxl, fontWeight: '900', textAlign: 'center' }}>
              {view.stimulus}
            </Text>
          ) : (
            <TouchableOpacity onPress={speakCurrent} style={styles.replayBtn}>
              <Text style={{ fontSize: fontSize.lg }}>🔊</Text>
              <Text style={{ color: t.accent, fontWeight: '700', fontSize: fontSize.md }}>Play again</Text>
            </TouchableOpacity>
          )}

          {view.hint && (
            <Text style={{ color: t.muted, fontSize: fontSize.sm, marginTop: spacing.sm, textAlign: 'center' }}>
              {view.hint}
            </Text>
          )}
          <Text style={{ color: t.muted, fontSize: fontSize.md, marginTop: spacing.md, textAlign: 'center' }}>
            {view.question}
          </Text>
        </View>

        {/* ── Input ───────────────────────────────────────────────── */}
        {view.mode === 'choice' && (
          <View style={{ gap: spacing.sm }}>
            {(view.choices ?? []).map((option, i) => {
              const isCorrect = result && option === (item.construction.translationPrimary ?? '');
              const style = result
                ? isCorrect
                  ? [styles.option, { borderColor: t.green, backgroundColor: t.greenSoft }]
                  : [styles.option, { opacity: 0.5 }]
                : [styles.option];
              return (
                <TouchableOpacity key={i} style={style} disabled={!!result} onPress={() => submit(option)}>
                  <Text style={{ color: t.text, fontWeight: '700', fontSize: fontSize.md, textAlign: 'center' }}>
                    {option}
                  </Text>
                </TouchableOpacity>
              );
            })}
          </View>
        )}

        {view.mode === 'text' && (
          <View style={{ gap: spacing.sm }}>
            <TextInput
              value={typed}
              onChangeText={setTyped}
              editable={!result}
              autoCapitalize="none"
              autoCorrect={false}
              placeholder="Type your answer…"
              placeholderTextColor={t.muted}
              onSubmitEditing={() => typed.trim() && submit(typed)}
              style={{
                backgroundColor: t.surface, borderRadius: radius.md, borderWidth: 1.5,
                borderColor: result ? verdictColour : t.border,
                paddingHorizontal: spacing.md, paddingVertical: spacing.md,
                color: t.text, fontSize: fontSize.lg, textAlign: 'center',
              }}
            />
            {!result && (
              <TouchableOpacity
                style={[styles.primaryBtn, { opacity: typed.trim() ? 1 : 0.4 }]}
                disabled={!typed.trim()}
                onPress={() => submit(typed)}
              >
                <Text style={{ color: '#fff', fontWeight: '800', fontSize: fontSize.md }}>Check</Text>
              </TouchableOpacity>
            )}
          </View>
        )}

        {view.mode === 'speech' && (
          <View style={{ gap: spacing.sm }}>
            {!speechRecognitionAvailable && (
              <View style={[styles.noteBox, { borderColor: t.yellow, backgroundColor: t.yellowSoft }]}>
                <Text style={{ color: t.yellow, fontSize: fontSize.xs }}>{SPEECH_UNAVAILABLE_MESSAGE}</Text>
                <Text style={{ color: t.muted, fontSize: fontSize.xs, marginTop: 4 }}>
                  Skip this item, or turn speaking exercises off so they stop being scheduled.
                </Text>
              </View>
            )}

            {speechRecognitionAvailable && (
              <View style={{
                minHeight: 56, justifyContent: 'center', padding: spacing.md,
                backgroundColor: t.surface, borderRadius: radius.md, borderWidth: 1,
                borderColor: listening ? t.accent : t.border,
              }}>
                <Text style={{ color: transcript ? t.text : t.muted, fontSize: fontSize.md, textAlign: 'center' }}>
                  {transcript || (listening ? 'Listening…' : 'Tap the microphone and say it aloud')}
                </Text>
              </View>
            )}

            {!result && (
              <>
                {speechRecognitionAvailable && (
                  <View style={{ flexDirection: 'row', gap: spacing.sm }}>
                    <TouchableOpacity
                      style={[styles.primaryBtn, { flex: 1, backgroundColor: listening ? t.red : t.accent }]}
                      onPress={() => { if (listening) { stopRecognition(); setListening(false); } else { void beginListening(); } }}
                    >
                      <Text style={{ color: '#fff', fontWeight: '800', fontSize: fontSize.md }}>
                        {listening ? '■ Stop' : '🎤 Speak'}
                      </Text>
                    </TouchableOpacity>
                    <TouchableOpacity
                      style={[styles.primaryBtn, { flex: 1, opacity: transcript.trim() ? 1 : 0.4 }]}
                      disabled={!transcript.trim()}
                      onPress={() => submit(transcript)}
                    >
                      <Text style={{ color: '#fff', fontWeight: '800', fontSize: fontSize.md }}>Check</Text>
                    </TouchableOpacity>
                  </View>
                )}

                {/* Always reachable. Without this a speaking item is a dead end whenever
                    the microphone is unavailable or simply not usable right now. */}
                <TouchableOpacity
                  style={speechRecognitionAvailable
                    ? { paddingVertical: spacing.md, alignItems: 'center' }
                    : styles.primaryBtn}
                  onPress={skip}
                >
                  <Text style={{
                    color: speechRecognitionAvailable ? t.muted : '#fff',
                    fontWeight: '700', fontSize: fontSize.sm,
                  }}>
                    Skip this one →
                  </Text>
                </TouchableOpacity>

                <TouchableOpacity onPress={disableSpeechTasks} style={{ alignItems: 'center' }}>
                  <Text style={{ color: t.muted, fontSize: fontSize.xs, textDecorationLine: 'underline' }}>
                    Turn off speaking exercises
                  </Text>
                </TouchableOpacity>
              </>
            )}
          </View>
        )}

        {/* ── Feedback ────────────────────────────────────────────── */}
        {result && (
          <View style={[styles.verdictCard, { borderColor: verdictColour, backgroundColor: `${verdictColour}15` }]}>
            <Text style={{ color: verdictColour, fontSize: fontSize.lg, fontWeight: '900' }}>
              {result.verdict === 'correct' ? '✓ Correct'
                : result.verdict === 'typo' ? '≈ Almost — check the spelling'
                : '✗ Not quite'}
            </Text>
            <Text style={{ color: t.text, fontSize: fontSize.md, marginTop: 4 }}>
              {item.construction.surfaceForm} — {item.construction.translationPrimary ?? ''}
            </Text>
            <Text style={{ color: t.muted, fontSize: fontSize.xs, marginTop: 2 }}>
              Grade {result.grade} · {Math.round(result.responseMs)} ms
              {result.orthographicErrorRate != null && ` · spelling error ${Math.round(result.orthographicErrorRate * 100)}%`}
              {result.phonologicalErrorRate != null && ` · pronunciation error ${Math.round(result.phonologicalErrorRate * 100)}%`}
            </Text>

            {/* Contrastive display — the whole reason false friends are scheduled. */}
            {contrastive && (
              <View style={[styles.noteBox, { borderColor: t.red, backgroundColor: `${t.red}15`, marginTop: spacing.md }]}>
                <Text style={{ color: t.red, fontSize: fontSize.sm, fontWeight: '800' }}>False friend</Text>
                <View style={{ flexDirection: 'row', gap: spacing.md, marginTop: spacing.sm }}>
                  <View style={{ flex: 1 }}>
                    <Text style={{ color: t.text, fontWeight: '800', fontSize: fontSize.md }}>{contrastive.surfaceForm}</Text>
                    <Text style={{ color: t.green, fontSize: fontSize.xs }}>= {contrastive.translationPrimary}</Text>
                  </View>
                  <View style={{ flex: 1 }}>
                    <Text style={{ color: t.text, fontWeight: '800', fontSize: fontSize.md }}>{contrastive.cognateEnglishForm}</Text>
                    <Text style={{ color: t.red, fontSize: fontSize.xs }}>≠ {contrastive.surfaceForm}</Text>
                  </View>
                </View>
                {contrastive.falseFriendWarning && (
                  <Text style={{ color: t.text, fontSize: fontSize.xs, marginTop: spacing.sm }}>
                    {contrastive.falseFriendWarning}
                  </Text>
                )}
              </View>
            )}

            {/* Every other authored sentence. The item drills one; the reveal is where
                the rest get seen, so nothing an author writes stays invisible. */}
            {item.examples.length > 1 && (
              <View style={[styles.noteBox, { borderColor: t.border, marginTop: spacing.sm }]}>
                <Text style={{ color: t.muted, fontSize: fontSize.xs, fontWeight: '800', letterSpacing: 1 }}>
                  MORE EXAMPLES
                </Text>
                {item.examples.map((ex, i) => i === item.exampleIndex ? null : (
                  <TouchableOpacity
                    key={ex.id}
                    onPress={() => {
                      Speech.stop();
                      Speech.speak(ex.spanish, {
                        language: item.construction.audioLocale,
                        rate: item.construction.audioTtsRate,
                      });
                    }}
                    style={{ marginTop: 6 }}
                  >
                    <Text style={{ color: t.text, fontSize: fontSize.sm }}>{ex.spanish}</Text>
                    <Text style={{ color: t.muted, fontSize: fontSize.xs, fontStyle: 'italic' }}>{ex.english}</Text>
                  </TouchableOpacity>
                ))}
              </View>
            )}

            {item.construction.audioPhonologicalNote && result.verdict !== 'correct' && (
              <View style={[styles.noteBox, { borderColor: t.blue, backgroundColor: `${t.blue}15`, marginTop: spacing.sm }]}>
                <Text style={{ color: t.blue, fontSize: fontSize.xs }}>{item.construction.audioPhonologicalNote}</Text>
              </View>
            )}

            {unlockNote.length > 0 && (
              <View style={[styles.noteBox, { borderColor: t.purple, backgroundColor: `${t.purple}15`, marginTop: spacing.sm }]}>
                <Text style={{ color: t.purple, fontSize: fontSize.xs, fontWeight: '700' }}>
                  Unlocked: {unlockNote.map(u => COMPONENT_LABEL[u]).join(', ')}
                </Text>
              </View>
            )}

            <TouchableOpacity style={[styles.primaryBtn, { marginTop: spacing.md, backgroundColor: verdictColour }]} onPress={next}>
              <Text style={{ color: '#fff', fontWeight: '800', fontSize: fontSize.md }}>
                {index + 1 >= items.length ? 'Finish →' : 'Next →'}
              </Text>
            </TouchableOpacity>
          </View>
        )}
      </ScrollView>
    </SafeAreaView>
  );
}

// ─── First presentation ───────────────────────────────────────────────────────

/**
 * How a construction is introduced the very first time.
 *
 * Concrete words are anchored to an image, abstract ones need the translation, and
 * listening-first items get sound and meaning with no written form at all — the
 * orthography is withheld until receptive phonological training begins.
 */
function FirstPresentation({ mode, construction, t, onReplay }: {
  mode: ReturnType<typeof getPresentationMode>;
  construction: AcqConstruction;
  t: Theme;
  onReplay: () => void;
}) {
  const showImage = mode === 'image_first' || mode === 'image_plus_translation';
  const showTranslation = mode === 'image_plus_translation' || mode === 'translation_first';

  return (
    <View style={{
      padding: spacing.md, borderRadius: radius.lg,
      borderWidth: 1, borderColor: t.accent, backgroundColor: t.accentSoft, gap: spacing.sm,
    }}>
      <Text style={{ color: t.accent, fontSize: fontSize.xs, fontWeight: '800', letterSpacing: 1 }}>
        FIRST PRESENTATION · {mode.replace(/_/g, ' ')}
      </Text>

      {showImage && (
        <View style={{
          height: 90, borderRadius: radius.md, alignItems: 'center', justifyContent: 'center',
          backgroundColor: t.surface2, borderWidth: 1, borderColor: t.border,
        }}>
          {/* Image assets are optional in the schema; the alt text carries the meaning
              until one is assigned. */}
          <Text style={{ color: t.muted, fontSize: fontSize.sm, textAlign: 'center', paddingHorizontal: spacing.md }}>
            {construction.imageAltText ?? 'No image assigned'}
          </Text>
        </View>
      )}

      {showTranslation && construction.translationPrimary && (
        <Text style={{ color: t.text, fontSize: fontSize.lg, fontWeight: '700', textAlign: 'center' }}>
          {construction.translationPrimary}
        </Text>
      )}

      {mode === 'listening_only' && (
        <Text style={{ color: t.muted, fontSize: fontSize.sm, textAlign: 'center' }}>
          Listen only — the written form comes later.
        </Text>
      )}

      <TouchableOpacity onPress={onReplay} style={{ alignSelf: 'center', flexDirection: 'row', alignItems: 'center', gap: 6 }}>
        <Text style={{ fontSize: fontSize.md }}>🔊</Text>
        <Text style={{ color: t.accent, fontWeight: '700', fontSize: fontSize.sm }}>Hear it again</Text>
      </TouchableOpacity>

      {construction.translationUsageNote && (
        <Text style={{ color: t.muted, fontSize: fontSize.xs, textAlign: 'center' }}>
          {construction.translationUsageNote}
        </Text>
      )}
    </View>
  );
}

function makeStyles(t: Theme) {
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
    primaryBtn: {
      backgroundColor: t.accent, borderRadius: radius.md,
      paddingVertical: spacing.md, alignItems: 'center',
    },
    replayBtn: {
      flexDirection: 'row', alignItems: 'center', alignSelf: 'center', gap: spacing.sm,
      paddingHorizontal: spacing.lg, paddingVertical: spacing.sm,
      backgroundColor: 'transparent', borderWidth: 1, borderColor: '#0000', borderRadius: radius.full,
    },
    noteBox: {
      padding: spacing.sm, borderRadius: radius.md, borderWidth: 1,
    },
  });
}
