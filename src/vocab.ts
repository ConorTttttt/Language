import { getDb } from './db';
import type { VocabEntry, SrsUpdate } from './engine';

// ─── Row → VocabEntry ─────────────────────────────────────────────────────────

function rowToEntry(row: Record<string, unknown>): VocabEntry {
  return {
    id:                   row.id as string,
    enLemma:              row.en_lemma as string,
    esLemma:              row.es_lemma as string,
    ipa:                  row.ipa as string | undefined,
    interferenceWarning:  row.interference_warning as string | undefined,
    partOfSpeech:         (row.part_of_speech as string) ?? 'noun',
    cefr:                 (row.cefr as string) ?? 'A1',
    tags:                 JSON.parse((row.tags as string) ?? '[]'),
    categories:           JSON.parse((row.categories as string) ?? '[]'),
    examples:             JSON.parse((row.examples as string) ?? '[]'),
    hints:                JSON.parse((row.hints as string) ?? '[]'),
    priority:             (row.priority as number) ?? 3,
    recognitionStrength:  (row.recognition_strength as number) ?? 0,
    recallStrength:       (row.recall_strength as number) ?? 0,
    spellingStrength:     (row.spelling_strength as number) ?? 0,
    listeningStrength:    (row.listening_strength as number) ?? 0,
    easeFactor:           (row.ease_factor as number) ?? 2.5,
    interval:             (row.interval as number) ?? 0,
    repetitions:          (row.repetitions as number) ?? 0,
    nextReviewAt:         row.next_review_at as string | null,
    state:                (row.state as VocabEntry['state']) ?? 'new',
  };
}

// ─── Queries ──────────────────────────────────────────────────────────────────

export function getAllEntries(): VocabEntry[] {
  const db   = getDb();
  const rows = db.getAllSync('SELECT * FROM vocab_entries ORDER BY created_at ASC') as Record<string, unknown>[];
  return rows.map(rowToEntry);
}

export function getEntry(id: string): VocabEntry | null {
  const db  = getDb();
  const row = db.getFirstSync('SELECT * FROM vocab_entries WHERE id = ?', [id]) as Record<string, unknown> | null;
  return row ? rowToEntry(row) : null;
}

export function updateSrs(entryId: string, update: SrsUpdate): void {
  const db = getDb();
  db.runSync(
    `UPDATE vocab_entries SET
      recognition_strength = ?, recall_strength = ?, spelling_strength = ?,
      listening_strength = ?, ease_factor = ?, interval = ?, repetitions = ?,
      next_review_at = ?, state = ?, updated_at = datetime('now')
     WHERE id = ?`,
    [
      update.recognitionStrength, update.recallStrength, update.spellingStrength,
      update.listeningStrength, update.easeFactor, update.interval, update.repetitions,
      update.nextReviewAt, update.state, entryId,
    ]
  );
}

export function setPriority(entryId: string, priority: number): void {
  const db = getDb();
  db.runSync('UPDATE vocab_entries SET priority = ? WHERE id = ?', [priority, entryId]);
}

export function getProfile() {
  const db  = getDb();
  return db.getFirstSync('SELECT * FROM profile WHERE id = 1') as Record<string, unknown>;
}

export function addXp(amount: number): void {
  const db  = getDb();
  db.runSync('UPDATE profile SET current_xp = current_xp + ? WHERE id = 1', [amount]);
}

export function logAnswer(entryId: string, verdict: string, layout: string, xp: number): void {
  const db = getDb();
  db.runSync(
    'INSERT INTO session_log (entry_id, verdict, layout, xp_awarded) VALUES (?, ?, ?, ?)',
    [entryId, verdict, layout, xp]
  );
}

// ─── Import ───────────────────────────────────────────────────────────────────

export interface ImportEntry {
  id: string;
  part_of_speech?: string;
  classification?: { cefr?: string; tags?: string[]; categories?: string[] };
  languages: {
    es?: { lemma: string; phonetics?: { ipa?: string; l1_interference_warning?: string }; };
    en?: { lemma: string };
  };
  examples?: { translations?: { es?: string; en?: string } }[];
  hints?: { type: string; text: string }[];
}

export interface ImportStats {
  /** Entries that did not exist and were inserted. */
  imported:  number;
  /** Existing entries whose vocabulary content changed and was refreshed. */
  updated:   number;
  /** Existing entries whose content was byte-for-byte identical — no write performed. */
  unchanged: number;
  /** Rows rejected for missing a Spanish or English lemma. */
  skipped:   number;
}

/**
 * The vocabulary columns an import owns. Everything else on the row — the four
 * strengths, ease factor, interval, repetitions, next review, state, priority and
 * created_at — belongs to the learner's progress and is never written here, so
 * re-importing an edited file enriches content without resetting any of it.
 */
const IMPORT_COLUMNS = [
  'en_lemma', 'es_lemma', 'ipa', 'interference_warning', 'part_of_speech',
  'cefr', 'tags', 'categories', 'examples', 'hints',
] as const;

/**
 * Imports a batch, merging into existing entries rather than skipping them. This is
 * what makes "export the JSON, add examples, import it back" work — the previous
 * insert-only behaviour silently discarded every edit to a word already in the database.
 */
export function importVocabBatch(entries: ImportEntry[]): ImportStats {
  const db      = getDb();
  let imported  = 0;
  let updated   = 0;
  let unchanged = 0;
  let skipped   = 0;

  for (const entry of entries) {
    const esLang = entry.languages?.es;
    const enLang = entry.languages?.en;
    if (!esLang?.lemma || !enLang?.lemma) { skipped++; continue; }

    const examples = (entry.examples ?? [])
      .map(ex => ({ es: ex.translations?.es ?? '', en: ex.translations?.en ?? '' }))
      .filter(ex => ex.es && ex.en);

    const values: (string | null)[] = [
      enLang.lemma,
      esLang.lemma,
      esLang.phonetics?.ipa ?? null,
      esLang.phonetics?.l1_interference_warning ?? null,
      entry.part_of_speech ?? 'noun',
      entry.classification?.cefr ?? 'A1',
      JSON.stringify(entry.classification?.tags ?? []),
      JSON.stringify(entry.classification?.categories ?? []),
      JSON.stringify(examples),
      JSON.stringify(entry.hints ?? []),
    ];

    const existing = db.getFirstSync(
      `SELECT ${IMPORT_COLUMNS.join(', ')} FROM vocab_entries WHERE id = ?`,
      [entry.id]
    ) as Record<string, unknown> | null;

    if (!existing) {
      db.runSync(
        `INSERT INTO vocab_entries (id, ${IMPORT_COLUMNS.join(', ')})
         VALUES (?, ${IMPORT_COLUMNS.map(() => '?').join(', ')})`,
        [entry.id, ...values]
      );
      imported++;
      continue;
    }

    // Avoid a pointless write — and report an honest count — when nothing differs.
    const identical = IMPORT_COLUMNS.every((col, i) => (existing[col] ?? null) === values[i]);
    if (identical) { unchanged++; continue; }

    db.runSync(
      `UPDATE vocab_entries
          SET ${IMPORT_COLUMNS.map(c => `${c} = ?`).join(', ')}, updated_at = datetime('now')
        WHERE id = ?`,
      [...values, entry.id]
    );
    updated++;
  }

  return { imported, updated, unchanged, skipped };
}
