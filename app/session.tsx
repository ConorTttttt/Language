import { useEffect, useState, useRef, useCallback } from 'react';
import { View, Text, TouchableOpacity, TextInput, ScrollView, StyleSheet, Alert, Animated } from 'react-native';
import { useRouter, useLocalSearchParams } from 'expo-router';
import { SafeAreaView } from 'react-native-safe-area-context';
import {
  speechRecognitionAvailable, SPEECH_UNAVAILABLE_MESSAGE, useSpeechEvent,
  startSpanishRecognition, stopRecognition, abortRecognition, requestMicPermission,
} from '../src/speech';
import { speakSpanish, stopSpeaking } from '../src/audio';
import { useTheme, spacing, fontSize, radius } from '../src/theme';
import { getAllEntries, updateSrs, addXp, logAnswer } from '../src/vocab';
import { planSession, planWordPhraseSession, generateExercise, evaluate, computeSrsUpdate } from '../src/engine';
import type { VocabEntry, Exercise, EvalResult, PracticeMode, DictationAnswer } from '../src/engine';

const XP_MAP = { correct: 20, typo_adjusted: 10, incorrect: 0 };

/** Layouts that play audio and therefore hide any written prompt. */
const isAudioLayout = (layout: string) =>
  layout === 'AUDIO_PLAYER_INPUT' || layout === 'AUDIO_TEXT_INPUT';

/** Accent- and case-insensitive comparison key for focus-word matching. */
const bareToken = (s: string) =>
  s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');

interface AnswerLog {
  enLemma: string; esLemma: string; layout: string;
  verdict: string; yourAnswer: string; xpAwarded: number;
}

export default function SessionScreen() {
  const t      = useTheme();
  const router = useRouter();
  const params = useLocalSearchParams<{ mode: string; content: string; count: string; answerLang: string }>();

  const [exercises,   setExercises]   = useState<Exercise[]>([]);
  const [entries,     setEntries]     = useState<VocabEntry[]>([]);
  const [index,       setIndex]       = useState(0);
  const [answer,      setAnswer]      = useState('');
  const [submitted,   setSubmitted]   = useState(false);
  const [result,      setResult]      = useState<EvalResult | null>(null);
  const [xpTotal,     setXpTotal]     = useState(0);
  const [correctCount,setCorrectCount]= useState(0);
  const [answerLog,   setAnswerLog]   = useState<AnswerLog[]>([]);
  const [loading,     setLoading]     = useState(true);
  const [speechState, setSpeechState] = useState<'idle' | 'listening' | 'done' | 'error'>('idle');
  const [transcript,  setTranscript]  = useState('');
  const [speechError, setSpeechError] = useState<string | null>(null);
  // Mirrors `transcript` for the native 'end' callback, which fires outside React's
  // render cycle and would otherwise close over a stale value.
  const transcriptRef = useRef('');
  // Permission is asked for once per session run, then cached.
  const micGrantedRef = useRef<boolean | null>(null);
  const micPulse      = useRef(new Animated.Value(1)).current;
  const [placed,      setPlaced]      = useState<string[]>([]);
  const [speaking,    setSpeaking]    = useState(false);
  const progressAnim = useRef(new Animated.Value(0)).current;

  const totalItems = parseInt(params.count ?? '10');
  const contentFilter = (params.content ?? 'everything') as 'words' | 'short_phrases' | 'sentences' | 'everything';
  const mode = (params.mode ?? 'all') as PracticeMode;
  const dictationAnswer = (params.answerLang ?? 'es') as DictationAnswer;

  useEffect(() => {
    try {
      const allEntries = getAllEntries();

      if (mode === 'wordPhrase') {
        // `totalItems` is a pair count here — each pair flattens into two exercises,
        // both sharing the same entry so `entries[index]` stays aligned.
        const pairs = planWordPhraseSession(allEntries, totalItems);
        if (pairs.length === 0) {
          Alert.alert(
            'No example sentences',
            'Word + Phrase needs entries that include an example sentence. Import vocabulary with examples first.',
            [{ text: 'OK', onPress: () => router.back() }],
          );
          return;
        }
        const flatExs: Exercise[]   = [];
        const flatEntries: VocabEntry[] = [];
        for (const [word, phrase] of pairs) {
          const entry = allEntries.find(e => e.id === word.entryId)!;
          flatExs.push(word, phrase);
          flatEntries.push(entry, entry);
        }
        setExercises(flatExs);
        setEntries(flatEntries);
        setLoading(false);
        return;
      }

      const planned    = planSession(allEntries, totalItems, contentFilter);
      if (planned.length === 0) {
        Alert.alert('No vocabulary', 'Import some words first in Settings.', [{ text: 'OK', onPress: () => router.back() }]);
        return;
      }
      const exs = planned.map((entry, i) =>
        generateExercise(entry, allEntries, i < totalItems * 0.2 ? 'WARM_UP' : 'WEAKNESS_DRILL', true, i, mode, dictationAnswer)
      );
      setExercises(exs);
      setEntries(planned);
      setLoading(false);
    } catch (e) {
      Alert.alert('Error', String(e));
      router.back();
    }
  }, []);

  useEffect(() => {
    if (exercises.length > 0) {
      Animated.timing(progressAnim, {
        toValue: index / exercises.length,
        duration: 300,
        useNativeDriver: false,
      }).start();
    }
  }, [index, exercises.length]);

  const current = exercises[index];
  const currentEntry = entries[index];

  const playPrompt = useCallback(() => {
    if (!current) return;
    setSpeaking(true);
    speakSpanish(current.audioText ?? current.targetAnswer, () => setSpeaking(false));
  }, [current]);

  // Auto-play listening exercises on arrival, and never let audio bleed into the
  // next question or outlive the screen.
  useEffect(() => {
    if (current && isAudioLayout(current.layout)) playPrompt();
    return () => {
      stopSpeaking();
      setSpeaking(false);
    };
  }, [current?.exerciseId]);

  const submitAnswer = useCallback((text: string) => {
    if (!current || !currentEntry || submitted) return;
    setSubmitted(true);

    const isPhrase = currentEntry.partOfSpeech === 'phrase' || currentEntry.esLemma.split(' ').length > 3;
    const eval_    = evaluate(text, [current.targetAnswer], isPhrase, true);
    const xp       = XP_MAP[eval_.verdict];
    const srs      = computeSrsUpdate(currentEntry, eval_.verdict, current.layout, dictationAnswer, current.pairRole);

    setResult(eval_);
    // Word + Phrase: speak the Spanish once the answer is locked in. Playing it any
    // earlier would announce the correct option, or the sentence's word order.
    if (current.pairRole) playPrompt();
    setXpTotal(x => x + xp);
    if (eval_.verdict !== 'incorrect') setCorrectCount(c => c + 1);

    try {
      updateSrs(currentEntry.id, srs);
      addXp(xp);
      logAnswer(currentEntry.id, eval_.verdict, current.layout, xp);
    } catch (e) { console.error('DB update failed:', e); }

    setAnswerLog(prev => [...prev, {
      enLemma:    currentEntry.enLemma,
      esLemma:    currentEntry.esLemma,
      layout:     current.layout,
      verdict:    eval_.verdict,
      yourAnswer: text,
      xpAwarded:  xp,
    }]);
  }, [current, currentEntry, submitted, dictationAnswer, playPrompt]);

  // ─── Speech recognition ─────────────────────────────────────────────────────
  // The native listener fires outside React's render cycle, so submitAnswer is held
  // in a ref to avoid submitting through a stale closure.
  const submitRef = useRef(submitAnswer);
  useEffect(() => { submitRef.current = submitAnswer; });

  const resetSpeech = useCallback(() => {
    setTranscript('');
    transcriptRef.current = '';
    setSpeechError(null);
    setSpeechState('idle');
  }, []);

  const startListening = useCallback(async () => {
    setSpeechError(null);
    setTranscript('');
    transcriptRef.current = '';

    if (!speechRecognitionAvailable) {
      setSpeechError(SPEECH_UNAVAILABLE_MESSAGE);
      setSpeechState('error');
      return;
    }

    // Ask once, then reuse the answer for the rest of the session.
    if (micGrantedRef.current === null) {
      micGrantedRef.current = await requestMicPermission();
    }

    if (!micGrantedRef.current) {
      setSpeechError('Microphone access is needed for speaking exercises. Enable it in Settings → Apps → VocabEngine → Permissions → Microphone.');
      setSpeechState('error');
      return;
    }

    try {
      startSpanishRecognition();
      setSpeechState('listening');
    } catch (e) {
      setSpeechError(e instanceof Error ? e.message : String(e));
      setSpeechState('error');
    }
  }, []);

  const stopListening = useCallback(() => stopRecognition(), []);

  useSpeechEvent('start', () => setSpeechState('listening'));
  useSpeechEvent<{ results?: { transcript: string }[] }>('result', (e) => {
    const text = e.results?.[0]?.transcript ?? '';
    setTranscript(text);
    transcriptRef.current = text;
  });
  useSpeechEvent<{ error: string; message: string }>('error', (e) => {
    // Silence timeouts are the engine giving up, not a failure worth alarming over —
    // treat them like the learner tapping stop.
    if (e.error === 'no-speech') {
      setSpeechState('idle');
      setSpeechError("Didn't catch that — tap to try again.");
      return;
    }
    setSpeechError(e.message || e.error);
    setSpeechState('error');
  });
  useSpeechEvent('end', () => {
    setSpeechState('done');
    // Recognition ended (naturally, by timeout, or via stop()) — submit what we heard.
    // submitAnswer no-ops once `submitted` is set, so a manual submit can't double-fire.
    const text = transcriptRef.current.trim();
    if (text) submitRef.current(text);
  });

  // Pulse the mic while listening so it's obvious the app is hearing you.
  useEffect(() => {
    if (speechState !== 'listening') { micPulse.setValue(1); return; }
    const loop = Animated.loop(Animated.sequence([
      Animated.timing(micPulse, { toValue: 1.12, duration: 600, useNativeDriver: true }),
      Animated.timing(micPulse, { toValue: 1.00, duration: 600, useNativeDriver: true }),
    ]));
    loop.start();
    return () => loop.stop();
  }, [speechState]);

  // Never leave the recogniser running when the exercise changes or the screen closes.
  useEffect(() => {
    resetSpeech();
    return () => abortRecognition();
  }, [current?.exerciseId]);

  const next = useCallback(() => {
    if (index + 1 >= exercises.length) {
      // Navigate to results
      router.replace({
        pathname: '/results',
        params: {
          // submitAnswer already folded this answer into both totals — adding it again
          // here double-counted the final question.
          xp:      String(xpTotal),
          correct: String(correctCount),
          total:   String(exercises.length),
          log:     JSON.stringify(answerLog),
        },
      } as never);
      return;
    }
    setIndex(i => i + 1);
    setAnswer('');
    setSubmitted(false);
    setResult(null);
    setPlaced([]);
  }, [index, exercises.length, xpTotal, correctCount, answerLog, result]);

  const styles = makeStyles(t);

  if (loading) {
    return (
      <SafeAreaView style={{ flex: 1, backgroundColor: t.bg, justifyContent: 'center', alignItems: 'center' }}>
        <Text style={{ color: t.muted, fontSize: fontSize.md }}>Building your session…</Text>
      </SafeAreaView>
    );
  }

  if (!current || !currentEntry) return null;

  const verdictColor = result
    ? result.verdict === 'correct' ? t.green : result.verdict === 'typo_adjusted' ? t.yellow : t.red
    : t.accent;

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: t.bg }}>
      {/* Progress bar */}
      <View style={{ height: 4, backgroundColor: t.border }}>
        <Animated.View style={{ height: '100%', width: progressAnim.interpolate({ inputRange: [0, 1], outputRange: ['0%', '100%'] }), backgroundColor: t.accent }} />
      </View>

      {/* Header */}
      <View style={styles.header}>
        <TouchableOpacity onPress={() => router.back()}>
          <Text style={{ color: t.muted, fontSize: fontSize.md }}>✕</Text>
        </TouchableOpacity>
        <Text style={{ color: t.muted, fontSize: fontSize.sm, fontWeight: '600' }}>
          {index + 1} / {exercises.length}
        </Text>
        <Text style={{ color: t.yellow, fontWeight: '800', fontSize: fontSize.md }}>+{xpTotal} XP</Text>
      </View>

      <ScrollView contentContainerStyle={{ padding: spacing.lg, gap: spacing.lg, flexGrow: 1 }}>

        {/* Phase badge */}
        <View style={{ alignSelf: 'flex-start', backgroundColor: t.accentSoft, borderRadius: radius.full, paddingHorizontal: spacing.md, paddingVertical: 3, borderWidth: 1, borderColor: t.accent }}>
          <Text style={{ color: t.accent, fontSize: fontSize.xs, fontWeight: '700' }}>{current.phase.replace('_', ' ')}</Text>
        </View>

        {/* Word + Phrase: signal the shift from the word to its sentence */}
        {current.pairRole === 'phrase' && (
          <View style={{
            alignSelf: 'flex-start', backgroundColor: t.accentSoft, borderWidth: 1, borderColor: t.accent,
            borderRadius: radius.full, paddingHorizontal: spacing.md, paddingVertical: 4,
          }}>
            <Text style={{ color: t.accent, fontSize: fontSize.xs, fontWeight: '800' }}>Now in context →</Text>
          </View>
        )}

        {/* Prompt card */}
        <View style={styles.promptCard}>
          <Text style={{ color: t.muted, fontSize: fontSize.sm, marginBottom: spacing.xs }}>
            {current.layout === 'AUDIO_PLAYER_INPUT' ? '🔊 Listen and choose the English meaning' :
             current.layout === 'AUDIO_TEXT_INPUT'    ? (current.targetAnswer === current.audioText
                                                          ? '🎧 Listen and type what you hear'
                                                          : '🎧 Listen and type the English meaning') :
             current.layout === 'SPEECH_INPUT'        ? '🎙️ Say in Spanish' :
             current.layout === 'TOKEN_ORDERING'      ? '🔢 Arrange the words' :
             current.layout === 'TEXT_INPUT'           ? '⌨️ Type in Spanish' :
                                                        '☑️ Choose the Spanish translation'}
          </Text>

          {/* Listening is audio-only: showing the word or its IPA would reveal the answer. */}
          {!isAudioLayout(current.layout) && (
            <>
              <Text style={{ color: t.text, fontSize: fontSize.xxl, fontWeight: '900', lineHeight: 32 }}>
                {current.prompt}
              </Text>
              {currentEntry.ipa && (
                <Text style={{ color: t.muted, fontSize: fontSize.sm, fontStyle: 'italic', marginTop: 4 }}>/{currentEntry.ipa}/</Text>
              )}
            </>
          )}

          {isAudioLayout(current.layout) && (
            <TouchableOpacity
              onPress={playPrompt}
              style={{
                flexDirection: 'row', alignItems: 'center', alignSelf: 'flex-start', gap: spacing.sm,
                marginTop: spacing.md, paddingHorizontal: spacing.lg, paddingVertical: spacing.sm,
                backgroundColor: t.accentSoft, borderWidth: 1, borderColor: t.accent, borderRadius: radius.full,
              }}
            >
              <Text style={{ fontSize: fontSize.lg }}>{speaking ? '🔈' : '🔊'}</Text>
              <Text style={{ color: t.accent, fontWeight: '700', fontSize: fontSize.md }}>
                {speaking ? 'Playing…' : 'Play again'}
              </Text>
            </TouchableOpacity>
          )}
        </View>

        {/* Exercise input */}
        {(current.layout === 'MULTIPLE_CHOICE' || current.layout === 'AUDIO_PLAYER_INPUT') && (
          <View style={{ gap: spacing.sm }}>
            {(current.options ?? []).map((opt, i) => {
              const isCorrect = opt === current.targetAnswer;
              const style = submitted
                ? isCorrect
                  ? [styles.option, { borderColor: t.green, backgroundColor: t.greenSoft }]
                  : answer === opt && !isCorrect
                    ? [styles.option, { borderColor: t.red, backgroundColor: t.redSoft }]
                    : [styles.option, { opacity: 0.5 }]
                : [styles.option];

              return (
                <TouchableOpacity
                  key={i}
                  style={style}
                  disabled={submitted}
                  onPress={() => { setAnswer(opt); submitAnswer(opt); }}
                >
                  <Text style={{
                    color: submitted && isCorrect ? t.green : submitted && answer === opt ? t.red : t.text,
                    fontWeight: '600', fontSize: fontSize.md,
                  }}>
                    {opt}
                  </Text>
                </TouchableOpacity>
              );
            })}
          </View>
        )}

        {(current.layout === 'TEXT_INPUT' || current.layout === 'AUDIO_TEXT_INPUT') && (
          <View style={{ gap: spacing.md }}>
            <TextInput
              style={[styles.textInput, submitted && { borderColor: result?.verdict === 'incorrect' ? t.red : t.green }]}
              value={answer}
              onChangeText={setAnswer}
              placeholder={current.layout === 'AUDIO_TEXT_INPUT' ? 'Type what you hear…' : 'Type your answer…'}
              placeholderTextColor={t.muted}
              autoCapitalize="none"
              autoCorrect={false}
              editable={!submitted}
              returnKeyType="done"
              onSubmitEditing={() => answer.trim() && !submitted && submitAnswer(answer.trim())}
            />
            {!submitted && (
              <TouchableOpacity style={styles.submitBtn} onPress={() => answer.trim() && submitAnswer(answer.trim())}>
                <Text style={{ color: '#fff', fontWeight: '800', fontSize: fontSize.md }}>Check →</Text>
              </TouchableOpacity>
            )}
          </View>
        )}

        {current.layout === 'TOKEN_ORDERING' && (
          <View style={{ gap: spacing.md }}>
            {/* Placed tokens */}
            <View style={[styles.tokenArea, { minHeight: 50, flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm }]}>
              {placed.map((tok, i) => (
                <TouchableOpacity
                  key={i}
                  style={[styles.token, { backgroundColor: t.accent }]}
                  disabled={submitted}
                  onPress={() => setPlaced(p => p.filter((_, j) => j !== i))}
                >
                  <Text style={{ color: '#fff', fontWeight: '700' }}>{tok}</Text>
                </TouchableOpacity>
              ))}
              {placed.length === 0 && (
                <Text style={{ color: t.muted, fontSize: fontSize.sm, alignSelf: 'center' }}>Tap words below to build the sentence</Text>
              )}
            </View>

            {/* Available tokens */}
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm }}>
              {(current.tokens ?? []).filter(tok => !placed.includes(tok)).map((tok, i) => (
                <TouchableOpacity
                  key={i}
                  style={styles.token}
                  disabled={submitted}
                  onPress={() => setPlaced(p => [...p, tok])}
                >
                  <Text style={{ color: t.text, fontWeight: '600' }}>{tok}</Text>
                </TouchableOpacity>
              ))}
            </View>

            {!submitted && placed.length > 0 && (
              <TouchableOpacity style={styles.submitBtn} onPress={() => submitAnswer(placed.join(' '))}>
                <Text style={{ color: '#fff', fontWeight: '800', fontSize: fontSize.md }}>Check →</Text>
              </TouchableOpacity>
            )}
          </View>
        )}

        {current.layout === 'SPEECH_INPUT' && !submitted && (
          <View style={{ alignItems: 'center', gap: spacing.md }}>
            {/* Expo Go can't load the native recogniser — say so instead of failing on tap. */}
            {!speechRecognitionAvailable && (
              <View style={{
                width: '100%', backgroundColor: t.accentSoft, borderWidth: 1, borderColor: t.accent,
                borderRadius: radius.md, padding: spacing.md,
              }}>
                <Text style={{ color: t.accent, fontSize: fontSize.sm, fontWeight: '700', marginBottom: 4 }}>
                  🎙️ Speech recognition unavailable in Expo Go
                </Text>
                <Text style={{ color: t.muted, fontSize: fontSize.sm }}>
                  {SPEECH_UNAVAILABLE_MESSAGE} You can still type your answer below.
                </Text>
              </View>
            )}

            {/* Typed fallback so speaking exercises remain answerable without a dev build. */}
            {!speechRecognitionAvailable && (
              <>
                <TextInput
                  style={styles.textInput}
                  value={answer}
                  onChangeText={setAnswer}
                  placeholder="Type your answer…"
                  placeholderTextColor={t.muted}
                  autoCapitalize="none"
                  autoCorrect={false}
                  editable={!submitted}
                  returnKeyType="done"
                  onSubmitEditing={() => answer.trim() && !submitted && submitAnswer(answer.trim())}
                />
                {answer.trim().length > 0 && (
                  <TouchableOpacity style={styles.submitBtn} onPress={() => submitAnswer(answer.trim())}>
                    <Text style={{ color: '#fff', fontWeight: '800', fontSize: fontSize.md }}>Check →</Text>
                  </TouchableOpacity>
                )}
              </>
            )}

            {/* Mic — never auto-starts; the learner opens the microphone deliberately. */}
            {speechRecognitionAvailable && (
            <Animated.View style={{ transform: [{ scale: micPulse }] }}>
              <TouchableOpacity
                style={[styles.micBtn, speechState === 'listening' && { backgroundColor: t.red }]}
                onPress={() => (speechState === 'listening' ? stopListening() : startListening())}
              >
                <Text style={{ fontSize: 40 }}>{speechState === 'listening' ? '⏹️' : '🎙️'}</Text>
                <Text style={{ color: '#fff', fontWeight: '700' }}>
                  {speechState === 'listening' ? 'Listening…' : 'Tap to speak'}
                </Text>
              </TouchableOpacity>
            </Animated.View>
            )}

            {/* Live transcript — proof the app is hearing you */}
            {(speechState === 'listening' || transcript.length > 0) && (
              <View style={{
                width: '100%', minHeight: 52, justifyContent: 'center',
                backgroundColor: t.surface, borderWidth: 1,
                borderColor: transcript ? t.accent : t.border,
                borderRadius: radius.md, padding: spacing.md,
              }}>
                <Text style={{ color: transcript ? t.text : t.muted, fontSize: fontSize.lg, textAlign: 'center' }}>
                  {transcript || 'Speak now…'}
                </Text>
              </View>
            )}

            {speechError && (
              <View style={{
                width: '100%', backgroundColor: t.redSoft, borderWidth: 1, borderColor: t.red,
                borderRadius: radius.md, padding: spacing.md,
              }}>
                <Text style={{ color: t.red, fontSize: fontSize.sm }}>{speechError}</Text>
              </View>
            )}

            <View style={{ flexDirection: 'row', gap: spacing.sm, width: '100%' }}>
              {/* Submit early, without waiting for the recogniser to time out */}
              {transcript.trim().length > 0 && (
                <TouchableOpacity
                  style={[styles.submitBtn, { flex: 1 }]}
                  onPress={() => { stopListening(); submitAnswer(transcript.trim()); }}
                >
                  <Text style={{ color: '#fff', fontWeight: '800', fontSize: fontSize.md }}>Submit →</Text>
                </TouchableOpacity>
              )}
              {(speechState === 'done' || speechState === 'error' || transcript.length > 0) && (
                <TouchableOpacity
                  style={{
                    flex: transcript.trim().length > 0 ? 0.6 : 1, alignItems: 'center', justifyContent: 'center',
                    paddingVertical: spacing.md, borderRadius: radius.md,
                    borderWidth: 1, borderColor: t.border, backgroundColor: t.surface,
                  }}
                  onPress={() => { stopListening(); resetSpeech(); }}
                >
                  <Text style={{ color: t.text, fontWeight: '700', fontSize: fontSize.md }}>↻ Retry</Text>
                </TouchableOpacity>
              )}
            </View>
          </View>
        )}

        {/* Verdict */}
        {submitted && result && (
          <View style={[styles.verdictCard, { borderColor: verdictColor, backgroundColor: `${verdictColor}15` }]}>
            <Text style={{ color: verdictColor, fontSize: fontSize.xl, fontWeight: '900', marginBottom: spacing.xs }}>
              {result.verdict === 'correct' ? '✓ Correct!' : result.verdict === 'typo_adjusted' ? '~ Close!' : '✗ Incorrect'}
            </Text>
            <Text style={{ color: t.text, fontWeight: '700', fontSize: fontSize.lg }}>{current.targetAnswer}</Text>
            {/* Reveal the Spanish only once answered — it's the whole point of the exercise. */}
            {/* Audio exercises hide one side of the pair, so reveal whichever the answer
                wasn't. If the spoken Spanish was the answer, show the meaning instead. */}
            {isAudioLayout(current.layout) && (
              <Text style={{ color: t.muted, fontSize: fontSize.md, marginTop: 2 }}>
                {current.targetAnswer === current.audioText
                  ? currentEntry.enLemma
                  : `🔊 ${currentEntry.esLemma}`}
                {currentEntry.ipa ? `  /${currentEntry.ipa}/` : ''}
              </Text>
            )}
            {/* Word + Phrase: replay the Spanish that was just spoken. */}
            {current.pairRole && (
              <TouchableOpacity
                onPress={playPrompt}
                style={{
                  flexDirection: 'row', alignItems: 'center', alignSelf: 'flex-start', gap: spacing.sm,
                  marginTop: spacing.sm, paddingHorizontal: spacing.md, paddingVertical: 6,
                  backgroundColor: t.accentSoft, borderWidth: 1, borderColor: t.accent, borderRadius: radius.full,
                }}
              >
                <Text style={{ fontSize: fontSize.md }}>{speaking ? '🔈' : '🔊'}</Text>
                <Text style={{ color: t.accent, fontWeight: '700', fontSize: fontSize.sm }}>
                  {speaking ? 'Playing…' : current.pairRole === 'phrase' ? 'Hear sentence' : 'Hear word'}
                </Text>
              </TouchableOpacity>
            )}

            {/* Word + Phrase: name the word this sentence practised, picked out in the sentence. */}
            {current.pairRole === 'phrase' && (
              <View style={{ marginTop: spacing.sm }}>
                <Text style={{ color: t.muted, fontSize: fontSize.xs }}>
                  Focus word: <Text style={{ color: t.accent, fontWeight: '800' }}>{currentEntry.esLemma}</Text>
                </Text>
                <Text style={{ color: t.text, fontSize: fontSize.md, marginTop: 2 }}>
                  {current.targetAnswer.split(/(\s+)/).map((chunk, i) => {
                    const bare    = bareToken(chunk);
                    const needles = currentEntry.esLemma.split(/\s+/).map(bareToken).filter(Boolean);
                    const hit     = bare.length > 0 && needles.some(n => bare === n || (n.length > 3 && bare.startsWith(n)));
                    return <Text key={i} style={hit ? { color: t.accent, fontWeight: '800' } : undefined}>{chunk}</Text>;
                  })}
                </Text>
              </View>
            )}
            {result.verdict === 'incorrect' && (
              <Text style={{ color: t.muted, fontSize: fontSize.sm, marginTop: 4 }}>
                You said: <Text style={{ color: t.red, fontStyle: 'italic' }}>{result.normalisedAnswer || '(nothing)'}</Text>
              </Text>
            )}
            {result.verdict !== 'incorrect' && (
              <Text style={{ color: t.yellow, fontWeight: '800', fontSize: fontSize.md, marginTop: spacing.xs }}>
                +{XP_MAP[result.verdict]} XP
              </Text>
            )}

            {/* Hint */}
            {currentEntry.hints.length > 0 && (
              <View style={{ marginTop: spacing.sm, backgroundColor: t.accentSoft, borderRadius: radius.md, padding: spacing.sm }}>
                <Text style={{ color: t.accent, fontSize: fontSize.sm }}>💡 {currentEntry.hints[0]!.text}</Text>
              </View>
            )}

            <TouchableOpacity style={[styles.submitBtn, { marginTop: spacing.md, backgroundColor: verdictColor }]} onPress={next}>
              <Text style={{ color: '#fff', fontWeight: '800', fontSize: fontSize.md }}>
                {index + 1 >= exercises.length ? 'Finish →' : 'Next →'}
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
      flexDirection:  'row',
      justifyContent: 'space-between',
      alignItems:     'center',
      padding:        spacing.lg,
      paddingVertical: spacing.md,
    },
    promptCard: {
      backgroundColor: t.surface,
      borderRadius:    radius.lg,
      padding:         spacing.lg,
      borderWidth:     1,
      borderColor:     t.border,
    },
    option: {
      backgroundColor: t.surface,
      borderRadius:    radius.md,
      padding:         spacing.md,
      borderWidth:     1.5,
      borderColor:     t.border,
    },
    textInput: {
      backgroundColor: t.surface,
      borderRadius:    radius.md,
      padding:         spacing.md,
      color:           t.text,
      fontSize:        fontSize.md,
      borderWidth:     1.5,
      borderColor:     t.border,
    },
    submitBtn: {
      backgroundColor: t.accent,
      borderRadius:    radius.lg,
      padding:         spacing.md,
      alignItems:      'center',
    },
    verdictCard: {
      borderRadius:   radius.lg,
      padding:        spacing.lg,
      borderWidth:    1.5,
    },
    tokenArea: {
      backgroundColor: t.surface2,
      borderRadius:    radius.md,
      padding:         spacing.md,
      borderWidth:     1,
      borderColor:     t.border,
    },
    token: {
      backgroundColor: t.surface,
      borderRadius:    radius.md,
      paddingHorizontal: spacing.md,
      paddingVertical:   spacing.sm,
      borderWidth:     1,
      borderColor:     t.border,
    },
    micBtn: {
      backgroundColor: t.accent,
      borderRadius:    radius.full,
      width:           120,
      height:          120,
      alignItems:      'center',
      justifyContent:  'center',
      gap:             spacing.xs,
    },
  });
}
