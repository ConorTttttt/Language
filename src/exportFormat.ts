import type { VocabEntry } from './engine';

/**
 * Pure shape conversion for vocabulary export — deliberately free of any database or
 * filesystem imports so the import-format contract can be verified in isolation.
 * The IO lives in ./export.
 */

export type ExportMode = 'full' | 'clean';

/**
 * Progress attached to a full export. The current importers ignore unknown fields,
 * so this survives in the file but is not restored on re-import.
 */
export interface ExportedSrs {
  recognitionStrength: number;
  recallStrength: number;
  spellingStrength: number;
  listeningStrength: number;
  easeFactor: number;
  interval: number;
  repetitions: number;
  nextReviewAt: string | null;
  state: VocabEntry['state'];
  priority: number;
}

/**
 * Mirrors the ImportEntry shape consumed by importVocabBatch() and the web importer.
 *
 * Note the `examples` shape: the device stores `{ es, en }`, but both importers expect
 * `{ translations: { es, en } }`, so it is converted back on the way out. Exporting the
 * internal shape would produce a file that imports with zero examples.
 */
export interface ExportedEntry {
  id: string;
  part_of_speech: string;
  classification: { cefr: string; tags: string[]; categories: string[] };
  languages: {
    es: { lemma: string; phonetics?: { ipa?: string; l1_interference_warning?: string } };
    en: { lemma: string };
  };
  examples: { translations: { es: string; en: string } }[];
  hints: { type: string; text: string }[];
  srs?: ExportedSrs;
}

export function toExportedEntry(entry: VocabEntry, mode: ExportMode): ExportedEntry {
  const phonetics: { ipa?: string; l1_interference_warning?: string } = {};
  if (entry.ipa)                 phonetics.ipa = entry.ipa;
  if (entry.interferenceWarning) phonetics.l1_interference_warning = entry.interferenceWarning;

  const out: ExportedEntry = {
    id:             entry.id,
    part_of_speech: entry.partOfSpeech,
    classification: { cefr: entry.cefr, tags: entry.tags, categories: entry.categories },
    languages: {
      es: { lemma: entry.esLemma, ...(Object.keys(phonetics).length > 0 ? { phonetics } : {}) },
      en: { lemma: entry.enLemma },
    },
    examples: entry.examples.map(ex => ({ translations: { es: ex.es, en: ex.en } })),
    hints:    entry.hints,
  };

  if (mode === 'full') {
    out.srs = {
      recognitionStrength: entry.recognitionStrength,
      recallStrength:      entry.recallStrength,
      spellingStrength:    entry.spellingStrength,
      listeningStrength:   entry.listeningStrength,
      easeFactor:          entry.easeFactor,
      interval:            entry.interval,
      repetitions:         entry.repetitions,
      nextReviewAt:        entry.nextReviewAt,
      state:               entry.state,
      priority:            entry.priority,
    };
  }

  return out;
}
