import { useCallback, useState } from 'react';
import { View, Text, TouchableOpacity, StyleSheet, Alert } from 'react-native';
import { useFocusEffect, useRouter } from 'expo-router';
import { SafeAreaView } from 'react-native-safe-area-context';
import { TabScrollView } from '../../src/components/TabBarChrome';
import * as DocumentPicker from 'expo-document-picker';
import * as Sharing from 'expo-sharing';
import { File } from 'expo-file-system';
import { useTheme, spacing, fontSize, radius, elevation } from '../../src/theme';
import { getFeatureQueue } from '../../src/morphologyEngine';
import { importMorphologyDocs } from '../../src/morphologyDb';
import { writeMorphologyExport } from '../../src/morphologyExport';
import type { ExportMode } from '../../src/exportFormat';
import type { FeatureQueueRow, FeatureStatus } from '../../src/morphologyTypes';

const STATUS_LABEL: Record<FeatureStatus, string> = {
  locked: 'Locked', available: 'Available', developing: 'Developing', mastered: 'Mastered',
};

export default function VerbsScreen() {
  const t      = useTheme();
  const router = useRouter();
  const [rows, setRows]   = useState<FeatureQueueRow[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [exportMode, setExportMode] = useState<ExportMode>('full');
  const [busy, setBusy]   = useState(false);

  const refresh = () => { try { setRows(getFeatureQueue()); setError(null); } catch { /* ignore */ } };

  const exportVerbs = async () => {
    try {
      setBusy(true);
      const res = writeMorphologyExport(exportMode);
      if (res.features === 0) { Alert.alert('Nothing to export', 'No verb features are loaded yet.'); return; }
      if (!(await Sharing.isAvailableAsync())) {
        Alert.alert('Sharing unavailable', `Exported to:\n\n${res.uri}`);
        return;
      }
      await Sharing.shareAsync(res.uri, {
        mimeType: 'application/json',
        dialogTitle: `Export ${res.features} features / ${res.exemplars} forms`,
        UTI: 'public.json',
      });
    } catch (e) {
      Alert.alert('Export failed', e instanceof Error ? e.message : String(e));
    } finally { setBusy(false); }
  };

  const importVerbs = async () => {
    try {
      setBusy(true);
      const picked = await DocumentPicker.getDocumentAsync({ type: 'application/json', copyToCacheDirectory: true });
      if (picked.canceled) return;

      const content = await new File(picked.assets[0]!.uri).text();
      const parsed  = JSON.parse(content) as unknown;
      // Accept both an array of documents (our export) and a single document.
      const docs = Array.isArray(parsed) ? parsed : [parsed];

      const n = importMorphologyDocs(docs);
      refresh();
      Alert.alert(
        'Verb import complete',
        [
          `${n.features} features`,
          `${n.exemplars} verb forms`,
          `${n.discourse} discourse items`,
          `${n.tasks} task templates · ${n.lessons} lessons · ${n.errors} errors`,
          ...(n.states > 0 ? [`${n.states} learner progress records restored`] : []),
          ...(n.skipped > 0 ? [`${n.skipped} documents skipped (malformed)`] : []),
        ].join('\n'),
      );
    } catch (e) {
      Alert.alert('Import failed', e instanceof Error ? e.message : String(e));
    } finally { setBusy(false); }
  };

  // Refresh on focus so returning from a session shows updated status.
  useFocusEffect(useCallback(() => {
    try { setRows(getFeatureQueue()); setError(null); }
    catch (e) { setError(e instanceof Error ? e.message : String(e)); }
  }, []));

  const styles = makeStyles(t);

  const statusColour = (s: FeatureStatus) =>
    s === 'mastered' ? t.green : s === 'developing' ? t.yellow : s === 'available' ? t.accent : t.muted;

  /** Mirrors what `buildMixedSession` will actually draw from, so the card never lies. */
  const unlockedCount = rows.filter(r => r.state.status !== 'locked' && r.prerequisitesMet).length;

  const byStage = rows.reduce<Record<number, FeatureQueueRow[]>>((acc, r) => {
    const st = r.feature.developmental_stage.stage;
    (acc[st] ??= []).push(r);
    return acc;
  }, {});

  return (
    <SafeAreaView edges={['top', 'left', 'right']} style={{ flex: 1, backgroundColor: t.bg }}>
      <TabScrollView contentContainerStyle={{ padding: spacing.lg, gap: spacing.lg }}>
        <View>
          <Text style={{ color: t.text, fontSize: fontSize.xxl, fontWeight: '900', letterSpacing: -0.5 }}>Verbs</Text>
          <Text style={{ color: t.muted, fontSize: fontSize.sm, marginTop: 2 }}>
            Decode who acted and when, from the verb form alone.
          </Text>
        </View>

        {error && (
          <View style={[styles.section, { borderColor: t.red }]}>
            <Text style={{ color: t.red, fontSize: fontSize.sm }}>{error}</Text>
          </View>
        )}

        {/*
          * Meaning practice, ahead of the conjugation work.
          *
          * Always offered: knowing what `comer` means is not gated by tense mastery, and
          * it is the prerequisite the rest of this tab silently assumes. The screen
          * handles its own empty state, so no count is needed here.
          */}
        <TouchableOpacity
          style={styles.meaningBtn}
          onPress={() => router.push('/verb-meanings' as never)}
          activeOpacity={0.85}
        >
          <Text style={{ fontSize: 26 }}>📖</Text>
          <View style={{ flex: 1 }}>
            <Text style={{ color: t.text, fontWeight: '800', fontSize: fontSize.md }}>Verb Meanings</Text>
            <Text style={{ color: t.muted, fontSize: fontSize.sm }}>
              What does it mean? Infinitives only — no conjugation.
            </Text>
          </View>
        </TouchableOpacity>

        {/*
          * Interleaved practice.
          *
          * Only offered once two features are unlocked, since mixing needs something to
          * mix. Placed above the per-feature list because for a learner who has more
          * than one tense open, this is the harder and more honest test of the two.
          */}
        {unlockedCount >= 2 && (
          <TouchableOpacity
            style={styles.mixedBtn}
            onPress={() => router.push({ pathname: '/morphology-session', params: { mixed: '1' } } as never)}
            activeOpacity={0.85}
          >
            <Text style={{ fontSize: 26 }}>🎲</Text>
            <View style={{ flex: 1 }}>
              <Text style={{ color: '#fff', fontWeight: '800', fontSize: fontSize.md }}>Mixed Review</Text>
              <Text style={{ color: 'rgba(255,255,255,0.75)', fontSize: fontSize.sm }}>
                All {unlockedCount} unlocked tenses shuffled together — no guessing from the run.
              </Text>
            </View>
          </TouchableOpacity>
        )}

        {rows.length === 0 && !error && (
          <View style={styles.section}>
            <Text style={{ color: t.text, fontWeight: '700', fontSize: fontSize.md }}>No features loaded</Text>
            <Text style={{ color: t.muted, fontSize: fontSize.sm, marginTop: 4 }}>
              Add feature JSON files under the app&apos;s morphology/features folder, then reload.
            </Text>
          </View>
        )}

        {Object.keys(byStage).map(Number).sort((a, b) => a - b).map(stage => (
          <View key={stage} style={{ gap: spacing.sm }}>
            <Text style={styles.sectionTitle}>STAGE {stage}</Text>

            {byStage[stage]!.map(row => {
              const { feature, state, recommended_first, dueForReview } = row;
              // Soft gating: the amber notice advises, it never blocks. A learner may
              // always start any feature, including one whose prerequisites are unmet.
              const canStart = true;
              return (
                <View key={feature.feature_id} style={styles.section}>
                  <View style={{ flexDirection: 'row', alignItems: 'flex-start', gap: spacing.sm }}>
                    <View style={{ flex: 1 }}>
                      <Text style={{ color: t.text, fontWeight: '800', fontSize: fontSize.md }}>
                        {feature.display_name}
                      </Text>
                      <Text style={{ color: t.muted, fontSize: fontSize.sm, marginTop: 2 }}>
                        {feature.acquisition_goal}
                      </Text>
                    </View>
                    <View style={{ alignItems: 'flex-end', gap: 4 }}>
                      <View style={{
                        paddingHorizontal: spacing.sm, paddingVertical: 2, borderRadius: radius.full,
                        borderWidth: 1, borderColor: statusColour(state.status),
                      }}>
                        <Text style={{ color: statusColour(state.status), fontSize: fontSize.xs, fontWeight: '800' }}>
                          {STATUS_LABEL[state.status]}
                        </Text>
                      </View>
                      {dueForReview && (
                        <Text style={{ color: t.yellow, fontSize: fontSize.xs, fontWeight: '700' }}>Due for review</Text>
                      )}
                    </View>
                  </View>

                  {(state.status === 'developing' || state.status === 'mastered') && (
                    <View style={{ marginTop: spacing.sm, gap: 2 }}>
                      <Metric label="Structured input" value={state.structured_input_accuracy} t={t} />
                      <Metric label="Audio"            value={state.audio_accuracy} t={t} />
                      <Text style={{ color: t.muted, fontSize: fontSize.xs }}>
                        Avg response {Math.round(state.average_response_ms)} ms · {state.sessions_completed} session{state.sessions_completed === 1 ? '' : 's'}
                      </Text>
                    </View>
                  )}

                  {/* Soft gate — advice only, never a block. */}
                  {recommended_first.length > 0 && (
                    <View style={{
                      marginTop: spacing.sm, padding: spacing.sm, borderRadius: radius.md,
                      backgroundColor: t.yellowSoft, borderWidth: 1, borderColor: t.yellow,
                    }}>
                      <Text style={{ color: t.yellow, fontSize: fontSize.sm }}>
                        For best results, complete {recommended_first.join(', ')} first.
                      </Text>
                    </View>
                  )}

                  <View style={{ flexDirection: 'row', gap: spacing.sm, marginTop: spacing.md }}>
                    <TouchableOpacity
                      style={[styles.startBtn, { flex: 1, opacity: canStart ? 1 : 0.5 }]}
                      disabled={!canStart}
                      onPress={() => router.push({ pathname: '/morphology-session', params: { featureId: feature.feature_id } } as never)}
                    >
                      <Text style={{ color: '#fff', fontWeight: '800', fontSize: fontSize.md }}>Start Session →</Text>
                    </TouchableOpacity>
                  </View>
                </View>
              );
            })}
          </View>
        ))}

        <View style={{ flexDirection: 'row', gap: spacing.sm }}>
          <TouchableOpacity
            style={[styles.section, { flex: 1, alignItems: 'center' }]}
            onPress={() => router.push('/morphology-inventory' as never)}
          >
            <Text style={{ color: t.accent, fontWeight: '700', fontSize: fontSize.md }}>📇 Verb forms</Text>
          </TouchableOpacity>
          <TouchableOpacity
            style={[styles.section, { flex: 1, alignItems: 'center' }]}
            onPress={() => router.push('/morphology-progress' as never)}
          >
            <Text style={{ color: t.accent, fontWeight: '700', fontSize: fontSize.md }}>📈 Progress</Text>
          </TouchableOpacity>
        </View>

        {/* Try any task type against any feature, without it counting as practice. */}
        <TouchableOpacity
          style={[styles.section, { alignItems: 'center' }]}
          onPress={() => router.push('/morphology-sandbox' as never)}
        >
          <Text style={{ color: t.accent, fontWeight: '700', fontSize: fontSize.md }}>🧪 Task sandbox</Text>
          <Text style={{ color: t.muted, fontSize: fontSize.xs, marginTop: 2 }}>
            Test each exercise type · nothing recorded
          </Text>
        </TouchableOpacity>

        {/* Verb data — export / import */}
        <View style={[styles.section, { gap: spacing.sm }]}>
          <Text style={styles.sectionTitle}>VERB DATA</Text>

          {([
            { id: 'full'  as const, label: 'Full export',  desc: 'Includes learner progress & review schedule' },
            { id: 'clean' as const, label: 'Clean export', desc: 'Verb content only, no progress' },
          ]).map(opt => (
            <TouchableOpacity
              key={opt.id}
              style={{
                flexDirection: 'row', alignItems: 'center', gap: spacing.sm,
                padding: spacing.md, borderRadius: radius.md, borderWidth: 1,
                borderColor: exportMode === opt.id ? t.accent : t.border,
                backgroundColor: exportMode === opt.id ? t.accentSoft : 'transparent',
              }}
              onPress={() => setExportMode(opt.id)}
            >
              <Text style={{ color: exportMode === opt.id ? t.accent : t.muted, fontSize: fontSize.lg }}>
                {exportMode === opt.id ? '◉' : '○'}
              </Text>
              <View style={{ flex: 1 }}>
                <Text style={{ color: exportMode === opt.id ? t.accent : t.text, fontWeight: '700', fontSize: fontSize.md }}>{opt.label}</Text>
                <Text style={{ color: t.muted, fontSize: fontSize.sm }}>{opt.desc}</Text>
              </View>
            </TouchableOpacity>
          ))}

          <View style={{ flexDirection: 'row', gap: spacing.sm }}>
            <TouchableOpacity style={[styles.startBtn, { flex: 1, opacity: busy ? 0.6 : 1 }]} disabled={busy} onPress={exportVerbs}>
              <Text style={{ color: '#fff', fontWeight: '800', fontSize: fontSize.md }}>📤 Export</Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={{
                flex: 1, alignItems: 'center', justifyContent: 'center',
                paddingVertical: spacing.md, borderRadius: radius.md,
                borderWidth: 1, borderColor: t.accent, opacity: busy ? 0.6 : 1,
              }}
              disabled={busy}
              onPress={importVerbs}
            >
              <Text style={{ color: t.accent, fontWeight: '800', fontSize: fontSize.md }}>📂 Import</Text>
            </TouchableOpacity>
          </View>

          <Text style={{ color: t.muted, fontSize: fontSize.xs }}>
            Importing merges by id — existing features and forms are updated, new ones added.
          </Text>
        </View>
      </TabScrollView>
    </SafeAreaView>
  );
}

function Metric({ label, value, t }: { label: string; value: number; t: ReturnType<typeof useTheme> }) {
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.sm }}>
      <Text style={{ color: t.muted, fontSize: fontSize.xs, width: 110 }}>{label}</Text>
      <View style={{ flex: 1, height: 5, backgroundColor: t.border, borderRadius: radius.full }}>
        <View style={{ width: `${Math.round(value * 100)}%`, height: '100%', backgroundColor: t.accent, borderRadius: radius.full }} />
      </View>
      <Text style={{ color: t.text, fontSize: fontSize.xs, width: 38, textAlign: 'right' }}>
        {Math.round(value * 100)}%
      </Text>
    </View>
  );
}

function makeStyles(t: ReturnType<typeof useTheme>) {
  return StyleSheet.create({
    section: {
      backgroundColor: t.surface, borderRadius: radius.xl, padding: spacing.lg,
      borderWidth: 1, borderColor: t.border,
      ...elevation.card,
    },
    sectionTitle: {
      color: t.muted, fontSize: fontSize.xs, fontWeight: '800', letterSpacing: 1,
    },
    mixedBtn: {
      backgroundColor: t.accent, borderRadius: radius.xl, padding: spacing.lg,
      flexDirection: 'row', alignItems: 'center', gap: spacing.md,
      ...elevation.raised,
    },
    meaningBtn: {
      backgroundColor: t.surface, borderRadius: radius.xl, padding: spacing.lg,
      borderWidth: 1, borderColor: t.border,
      flexDirection: 'row', alignItems: 'center', gap: spacing.md,
      ...elevation.card,
    },
    startBtn: {
      backgroundColor: t.accent, borderRadius: radius.md,
      paddingVertical: spacing.md, alignItems: 'center',
    },
  });
}
