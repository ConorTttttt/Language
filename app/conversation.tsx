import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  View, Text, TextInput, TouchableOpacity, ScrollView, ActivityIndicator,
  KeyboardAvoidingView, Platform, StyleSheet, Alert,
} from 'react-native';
import { useRouter, useLocalSearchParams } from 'expo-router';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import { useTheme, spacing, fontSize, radius } from '../src/theme';
import { speakSpanish, stopSpeaking } from '../src/audio';
import {
  useSpeechEvent, startSpanishRecognition, stopRecognition, abortRecognition,
  requestMicPermission, speechRecognitionAvailable, SPEECH_UNAVAILABLE_MESSAGE,
} from '../src/speech';
import {
  getScenario, buildMessages, extractReply, parseTurn, REPLY_SCHEMA,
  buildReviewMessages, parseReview, REVIEW_SCHEMA, type Turn, type Correction,
} from '../src/conversationPrompt';
import {
  selectTargetWords, detectUsedWords, creditConversation,
  type TargetWord, type ConversationCredit,
} from '../src/conversationVocab';
import {
  llmAvailable, LLM_UNAVAILABLE_MESSAGE, loadModel, unloadModel, chat, stopGeneration,
  lastLoadMs, type GenerationMetrics,
} from '../src/llm';
import { llmEnabled, getInstalledModel } from '../src/llmStore';

/**
 * Conversation mode, backed by an on-device model.
 *
 * Falls back to the previous "coming soon" screen whenever the model cannot be used —
 * the feature is off, no weights are installed, or this build has no llama.cpp in it.
 * The learner should never meet a broken chat screen because of a device limitation,
 * and keeping the fallback here means the flag can be switched off after a bad result
 * without reverting any code.
 */

type Phase = 'idle' | 'loading' | 'ready' | 'generating' | 'finished' | 'error';

export default function ConversationScreen() {
  const t      = useTheme();
  const router = useRouter();
  const { id } = useLocalSearchParams<{ id: string }>();
  const styles = makeStyles(t);

  /**
   * Resolved once per screen, never per render.
   *
   * `getInstalledModel` hits SQLite and stats the weights file. Streaming calls
   * `setPartial` on every token, so leaving these bare in the render body would put a
   * synchronous query and a filesystem check on the UI thread for each token generated —
   * slowing the very generation the debug HUD is trying to measure.
   */
  const scenario = useMemo(() => getScenario(id), [id]);
  const model    = useMemo(() => (llmEnabled() ? getInstalledModel() : null), []);
  const usable   = llmAvailable && model !== null && scenario !== null;

  const [phase,    setPhase]    = useState<Phase>('idle');
  const [progress, setProgress] = useState(0);
  const [error,    setError]    = useState<string | null>(null);
  const [turns,    setTurns]    = useState<Turn[]>([]);
  const [draft,    setDraft]    = useState('');
  const [partial,  setPartial]  = useState('');
  const [metrics,  setMetrics]  = useState<GenerationMetrics | null>(null);
  const [structured, setStructured] = useState<boolean | null>(null);
  const [showHud,  setShowHud]  = useState(true);
  const [listening, setListening] = useState(false);
  const [credit,    setCredit]    = useState<ConversationCredit | null>(null);
  const [corrections, setCorrections] = useState<Correction[] | null>(null);
  const [reviewing,   setReviewing]   = useState(false);

  /**
   * Whether to run the end-of-scene correction pass.
   *
   * Exposed as a toggle in the HUD because it is the heaviest thing the screen does — a
   * second full generation, with a larger grammar, immediately after the last reply. If
   * the app dies at the end of a conversation, turning this off is the one-tap test that
   * says whether the review is responsible.
   */
  const [reviewEnabled, setReviewEnabled] = useState(true);

  /**
   * The words this scene is trying to elicit, chosen once when it opens.
   *
   * Fixed for the duration on purpose. Reselecting mid-conversation would change the
   * goalposts underneath the learner and make the end-of-scene summary meaningless.
   */
  const targets = useMemo<TargetWord[]>(
    () => (scenario ? selectTargetWords(scenario.tags) : []),
    [scenario?.id],
  );

  /** Accumulates across turns — a word said once counts even if later turns drop it. */
  const usedIds = useRef<Set<string>>(new Set());

  const scrollRef = useRef<ScrollView>(null);
  // Survives unmount so a screen torn down mid-load never calls setState afterwards.
  const alive     = useRef(true);
  const insets    = useSafeAreaInsets();

  // ─── Model lifecycle ────────────────────────────────────────────────────────

  useEffect(() => {
    alive.current = true;
    if (!usable || !model || !scenario) return;

    (async () => {
      setPhase('loading');
      try {
        await loadModel(model.path, p => { if (alive.current) setProgress(p); });
        if (!alive.current) return;
        // Open with the scripted first line so the scene starts instantly — making the
        // learner wait through a generation before anyone has said anything reads as a
        // hang, and the opener is fixed by the scenario anyway.
        setTurns([{ role: 'assistant', content: scenario.opener }]);
        setPhase('ready');
        speakSpanish(scenario.opener);
      } catch (e) {
        if (!alive.current) return;
        setError(e instanceof Error ? e.message : String(e));
        setPhase('error');
      }
    })();

    return () => {
      alive.current = false;
      stopSpeaking();
      abortRecognition();
      // Fire and forget: releasing several gigabytes matters more than awaiting it, and
      // the screen is already gone by the time it finishes.
      void stopGeneration().then(unloadModel);
    };
  }, [usable, model?.path, scenario?.id]);

  // ─── Speaking instead of typing ─────────────────────────────────────────────

  /**
   * The transcript fills the input rather than sending straight away.
   *
   * Recognition mishears learner accents often enough that auto-sending would put words
   * the learner never said into the history, where the model then responds to them and
   * the scene quietly derails. Landing in the box lets them fix it first.
   */
  useSpeechEvent<{ results?: { transcript?: string }[] }>('result', payload => {
    const text = payload?.results?.[0]?.transcript ?? '';
    if (text) setDraft(text);
  });
  useSpeechEvent('end',   () => setListening(false));
  useSpeechEvent('error', () => setListening(false));

  const beginListening = async () => {
    if (!speechRecognitionAvailable) { Alert.alert('Unavailable', SPEECH_UNAVAILABLE_MESSAGE); return; }
    const granted = await requestMicPermission();
    if (!granted) { Alert.alert('Microphone needed', 'Grant microphone access to speak your replies.'); return; }
    // The waiter talking over the learner makes recognition pick up the TTS voice.
    stopSpeaking();
    setDraft('');
    setListening(true);
    startSpanishRecognition();
  };

  const toggleListening = () => {
    if (listening) { stopRecognition(); setListening(false); } else { void beginListening(); }
  };

  // ─── Sending a turn ─────────────────────────────────────────────────────────

  const send = useCallback(async () => {
    const text = draft.trim();
    if (!text || !scenario || phase !== 'ready') return;

    stopSpeaking();
    abortRecognition();
    setListening(false);

    // Credit is recorded as they speak but only applied at the end, so a scene the
    // learner abandons halfway still counts for the words they did manage to use.
    for (const hit of detectUsedWords(text, targets)) usedIds.current.add(hit.entry.id);

    const next: Turn[] = [...turns, { role: 'user', content: text }];
    setTurns(next);
    setDraft('');
    setPartial('');
    setPhase('generating');

    try {
      const result = await chat(
        buildMessages(scenario, next, targets),
        p => { if (alive.current) setPartial(extractReply(p)); },
        { schema: REPLY_SCHEMA },
      );
      if (!alive.current) return;

      /**
       * Did the grammar actually run?
       *
       * Constrained output always opens with `{`. Anything else means the schema was
       * dropped somewhere in llama.rn's parameter precedence and the model is free-
       * forming — the failure that produced runaway thinking prose, and one that is
       * otherwise invisible until the output is already wrong.
       */
      setStructured(result.text.trim().startsWith('{'));

      const { reply, done } = parseTurn(result.text);
      setTurns([...next, { role: 'assistant', content: reply }]);
      setPartial('');
      setMetrics(result.metrics);
      if (reply) speakSpanish(reply);

      if (done) void finish([...next, { role: 'assistant', content: reply }]);
      else setPhase('ready');
    } catch (e) {
      if (!alive.current) return;
      setError(e instanceof Error ? e.message : String(e));
      setPhase('error');
    }
  }, [draft, turns, scenario, phase, targets]);

  // ─── Ending ─────────────────────────────────────────────────────────────────

  /**
   * Close the scene: bank the vocabulary credit, then ask for corrections.
   *
   * SRS credit is applied first and unconditionally. It is the part the learner earned,
   * and it must not be contingent on a review pass that might fail, be interrupted, or
   * be slow enough that they close the app before it lands.
   */
  const finish = useCallback(async (finalTurns: Turn[]) => {
    stopSpeaking();
    abortRecognition();
    setListening(false);
    setPhase('finished');

    // Guarded separately from the review. A failure writing to the database must not
    // take the screen down, and must not stop the summary from rendering.
    try {
      setCredit(creditConversation(targets, usedIds.current));
    } catch (e) {
      setCredit({ used: [], missed: targets, xp: 0 });
      console.warn('[conversation] could not record vocabulary credit', e);
    }

    const said = finalTurns.filter(turn => turn.role === 'user').map(turn => turn.content);
    if (said.length === 0 || !reviewEnabled) { setCorrections([]); return; }

    /**
     * Let the completion card paint before the review starts.
     *
     * The review is a second full generation immediately after the last reply, on a
     * context still holding several gigabytes of weights. Yielding first means that if
     * the device cannot survive it, the learner is at least left looking at their XP and
     * word summary rather than a half-drawn screen.
     */
    await new Promise(resolve => setTimeout(resolve, 0));
    if (!alive.current) return;

    setReviewing(true);
    try {
      await stopGeneration();
      const result = await chat(
        buildReviewMessages(said),
        () => { /* nothing to stream: the card appears when the review is complete */ },
        { schema: REVIEW_SCHEMA, maxTokens: 320, temperature: 0.3 },
      );
      if (!alive.current) return;
      setCorrections(parseReview(result.text));
    } catch (e) {
      // A failed review is not worth an error screen — the learner still has their XP
      // and their word summary, which is the part that matters.
      console.warn('[conversation] review pass failed', e);
      if (alive.current) setCorrections([]);
    } finally {
      if (alive.current) setReviewing(false);
    }
  }, [targets, reviewEnabled]);

  /**
   * Stop the scene without waiting for the model to decide it is over.
   *
   * A learner who is stuck, bored, or out of time should not have to talk their way to a
   * goodbye — and a small model does sometimes keep the exchange going past its natural
   * end. Confirmed because it is easy to hit while reaching for the HUD toggle.
   */
  const endConversation = () => {
    Alert.alert(
      'End conversation?',
      'You can start it again from the Conversations tab whenever you like.',
      [
        { text: 'Keep going', style: 'cancel' },
        {
          text: 'End', style: 'destructive',
          onPress: () => { void stopGeneration().then(() => finish(turns)); },
        },
      ],
    );
  };

  /** Learner turns only — the opener and the model's replies are not their work. */
  const learnerTurns = turns.filter(turn => turn.role === 'user').length;

  // ─── Fallback ───────────────────────────────────────────────────────────────

  if (!usable) {
    return <ComingSoon id={id} reason={fallbackReason(scenario !== null, model !== null)} />;
  }

  // ─── Chat ───────────────────────────────────────────────────────────────────

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: t.bg }}>
      {/*
        * `padding` on both platforms rather than only iOS.
        *
        * Expo SDK 54 turns on Android edge-to-edge, and under it the window no longer
        * resizes for the keyboard on its own — so leaving `behavior` undefined left the
        * composer sitting behind the keyboard. The offset accounts for the bottom inset
        * SafeAreaView has already applied, which would otherwise be counted twice.
        */}
      <KeyboardAvoidingView
        style={{ flex: 1 }}
        behavior="padding"
        keyboardVerticalOffset={Platform.OS === 'android' ? -insets.bottom : 0}
      >
        <View style={styles.header}>
          <TouchableOpacity onPress={() => router.back()} hitSlop={12}>
            <Text style={{ color: t.accent, fontSize: fontSize.md, fontWeight: '700' }}>‹ Back</Text>
          </TouchableOpacity>
          <Text style={{ color: t.text, fontWeight: '800', fontSize: fontSize.md, flex: 1, textAlign: 'center' }} numberOfLines={1}>
            {scenario!.title}
          </Text>
          <View style={{ flexDirection: 'row', gap: spacing.md, alignItems: 'center' }}>
            <TouchableOpacity onPress={() => setShowHud(v => !v)} hitSlop={12}>
              <Text style={{ color: showHud ? t.accent : t.muted, fontSize: fontSize.sm }}>📊</Text>
            </TouchableOpacity>
            {phase !== 'finished' && (
              <TouchableOpacity onPress={endConversation} hitSlop={12}>
                <Text style={{ color: t.muted, fontSize: fontSize.sm, fontWeight: '700' }}>End</Text>
              </TouchableOpacity>
            )}
          </View>
        </View>

        {showHud && (
          <>
            <DebugHud metrics={metrics} loadMs={lastLoadMs()} phase={phase} structured={structured} />
            <TouchableOpacity
              onPress={() => setReviewEnabled(v => !v)}
              style={{
                paddingHorizontal: spacing.lg, paddingVertical: spacing.xs,
                backgroundColor: t.bg2, borderBottomWidth: 1, borderBottomColor: t.border,
              }}
            >
              <Text style={{ color: reviewEnabled ? t.accent : t.muted2, fontSize: fontSize.xs }}>
                end-of-scene review: {reviewEnabled ? 'ON' : 'OFF'} — tap to toggle
              </Text>
            </TouchableOpacity>
          </>
        )}

        <ScrollView
          ref={scrollRef}
          contentContainerStyle={{ padding: spacing.lg, gap: spacing.md }}
          onContentSizeChange={() => scrollRef.current?.scrollToEnd({ animated: true })}
        >
          {phase === 'loading' && (
            <View style={{ alignItems: 'center', paddingVertical: spacing.xxl, gap: spacing.md }}>
              <ActivityIndicator color={t.accent} />
              <Text style={{ color: t.muted, fontSize: fontSize.sm }}>
                Loading model… {progress}%
              </Text>
              <Text style={{ color: t.muted2, fontSize: fontSize.xs, textAlign: 'center' }}>
                First load is the slow one. It stays in memory while you practise.
              </Text>
            </View>
          )}

          {turns.map((turn, i) => (
            <Bubble key={i} turn={turn} onReplay={
              turn.role === 'assistant' ? () => speakSpanish(turn.content) : undefined
            } />
          ))}

          {phase === 'generating' && (
            <Bubble
              turn={{ role: 'assistant', content: partial || '…' }}
              pending
            />
          )}

          {phase === 'finished' && (
            <>
              <View style={styles.finishedBox}>
                <Text style={{ fontSize: 32, textAlign: 'center' }}>🎉</Text>
                <Text style={{ color: t.green, fontWeight: '800', fontSize: fontSize.lg, textAlign: 'center' }}>
                  Conversation complete
                </Text>
                <Text style={{ color: t.text2, fontSize: fontSize.sm, textAlign: 'center' }}>
                  You spoke {learnerTurns} {learnerTurns === 1 ? 'time' : 'times'} in Spanish
                  {credit && credit.xp > 0 ? ` · +${credit.xp} XP` : ''}
                </Text>
              </View>

              {credit && (credit.used.length > 0 || credit.missed.length > 0) && (
                <View style={styles.card}>
                  <Text style={styles.cardTitle}>YOUR REVISION WORDS</Text>
                  {credit.used.map(w => (
                    <View key={w.entry.id} style={styles.wordRow}>
                      <Text style={{ color: t.green, fontSize: fontSize.md }}>✓</Text>
                      <Text style={{ color: t.text, fontWeight: '700', fontSize: fontSize.md }}>{w.es}</Text>
                      <Text style={{ color: t.muted, fontSize: fontSize.sm, flex: 1 }}>{w.en}</Text>
                    </View>
                  ))}
                  {credit.missed.map(w => (
                    <View key={w.entry.id} style={styles.wordRow}>
                      <Text style={{ color: t.muted2, fontSize: fontSize.md }}>○</Text>
                      <Text style={{ color: t.muted, fontWeight: '600', fontSize: fontSize.md }}>{w.es}</Text>
                      <Text style={{ color: t.muted2, fontSize: fontSize.sm, flex: 1 }}>{w.en}</Text>
                    </View>
                  ))}
                  <Text style={{ color: t.muted2, fontSize: fontSize.xs }}>
                    Ticked words counted as recall practice and moved your review schedule.
                  </Text>
                </View>
              )}

              {reviewing && (
                <View style={[styles.card, { flexDirection: 'row', alignItems: 'center', gap: spacing.md }]}>
                  <ActivityIndicator color={t.accent} />
                  <Text style={{ color: t.muted, fontSize: fontSize.sm }}>Checking what you wrote…</Text>
                </View>
              )}

              {corrections && corrections.length > 0 && (
                <View style={styles.card}>
                  <Text style={styles.cardTitle}>THINGS TO LOOK AT</Text>
                  {corrections.map((c, i) => (
                    <View key={i} style={{ gap: 2 }}>
                      <Text style={{ color: t.red, fontSize: fontSize.sm, textDecorationLine: 'line-through' }}>
                        {c.original}
                      </Text>
                      <Text style={{ color: t.green, fontSize: fontSize.md, fontWeight: '700' }}>{c.corrected}</Text>
                      <Text style={{ color: t.muted, fontSize: fontSize.sm }}>{c.note}</Text>
                    </View>
                  ))}
                  <Text style={{ color: t.muted2, fontSize: fontSize.xs }}>
                    Suggested by the on-device model. It is small, so treat these as hints rather than
                    corrections from a teacher.
                  </Text>
                </View>
              )}

              {corrections && corrections.length === 0 && !reviewing && (
                <View style={styles.card}>
                  <Text style={{ color: t.text2, fontSize: fontSize.sm }}>
                    No clear mistakes spotted in what you wrote. 🎯
                  </Text>
                </View>
              )}

              <TouchableOpacity
                style={{ backgroundColor: t.accent, borderRadius: radius.lg, padding: spacing.md }}
                onPress={() => router.back()}
              >
                <Text style={{ color: '#fff', fontWeight: '800', textAlign: 'center' }}>Finish</Text>
              </TouchableOpacity>
            </>
          )}

          {phase === 'error' && (
            <View style={styles.errorBox}>
              <Text style={{ color: t.red, fontSize: fontSize.sm, fontWeight: '700', marginBottom: 4 }}>
                Something went wrong
              </Text>
              <Text style={{ color: t.text2, fontSize: fontSize.sm }}>{error}</Text>
            </View>
          )}
        </ScrollView>

        {phase !== 'finished' && (
          <View style={styles.composer}>
            {speechRecognitionAvailable && (
              <TouchableOpacity
                style={[
                  styles.micBtn,
                  listening && { backgroundColor: t.red, borderColor: t.red },
                  phase !== 'ready' && !listening && { opacity: 0.4 },
                ]}
                onPress={toggleListening}
                disabled={phase !== 'ready' && !listening}
              >
                <Text style={{ fontSize: 18 }}>{listening ? '⏹' : '🎙'}</Text>
              </TouchableOpacity>
            )}

            <TextInput
              style={styles.input}
              value={draft}
              onChangeText={setDraft}
              placeholder={listening ? 'Escuchando…' : 'Escribe o habla en español…'}
              placeholderTextColor={t.muted2}
              editable={phase === 'ready'}
              multiline
              onSubmitEditing={send}
            />

            {phase === 'generating' ? (
              <TouchableOpacity style={[styles.sendBtn, { backgroundColor: t.surface3 }]} onPress={() => void stopGeneration()}>
                <Text style={{ color: t.text, fontWeight: '800' }}>■</Text>
              </TouchableOpacity>
            ) : (
              <TouchableOpacity
                style={[styles.sendBtn, { opacity: draft.trim() && phase === 'ready' ? 1 : 0.4 }]}
                onPress={send}
                disabled={!draft.trim() || phase !== 'ready'}
              >
                <Text style={{ color: '#fff', fontWeight: '800' }}>↑</Text>
              </TouchableOpacity>
            )}
          </View>
        )}
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

// ─── Pieces ───────────────────────────────────────────────────────────────────

function Bubble({ turn, pending, onReplay }: {
  turn: Turn; pending?: boolean; onReplay?: () => void;
}) {
  const t    = useTheme();
  const mine = turn.role === 'user';

  return (
    <TouchableOpacity
      activeOpacity={onReplay ? 0.7 : 1}
      onPress={onReplay}
      style={{
        alignSelf:       mine ? 'flex-end' : 'flex-start',
        backgroundColor: mine ? t.accent : t.surface,
        borderColor:     mine ? t.accent : t.border,
        borderWidth:     1,
        borderRadius:    radius.lg,
        padding:         spacing.md,
        maxWidth:        '85%',
        opacity:         pending ? 0.7 : 1,
      }}
    >
      <Text style={{ color: mine ? '#fff' : t.text, fontSize: fontSize.md }}>{turn.content}</Text>
      {onReplay && (
        <Text style={{ color: t.muted, fontSize: fontSize.xs, marginTop: 4 }}>tap to hear</Text>
      )}
    </TouchableOpacity>
  );
}

/**
 * The numbers that decide whether this feature ships.
 *
 * On screen rather than in a log because the interesting behaviour is thermal: run ten
 * turns and watch tokens/sec fall. A single cold measurement from a console will look
 * fine and tell you nothing about turn ten.
 */
function DebugHud({ metrics, loadMs, phase, structured }: {
  metrics: GenerationMetrics | null; loadMs: number; phase: Phase; structured: boolean | null;
}) {
  const t = useTheme();

  const cell = (label: string, value: string) => (
    <View style={{ flex: 1 }}>
      <Text style={{ color: t.muted2, fontSize: fontSize.xs }}>{label}</Text>
      <Text style={{ color: t.text2, fontSize: fontSize.sm, fontWeight: '700' }}>{value}</Text>
    </View>
  );

  return (
    <View style={{
      flexDirection: 'row', gap: spacing.sm,
      paddingHorizontal: spacing.lg, paddingVertical: spacing.sm,
      backgroundColor: t.bg2, borderBottomWidth: 1, borderBottomColor: t.border,
    }}>
      {cell('load', loadMs ? `${(loadMs / 1000).toFixed(1)}s` : '—')}
      {cell('first tok', metrics ? `${metrics.timeToFirstTokenMs}ms` : '—')}
      {cell('tok/s', metrics ? metrics.tokensPerSecond.toFixed(1) : '—')}
      {cell('ctx', metrics ? `${metrics.promptTokens}` : '—')}
      {cell('json', structured === null ? '—' : structured ? '✓' : '✗ FREE')}
      {cell('state', phase)}
    </View>
  );
}

function fallbackReason(hasScenario: boolean, hasModel: boolean): string {
  if (!llmAvailable) return LLM_UNAVAILABLE_MESSAGE;
  if (!hasModel)     return 'Turn on on-device conversation in Settings and choose a GGUF model file.';
  if (!hasScenario)  return 'This conversation does not have an on-device scenario yet.';
  return 'Conversation mode is coming in the next update.';
}

/** The screen as it was before the spike — still the path when the model is unavailable. */
function ComingSoon({ id, reason }: { id?: string; reason: string }) {
  const t      = useTheme();
  const router = useRouter();

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: t.bg, justifyContent: 'center', alignItems: 'center', padding: spacing.xl }}>
      <Text style={{ fontSize: 56, marginBottom: spacing.lg }}>💬</Text>
      <Text style={{ color: t.text, fontSize: fontSize.xl, fontWeight: '900', textAlign: 'center', marginBottom: spacing.sm }}>
        {id?.replace(/_/g, ' ').replace(/\b\w/g, l => l.toUpperCase())}
      </Text>
      <Text style={{ color: t.muted, fontSize: fontSize.md, textAlign: 'center', marginBottom: spacing.xxl }}>
        {reason}
      </Text>
      <TouchableOpacity
        style={{ backgroundColor: t.accent, borderRadius: radius.lg, padding: spacing.lg, paddingHorizontal: spacing.xxl }}
        onPress={() => router.back()}
      >
        <Text style={{ color: '#fff', fontWeight: '800', fontSize: fontSize.md }}>Go Back</Text>
      </TouchableOpacity>
    </SafeAreaView>
  );
}

function makeStyles(t: ReturnType<typeof useTheme>) {
  return StyleSheet.create({
    header: {
      flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
      paddingHorizontal: spacing.lg, paddingVertical: spacing.md,
      borderBottomWidth: 1, borderBottomColor: t.border, gap: spacing.md,
    },
    composer: {
      flexDirection: 'row', alignItems: 'flex-end', gap: spacing.sm,
      padding: spacing.md, borderTopWidth: 1, borderTopColor: t.border,
      backgroundColor: t.bg2,
    },
    input: {
      flex: 1, color: t.text, fontSize: fontSize.md,
      backgroundColor: t.surface, borderRadius: radius.lg,
      borderWidth: 1, borderColor: t.border,
      paddingHorizontal: spacing.md, paddingVertical: spacing.sm,
      maxHeight: 120,
    },
    sendBtn: {
      width: 44, height: 44, borderRadius: radius.full,
      backgroundColor: t.accent, alignItems: 'center', justifyContent: 'center',
    },
    micBtn: {
      width: 44, height: 44, borderRadius: radius.full,
      backgroundColor: t.surface, borderWidth: 1, borderColor: t.border,
      alignItems: 'center', justifyContent: 'center',
    },
    errorBox: {
      backgroundColor: t.redSoft, borderColor: t.red, borderWidth: 1,
      borderRadius: radius.lg, padding: spacing.md,
    },
    finishedBox: {
      backgroundColor: t.greenSoft, borderColor: t.green, borderWidth: 1,
      borderRadius: radius.lg, padding: spacing.lg, gap: spacing.sm,
    },
    card: {
      backgroundColor: t.surface, borderColor: t.border, borderWidth: 1,
      borderRadius: radius.lg, padding: spacing.lg, gap: spacing.md,
    },
    cardTitle: {
      color: t.muted, fontSize: fontSize.xs, fontWeight: '700', letterSpacing: 1,
    },
    wordRow: {
      flexDirection: 'row', alignItems: 'center', gap: spacing.sm,
    },
  });
}
