import { getAcqDb, createComponent, getComponent } from './acquisitionDb';
import { applyBayesianTransfer, checkUnlocks } from './acquisitionEngine';
import { BAYESIAN_TRANSFER, type ConstructionType, type TaskType } from './acquisitionConstants';

/**
 * Vocabulary Acquisition importer.
 *
 * Consumes a batch file conforming to `docs/vocab-acquisition-schema.json` — a flat JSON
 * array of lexical_construction objects. Chunks reference their component words by entry
 * ID, and a batch may list them in any order, so resolution is deferred to a second pass
 * once every entry is in the database.
 *
 * FSRS state is never read from JSON. Authored files are content only; scheduling state
 * is owned entirely by the engine.
 */

// ─── Authored shape ───────────────────────────────────────────────────────────

export interface ImportExample {
  id: string;
  spanish: string;
  english: string;
  cefr: string;
  target_highlight?: string;
}

export interface ImportEntry {
  id: string;
  construction_type: ConstructionType;
  surface_form: string;
  lemma?: string;
  language: string;
  part_of_speech?: string;
  gender?: string;
  morphological_family?: Record<string, unknown>;
  translation?: { primary: string; alternatives?: string[]; usage_note?: string };
  concreteness: number;
  concreteness_source: string;
  frequency_rank: number;
  discourse_marker_priority?: boolean;
  cognate?: {
    english_form?: string;
    cognate_type?: string;
    spelling_rule?: string;
    false_friend_warning?: string;
    scheduling_rule?: string;
  };
  transfer_trap?: {
    trap_type?: string;
    l1_interference?: string;
    full_construction?: string;
    contrastive_pair?: string;
  };
  chunk?: { components: string[]; is_formulaic?: boolean };
  acquisition: {
    audio: {
      tts_text: string;
      locale?: string;
      tts_rate?: number;
      phonological_note?: string;
      listening_first?: boolean;
    };
    image?: { file?: string | null; alt_text?: string; search_query?: string };
    examples: ImportExample[];
    morphological_forms?: Record<string, unknown>;
    collocations?: { spanish: string; english: string; priority?: number }[];
    retrieval_types?: TaskType[];
  };
  unlock_overrides?: Record<string, number>;
  metadata?: Record<string, unknown>;
}

export interface ImportStats {
  inserted: number;
  updated: number;
  skipped: number;
  warnings: string[];
}

// ─── Validation ───────────────────────────────────────────────────────────────

/**
 * Checks the fields the database and scheduler cannot function without.
 *
 * Returns a reason string when the entry must be skipped, or null when it is usable.
 * Anything recoverable is a warning instead — a batch of 500 words should not be lost to
 * one malformed record.
 */
function validationError(entry: ImportEntry, warnings: string[]): string | null {
  const id = entry?.id ?? '(no id)';

  if (!entry || typeof entry !== 'object') return 'entry is not an object';
  if (!entry.id) return 'missing id';
  if (!entry.construction_type) return `${id}: missing construction_type`;
  if (!entry.surface_form) return `${id}: missing surface_form`;
  if (!entry.language) return `${id}: missing language`;
  if (typeof entry.concreteness !== 'number') return `${id}: missing or non-numeric concreteness`;
  if (!entry.concreteness_source) return `${id}: missing concreteness_source`;
  if (typeof entry.frequency_rank !== 'number') return `${id}: missing or non-numeric frequency_rank`;
  if (!entry.acquisition) return `${id}: missing acquisition block`;
  if (!entry.acquisition.audio?.tts_text) return `${id}: missing acquisition.audio.tts_text`;
  if (!Array.isArray(entry.acquisition.examples) || entry.acquisition.examples.length === 0) {
    return `${id}: acquisition.examples must contain at least one example`;
  }

  // Recoverable — imported, but worth surfacing.
  if (entry.concreteness < 1 || entry.concreteness > 5) {
    warnings.push(`${id}: concreteness ${entry.concreteness} is outside the 1.0–5.0 scale`);
  }
  if (entry.construction_type === 'chunk' && !entry.chunk?.components?.length) {
    warnings.push(`${id}: chunk has no components — Bayesian transfer will never fire`);
  }
  if (entry.discourse_marker_priority && entry.construction_type !== 'discourse_marker') {
    warnings.push(`${id}: discourse_marker_priority is only valid on discourse_marker entries`);
  }
  if (!entry.translation?.primary) {
    warnings.push(`${id}: no translation.primary — meaning tasks will have no answer key`);
  }
  if (entry.concreteness >= 2.0 && !entry.acquisition.image) {
    warnings.push(`${id}: concreteness ${entry.concreteness} expects an image block`);
  }

  return null;
}

// ─── Import ───────────────────────────────────────────────────────────────────

/**
 * Imports a batch in eight phases.
 *
 * Idempotent: every write is keyed on the object's own id, so re-running the same file
 * leaves the database in the same state. Examples and chunk links are replaced wholesale
 * per construction rather than merged, so removing one from the source file actually
 * removes it — a merge-only import would accumulate content that no longer exists
 * anywhere in the authored batch.
 */
export function importVocabBatch(entries: ImportEntry[]): ImportStats {
  const db = getAcqDb();
  const stats: ImportStats = { inserted: 0, updated: 0, skipped: 0, warnings: [] };

  if (!Array.isArray(entries)) {
    return { ...stats, warnings: ['File must contain a JSON array of lexical constructions.'] };
  }

  // Phase 1 — load, and Phase 2 — validate.
  const valid: ImportEntry[] = [];
  for (const entry of entries) {
    const error = validationError(entry, stats.warnings);
    if (error) {
      stats.warnings.push(`Skipped — ${error}`);
      stats.skipped++;
      continue;
    }
    valid.push(entry);
  }

  const importedIds: string[] = [];

  for (const entry of valid) {
    const existing = db.getFirstSync(
      'SELECT id, created_at FROM acq_constructions WHERE id = ?', [entry.id],
    ) as { id: string; created_at: string } | null;

    // Phase 3 — constructions. created_at is carried across so a re-import does not
    // rewrite the date the entry first entered the curriculum.
    const a = entry.acquisition;
    db.runSync(
      `INSERT OR REPLACE INTO acq_constructions (
         id, construction_type, surface_form, lemma, part_of_speech, gender,
         concreteness, concreteness_source, frequency_rank, discourse_marker_priority,
         translation_primary, translation_alternatives, translation_usage_note,
         audio_tts_text, audio_locale, audio_tts_rate, audio_phonological_note, audio_listening_first,
         image_file, image_alt_text, image_search_query,
         cognate_english_form, cognate_type, cognate_spelling_rule, false_friend_warning, cognate_scheduling_rule,
         trap_type, trap_l1_interference, trap_full_construction, trap_contrastive_pair,
         chunk_is_formulaic, morphological_forms, collocations, retrieval_types, unlock_overrides,
         raw_json, created_at, updated_at
       ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,datetime('now'))`,
      [
        entry.id, entry.construction_type, entry.surface_form, entry.lemma ?? null,
        entry.part_of_speech ?? null, entry.gender ?? null,
        entry.concreteness, entry.concreteness_source, entry.frequency_rank,
        entry.discourse_marker_priority ? 1 : 0,

        entry.translation?.primary ?? null,
        JSON.stringify(entry.translation?.alternatives ?? []),
        entry.translation?.usage_note ?? null,

        a.audio.tts_text, a.audio.locale ?? 'es-ES', a.audio.tts_rate ?? 0.9,
        a.audio.phonological_note ?? null, a.audio.listening_first ? 1 : 0,

        a.image?.file ?? null, a.image?.alt_text ?? null, a.image?.search_query ?? null,

        entry.cognate?.english_form ?? null, entry.cognate?.cognate_type ?? null,
        entry.cognate?.spelling_rule ?? null, entry.cognate?.false_friend_warning ?? null,
        entry.cognate?.scheduling_rule ?? null,

        entry.transfer_trap?.trap_type ?? null, entry.transfer_trap?.l1_interference ?? null,
        entry.transfer_trap?.full_construction ?? null, entry.transfer_trap?.contrastive_pair ?? null,

        entry.chunk?.is_formulaic == null ? null : (entry.chunk.is_formulaic ? 1 : 0),
        JSON.stringify(a.morphological_forms ?? {}),
        JSON.stringify(a.collocations ?? []),
        JSON.stringify(a.retrieval_types ?? []),
        JSON.stringify(entry.unlock_overrides ?? {}),

        JSON.stringify(entry),
        existing?.created_at ?? new Date().toISOString(),
      ],
    );

    if (existing) stats.updated++; else stats.inserted++;
    importedIds.push(entry.id);

    // Phase 4 — examples, replaced wholesale for this construction.
    db.runSync('DELETE FROM acq_examples WHERE construction_id = ?', [entry.id]);
    a.examples.forEach((ex, i) => {
      if (!ex?.id || !ex.spanish || !ex.english) {
        stats.warnings.push(`${entry.id}: example ${i + 1} is missing id, spanish or english — skipped`);
        return;
      }
      db.runSync(
        `INSERT OR REPLACE INTO acq_examples
           (id, construction_id, spanish, english, cefr, target_highlight, position)
         VALUES (?,?,?,?,?,?,?)`,
        [ex.id, entry.id, ex.spanish, ex.english, ex.cefr ?? 'A1', ex.target_highlight ?? null, i],
      );
    });

    // Phase 5 — seed the semantic component only. The other five stay absent until
    // checkUnlocks creates them; absent is the locked state in this schema.
    if (!getComponent(entry.id, 'semantic')) {
      createComponent(entry.id, 'semantic', 'learning');
    }
  }

  // Phase 6 — chunk component links, resolved against the full database so a chunk can
  // reference a word that appears later in the same batch, or in an earlier import.
  for (const entry of valid) {
    if (entry.construction_type !== 'chunk' || !entry.chunk?.components?.length) continue;

    db.runSync('DELETE FROM acq_chunk_components WHERE chunk_id = ?', [entry.id]);
    entry.chunk.components.forEach((componentId, position) => {
      const found = db.getFirstSync(
        'SELECT id FROM acq_constructions WHERE id = ?', [componentId],
      ) as { id: string } | null;

      if (!found) {
        stats.warnings.push(
          `${entry.id}: component "${componentId}" not found — link kept unresolved, import continued`,
        );
      }
      db.runSync(
        `INSERT OR REPLACE INTO acq_chunk_components (chunk_id, component_id, position, resolved)
         VALUES (?,?,?,?)`,
        [entry.id, componentId, position, found ? 1 : 0],
      );
    });
  }

  // Phase 7 — unlocks, in case an entry's prerequisites were already satisfied.
  for (const id of importedIds) {
    try { checkUnlocks(id); } catch { /* one bad entry must not abort the batch */ }
  }

  // Phase 8 — Bayesian transfer for chunks already durable enough to credit their parts,
  // which happens when a file is re-imported after time has passed.
  for (const entry of valid) {
    if (entry.construction_type !== 'chunk') continue;
    const semantic = getComponent(entry.id, 'semantic');
    if (semantic && semantic.stability >= BAYESIAN_TRANSFER.chunk_stability_days_trigger) {
      try { applyBayesianTransfer(entry.id); } catch { /* non-fatal */ }
    }
  }

  return stats;
}

/**
 * Re-resolves every unresolved chunk link.
 *
 * Useful after importing a batch of component words that a previously imported chunk was
 * waiting on, without needing to re-import the chunk file itself.
 */
export function resolveOutstandingChunkRefs(): number {
  const db = getAcqDb();
  const rows = db.getAllSync(
    'SELECT chunk_id, component_id FROM acq_chunk_components WHERE resolved = 0',
  ) as { chunk_id: string; component_id: string }[];

  let resolved = 0;
  for (const row of rows) {
    const found = db.getFirstSync(
      'SELECT id FROM acq_constructions WHERE id = ?', [row.component_id],
    ) as { id: string } | null;
    if (!found) continue;

    db.runSync(
      'UPDATE acq_chunk_components SET resolved = 1 WHERE chunk_id = ? AND component_id = ?',
      [row.chunk_id, row.component_id],
    );
    resolved++;
  }
  return resolved;
}
