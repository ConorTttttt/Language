import { useCallback, useMemo, useState } from 'react';
import { View, Text, ScrollView, TouchableOpacity, TextInput, StyleSheet } from 'react-native';
import { useFocusEffect, useRouter } from 'expo-router';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useTheme, spacing, fontSize, radius } from '../src/theme';
import { speakSpanish } from '../src/audio';
import { dbGetAllExemplars, dbGetFeatures } from '../src/morphologyDb';
import type { MorphologyExemplar } from '../src/morphologyTypes';

/** Short human labels for the morphology stored on each exemplar. */
const PERSON_LABEL: Record<string, string> = {
  first_person_singular: 'I',
  third_person_singular: 'he/she',
  first_person_plural:   'we',
  third_person_plural:   'they',
};
const TENSE_LABEL: Record<string, string> = {
  present:             'present',
  preterite:           'preterite',
  imperfect:           'imperfect',
  periphrastic_future: 'future (ir a)',
  future:              'future',
};

export default function MorphologyInventoryScreen() {
  const t      = useTheme();
  const router = useRouter();

  const [exemplars, setExemplars] = useState<MorphologyExemplar[]>([]);
  const [featureNames, setFeatureNames] = useState<Record<string, string>>({});
  const [search, setSearch]   = useState('');
  const [feature, setFeature] = useState<string>('all');

  useFocusEffect(useCallback(() => {
    try {
      setExemplars(dbGetAllExemplars());
      setFeatureNames(Object.fromEntries(dbGetFeatures().map(f => [f.feature_id, f.display_name])));
    } catch {
      setExemplars([]);
    }
  }, []));

  const styles = makeStyles(t);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return exemplars.filter(e => {
      const matchFeature = feature === 'all' || e.feature_id === feature;
      const matchSearch = !q
        || e.lemma.toLowerCase().includes(q)
        || e.surface_form.toLowerCase().includes(q);
      return matchFeature && matchSearch;
    });
  }, [exemplars, search, feature]);

  // Group by lemma so each verb shows all of its inflected forms together.
  const byLemma = useMemo(() => {
    const map = new Map<string, MorphologyExemplar[]>();
    for (const e of filtered) {
      const list = map.get(e.lemma) ?? [];
      list.push(e);
      map.set(e.lemma, list);
    }
    return [...map.entries()].sort((a, b) => a[0].localeCompare(b[0]));
  }, [filtered]);

  const featureIds = useMemo(
    () => ['all', ...new Set(exemplars.map(e => e.feature_id))],
    [exemplars],
  );

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: t.bg }}>
      <ScrollView contentContainerStyle={{ padding: spacing.lg, gap: spacing.lg }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.md }}>
          <TouchableOpacity onPress={() => router.back()}>
            <Text style={{ color: t.muted, fontSize: fontSize.md }}>←</Text>
          </TouchableOpacity>
          <View style={{ flex: 1 }}>
            <Text style={{ color: t.text, fontSize: fontSize.xl, fontWeight: '900' }}>📇 Verb Forms</Text>
            <Text style={{ color: t.muted, fontSize: fontSize.sm }}>
              {exemplars.length} form{exemplars.length === 1 ? '' : 's'} across {byLemma.length} verb{byLemma.length === 1 ? '' : 's'}
            </Text>
          </View>
        </View>

        {exemplars.length === 0 ? (
          <View style={styles.section}>
            <Text style={{ color: t.text, fontWeight: '700', fontSize: fontSize.md }}>No verb forms loaded</Text>
            <Text style={{ color: t.muted, fontSize: fontSize.sm, marginTop: 4 }}>
              Add exemplar JSON under the morphology/exemplars folder, then reload the app.
            </Text>
          </View>
        ) : (
          <>
            <TextInput
              style={styles.search}
              value={search}
              onChangeText={setSearch}
              placeholder="Search a verb or form…"
              placeholderTextColor={t.muted}
              autoCapitalize="none"
              autoCorrect={false}
            />

            {/* Feature filter */}
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm }}>
              {featureIds.map(id => (
                <TouchableOpacity
                  key={id}
                  style={[styles.chip, feature === id && { borderColor: t.accent, backgroundColor: t.accentSoft }]}
                  onPress={() => setFeature(id)}
                >
                  <Text style={{
                    color: feature === id ? t.accent : t.text,
                    fontWeight: '700', fontSize: fontSize.sm,
                  }}>
                    {id === 'all' ? 'All' : featureNames[id] ?? id}
                  </Text>
                </TouchableOpacity>
              ))}
            </View>

            {byLemma.length === 0 && (
              <View style={styles.section}>
                <Text style={{ color: t.muted, fontSize: fontSize.sm }}>No forms match “{search}”.</Text>
              </View>
            )}

            {byLemma.map(([lemma, forms]) => (
              <View key={lemma} style={styles.section}>
                <View style={{ flexDirection: 'row', alignItems: 'baseline', gap: spacing.sm }}>
                  <Text style={{ color: t.text, fontWeight: '900', fontSize: fontSize.lg }}>{lemma}</Text>
                  <Text style={{ color: t.muted, fontSize: fontSize.xs }}>
                    {forms.length} form{forms.length === 1 ? '' : 's'}
                  </Text>
                </View>

                <View style={{ marginTop: spacing.sm, gap: spacing.sm }}>
                  {forms.map(ex => (
                    <View key={ex.exemplar_id} style={styles.formRow}>
                      <TouchableOpacity
                        onPress={() => speakSpanish(ex.surface_form)}
                        style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.sm, flex: 1 }}
                      >
                        <Text style={{ fontSize: fontSize.md }}>🔊</Text>
                        <View style={{ flex: 1 }}>
                          <Text style={{ color: t.text, fontWeight: '800', fontSize: fontSize.md }}>
                            {ex.surface_form}
                          </Text>
                          <Text style={{ color: t.muted, fontSize: fontSize.xs }}>
                            {PERSON_LABEL[String(ex.morphology.person)] ?? '?'}
                            {' · '}
                            {TENSE_LABEL[String(ex.morphology.tense)] ?? '?'}
                            {ex.audio_stress ? ` · ${ex.audio_stress} stress` : ''}
                          </Text>
                          {ex.contrasts.length > 0 && (
                            <Text style={{ color: t.muted, fontSize: fontSize.xs, marginTop: 1 }}>
                              contrasts: {ex.contrasts.join(', ')}
                            </Text>
                          )}
                        </View>
                      </TouchableOpacity>

                      {ex.frequency_rank != null && (
                        <Text style={{ color: t.muted, fontSize: fontSize.xs }}>#{ex.frequency_rank}</Text>
                      )}
                    </View>
                  ))}
                </View>

                <Text style={{ color: t.muted, fontSize: fontSize.xs, marginTop: spacing.sm }}>
                  {featureNames[forms[0]!.feature_id] ?? forms[0]!.feature_id}
                </Text>
              </View>
            ))}
          </>
        )}
      </ScrollView>
    </SafeAreaView>
  );
}

function makeStyles(t: ReturnType<typeof useTheme>) {
  return StyleSheet.create({
    section: {
      backgroundColor: t.surface, borderRadius: radius.lg, padding: spacing.lg,
      borderWidth: 1, borderColor: t.border,
    },
    search: {
      backgroundColor: t.surface, borderRadius: radius.md, padding: spacing.md,
      borderWidth: 1, borderColor: t.border, color: t.text, fontSize: fontSize.md,
    },
    chip: {
      paddingHorizontal: spacing.md, paddingVertical: spacing.sm,
      borderRadius: radius.full, borderWidth: 1, borderColor: t.border,
      backgroundColor: t.surface,
    },
    formRow: {
      flexDirection: 'row', alignItems: 'center', gap: spacing.sm,
      paddingVertical: spacing.sm, borderTopWidth: 1, borderTopColor: t.border,
    },
  });
}
