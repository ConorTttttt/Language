import { useState } from 'react';
import { View, Text, TouchableOpacity, Switch, Alert, StyleSheet } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { TabScrollView } from '../../src/components/TabBarChrome';
import * as DocumentPicker from 'expo-document-picker';
import { File } from 'expo-file-system';
import * as Sharing from 'expo-sharing';
import { writeVocabExport, type ExportMode } from '../../src/export';
import {
  useTheme, useThemeMode, THEME_MODES, spacing, fontSize, radius, elevation, type ThemeMode,
} from '../../src/theme';
import { importVocabBatch, getAllEntries } from '../../src/vocab';
import type { ImportEntry, ImportStats } from '../../src/vocab';
import {
  importDialogueBatch, customDialogueCount, removeCustomDialogues,
} from '../../src/dialogues';
import type { DialogueImportStats } from '../../src/dialogues';
import { llmAvailable, LLM_UNAVAILABLE_MESSAGE } from '../../src/llm';
import {
  getInstalledModel, installModelFromPicker, removeInstalledModel,
  llmEnabled, setLlmEnabled, formatBytes, type InstalledModel,
} from '../../src/llmStore';

export default function SettingsScreen() {
  const t = useTheme();
  const { mode: themeMode, scheme, setMode: setThemeMode } = useThemeMode();
  const [lenient,      setLenient]      = useState(true);
  const [phraseMC,     setPhraseMC]     = useState(true);
  const [importing,    setImporting]    = useState(false);
  const [lastImport,   setLastImport]   = useState<ImportStats | null>(null);
  const [importingDlg, setImportingDlg] = useState(false);
  const [lastDlgImport, setLastDlgImport] = useState<DialogueImportStats | null>(null);
  const [dlgCount,     setDlgCount]     = useState(() => customDialogueCount());
  const [exportMode,   setExportMode]   = useState<ExportMode>('full');
  const [exporting,    setExporting]    = useState(false);
  const [lastExport,   setLastExport]   = useState<{ count: number; name: string } | null>(null);
  const [model,        setModel]        = useState<InstalledModel | null>(() => getInstalledModel());
  const [llmOn,        setLlmOn]        = useState(() => llmEnabled());
  const [copying,      setCopying]      = useState(false);

  const importFromFile = async () => {
    try {
      setImporting(true);
      const result = await DocumentPicker.getDocumentAsync({
        type: 'application/json',
        copyToCacheDirectory: true,
      });

      if (result.canceled) { setImporting(false); return; }

      const file    = result.assets[0]!;
      const content = await new File(file.uri).text();
      const entries = JSON.parse(content) as ImportEntry[];

      if (!Array.isArray(entries)) throw new Error('File must contain a JSON array of vocabulary entries.');

      const stats = importVocabBatch(entries);
      setLastImport(stats);
      Alert.alert(
        'Import Complete',
        [
          `${stats.imported} new words added.`,
          `${stats.updated} existing words updated (progress kept).`,
          `${stats.unchanged} already up to date.`,
          ...(stats.skipped > 0 ? [`${stats.skipped} skipped — missing a Spanish or English lemma.`] : []),
        ].join('\n'),
        [{ text: 'OK' }]
      );
    } catch (e: unknown) {
      Alert.alert('Import Failed', e instanceof Error ? e.message : 'Unknown error');
    } finally {
      setImporting(false);
    }
  };

  const importDialoguesFromFile = async () => {
    try {
      setImportingDlg(true);
      const result = await DocumentPicker.getDocumentAsync({
        type: 'application/json',
        copyToCacheDirectory: true,
      });

      if (result.canceled) { setImportingDlg(false); return; }

      const file    = result.assets[0]!;
      const content = await new File(file.uri).text();
      const parsed  = JSON.parse(content) as unknown;
      const entries = Array.isArray(parsed) ? parsed : [parsed];

      const stats = importDialogueBatch(entries);
      setLastDlgImport(stats);
      setDlgCount(customDialogueCount());
      Alert.alert(
        'Import Complete',
        [
          `${stats.imported} new exercises added.`,
          `${stats.updated} existing exercises updated.`,
          `${stats.unchanged} already up to date.`,
          ...(stats.reserved > 0 ? [`${stats.reserved} skipped — id already used by a built-in exercise.`] : []),
          ...(stats.skipped > 0 ? [`${stats.skipped} skipped — missing or malformed fields.`] : []),
        ].join('\n'),
        [{ text: 'OK' }]
      );
    } catch (e: unknown) {
      Alert.alert('Import Failed', e instanceof Error ? e.message : 'Unknown error');
    } finally {
      setImportingDlg(false);
    }
  };

  const clearDialogues = () => {
    Alert.alert(
      'Remove imported exercises?',
      `This deletes all ${dlgCount} imported listening exercises. Built-in exercises are untouched.`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Remove', style: 'destructive',
          onPress: () => { removeCustomDialogues(); setDlgCount(0); setLastDlgImport(null); },
        },
      ],
    );
  };

  const exportVocab = async () => {
    try {
      setExporting(true);
      const { uri, count, name } = writeVocabExport(exportMode);

      if (count === 0) {
        Alert.alert('Nothing to export', 'Import some vocabulary first.');
        return;
      }

      // Sharing is unavailable on some environments (e.g. emulators without a share target).
      if (!(await Sharing.isAvailableAsync())) {
        Alert.alert('Sharing unavailable', `Exported ${count} words to:\n\n${uri}`);
        return;
      }

      await Sharing.shareAsync(uri, {
        mimeType:    'application/json',
        dialogTitle: `Export ${count} words`,
        UTI:         'public.json',
      });
      setLastExport({ count, name });
    } catch (e: unknown) {
      Alert.alert('Export Failed', e instanceof Error ? e.message : 'Unknown error');
    } finally {
      setExporting(false);
    }
  };

  /**
   * Copying multiple gigabytes has no progress callback available to us, so the button
   * simply blocks with a spinner. It is a one-time cost, and warning up front is more
   * honest than a progress bar that would have to be invented.
   */
  const chooseModel = async () => {
    setCopying(true);
    const result = await installModelFromPicker();
    setCopying(false);

    if (result.status === 'cancelled') return;
    if (result.status === 'error') {
      Alert.alert('Could not load model', result.message);
      return;
    }

    setModel(result.model);
    Alert.alert(
      'Model ready',
      `${result.model.label} (${formatBytes(result.model.bytes)}) is installed. Open a conversation to try it.`,
    );
  };

  const forgetModel = () => {
    Alert.alert(
      'Remove model?',
      `This deletes the copy inside the app and frees ${formatBytes(model?.bytes ?? 0)}. The original file in your Downloads is untouched.`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Remove', style: 'destructive',
          onPress: () => { removeInstalledModel(); setModel(null); },
        },
      ],
    );
  };

  const toggleLlm = (on: boolean) => {
    setLlmOn(on);
    setLlmEnabled(on);
  };

  const showStats = () => {
    const entries = getAllEntries();
    const states = entries.reduce((acc, v) => { acc[v.state] = (acc[v.state] ?? 0) + 1; return acc; }, {} as Record<string, number>);
    Alert.alert(
      'Database Stats',
      `Total words: ${entries.length}\n\nNew: ${states.new ?? 0}\nLearning: ${states.learning ?? 0}\nFamiliar: ${states.familiar ?? 0}\nMastered: ${states.mastered ?? 0}\nDormant: ${states.dormant ?? 0}`
    );
  };

  const styles = makeStyles(t);

  return (
    <SafeAreaView edges={['top', 'left', 'right']} style={{ flex: 1, backgroundColor: t.bg }}>
      <TabScrollView contentContainerStyle={{ padding: spacing.lg, gap: spacing.lg }}>

        <Text style={{ color: t.text, fontSize: fontSize.xxl, fontWeight: '900', letterSpacing: -0.5 }}>Settings</Text>

        {/* Appearance */}
        <View style={styles.section}>
          <Text style={styles.sectionTitle}>APPEARANCE</Text>

          {THEME_MODES.map(m => (
            <TouchableOpacity
              key={m}
              style={[styles.row, themeMode === m && { borderColor: t.accent, backgroundColor: t.accentSoft }]}
              onPress={() => setThemeMode(m)}
            >
              <Text style={{ color: themeMode === m ? t.accent : t.muted, fontSize: fontSize.lg, marginRight: spacing.sm }}>
                {themeMode === m ? '◉' : '○'}
              </Text>
              <View style={{ flex: 1 }}>
                <Text style={{ color: themeMode === m ? t.accent : t.text, fontWeight: '700', fontSize: fontSize.md }}>
                  {THEME_LABELS[m].label}
                </Text>
                <Text style={{ color: t.muted, fontSize: fontSize.sm }}>
                  {m === 'system' ? `${THEME_LABELS[m].desc} — currently ${scheme}` : THEME_LABELS[m].desc}
                </Text>
              </View>
            </TouchableOpacity>
          ))}
        </View>

        {/* Vocabulary Import */}
        <View style={styles.section}>
          <Text style={styles.sectionTitle}>VOCABULARY</Text>

          <TouchableOpacity style={styles.importBtn} onPress={importFromFile} disabled={importing}>
            <Text style={{ fontSize: 28 }}>📂</Text>
            <View>
              <Text style={{ color: '#fff', fontWeight: '800', fontSize: fontSize.md }}>
                {importing ? 'Importing…' : 'Import from JSON File'}
              </Text>
              <Text style={{ color: 'rgba(255,255,255,0.7)', fontSize: fontSize.sm }}>
                Pick a vocab_batch_XX.json file
              </Text>
            </View>
          </TouchableOpacity>

          {lastImport && (
            <View style={{ backgroundColor: t.greenSoft, borderRadius: radius.md, padding: spacing.md, borderWidth: 1, borderColor: t.green }}>
              <Text style={{ color: t.green, fontWeight: '700' }}>
                ✅ Last import: {lastImport.imported} added, {lastImport.updated} updated
              </Text>
              <Text style={{ color: t.green, fontSize: fontSize.sm }}>
                {lastImport.unchanged} unchanged{lastImport.skipped > 0 ? `, ${lastImport.skipped} skipped` : ''}
              </Text>
            </View>
          )}

          <TouchableOpacity style={styles.row} onPress={showStats}>
            <Text style={{ color: t.text, flex: 1, fontWeight: '600', fontSize: fontSize.md }}>📊 View database stats</Text>
            <Text style={{ color: t.muted }}>→</Text>
          </TouchableOpacity>
        </View>

        {/* Listening Exercise Import */}
        <View style={styles.section}>
          <Text style={styles.sectionTitle}>LISTENING EXERCISES</Text>

          <TouchableOpacity style={styles.importBtn} onPress={importDialoguesFromFile} disabled={importingDlg}>
            <Text style={{ fontSize: 28 }}>🎧</Text>
            <View style={{ flex: 1 }}>
              <Text style={{ color: '#fff', fontWeight: '800', fontSize: fontSize.md }}>
                {importingDlg ? 'Importing…' : 'Import Listening Exercises'}
              </Text>
              <Text style={{ color: 'rgba(255,255,255,0.7)', fontSize: fontSize.sm }}>
                Pick a JSON file with one or more dialogues
              </Text>
            </View>
          </TouchableOpacity>

          {lastDlgImport && (
            <View style={{ backgroundColor: t.greenSoft, borderRadius: radius.md, padding: spacing.md, borderWidth: 1, borderColor: t.green }}>
              <Text style={{ color: t.green, fontWeight: '700' }}>
                ✅ Last import: {lastDlgImport.imported} added, {lastDlgImport.updated} updated
              </Text>
              <Text style={{ color: t.green, fontSize: fontSize.sm }}>
                {lastDlgImport.unchanged} unchanged
                {lastDlgImport.reserved > 0 ? `, ${lastDlgImport.reserved} reserved` : ''}
                {lastDlgImport.skipped > 0 ? `, ${lastDlgImport.skipped} skipped` : ''}
              </Text>
            </View>
          )}

          {dlgCount > 0 && (
            <TouchableOpacity style={styles.row} onPress={clearDialogues}>
              <Text style={{ color: t.text, flex: 1, fontWeight: '600', fontSize: fontSize.md }}>
                🗑️ Remove {dlgCount} imported exercise{dlgCount === 1 ? '' : 's'}
              </Text>
              <Text style={{ color: t.muted }}>→</Text>
            </TouchableOpacity>
          )}
        </View>

        {/* Vocabulary Export */}
        <View style={styles.section}>
          <Text style={styles.sectionTitle}>EXPORT</Text>

          {([
            { id: 'full'  as const, label: 'Full export',  desc: 'Includes progress & SRS data' },
            { id: 'clean' as const, label: 'Clean export', desc: 'Vocabulary only, no progress' },
          ]).map(opt => (
            <TouchableOpacity
              key={opt.id}
              style={[styles.row, exportMode === opt.id && { borderColor: t.accent, backgroundColor: t.accentSoft }]}
              onPress={() => setExportMode(opt.id)}
            >
              <Text style={{ color: exportMode === opt.id ? t.accent : t.muted, fontSize: fontSize.lg, marginRight: spacing.sm }}>
                {exportMode === opt.id ? '◉' : '○'}
              </Text>
              <View style={{ flex: 1 }}>
                <Text style={{ color: exportMode === opt.id ? t.accent : t.text, fontWeight: '700', fontSize: fontSize.md }}>{opt.label}</Text>
                <Text style={{ color: t.muted, fontSize: fontSize.sm }}>{opt.desc}</Text>
              </View>
            </TouchableOpacity>
          ))}

          <TouchableOpacity style={styles.importBtn} onPress={exportVocab} disabled={exporting}>
            <Text style={{ fontSize: 28 }}>📤</Text>
            <View style={{ flex: 1 }}>
              <Text style={{ color: '#fff', fontWeight: '800', fontSize: fontSize.md }}>
                {exporting ? 'Exporting…' : 'Export Vocabulary'}
              </Text>
              <Text style={{ color: 'rgba(255,255,255,0.7)', fontSize: fontSize.sm }}>
                Exports all words as a JSON file you can share or import on another device.
              </Text>
            </View>
          </TouchableOpacity>

          {lastExport && (
            <View style={{ backgroundColor: t.greenSoft, borderRadius: radius.md, padding: spacing.md, borderWidth: 1, borderColor: t.green }}>
              <Text style={{ color: t.green, fontWeight: '700' }}>
                ✅ Exported {lastExport.count} words
              </Text>
              <Text style={{ color: t.green, fontSize: fontSize.sm }}>{lastExport.name}</Text>
            </View>
          )}
        </View>

        {/* Scoring */}
        <View style={styles.section}>
          <Text style={styles.sectionTitle}>PHRASE SCORING</Text>

          <View style={styles.row}>
            <View style={{ flex: 1 }}>
              <Text style={{ color: t.text, fontWeight: '600', fontSize: fontSize.md }}>Lenient phrase scoring</Text>
              <Text style={{ color: t.muted, fontSize: fontSize.sm }}>62% threshold instead of 78% for phrases</Text>
            </View>
            <Switch value={lenient} onValueChange={setLenient} trackColor={{ true: t.accent }} />
          </View>

          <View style={styles.row}>
            <View style={{ flex: 1 }}>
              <Text style={{ color: t.text, fontWeight: '600', fontSize: fontSize.md }}>Phrases prefer multiple choice</Text>
              <Text style={{ color: t.muted, fontSize: fontSize.sm }}>Avoids text input for long phrases</Text>
            </View>
            <Switch value={phraseMC} onValueChange={setPhraseMC} trackColor={{ true: t.accent }} />
          </View>
        </View>

        {/* On-device conversation */}
        <View style={styles.section}>
          <Text style={styles.sectionTitle}>ON-DEVICE CONVERSATION</Text>

          {!llmAvailable ? (
            <Text style={{ color: t.muted, fontSize: fontSize.sm }}>{LLM_UNAVAILABLE_MESSAGE}</Text>
          ) : (
            <>
              <View style={styles.row}>
                <View style={{ flex: 1 }}>
                  <Text style={{ color: t.text, fontWeight: '600', fontSize: fontSize.md }}>Use on-device model</Text>
                  <Text style={{ color: t.muted, fontSize: fontSize.sm }}>
                    Free-form Spanish conversation, offline. Turn off to go back to scripted practice.
                  </Text>
                </View>
                <Switch
                  value={llmOn}
                  onValueChange={toggleLlm}
                  disabled={!model}
                  trackColor={{ true: t.accent }}
                />
              </View>

              {model ? (
                <View style={{ backgroundColor: t.greenSoft, borderRadius: radius.md, padding: spacing.md, borderWidth: 1, borderColor: t.green }}>
                  <Text style={{ color: t.green, fontWeight: '700' }}>✅ {model.label}</Text>
                  <Text style={{ color: t.green, fontSize: fontSize.sm }}>{formatBytes(model.bytes)} installed</Text>
                  <TouchableOpacity onPress={forgetModel} style={{ marginTop: spacing.sm }}>
                    <Text style={{ color: t.red, fontWeight: '700', fontSize: fontSize.sm }}>Remove model</Text>
                  </TouchableOpacity>
                </View>
              ) : (
                <TouchableOpacity style={styles.importBtn} onPress={chooseModel} disabled={copying}>
                  <Text style={{ fontSize: 28 }}>🧠</Text>
                  <View style={{ flex: 1 }}>
                    <Text style={{ color: '#fff', fontWeight: '800', fontSize: fontSize.md }}>
                      {copying ? 'Copying — this takes a while…' : 'Choose GGUF Model File'}
                    </Text>
                    <Text style={{ color: 'rgba(255,255,255,0.7)', fontSize: fontSize.sm }}>
                      Download a Gemma GGUF to your phone first, then pick it here.
                    </Text>
                  </View>
                </TouchableOpacity>
              )}

              <Text style={{ color: t.muted, fontSize: fontSize.xs }}>
                The file is copied into the app, so it needs its own space — around 3 GB for a
                4-bit E2B model. Must be .gguf; the .task and .litertlm files used by Google&apos;s
                AI Edge Gallery will not load.
              </Text>
            </>
          )}
        </View>

        {/* About */}
        <View style={styles.section}>
          <Text style={styles.sectionTitle}>ABOUT</Text>
          <Text style={{ color: t.muted, fontSize: fontSize.sm }}>VocabEngine Mobile v1.0</Text>
          <Text style={{ color: t.muted, fontSize: fontSize.sm, marginTop: 4 }}>
            Import vocab_batch JSON files from the web app to sync vocabulary. Progress is stored locally on this device.
          </Text>
        </View>

      </TabScrollView>
    </SafeAreaView>
  );
}

const THEME_LABELS: Record<ThemeMode, { label: string; desc: string }> = {
  system: { label: 'System', desc: "Follows the phone's own setting" },
  light:  { label: 'Light',  desc: 'Always light, whatever the phone is set to' },
  dark:   { label: 'Dark',   desc: 'Always dark, whatever the phone is set to' },
};

function makeStyles(t: ReturnType<typeof useTheme>) {
  return StyleSheet.create({
    section: {
      backgroundColor: t.surface,
      borderRadius:    radius.xl,
      padding:         spacing.lg,
      borderWidth:     1,
      borderColor:     t.border,
      gap:             spacing.md,
      ...elevation.card,
    },
    sectionTitle: {
      color:         t.muted,
      fontSize:      fontSize.xs,
      fontWeight:    '700',
      letterSpacing: 1,
    },
    row: {
      flexDirection:  'row',
      alignItems:     'center',
      paddingVertical: spacing.sm,
    },
    importBtn: {
      backgroundColor: t.accent,
      borderRadius:    radius.xl,
      padding:         spacing.lg,
      flexDirection:   'row',
      alignItems:      'center',
      gap:             spacing.md,
      ...elevation.raised,
    },
  });
}
