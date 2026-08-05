import { useState } from 'react';
import { View, Text, ScrollView, TouchableOpacity, StyleSheet, Alert, ActivityIndicator } from 'react-native';
import { useRouter } from 'expo-router';
import { SafeAreaView } from 'react-native-safe-area-context';
import * as DocumentPicker from 'expo-document-picker';
import { File } from 'expo-file-system';
import { useTheme, spacing, fontSize, radius, type Theme } from '../src/theme';
import { importVocabBatch, resolveOutstandingChunkRefs, type ImportEntry, type ImportStats } from '../src/acquisitionImporter';
import { countConstructions, countUnresolvedChunkRefs } from '../src/acquisitionDb';

/**
 * Batch import for the acquisition module.
 *
 * Follows the same document-picker flow as the existing settings importer, but writes to
 * `acquisition.db` through the acquisition importer — the two vocabulary systems never
 * share a database or an import path.
 */
export default function AcquisitionImportScreen() {
  const t = useTheme();
  const router = useRouter();

  const [busy, setBusy]   = useState(false);
  const [stats, setStats] = useState<ImportStats | null>(null);

  const styles = makeStyles(t);

  const importFromFile = async () => {
    try {
      setBusy(true);
      const picked = await DocumentPicker.getDocumentAsync({
        type: 'application/json',
        copyToCacheDirectory: true,
      });
      if (picked.canceled) return;

      const content = await new File(picked.assets[0]!.uri).text();
      const parsed  = JSON.parse(content) as unknown;

      if (!Array.isArray(parsed)) {
        throw new Error('File must contain a JSON array of lexical constructions.');
      }

      const result = importVocabBatch(parsed as ImportEntry[]);
      setStats(result);

      Alert.alert(
        'Import complete',
        [
          `${result.inserted} new constructions`,
          `${result.updated} updated`,
          ...(result.skipped > 0 ? [`${result.skipped} skipped`] : []),
          ...(result.warnings.length > 0 ? [`${result.warnings.length} warning(s) — see below`] : []),
        ].join('\n'),
      );
    } catch (e) {
      Alert.alert('Import failed', e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const retryChunkRefs = () => {
    try {
      const resolved = resolveOutstandingChunkRefs();
      Alert.alert(
        'Chunk references',
        resolved > 0
          ? `${resolved} reference(s) resolved.`
          : 'Nothing new could be resolved. The referenced words are still missing.',
      );
    } catch (e) {
      Alert.alert('Failed', e instanceof Error ? e.message : String(e));
    }
  };

  const total      = countConstructions();
  const unresolved = countUnresolvedChunkRefs();

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: t.bg }}>
      <ScrollView contentContainerStyle={{ padding: spacing.lg, gap: spacing.lg }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.md }}>
          <TouchableOpacity onPress={() => router.back()}>
            <Text style={{ color: t.muted, fontSize: fontSize.md }}>←</Text>
          </TouchableOpacity>
          <Text style={{ color: t.text, fontSize: fontSize.xl, fontWeight: '900' }}>📂 Import</Text>
        </View>

        <View style={styles.section}>
          <Text style={{ color: t.text, fontWeight: '700', fontSize: fontSize.md }}>
            {total} construction{total === 1 ? '' : 's'} in the database
          </Text>
          <Text style={{ color: t.muted, fontSize: fontSize.sm, marginTop: 4 }}>
            Batch files are a flat JSON array conforming to the acquisition schema.
            Re-importing the same file is safe — entries merge by id, so progress is kept.
          </Text>
        </View>

        <TouchableOpacity style={styles.importBtn} onPress={importFromFile} disabled={busy}>
          {busy
            ? <ActivityIndicator color="#fff" />
            : (
              <>
                <Text style={{ fontSize: 28 }}>📂</Text>
                <View style={{ flex: 1 }}>
                  <Text style={{ color: '#fff', fontWeight: '800', fontSize: fontSize.md }}>Choose a batch file</Text>
                  <Text style={{ color: '#ffffffcc', fontSize: fontSize.xs }}>JSON array of constructions</Text>
                </View>
              </>
            )}
        </TouchableOpacity>

        {unresolved > 0 && (
          <View style={[styles.section, { borderColor: t.yellow, backgroundColor: t.yellowSoft }]}>
            <Text style={{ color: t.yellow, fontWeight: '700', fontSize: fontSize.sm }}>
              {unresolved} unresolved chunk reference{unresolved === 1 ? '' : 's'}
            </Text>
            <Text style={{ color: t.muted, fontSize: fontSize.xs, marginTop: 2 }}>
              A chunk points at a component word that is not in the database. The chunk
              still works — it just cannot pass credit to its parts yet.
            </Text>
            <TouchableOpacity
              style={{
                marginTop: spacing.sm, paddingVertical: spacing.sm, alignItems: 'center',
                borderRadius: radius.md, borderWidth: 1, borderColor: t.yellow,
              }}
              onPress={retryChunkRefs}
            >
              <Text style={{ color: t.yellow, fontWeight: '700', fontSize: fontSize.sm }}>Retry resolution</Text>
            </TouchableOpacity>
          </View>
        )}

        {stats && (
          <View style={styles.section}>
            <Text style={styles.sectionTitle}>LAST IMPORT</Text>
            <Row label="Inserted" value={String(stats.inserted)} colour={t.green} t={t} />
            <Row label="Updated"  value={String(stats.updated)}  colour={t.blue}  t={t} />
            <Row label="Skipped"  value={String(stats.skipped)}  colour={stats.skipped > 0 ? t.red : t.muted} t={t} />

            {stats.warnings.length > 0 && (
              <View style={{ marginTop: spacing.md }}>
                <Text style={{ color: t.yellow, fontSize: fontSize.xs, fontWeight: '800', letterSpacing: 1 }}>
                  {stats.warnings.length} WARNING{stats.warnings.length === 1 ? '' : 'S'}
                </Text>
                {stats.warnings.map((w, i) => (
                  <Text key={i} style={{ color: t.muted, fontSize: fontSize.xs, marginTop: 4 }}>• {w}</Text>
                ))}
              </View>
            )}
          </View>
        )}
      </ScrollView>
    </SafeAreaView>
  );
}

function Row({ label, value, colour, t }: { label: string; value: string; colour: string; t: Theme }) {
  return (
    <View style={{ flexDirection: 'row', justifyContent: 'space-between', marginTop: spacing.sm }}>
      <Text style={{ color: t.muted, fontSize: fontSize.sm }}>{label}</Text>
      <Text style={{ color: colour, fontSize: fontSize.sm, fontWeight: '700' }}>{value}</Text>
    </View>
  );
}

function makeStyles(t: Theme) {
  return StyleSheet.create({
    section: {
      backgroundColor: t.surface, borderRadius: radius.lg, padding: spacing.lg,
      borderWidth: 1, borderColor: t.border,
    },
    sectionTitle: {
      color: t.muted, fontSize: fontSize.xs, fontWeight: '800', letterSpacing: 1,
    },
    importBtn: {
      flexDirection: 'row', alignItems: 'center', gap: spacing.md,
      backgroundColor: t.accent, borderRadius: radius.lg, padding: spacing.lg,
      minHeight: 76, justifyContent: 'center',
    },
  });
}
