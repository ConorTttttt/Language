import { File, Paths } from 'expo-file-system';
import { getAllEntries } from './vocab';
import { toExportedEntry, type ExportMode, type ExportedEntry } from './exportFormat';

export type { ExportMode } from './exportFormat';

/** Builds the export payload. Shape conversion lives in ./exportFormat. */
export function buildVocabExport(mode: ExportMode): ExportedEntry[] {
  return getAllEntries().map(e => toExportedEntry(e, mode));
}

/**
 * Writes the export to a file in the cache directory and returns its uri.
 * Cache is deliberate: the share sheet copies what it needs, and the OS is free to
 * reclaim the space afterwards.
 */
export function writeVocabExport(mode: ExportMode): { uri: string; count: number; name: string } {
  const entries = buildVocabExport(mode);
  const json    = JSON.stringify(entries, null, 2);

  const stamp = new Date().toISOString().slice(0, 10);
  const name  = `vocabengine-${mode}-${stamp}.json`;

  const file = new File(Paths.cache, name);
  file.create({ overwrite: true });
  file.write(json);

  return { uri: file.uri, count: entries.length, name };
}
