import { useCallback, useState } from 'react';
import { View, Text, TouchableOpacity, StyleSheet } from 'react-native';
import { useFocusEffect, useRouter } from 'expo-router';
import { SafeAreaView } from 'react-native-safe-area-context';
import { TabScrollView } from '../../src/components/TabBarChrome';
import Ionicons from '@expo/vector-icons/Ionicons';
import { useTheme, spacing, fontSize, radius, elevation, type Theme } from '../../src/theme';
import { listDialogues, estimateSeconds, type Dialogue } from '../../src/dialogues';

/**
 * The listening library.
 *
 * Deliberately the twin of the Talk tab rather than something new: the same card, the
 * same level badge, the same shape of description. Talk is the half where the learner
 * produces Spanish and Listen is the half where they only receive it, and making them
 * look alike is what says they are two sides of one thing.
 */

const CEFR_COLORS: Record<string, string> = {
  A1: '#22c55e', A2: '#60a5fa', B1: '#f59e0b', B2: '#c084fc',
};

export default function ListeningScreen() {
  const t      = useTheme();
  const router = useRouter();
  const styles = makeStyles(t);

  // Rendered from the dialogue definitions rather than a parallel list, so adding a
  // dialogue is a single edit and a card can never point at one that does not exist.
  //
  // Re-read on every focus rather than once at mount: an import in Settings changes what
  // `listDialogues()` returns, but tab screens stay mounted when you switch away from
  // them, so nothing would otherwise prompt this screen to notice the change.
  const [dialogues, setDialogues] = useState<Dialogue[]>(() => listDialogues());
  useFocusEffect(useCallback(() => { setDialogues(listDialogues()); }, []));

  const open = (dialogue: Dialogue) => {
    router.push({ pathname: '/listening-session', params: { id: dialogue.id } } as never);
  };

  return (
    <SafeAreaView edges={['top', 'left', 'right']} style={{ flex: 1, backgroundColor: t.bg }}>
      <TabScrollView contentContainerStyle={{ padding: spacing.lg, gap: spacing.md }}>
        <Text style={{ color: t.text, fontSize: fontSize.xxl, fontWeight: '900', letterSpacing: -0.5 }}>
          Listen
        </Text>
        <Text style={{ color: t.muted, fontSize: fontSize.sm, marginTop: -8 }}>
          Spanish conversations, read aloud by the phone
        </Text>

        {/*
          * How the mode is meant to be used, said once at the top.
          *
          * Without it the obvious move is to read along from the first play, which turns
          * a listening exercise into a reading one — the text is easier than the audio,
          * so the ear never has to do any work.
          */}
        <View style={styles.note}>
          <Ionicons name="headset-outline" size={18} color={t.accent} />
          <Text style={{ color: t.text2, fontSize: fontSize.sm, flex: 1 }}>
            Listen with the script hidden first. Reveal it only once you have heard the
            whole thing, then check yourself with the questions.
          </Text>
        </View>

        {dialogues.map(dialogue => {
          const seconds = estimateSeconds(dialogue);

          return (
            <TouchableOpacity
              key={dialogue.id}
              style={styles.card}
              onPress={() => open(dialogue)}
              activeOpacity={0.8}
            >
              <View style={{
                flexDirection: 'row', justifyContent: 'space-between',
                alignItems: 'flex-start', marginBottom: spacing.sm, gap: spacing.sm,
              }}>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.sm, flex: 1 }}>
                  <Ionicons name="volume-high" size={17} color={t.accent} />
                  <Text style={{ color: t.text, fontWeight: '800', fontSize: fontSize.md, flex: 1 }}>
                    {dialogue.title}
                  </Text>
                </View>
                <View style={{
                  backgroundColor: `${CEFR_COLORS[dialogue.cefr] ?? t.muted}22`,
                  borderRadius: radius.sm, paddingHorizontal: 6, paddingVertical: 2,
                  borderWidth: 1, borderColor: `${CEFR_COLORS[dialogue.cefr] ?? t.muted}55`,
                }}>
                  <Text style={{
                    color: CEFR_COLORS[dialogue.cefr] ?? t.muted,
                    fontSize: fontSize.xs, fontWeight: '700',
                  }}>
                    {dialogue.cefr}
                  </Text>
                </View>
              </View>

              <Text style={{ color: t.text2, fontSize: fontSize.sm }}>{dialogue.description}</Text>
              <Text style={{ color: t.muted, fontSize: fontSize.sm, marginBottom: spacing.sm }}>
                {dialogue.settingEn}
              </Text>

              <View style={{ flexDirection: 'row', gap: spacing.sm, flexWrap: 'wrap', alignItems: 'center' }}>
                <Text style={{ color: t.muted, fontSize: fontSize.xs }}>
                  {dialogue.lines.length} lines · about {formatDuration(seconds)} ·{' '}
                  {dialogue.questions.length} questions
                </Text>
                {dialogue.tags.slice(0, 2).map(tag => (
                  <View key={tag} style={{
                    backgroundColor: t.surface2, borderRadius: radius.full,
                    paddingHorizontal: 8, paddingVertical: 2,
                  }}>
                    <Text style={{ color: t.muted, fontSize: fontSize.xs }}>{tag}</Text>
                  </View>
                ))}
              </View>
            </TouchableOpacity>
          );
        })}
      </TabScrollView>
    </SafeAreaView>
  );
}

/** Seconds as something a person would say. Under a minute stays in seconds. */
function formatDuration(seconds: number): string {
  if (seconds < 60) return `${Math.max(10, Math.round(seconds / 5) * 5)}s`;
  const minutes = Math.round(seconds / 30) / 2;
  return `${minutes % 1 === 0 ? minutes : minutes.toFixed(1)} min`;
}

function makeStyles(t: Theme) {
  return StyleSheet.create({
    card: {
      backgroundColor: t.surface,
      borderRadius:    radius.xl,
      padding:         spacing.lg,
      borderWidth:     1,
      borderColor:     t.border,
      ...elevation.card,
    },
    note: {
      flexDirection: 'row', gap: spacing.md, alignItems: 'flex-start',
      backgroundColor: t.accentSoft, borderRadius: radius.lg,
      borderWidth: 1, borderColor: t.accent,
      padding: spacing.md,
    },
  });
}
