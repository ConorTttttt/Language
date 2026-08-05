import { useState } from 'react';
import { View, Text, ScrollView, TouchableOpacity, StyleSheet } from 'react-native';
import { useRouter } from 'expo-router';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useTheme, spacing, fontSize, radius } from '../../src/theme';

type Mode     = 'all' | 'mc_only' | 'text_only' | 'speech_only' | 'listening_only' | 'dictation_only' | 'wordPhrase';
type Content  = 'words' | 'short_phrases' | 'sentences' | 'everything';
type AnswerLang = 'es' | 'en';

const ANSWER_LANGS: { id: AnswerLang; label: string; icon: string; desc: string }[] = [
  { id: 'es', label: 'Spanish', icon: '🇪🇸', desc: 'Spell what you hear' },
  { id: 'en', label: 'English', icon: '🇬🇧', desc: 'Write the meaning' },
];

const MODES: { id: Mode; label: string; icon: string; desc: string }[] = [
  { id: 'all',           label: 'Mixed',      icon: '🔀', desc: 'All exercise types' },
  { id: 'mc_only',       label: 'Multiple Choice', icon: '☑️', desc: 'Recognition drills' },
  { id: 'text_only',     label: 'Text Input', icon: '⌨️', desc: 'Spelling & recall' },
  { id: 'listening_only',label: 'Listening',  icon: '🔊', desc: 'Hear it, pick the meaning' },
  { id: 'dictation_only',label: 'Dictation',  icon: '🎧', desc: 'Hear it, spell it out' },
  { id: 'speech_only',   label: 'Speaking',   icon: '🎙️', desc: 'Speech input' },
  { id: 'wordPhrase',    label: 'Word + Phrase', icon: '🔗', desc: 'Word then context' },
];

const CONTENT_TYPES: { id: Content; label: string; icon: string; desc: string }[] = [
  { id: 'words',         label: 'Words',     icon: '📝', desc: 'Nouns & verbs' },
  { id: 'short_phrases', label: 'Phrases',   icon: '💬', desc: 'Short expressions' },
  { id: 'sentences',     label: 'Sentences', icon: '📄', desc: 'Full sentences' },
  { id: 'everything',   label: 'All',        icon: '🌐', desc: 'No filter' },
];

const COUNTS = [5, 10, 15, 20, 25];

export default function PracticeScreen() {
  const t      = useTheme();
  const router = useRouter();
  const [mode,    setMode]    = useState<Mode>('all');
  const [content, setContent] = useState<Content>('words');
  const [count,   setCount]   = useState(10);
  const [answerLang, setAnswerLang] = useState<AnswerLang>('es');

  const styles = makeStyles(t);

  const start = () => {
    router.push({ pathname: '/session', params: { mode, content, count: String(count), answerLang } } as never);
  };

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: t.bg }}>
      <ScrollView contentContainerStyle={{ padding: spacing.lg, gap: spacing.lg }}>

        <Text style={{ color: t.text, fontSize: fontSize.xl, fontWeight: '900' }}>🎯 Practice</Text>

        {/* Mode */}
        <View style={styles.section}>
          <Text style={styles.sectionTitle}>EXERCISE TYPE</Text>
          {MODES.map(m => (
            <TouchableOpacity
              key={m.id}
              style={[styles.row, mode === m.id && { borderColor: t.accent, backgroundColor: t.accentSoft }]}
              onPress={() => setMode(m.id)}
            >
              <Text style={{ fontSize: 22 }}>{m.icon}</Text>
              <View style={{ flex: 1 }}>
                <Text style={{ color: mode === m.id ? t.accent : t.text, fontWeight: '700', fontSize: fontSize.md }}>{m.label}</Text>
                <Text style={{ color: t.muted, fontSize: fontSize.sm }}>{m.desc}</Text>
              </View>
              {mode === m.id && <Text style={{ color: t.accent, fontSize: 20 }}>✓</Text>}
            </TouchableOpacity>
          ))}
        </View>

        {/* Dictation answer language — only meaningful for dictation */}
        {mode === 'dictation_only' && (
          <View style={styles.section}>
            <Text style={styles.sectionTitle}>ANSWER IN</Text>
            <View style={{ flexDirection: 'row', gap: spacing.sm }}>
              {ANSWER_LANGS.map(a => (
                <TouchableOpacity
                  key={a.id}
                  style={[styles.chip, answerLang === a.id && { borderColor: t.accent, backgroundColor: t.accentSoft }]}
                  onPress={() => setAnswerLang(a.id)}
                >
                  <Text style={{ fontSize: 20 }}>{a.icon}</Text>
                  <Text style={{ color: answerLang === a.id ? t.accent : t.text, fontWeight: '700', fontSize: fontSize.sm }}>{a.label}</Text>
                  <Text style={{ color: t.muted, fontSize: fontSize.xs }}>{a.desc}</Text>
                </TouchableOpacity>
              ))}
            </View>
          </View>
        )}

        {/* Word + Phrase explainer */}
        {mode === 'wordPhrase' && (
          <View style={[styles.section, { borderColor: t.accent }]}>
            <Text style={{ color: t.muted, fontSize: fontSize.sm }}>
              🔗 Each word is followed immediately by a sentence that uses it. Entries without an example sentence are skipped.
            </Text>
          </View>
        )}

        {/* Content type — hidden for Word + Phrase, which spans words and sentences inherently */}
        {mode !== 'wordPhrase' && (
        <View style={styles.section}>
          <Text style={styles.sectionTitle}>CONTENT TYPE</Text>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm }}>
            {CONTENT_TYPES.map(ct => (
              <TouchableOpacity
                key={ct.id}
                style={[styles.chip, content === ct.id && { borderColor: t.accent, backgroundColor: t.accentSoft }]}
                onPress={() => setContent(ct.id)}
              >
                <Text style={{ fontSize: 20 }}>{ct.icon}</Text>
                <Text style={{ color: content === ct.id ? t.accent : t.text, fontWeight: '700', fontSize: fontSize.sm }}>{ct.label}</Text>
                <Text style={{ color: t.muted, fontSize: fontSize.xs }}>{ct.desc}</Text>
              </TouchableOpacity>
            ))}
          </View>
        </View>
        )}

        {/* Count */}
        <View style={styles.section}>
          <Text style={styles.sectionTitle}>
            {mode === 'wordPhrase' ? 'SESSION LENGTH (PAIRS)' : 'SESSION LENGTH'}
          </Text>
          <View style={{ flexDirection: 'row', gap: spacing.sm }}>
            {COUNTS.map(c => (
              <TouchableOpacity
                key={c}
                style={[styles.countBtn, count === c && { borderColor: t.accent, backgroundColor: t.accentSoft }]}
                onPress={() => setCount(c)}
              >
                <Text style={{ color: count === c ? t.accent : t.text, fontWeight: '700', fontSize: fontSize.md }}>{c}</Text>
              </TouchableOpacity>
            ))}
          </View>
          {mode === 'wordPhrase' && (
            <Text style={{ color: t.muted, fontSize: fontSize.xs, marginTop: spacing.sm }}>
              {count} pairs = up to {count * 2} exercises
            </Text>
          )}
        </View>

        {/* Start */}
        <TouchableOpacity style={styles.startBtn} onPress={start}>
          <Text style={{ color: '#fff', fontWeight: '800', fontSize: fontSize.lg }}>Start Session →</Text>
        </TouchableOpacity>

      </ScrollView>
    </SafeAreaView>
  );
}

function makeStyles(t: ReturnType<typeof useTheme>) {
  return StyleSheet.create({
    section: {
      backgroundColor: t.surface,
      borderRadius:    radius.lg,
      padding:         spacing.lg,
      borderWidth:     1,
      borderColor:     t.border,
      gap:             spacing.sm,
    },
    sectionTitle: {
      color:         t.muted,
      fontSize:      fontSize.xs,
      fontWeight:    '700',
      letterSpacing: 1,
      marginBottom:  spacing.xs,
    },
    row: {
      flexDirection:  'row',
      alignItems:     'center',
      gap:            spacing.md,
      padding:        spacing.md,
      borderRadius:   radius.md,
      borderWidth:    1.5,
      borderColor:    t.border,
    },
    chip: {
      alignItems:   'center',
      padding:      spacing.md,
      borderRadius: radius.lg,
      borderWidth:  1.5,
      borderColor:  t.border,
      width:        '47%',
      gap:          spacing.xs,
    },
    countBtn: {
      flex:          1,
      alignItems:    'center',
      padding:       spacing.sm,
      borderRadius:  radius.md,
      borderWidth:   1.5,
      borderColor:   t.border,
    },
    startBtn: {
      backgroundColor: t.accent,
      borderRadius:    radius.lg,
      padding:         spacing.lg,
      alignItems:      'center',
      shadowColor:     t.accent,
      shadowOpacity:   0.4,
      shadowRadius:    12,
      elevation:       6,
    },
  });
}
