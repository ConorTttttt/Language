import { useEffect, useRef, useState } from 'react';
import { View, Text, ScrollView, TouchableOpacity, StyleSheet, Alert } from 'react-native';
import { useRouter } from 'expo-router';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useTheme, spacing, fontSize, radius } from '../src/theme';
import { speakSpanish, stopSpeaking } from '../src/audio';
import {
  buildVerbMeaningSession, recordVerbMeaning,
  type VerbMeaningItem, type VerbMeaningSession,
} from '../src/verbMeanings';

/**
 * "What does this verb mean?" over bare infinitives.
 *
 * Kept separate from the morphology session screen on purpose. That screen scores against
 * per-feature phase accuracies and its gates; this one scores against the vocabulary
 * scheduler. Sharing a screen would mean one component writing to two schedulers with two
 * unrelated notions of progress.
 */
export default function VerbMeaningsScreen() {
  const t      = useTheme();
  const router = useRouter();
  const styles = makeStyles(t);

  const [session, setSession] = useState<VerbMeaningSession | null>(null);
  const [index,   setIndex]   = useState(0);
  const [choice,  setChoice]  = useState<string | null>(null);
  const [correctCount, setCorrectCount] = useState(0);
  const [xpTotal, setXpTotal] = useState(0);

  // Answers are recorded once, at the moment they are given. A ref rather than state
  // because double-tapping an option must not double-credit the scheduler.
  const answered = useRef<Set<string>>(new Set());

  const start = () => {
    const s = buildVerbMeaningSession();
    answered.current = new Set();
    setSession(s);
    setIndex(0);
    setChoice(null);
    setCorrectCount(0);
    setXpTotal(0);
  };

  useEffect(start, []);
  useEffect(() => () => stopSpeaking(), []);

  const item: VerbMeaningItem | undefined = session?.items[index];

  // Hearing the infinitive alongside reading it is free here and builds the sound-meaning
  // link this mode exists to strengthen.
  useEffect(() => { if (item) speakSpanish(item.es); }, [item?.es]);

  const answer = (option: string) => {
    if (!item || choice) return;
    setChoice(option);

    if (answered.current.has(item.entry.id)) return;
    answered.current.add(item.entry.id);

    const isCorrect = option === item.en;
    const xp = recordVerbMeaning(item.entry, isCorrect);

    if (isCorrect) setCorrectCount(n => n + 1);
    setXpTotal(n => n + xp);
  };

  const next = () => {
    if (!session) return;
    if (index + 1 >= session.items.length) {
      Alert.alert(
        'Round complete',
        `${correctCount} / ${session.items.length} correct\n+${xpTotal} XP`,
        [
          { text: 'Go again', onPress: start },
          { text: 'Done', style: 'cancel', onPress: () => router.back() },
        ],
      );
      return;
    }
    setIndex(i => i + 1);
    setChoice(null);
  };

  // ─── Empty states ───────────────────────────────────────────────────────────

  if (session && session.items.length === 0) {
    return (
      <SafeAreaView style={styles.centred}>
        <Text style={{ fontSize: 48, marginBottom: spacing.lg }}>📖</Text>
        <Text style={{ color: t.text, fontSize: fontSize.lg, fontWeight: '800', textAlign: 'center', marginBottom: spacing.sm }}>
          No verbs to quiz yet
        </Text>
        <Text style={{ color: t.muted, fontSize: fontSize.sm, textAlign: 'center', marginBottom: spacing.xl }}>
          {session.poolSize === 0
            ? 'This mode reads verb meanings from your vocabulary. Import vocabulary containing verbs — or words matching the verbs in your morphology data — and they will appear here.'
            : 'Only one verb is available, and a multiple-choice question needs something to choose between.'}
        </Text>
        <TouchableOpacity style={styles.primaryBtn} onPress={() => router.back()}>
          <Text style={styles.primaryLabel}>Go Back</Text>
        </TouchableOpacity>
      </SafeAreaView>
    );
  }

  if (!session || !item) {
    return (
      <SafeAreaView style={styles.centred}>
        <Text style={{ color: t.muted, fontSize: fontSize.sm }}>Loading…</Text>
      </SafeAreaView>
    );
  }

  // ─── Question ───────────────────────────────────────────────────────────────

  const wasCorrect = choice === item.en;

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: t.bg }}>
      <View style={styles.header}>
        <TouchableOpacity onPress={() => router.back()} hitSlop={12}>
          <Text style={{ color: t.accent, fontSize: fontSize.md, fontWeight: '700' }}>‹ Back</Text>
        </TouchableOpacity>
        <Text style={{ color: t.muted, fontSize: fontSize.sm, fontWeight: '700' }}>
          {index + 1} / {session.items.length}
        </Text>
      </View>

      <ScrollView contentContainerStyle={{ padding: spacing.lg, gap: spacing.lg }}>
        <View style={styles.promptCard}>
          <Text style={{ color: t.muted, fontSize: fontSize.xs, fontWeight: '800', letterSpacing: 1 }}>
            WHAT DOES THIS VERB MEAN?
          </Text>
          <TouchableOpacity onPress={() => speakSpanish(item.es)} activeOpacity={0.7}>
            <Text style={{ color: t.text, fontSize: fontSize.xxl, fontWeight: '900' }}>{item.es}</Text>
            <Text style={{ color: t.muted2, fontSize: fontSize.xs }}>tap to hear</Text>
          </TouchableOpacity>
        </View>

        {item.options.map(option => {
          const chosen  = choice === option;
          const isRight = option === item.en;

          // Feedback marks the correct answer as well as the learner's choice, so a wrong
          // guess still teaches the meaning rather than only reporting a failure.
          const border = choice ? (isRight ? t.green : chosen ? t.red : t.border) : t.border;
          const bg     = choice ? (isRight ? t.greenSoft : chosen ? t.redSoft : t.surface) : t.surface;
          const colour = choice ? (isRight ? t.green : chosen ? t.red : t.muted) : t.text;

          return (
            <TouchableOpacity
              key={option}
              style={[styles.option, { borderColor: border, backgroundColor: bg }]}
              onPress={() => answer(option)}
              disabled={!!choice}
              activeOpacity={0.8}
            >
              <Text style={{ color: colour, fontSize: fontSize.md, fontWeight: '700' }}>{option}</Text>
            </TouchableOpacity>
          );
        })}

        {choice && (
          <View style={{ gap: spacing.md }}>
            <Text style={{
              color: wasCorrect ? t.green : t.red,
              fontSize: fontSize.md, fontWeight: '800', textAlign: 'center',
            }}>
              {wasCorrect ? `Correct · +20 XP` : `${item.es} = ${item.en}`}
            </Text>

            {item.inMorphology && (
              <Text style={{ color: t.muted2, fontSize: fontSize.xs, textAlign: 'center' }}>
                This verb also appears in your conjugation practice.
              </Text>
            )}

            <TouchableOpacity style={styles.primaryBtn} onPress={next}>
              <Text style={styles.primaryLabel}>
                {index + 1 >= session.items.length ? 'Finish' : 'Next'}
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
    centred: {
      flex: 1, backgroundColor: t.bg,
      justifyContent: 'center', alignItems: 'center', padding: spacing.xl,
    },
    header: {
      flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
      paddingHorizontal: spacing.lg, paddingVertical: spacing.md,
      borderBottomWidth: 1, borderBottomColor: t.border,
    },
    promptCard: {
      backgroundColor: t.surface, borderRadius: radius.lg, padding: spacing.xl,
      borderWidth: 1, borderColor: t.border, gap: spacing.sm, alignItems: 'center',
    },
    option: {
      borderRadius: radius.lg, padding: spacing.lg, borderWidth: 1,
    },
    primaryBtn: {
      backgroundColor: t.accent, borderRadius: radius.lg, padding: spacing.lg,
    },
    primaryLabel: {
      color: '#fff', fontWeight: '800', fontSize: fontSize.md, textAlign: 'center',
    },
  });
}
