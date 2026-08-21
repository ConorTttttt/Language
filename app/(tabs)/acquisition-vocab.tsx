import { useCallback, useMemo, useState } from 'react';
import { View, Text, ScrollView, TouchableOpacity, TextInput, StyleSheet } from 'react-native';
import { useFocusEffect } from 'expo-router';
import { SafeAreaView } from 'react-native-safe-area-context';
import { TabScrollView } from '../../src/components/TabBarChrome';
import { useTheme, spacing, fontSize, radius, elevation, type Theme } from '../../src/theme';
import {
  getAllConstructions, getComponentStates, getExamples,
  type AcqComponent, type AcqConstruction, type AcqExample,
} from '../../src/acquisitionDb';
import {
  COMPONENT_TYPES, COMPONENT_LABEL, CONSTRUCTION_LABEL, CONSTRUCTION_TYPES,
  type ComponentType, type ConstructionType, type LifecycleState,
} from '../../src/acquisitionConstants';

type StateFilter = LifecycleState | 'all';

/**
 * Construction browser.
 *
 * One row per lexical construction with its six component pills. A pill that is grey is
 * not "failing" — it is a component that has not been created yet, because its
 * prerequisites are unmet. That is the normal starting state for five of the six.
 */
export default function AcquisitionVocabScreen() {
  const t = useTheme();

  const [constructions, setConstructions] = useState<AcqConstruction[]>([]);
  const [states, setStates] = useState<Record<string, Partial<Record<ComponentType, AcqComponent>>>>({});
  const [query, setQuery] = useState('');
  const [typeFilter, setTypeFilter] = useState<ConstructionType | 'all'>('all');
  const [stateFilter, setStateFilter] = useState<StateFilter>('all');
  const [expanded, setExpanded] = useState<string | null>(null);
  const [examples, setExamples] = useState<Record<string, AcqExample[]>>({});

  useFocusEffect(useCallback(() => {
    try {
      const all = getAllConstructions();
      setConstructions(all);
      setStates(Object.fromEntries(all.map(c => [c.id, getComponentStates(c.id)])));
    } catch { setConstructions([]); }
  }, []));

  const styles = makeStyles(t);

  const stateOf = (id: string, type: ComponentType): LifecycleState =>
    states[id]?.[type]?.lifecycleState ?? 'locked';

  const visible = useMemo(() => {
    const q = query.trim().toLowerCase();
    return constructions.filter(c => {
      if (typeFilter !== 'all' && c.constructionType !== typeFilter) return false;
      if (stateFilter !== 'all' && !COMPONENT_TYPES.some(ct => stateOf(c.id, ct) === stateFilter)) return false;
      if (!q) return true;
      return c.surfaceForm.toLowerCase().includes(q)
          || (c.translationPrimary ?? '').toLowerCase().includes(q)
          || (c.lemma ?? '').toLowerCase().includes(q);
    });
  }, [constructions, states, query, typeFilter, stateFilter]);

  const toggle = (id: string) => {
    if (expanded === id) { setExpanded(null); return; }
    if (!examples[id]) setExamples(prev => ({ ...prev, [id]: getExamples(id) }));
    setExpanded(id);
  };

  // Only offer type filters that actually match something.
  const presentTypes = useMemo(
    () => CONSTRUCTION_TYPES.filter(ct => constructions.some(c => c.constructionType === ct)),
    [constructions],
  );

  return (
    <SafeAreaView edges={['top', 'left', 'right']} style={{ flex: 1, backgroundColor: t.bg }}>
      <TabScrollView contentContainerStyle={{ padding: spacing.lg, gap: spacing.md }} keyboardShouldPersistTaps="handled">
        <Text style={{ color: t.text, fontSize: fontSize.xxl, fontWeight: '900', letterSpacing: -0.5 }}>Words</Text>

        <TextInput
          value={query}
          onChangeText={setQuery}
          placeholder="Search form or translation…"
          placeholderTextColor={t.muted}
          autoCorrect={false}
          style={{
            backgroundColor: t.surface, borderRadius: radius.md, borderWidth: 1, borderColor: t.border,
            paddingHorizontal: spacing.md, paddingVertical: spacing.sm,
            color: t.text, fontSize: fontSize.md,
          }}
        />

        <FilterRow
          values={['all', ...presentTypes]}
          selected={typeFilter}
          onSelect={v => setTypeFilter(v as ConstructionType | 'all')}
          label={v => (v === 'all' ? 'All types' : CONSTRUCTION_LABEL[v as ConstructionType])}
          t={t}
        />
        <FilterRow
          values={['all', 'learning', 'review', 'dormant', 'locked']}
          selected={stateFilter}
          onSelect={v => setStateFilter(v as StateFilter)}
          label={v => (v === 'all' ? 'All states' : v)}
          t={t}
        />

        <Text style={{ color: t.muted, fontSize: fontSize.xs }}>
          {visible.length} of {constructions.length}
        </Text>

        {visible.length === 0 && (
          <View style={styles.section}>
            <Text style={{ color: t.muted, fontSize: fontSize.sm }}>
              {constructions.length === 0
                ? 'Nothing imported yet. Use Import on the Learn tab.'
                : 'No constructions match these filters.'}
            </Text>
          </View>
        )}

        {visible.map(c => {
          const open = expanded === c.id;
          return (
            <TouchableOpacity key={c.id} style={styles.section} onPress={() => toggle(c.id)} activeOpacity={0.7}>
              <View style={{ flexDirection: 'row', alignItems: 'flex-start', gap: spacing.sm }}>
                <View style={{ flex: 1 }}>
                  <Text style={{ color: t.text, fontWeight: '800', fontSize: fontSize.md }}>{c.surfaceForm}</Text>
                  <Text style={{ color: t.muted, fontSize: fontSize.sm, marginTop: 1 }}>
                    {c.translationPrimary ?? '—'}
                  </Text>
                </View>
                <View style={{
                  paddingHorizontal: spacing.sm, paddingVertical: 2, borderRadius: radius.full,
                  borderWidth: 1, borderColor: t.border,
                }}>
                  <Text style={{ color: t.muted, fontSize: fontSize.xs, fontWeight: '700' }}>
                    {CONSTRUCTION_LABEL[c.constructionType] ?? c.constructionType}
                  </Text>
                </View>
              </View>

              {/* Six component pills, always all six — grey means not yet created. */}
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 4, marginTop: spacing.sm }}>
                {COMPONENT_TYPES.map(ct => {
                  const state = stateOf(c.id, ct);
                  const colour = lifecycleColour(state, t);
                  return (
                    <View key={ct} style={{
                      paddingHorizontal: spacing.sm, paddingVertical: 3, borderRadius: radius.full,
                      borderWidth: 1, borderColor: colour, backgroundColor: `${colour}22`,
                    }}>
                      <Text style={{ color: colour, fontSize: fontSize.xs, fontWeight: '700' }}>
                        {COMPONENT_LABEL[ct]}
                      </Text>
                    </View>
                  );
                })}
              </View>

              {open && (
                <View style={{ marginTop: spacing.md, gap: 4 }}>
                  <Detail label="Concreteness" value={`${c.concreteness.toFixed(1)} (${c.concretenessSource})`} t={t} />
                  <Detail label="Frequency rank" value={String(c.frequencyRank)} t={t} />
                  {c.partOfSpeech && <Detail label="Part of speech" value={c.partOfSpeech} t={t} />}
                  {c.gender && <Detail label="Gender" value={c.gender} t={t} />}
                  {c.discourseMarkerPriority && <Detail label="Priority" value="Mandatory discourse marker" t={t} />}

                  {c.audioPhonologicalNote && (
                    <NoteBox colour={t.blue} title="Pronunciation" body={c.audioPhonologicalNote} t={t} />
                  )}
                  {c.falseFriendWarning && (
                    <NoteBox colour={t.red} title="False friend" body={c.falseFriendWarning} t={t} />
                  )}
                  {c.cognateSpellingRule && (
                    <NoteBox colour={t.purple} title="Spelling rule" body={c.cognateSpellingRule} t={t} />
                  )}
                  {c.trapL1Interference && (
                    <NoteBox colour={t.yellow} title="L1 interference" body={c.trapL1Interference} t={t} />
                  )}
                  {c.translationUsageNote && (
                    <NoteBox colour={t.muted} title="Usage" body={c.translationUsageNote} t={t} />
                  )}

                  {(examples[c.id] ?? []).length > 0 && (
                    <View style={{ marginTop: spacing.sm }}>
                      <Text style={{ color: t.muted, fontSize: fontSize.xs, fontWeight: '800', letterSpacing: 1 }}>
                        EXAMPLES
                      </Text>
                      {(examples[c.id] ?? []).map(ex => (
                        <View key={ex.id} style={{ marginTop: 6 }}>
                          <Text style={{ color: t.text, fontSize: fontSize.sm }}>{ex.spanish}</Text>
                          <Text style={{ color: t.muted, fontSize: fontSize.xs }}>{ex.english} · {ex.cefr}</Text>
                        </View>
                      ))}
                    </View>
                  )}
                </View>
              )}
            </TouchableOpacity>
          );
        })}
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

function FilterRow({ values, selected, onSelect, label, t }: {
  values: string[]; selected: string; onSelect: (v: string) => void;
  label: (v: string) => string; t: Theme;
}) {
  return (
    <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: spacing.sm }}>
      {values.map(v => {
        const active = selected === v;
        return (
          <TouchableOpacity
            key={v}
            onPress={() => onSelect(v)}
            style={{
              paddingHorizontal: spacing.md, paddingVertical: 6, borderRadius: radius.full,
              borderWidth: 1, borderColor: active ? t.accent : t.border,
              backgroundColor: active ? t.accentSoft : 'transparent',
            }}
          >
            <Text style={{ color: active ? t.accent : t.muted, fontSize: fontSize.xs, fontWeight: '700' }}>
              {label(v)}
            </Text>
          </TouchableOpacity>
        );
      })}
    </ScrollView>
  );
}

function Detail({ label, value, t }: { label: string; value: string; t: Theme }) {
  return (
    <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
      <Text style={{ color: t.muted, fontSize: fontSize.xs }}>{label}</Text>
      <Text style={{ color: t.text, fontSize: fontSize.xs }}>{value}</Text>
    </View>
  );
}

function NoteBox({ colour, title, body, t }: { colour: string; title: string; body: string; t: Theme }) {
  return (
    <View style={{
      marginTop: spacing.sm, padding: spacing.sm, borderRadius: radius.md,
      borderWidth: 1, borderColor: colour, backgroundColor: `${colour}15`,
    }}>
      <Text style={{ color: colour, fontSize: fontSize.xs, fontWeight: '800' }}>{title}</Text>
      <Text style={{ color: t.text, fontSize: fontSize.xs, marginTop: 2 }}>{body}</Text>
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
  });
}
