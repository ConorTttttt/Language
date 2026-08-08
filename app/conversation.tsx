import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  View, Text, TextInput, TouchableOpacity, ScrollView, ActivityIndicator,
  KeyboardAvoidingView, Platform, StyleSheet,
} from 'react-native';
import { useRouter, useLocalSearchParams } from 'expo-router';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useTheme, spacing, fontSize, radius } from '../src/theme';
import { speakSpanish, stopSpeaking } from '../src/audio';
import { getScenario, buildMessages, cleanReply, type Turn } from '../src/conversationPrompt';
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

type Phase = 'idle' | 'loading' | 'ready' | 'generating' | 'error';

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
  const [showHud,  setShowHud]  = useState(true);

  const scrollRef = useRef<ScrollView>(null);
  // Survives unmount so a screen torn down mid-load never calls setState afterwards.
  const alive     = useRef(true);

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
      // Fire and forget: releasing several gigabytes matters more than awaiting it, and
      // the screen is already gone by the time it finishes.
      void stopGeneration().then(unloadModel);
    };
  }, [usable, model?.path, scenario?.id]);

  // ─── Sending a turn ─────────────────────────────────────────────────────────

  const send = useCallback(async () => {
    const text = draft.trim();
    if (!text || !scenario || phase !== 'ready') return;

    stopSpeaking();
    const next: Turn[] = [...turns, { role: 'user', content: text }];
    setTurns(next);
    setDraft('');
    setPartial('');
    setPhase('generating');

    try {
      const result = await chat(
        buildMessages(scenario, next),
        p => { if (alive.current) setPartial(cleanReply(p)); },
      );
      if (!alive.current) return;

      const reply = cleanReply(result.text);
      setTurns([...next, { role: 'assistant', content: reply }]);
      setPartial('');
      setMetrics(result.metrics);
      setPhase('ready');
      if (reply) speakSpanish(reply);
    } catch (e) {
      if (!alive.current) return;
      setError(e instanceof Error ? e.message : String(e));
      setPhase('error');
    }
  }, [draft, turns, scenario, phase]);

  // ─── Fallback ───────────────────────────────────────────────────────────────

  if (!usable) {
    return <ComingSoon id={id} reason={fallbackReason(scenario !== null, model !== null)} />;
  }

  // ─── Chat ───────────────────────────────────────────────────────────────────

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: t.bg }}>
      <KeyboardAvoidingView
        style={{ flex: 1 }}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
        <View style={styles.header}>
          <TouchableOpacity onPress={() => router.back()} hitSlop={12}>
            <Text style={{ color: t.accent, fontSize: fontSize.md, fontWeight: '700' }}>‹ Back</Text>
          </TouchableOpacity>
          <Text style={{ color: t.text, fontWeight: '800', fontSize: fontSize.md }} numberOfLines={1}>
            {scenario!.role.replace(/^a /, '').replace(/ in .*$/, '')}
          </Text>
          <TouchableOpacity onPress={() => setShowHud(v => !v)} hitSlop={12}>
            <Text style={{ color: showHud ? t.accent : t.muted, fontSize: fontSize.sm }}>📊</Text>
          </TouchableOpacity>
        </View>

        {showHud && <DebugHud metrics={metrics} loadMs={lastLoadMs()} phase={phase} />}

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

          {phase === 'error' && (
            <View style={styles.errorBox}>
              <Text style={{ color: t.red, fontSize: fontSize.sm, fontWeight: '700', marginBottom: 4 }}>
                Something went wrong
              </Text>
              <Text style={{ color: t.text2, fontSize: fontSize.sm }}>{error}</Text>
            </View>
          )}
        </ScrollView>

        <View style={styles.composer}>
          <TextInput
            style={styles.input}
            value={draft}
            onChangeText={setDraft}
            placeholder="Escribe en español…"
            placeholderTextColor={t.muted2}
            editable={phase === 'ready'}
            multiline
            onSubmitEditing={send}
          />
          {phase === 'generating' ? (
            <TouchableOpacity style={[styles.sendBtn, { backgroundColor: t.surface3 }]} onPress={stopGeneration}>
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
function DebugHud({ metrics, loadMs, phase }: {
  metrics: GenerationMetrics | null; loadMs: number; phase: Phase;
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
    errorBox: {
      backgroundColor: t.redSoft, borderColor: t.red, borderWidth: 1,
      borderRadius: radius.lg, padding: spacing.md,
    },
  });
}
