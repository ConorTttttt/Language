import { useCallback, useState } from 'react';
import { View, Text, ScrollView, TouchableOpacity, StyleSheet } from 'react-native';
import { useFocusEffect, useRouter } from 'expo-router';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useTheme, spacing, fontSize, radius } from '../src/theme';
import {
  getFeatureQueue, previewAvailability, previewAnswerKeys,
  PREVIEW_TASKS, PREVIEW_TASK_LABEL, type AnswerKeyRow,
} from '../src/morphologyEngine';
import type { FeatureQueueRow, MorphTaskType } from '../src/morphologyTypes';

/**
 * Verb task sandbox.
 *
 * Runs any single task type against any feature, ignoring every phase gate, and records
 * nothing. Two ways to check a feature: play the task, or read the computed answer keys
 * without playing — the table catches a mis-keyed exemplar faster than clicking through
 * twenty items does.
 */
export default function MorphologySandboxScreen() {
  const t      = useTheme();
  const router = useRouter();

  const [rows, setRows]       = useState<FeatureQueueRow[]>([]);
  const [counts, setCounts]   = useState<Record<string, Record<MorphTaskType, number>>>({});
  const [expanded, setExpanded] = useState<string | null>(null);
  const [keys, setKeys]       = useState<Record<string, AnswerKeyRow[]>>({});

  useFocusEffect(useCallback(() => {
    try {
      const queue = getFeatureQueue();
      setRows(queue);
      setCounts(Object.fromEntries(queue.map(r => [r.feature.feature_id, previewAvailability(r.feature.feature_id)])));
    } catch { setRows([]); }
  }, []));

  const styles = makeStyles(t);

  const toggle = (featureId: string) => {
    if (expanded === featureId) { setExpanded(null); return; }
    if (!keys[featureId]) {
      setKeys(prev => ({ ...prev, [featureId]: previewAnswerKeys(featureId) }));
    }
    setExpanded(featureId);
  };

  const run = (featureId: string, taskType: MorphTaskType) =>
    router.push({
      pathname: '/morphology-session',
      params: { featureId, taskType, sandbox: '1' },
    } as never);

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: t.bg }}>
      <ScrollView contentContainerStyle={{ padding: spacing.lg, gap: spacing.lg }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.md }}>
          <TouchableOpacity onPress={() => router.back()}>
            <Text style={{ color: t.muted, fontSize: fontSize.md }}>←</Text>
          </TouchableOpacity>
          <Text style={{ color: t.text, fontSize: fontSize.xl, fontWeight: '900' }}>🧪 Task Sandbox</Text>
        </View>

        <View style={[styles.section, { borderColor: t.yellow, backgroundColor: t.yellowSoft }]}>
          <Text style={{ color: t.yellow, fontSize: fontSize.sm, fontWeight: '700' }}>
            Nothing here is recorded.
          </Text>
          <Text style={{ color: t.muted, fontSize: fontSize.sm, marginTop: 4 }}>
            Phase gates are ignored, responses are not logged, and no accuracy bar moves.
            A task showing 0 cannot build an item from this feature&apos;s content.
          </Text>
        </View>

        {rows.length === 0 && (
          <View style={styles.section}>
            <Text style={{ color: t.text, fontWeight: '700', fontSize: fontSize.md }}>No features loaded</Text>
            <Text style={{ color: t.muted, fontSize: fontSize.sm, marginTop: 4 }}>
              Add feature JSON under morphology/features, then reload.
            </Text>
          </View>
        )}

        {rows.map(({ feature }) => {
          const c = counts[feature.feature_id];
          const open = expanded === feature.feature_id;
          return (
            <View key={feature.feature_id} style={styles.section}>
              <Text style={{ color: t.text, fontWeight: '800', fontSize: fontSize.md }}>
                {feature.display_name}
              </Text>
              <Text style={{ color: t.muted, fontSize: fontSize.xs, marginTop: 2 }}>
                Stage {feature.developmental_stage.stage} · {feature.feature_id}
              </Text>

              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm, marginTop: spacing.md }}>
                {PREVIEW_TASKS.map(task => {
                  const n = c?.[task] ?? 0;
                  const usable = n > 0;
                  return (
                    <TouchableOpacity
                      key={task}
                      disabled={!usable}
                      onPress={() => run(feature.feature_id, task)}
                      style={{
                        paddingHorizontal: spacing.md, paddingVertical: spacing.sm,
                        borderRadius: radius.full, borderWidth: 1,
                        borderColor: usable ? t.accent : t.border,
                        backgroundColor: usable ? t.accentSoft : 'transparent',
                        opacity: usable ? 1 : 0.45,
                      }}
                    >
                      <Text style={{ color: usable ? t.accent : t.muted, fontWeight: '700', fontSize: fontSize.sm }}>
                        {PREVIEW_TASK_LABEL[task]} · {n}
                      </Text>
                    </TouchableOpacity>
                  );
                })}
              </View>

              <TouchableOpacity onPress={() => toggle(feature.feature_id)} style={{ marginTop: spacing.md }}>
                <Text style={{ color: t.accent, fontSize: fontSize.sm, fontWeight: '700' }}>
                  {open ? '▾ Hide answer keys' : '▸ Show answer keys'}
                </Text>
              </TouchableOpacity>

              {open && <AnswerKeyTable rows={keys[feature.feature_id] ?? []} t={t} />}
            </View>
          );
        })}
      </ScrollView>
    </SafeAreaView>
  );
}

/**
 * What the engine computes for every exemplar, without playing anything.
 *
 * A dash in Person means the form is excluded from the subject task — expected for a
 * syncretic form, a bug anywhere else. A dash in Time means the (tense, aspect) pair is
 * ungradeable. `fallback` is always a defect: the person value was not recognised and
 * the item would be silently keyed "He / she".
 */
function AnswerKeyTable({ rows, t }: { rows: AnswerKeyRow[]; t: ReturnType<typeof useTheme> }) {
  if (rows.length === 0) {
    return <Text style={{ color: t.muted, fontSize: fontSize.sm, marginTop: spacing.sm }}>No exemplars.</Text>;
  }

  const noContrast = rows.filter(r => r.contrasts.length === 0);
  const fallbacks  = rows.filter(r => r.personFallback);

  return (
    <View style={{ marginTop: spacing.sm }}>
      {(fallbacks.length > 0 || noContrast.length > 0) && (
        <View style={{
          padding: spacing.sm, borderRadius: radius.md, marginBottom: spacing.sm,
          backgroundColor: `${t.red}15`, borderWidth: 1, borderColor: t.red,
        }}>
          {fallbacks.length > 0 && (
            <Text style={{ color: t.red, fontSize: fontSize.xs }}>
              ⚠ {fallbacks.length} exemplar(s) have an unrecognised `person` and would be keyed &quot;He / she&quot;.
            </Text>
          )}
          {noContrast.length > 0 && (
            <Text style={{ color: t.red, fontSize: fontSize.xs, marginTop: fallbacks.length > 0 ? 4 : 0 }}>
              ⚠ {noContrast.length} exemplar(s) have no `contrasts` — retrieval cannot use them.
            </Text>
          )}
        </View>
      )}

      <ScrollView horizontal showsHorizontalScrollIndicator={false}>
        <View>
          <View style={{ flexDirection: 'row', paddingVertical: 4, borderBottomWidth: 1, borderBottomColor: t.border }}>
            <Head w={120} t={t}>Form</Head>
            <Head w={90}  t={t}>Person</Head>
            <Head w={90}  t={t}>Time</Head>
            <Head w={170} t={t}>Contrasts</Head>
          </View>
          {rows.map(r => (
            <View key={r.exemplarId} style={{ flexDirection: 'row', paddingVertical: 5, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: t.border }}>
              <Cell w={120} t={t} colour={t.text} bold>{r.surfaceForm}</Cell>
              <Cell w={90}  t={t} colour={r.personFallback ? t.red : r.personAnswer ? t.text : t.muted}>
                {r.personAnswer ?? '—'}{r.personFallback ? ' ⚠' : ''}
              </Cell>
              <Cell w={90}  t={t} colour={r.timeAnswer ? t.text : t.muted}>{r.timeAnswer ?? '—'}</Cell>
              <Cell w={170} t={t} colour={r.contrasts.length ? t.muted : t.red}>
                {r.contrasts.length ? r.contrasts.join(', ') : 'none ⚠'}
              </Cell>
            </View>
          ))}
        </View>
      </ScrollView>

      <Text style={{ color: t.muted, fontSize: fontSize.xs, marginTop: spacing.sm }}>
        — in Person means the form is excluded from the subject task (expected for a
        syncretic form). — in Time means the tense/aspect pair cannot be graded.
      </Text>
    </View>
  );
}

function Head({ w, t, children }: { w: number; t: ReturnType<typeof useTheme>; children: React.ReactNode }) {
  return (
    <Text style={{ width: w, color: t.muted, fontSize: fontSize.xs, fontWeight: '800', letterSpacing: 0.5 }}>
      {children}
    </Text>
  );
}

function Cell({ w, t, colour, bold, children }: {
  w: number; t: ReturnType<typeof useTheme>; colour: string; bold?: boolean; children: React.ReactNode;
}) {
  return (
    <Text style={{ width: w, color: colour, fontSize: fontSize.xs, fontWeight: bold ? '700' : '400' }} numberOfLines={1}>
      {children}
    </Text>
  );
}

function makeStyles(t: ReturnType<typeof useTheme>) {
  return StyleSheet.create({
    section: {
      backgroundColor: t.surface, borderRadius: radius.lg, padding: spacing.lg,
      borderWidth: 1, borderColor: t.border,
    },
  });
}
