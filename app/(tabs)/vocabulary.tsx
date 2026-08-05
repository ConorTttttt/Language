import { useEffect, useState, useCallback } from 'react';
import { View, Text, ScrollView, TouchableOpacity, TextInput, StyleSheet, Alert } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useTheme, spacing, fontSize, radius } from '../../src/theme';
import { getAllEntries, setPriority } from '../../src/vocab';
import type { VocabEntry } from '../../src/engine';

const STATE_COLORS: Record<string, string> = {
  new: '#6b7280', learning: '#f59e0b', familiar: '#60a5fa',
  mastered: '#22c55e', dormant: '#c084fc',
};

type Filter = 'all' | 'new' | 'learning' | 'familiar' | 'mastered';

export default function VocabularyScreen() {
  const t = useTheme();
  const [vocab,    setVocab]    = useState<VocabEntry[]>([]);
  const [search,   setSearch]   = useState('');
  const [filter,   setFilter]   = useState<Filter>('all');
  const [expanded, setExpanded] = useState<string | null>(null);

  const load = useCallback(() => {
    try { setVocab(getAllEntries()); } catch (e) { console.error(e); }
  }, []);

  useEffect(() => { load(); }, []);

  const filtered = vocab.filter(v => {
    const matchFilter = filter === 'all' || v.state === filter;
    const matchSearch = !search || v.enLemma.toLowerCase().includes(search.toLowerCase()) ||
                        v.esLemma.toLowerCase().includes(search.toLowerCase());
    return matchFilter && matchSearch;
  });

  const handlePriority = (entry: VocabEntry, stars: number) => {
    try {
      setPriority(entry.id, stars);
      setVocab(prev => prev.map(v => v.id === entry.id ? { ...v, priority: stars } : v));
    } catch (e) { Alert.alert('Error', 'Could not save priority.'); }
  };

  const styles = makeStyles(t);

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: t.bg }}>
      <View style={{ padding: spacing.lg, gap: spacing.sm }}>
        <Text style={{ color: t.text, fontSize: fontSize.xl, fontWeight: '900' }}>📖 Vocabulary ({vocab.length})</Text>

        {/* Search */}
        <TextInput
          style={styles.search}
          placeholder="Search words..."
          placeholderTextColor={t.muted}
          value={search}
          onChangeText={setSearch}
        />

        {/* Filter pills */}
        <ScrollView horizontal showsHorizontalScrollIndicator={false}>
          <View style={{ flexDirection: 'row', gap: spacing.sm }}>
            {(['all', 'new', 'learning', 'familiar', 'mastered'] as Filter[]).map(f => (
              <TouchableOpacity
                key={f}
                style={[styles.filterPill, filter === f && { backgroundColor: t.accent, borderColor: t.accent }]}
                onPress={() => setFilter(f)}
              >
                <Text style={{ color: filter === f ? '#fff' : t.muted, fontWeight: '600', fontSize: fontSize.sm }}>
                  {f.charAt(0).toUpperCase() + f.slice(1)}
                </Text>
              </TouchableOpacity>
            ))}
          </View>
        </ScrollView>
      </View>

      <ScrollView contentContainerStyle={{ padding: spacing.lg, paddingTop: 0, gap: spacing.sm }}>
        {filtered.map(entry => {
          const isExpanded = expanded === entry.id;
          const avg = Math.round(((entry.recognitionStrength + entry.recallStrength + entry.spellingStrength + entry.listeningStrength) / 4) * 100);

          return (
            <TouchableOpacity
              key={entry.id}
              style={styles.card}
              onPress={() => setExpanded(isExpanded ? null : entry.id)}
              activeOpacity={0.8}
            >
              {/* Main row */}
              <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
                <View style={{ flex: 1 }}>
                  <Text style={{ color: t.text, fontWeight: '700', fontSize: fontSize.md }}>{entry.enLemma}</Text>
                  <Text style={{ color: t.accent, fontWeight: '600', fontSize: fontSize.sm }}>{entry.esLemma}</Text>
                </View>
                <View style={{ alignItems: 'flex-end', gap: 4 }}>
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                    <View style={{ width: 40, height: 4, backgroundColor: t.border, borderRadius: 2, overflow: 'hidden' }}>
                      <View style={{ height: '100%', width: `${avg}%`, backgroundColor: STATE_COLORS[entry.state] ?? t.muted }} />
                    </View>
                    <Text style={{ color: STATE_COLORS[entry.state] ?? t.muted, fontSize: fontSize.xs, fontWeight: '600', minWidth: 55, textAlign: 'right' }}>
                      {entry.state}
                    </Text>
                  </View>
                  <Text style={{ color: t.muted, fontSize: fontSize.xs }}>{entry.cefr}</Text>
                </View>
              </View>

              {/* Expanded detail */}
              {isExpanded && (
                <View style={{ marginTop: spacing.md, gap: spacing.sm, borderTopWidth: 1, borderTopColor: t.border, paddingTop: spacing.md }}>

                  {/* Priority stars */}
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.sm }}>
                    <Text style={{ color: t.muted, fontSize: fontSize.sm }}>Priority:</Text>
                    <View style={{ flexDirection: 'row', gap: 2 }}>
                      {[1, 2, 3, 4, 5].map(s => (
                        <TouchableOpacity key={s} onPress={() => handlePriority(entry, s)}>
                          <Text style={{ fontSize: 20 }}>{s <= entry.priority ? '⭐' : '☆'}</Text>
                        </TouchableOpacity>
                      ))}
                    </View>
                  </View>

                  {/* IPA */}
                  {entry.ipa && (
                    <Text style={{ color: t.muted, fontSize: fontSize.sm, fontStyle: 'italic' }}>/{entry.ipa}/</Text>
                  )}

                  {/* Interference warning */}
                  {entry.interferenceWarning && (
                    <View style={{ backgroundColor: t.yellowSoft, borderRadius: radius.md, padding: spacing.sm, borderWidth: 1, borderColor: t.yellow }}>
                      <Text style={{ color: t.yellow, fontSize: fontSize.sm }}>⚠️ {entry.interferenceWarning}</Text>
                    </View>
                  )}

                  {/* Strength axes */}
                  <View style={{ gap: 6 }}>
                    {(['recognition', 'recall', 'spelling', 'listening'] as const).map(axis => {
                      const val = axis === 'recognition' ? entry.recognitionStrength :
                                  axis === 'recall'      ? entry.recallStrength :
                                  axis === 'spelling'    ? entry.spellingStrength : entry.listeningStrength;
                      return (
                        <View key={axis} style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.sm }}>
                          <Text style={{ color: t.muted, fontSize: fontSize.xs, width: 80 }}>{axis}</Text>
                          <View style={{ flex: 1, height: 4, backgroundColor: t.border, borderRadius: 2, overflow: 'hidden' }}>
                            <View style={{ height: '100%', width: `${val * 100}%`, backgroundColor: t.green }} />
                          </View>
                          <Text style={{ color: t.muted, fontSize: fontSize.xs, width: 30, textAlign: 'right' }}>{Math.round(val * 100)}%</Text>
                        </View>
                      );
                    })}
                  </View>

                  {/* Examples */}
                  {entry.examples.length > 0 && (
                    <View style={{ gap: 4 }}>
                      <Text style={{ color: t.muted, fontSize: fontSize.xs, fontWeight: '700', textTransform: 'uppercase', letterSpacing: 1 }}>Example</Text>
                      <Text style={{ color: t.text, fontSize: fontSize.sm, fontWeight: '600' }}>{entry.examples[0]!.es}</Text>
                      <Text style={{ color: t.muted, fontSize: fontSize.sm, fontStyle: 'italic' }}>{entry.examples[0]!.en}</Text>
                    </View>
                  )}

                  {/* Hints */}
                  {entry.hints.length > 0 && (
                    <View style={{ backgroundColor: t.accentSoft, borderRadius: radius.md, padding: spacing.sm }}>
                      <Text style={{ color: t.accent, fontSize: fontSize.sm }}>💡 {entry.hints[0]!.text}</Text>
                    </View>
                  )}
                </View>
              )}
            </TouchableOpacity>
          );
        })}

        {filtered.length === 0 && (
          <View style={{ alignItems: 'center', paddingVertical: spacing.xxl }}>
            <Text style={{ color: t.muted, fontSize: fontSize.md }}>No words found</Text>
          </View>
        )}
      </ScrollView>
    </SafeAreaView>
  );
}

function makeStyles(t: ReturnType<typeof useTheme>) {
  return StyleSheet.create({
    search: {
      backgroundColor: t.surface,
      borderRadius:    radius.md,
      padding:         spacing.md,
      color:           t.text,
      fontSize:        fontSize.md,
      borderWidth:     1,
      borderColor:     t.border,
    },
    filterPill: {
      paddingHorizontal: spacing.md,
      paddingVertical:   spacing.xs,
      borderRadius:      radius.full,
      borderWidth:       1,
      borderColor:       t.border,
    },
    card: {
      backgroundColor: t.surface,
      borderRadius:    radius.lg,
      padding:         spacing.md,
      borderWidth:     1,
      borderColor:     t.border,
    },
  });
}
