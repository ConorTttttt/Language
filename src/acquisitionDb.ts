import * as SQLite from 'expo-sqlite';
import type { ComponentType, ConstructionType, LifecycleState, TaskType } from './acquisitionConstants';
import { FSRS_DEFAULTS } from './acquisitionConstants';

/**
 * Vocabulary Acquisition database.
 *
 * A separate `acquisition.db`, deliberately not shared with `vocab.db`. The two never
 * join and never reference each other's tables, so nothing in this module can affect the
 * original SM-2 vocabulary system. Tables are prefixed `acq_` so their origin stays
 * obvious even if the files are ever merged.
 */

let _db: SQLite.SQLiteDatabase | null = null;

export function getAcqDb(): SQLite.SQLiteDatabase {
  if (!_db) {
    _db = SQLite.openDatabaseSync('acquisition.db');
    initAcqSchema(_db);
  }
  return _db;
}

export function resetAcqDb() {
  _db = null;
}

function initAcqSchema(db: SQLite.SQLiteDatabase) {
  db.execSync(`
    CREATE TABLE IF NOT EXISTS acq_constructions (
      id                      TEXT PRIMARY KEY,
      construction_type       TEXT NOT NULL,
      surface_form            TEXT NOT NULL,
      lemma                   TEXT,
      part_of_speech          TEXT,
      gender                  TEXT,
      concreteness            REAL NOT NULL,
      concreteness_source     TEXT NOT NULL,
      frequency_rank          INTEGER NOT NULL,
      discourse_marker_priority INTEGER DEFAULT 0,
      translation_primary     TEXT,
      translation_alternatives TEXT DEFAULT '[]',
      translation_usage_note  TEXT,
      audio_tts_text          TEXT NOT NULL,
      audio_locale            TEXT DEFAULT 'es-ES',
      audio_tts_rate          REAL DEFAULT 0.9,
      audio_phonological_note TEXT,
      audio_listening_first   INTEGER DEFAULT 0,
      image_file              TEXT,
      image_alt_text          TEXT,
      image_search_query      TEXT,
      cognate_english_form    TEXT,
      cognate_type            TEXT,
      cognate_spelling_rule   TEXT,
      false_friend_warning    TEXT,
      cognate_scheduling_rule TEXT,
      trap_type               TEXT,
      trap_l1_interference    TEXT,
      trap_full_construction  TEXT,
      trap_contrastive_pair   TEXT,
      chunk_is_formulaic      INTEGER,
      morphological_forms     TEXT DEFAULT '{}',
      collocations            TEXT DEFAULT '[]',
      retrieval_types         TEXT DEFAULT '[]',
      unlock_overrides        TEXT DEFAULT '{}',
      raw_json                TEXT NOT NULL,
      created_at              TEXT DEFAULT (datetime('now')),
      updated_at              TEXT DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS acq_memory_components (
      id                  INTEGER PRIMARY KEY AUTOINCREMENT,
      construction_id     TEXT NOT NULL,
      component_type      TEXT NOT NULL,
      difficulty          REAL NOT NULL,
      stability           REAL NOT NULL,
      retrievability      REAL NOT NULL,
      lifecycle_state     TEXT NOT NULL DEFAULT 'locked',
      last_reviewed_at    TEXT,
      next_review_at      TEXT,
      dormant_review_dates TEXT DEFAULT '[]',
      total_reviews       INTEGER DEFAULT 0,
      correct_responses   INTEGER DEFAULT 0,
      average_response_ms REAL DEFAULT 0,
      created_at          TEXT DEFAULT (datetime('now')),
      UNIQUE(construction_id, component_type),
      FOREIGN KEY (construction_id) REFERENCES acq_constructions(id)
    );

    CREATE TABLE IF NOT EXISTS acq_chunk_components (
      chunk_id        TEXT NOT NULL,
      component_id    TEXT NOT NULL,
      position        INTEGER NOT NULL,
      resolved        INTEGER DEFAULT 0,
      PRIMARY KEY (chunk_id, component_id),
      FOREIGN KEY (chunk_id) REFERENCES acq_constructions(id)
    );

    CREATE TABLE IF NOT EXISTS acq_examples (
      id                TEXT PRIMARY KEY,
      construction_id   TEXT NOT NULL,
      spanish           TEXT NOT NULL,
      english           TEXT NOT NULL,
      cefr              TEXT NOT NULL,
      target_highlight  TEXT,
      position          INTEGER DEFAULT 0,
      FOREIGN KEY (construction_id) REFERENCES acq_constructions(id)
    );

    CREATE TABLE IF NOT EXISTS acq_session_log (
      id                INTEGER PRIMARY KEY AUTOINCREMENT,
      session_id        TEXT,
      construction_id   TEXT NOT NULL,
      component_type    TEXT NOT NULL,
      task_type         TEXT NOT NULL,
      response          TEXT,
      correct           INTEGER NOT NULL,
      response_ms       INTEGER NOT NULL,
      orthographic_error_rate REAL,
      phonological_error_rate REAL,
      created_at        TEXT DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS acq_settings (
      key   TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_acq_components_due
      ON acq_memory_components (lifecycle_state, next_review_at);
    CREATE INDEX IF NOT EXISTS idx_acq_log_created
      ON acq_session_log (created_at DESC);
  `);

  /**
   * Columns added after first release.
   *
   * `CREATE TABLE IF NOT EXISTS` leaves an existing table untouched, so a database
   * created before a column existed needs an explicit ALTER. These must run *before* any
   * index or query that references the new column — putting the index in the block
   * above would abort that whole statement batch on an older database, which would in
   * turn prevent this migration from ever running.
   */
  for (const alter of [
    'ALTER TABLE acq_session_log ADD COLUMN session_id TEXT',
  ]) {
    try { db.execSync(alter); } catch { /* column already present */ }
  }

  // Indexes over migrated columns, once those columns are guaranteed to exist.
  db.execSync(`
    CREATE INDEX IF NOT EXISTS idx_acq_log_session ON acq_session_log (session_id);
  `);
}

// ─── Settings ─────────────────────────────────────────────────────────────────

/**
 * Module-local preferences.
 *
 * Kept in `acquisition.db` rather than the app's existing settings so this module stays
 * self-contained — nothing here touches `vocab.db` or the original settings screen.
 */
export type AcqSettingKey =
  | 'skip_speech_tasks'
  /** Listening mode's playback speed and script visibility. Preferences of the learner
   *  rather than of any one dialogue, so they are stored once and reused everywhere. */
  | 'listening_rate'
  | 'listening_script_mode'
  /** JSON: which device voice the learner picked for each dialogue's characters. */
  | 'listening_voices';

export function getSetting(key: AcqSettingKey): string | null {
  const r = getAcqDb().getFirstSync('SELECT value FROM acq_settings WHERE key = ?', [key]) as
    { value: string } | null;
  return r?.value ?? null;
}

export function setSetting(key: AcqSettingKey, value: string): void {
  getAcqDb().runSync(
    'INSERT OR REPLACE INTO acq_settings (key, value) VALUES (?,?)', [key, value],
  );
}

export function getBoolSetting(key: AcqSettingKey, fallback = false): boolean {
  const raw = getSetting(key);
  return raw == null ? fallback : raw === '1';
}

export function setBoolSetting(key: AcqSettingKey, value: boolean): void {
  setSetting(key, value ? '1' : '0');
}

// ─── Row types ────────────────────────────────────────────────────────────────

export interface AcqExample {
  id: string;
  constructionId: string;
  spanish: string;
  english: string;
  cefr: string;
  targetHighlight: string | null;
  position: number;
}

export interface AcqCollocation {
  spanish: string;
  english: string;
  priority?: number;
}

export interface AcqConstruction {
  id: string;
  constructionType: ConstructionType;
  surfaceForm: string;
  lemma: string | null;
  partOfSpeech: string | null;
  gender: string | null;
  concreteness: number;
  concretenessSource: string;
  frequencyRank: number;
  discourseMarkerPriority: boolean;

  translationPrimary: string | null;
  translationAlternatives: string[];
  translationUsageNote: string | null;

  audioTtsText: string;
  audioLocale: string;
  audioTtsRate: number;
  audioPhonologicalNote: string | null;
  audioListeningFirst: boolean;

  imageFile: string | null;
  imageAltText: string | null;

  cognateEnglishForm: string | null;
  cognateType: string | null;
  cognateSpellingRule: string | null;
  falseFriendWarning: string | null;
  cognateSchedulingRule: string | null;

  trapType: string | null;
  trapL1Interference: string | null;
  trapFullConstruction: string | null;
  trapContrastivePair: string | null;

  chunkIsFormulaic: boolean | null;
  morphologicalForms: Record<string, unknown>;
  collocations: AcqCollocation[];
  retrievalTypes: TaskType[];
  unlockOverrides: Partial<Record<string, number>>;
}

export interface AcqComponent {
  id: number;
  constructionId: string;
  componentType: ComponentType;
  difficulty: number;
  stability: number;
  retrievability: number;
  lifecycleState: LifecycleState;
  lastReviewedAt: string | null;
  nextReviewAt: string | null;
  dormantReviewDates: string[];
  totalReviews: number;
  correctResponses: number;
  averageResponseMs: number;
  createdAt: string | null;
}

// ─── Mapping ──────────────────────────────────────────────────────────────────

type Row = Record<string, unknown>;

const parseJson = <T,>(raw: unknown, fallback: T): T => {
  if (typeof raw !== 'string' || raw.length === 0) return fallback;
  try { return JSON.parse(raw) as T; } catch { return fallback; }
};

function mapConstruction(r: Row): AcqConstruction {
  return {
    id:                 String(r.id),
    constructionType:   String(r.construction_type) as ConstructionType,
    surfaceForm:        String(r.surface_form),
    lemma:              (r.lemma as string) ?? null,
    partOfSpeech:       (r.part_of_speech as string) ?? null,
    gender:             (r.gender as string) ?? null,
    concreteness:       Number(r.concreteness ?? 0),
    concretenessSource: String(r.concreteness_source ?? ''),
    frequencyRank:      Number(r.frequency_rank ?? 0),
    discourseMarkerPriority: Number(r.discourse_marker_priority ?? 0) !== 0,

    translationPrimary:      (r.translation_primary as string) ?? null,
    translationAlternatives: parseJson<string[]>(r.translation_alternatives, []),
    translationUsageNote:    (r.translation_usage_note as string) ?? null,

    audioTtsText:          String(r.audio_tts_text ?? ''),
    audioLocale:           String(r.audio_locale ?? 'es-ES'),
    audioTtsRate:          Number(r.audio_tts_rate ?? 0.9),
    audioPhonologicalNote: (r.audio_phonological_note as string) ?? null,
    audioListeningFirst:   Number(r.audio_listening_first ?? 0) !== 0,

    imageFile:    (r.image_file as string) ?? null,
    imageAltText: (r.image_alt_text as string) ?? null,

    cognateEnglishForm:    (r.cognate_english_form as string) ?? null,
    cognateType:           (r.cognate_type as string) ?? null,
    cognateSpellingRule:   (r.cognate_spelling_rule as string) ?? null,
    falseFriendWarning:    (r.false_friend_warning as string) ?? null,
    cognateSchedulingRule: (r.cognate_scheduling_rule as string) ?? null,

    trapType:             (r.trap_type as string) ?? null,
    trapL1Interference:   (r.trap_l1_interference as string) ?? null,
    trapFullConstruction: (r.trap_full_construction as string) ?? null,
    trapContrastivePair:  (r.trap_contrastive_pair as string) ?? null,

    chunkIsFormulaic:   r.chunk_is_formulaic == null ? null : Number(r.chunk_is_formulaic) !== 0,
    morphologicalForms: parseJson<Record<string, unknown>>(r.morphological_forms, {}),
    collocations:       parseJson<AcqCollocation[]>(r.collocations, []),
    retrievalTypes:     parseJson<TaskType[]>(r.retrieval_types, []),
    unlockOverrides:    parseJson<Partial<Record<string, number>>>(r.unlock_overrides, {}),
  };
}

function mapComponent(r: Row): AcqComponent {
  return {
    id:                 Number(r.id),
    constructionId:     String(r.construction_id),
    componentType:      String(r.component_type) as ComponentType,
    difficulty:         Number(r.difficulty ?? 0),
    stability:          Number(r.stability ?? 0),
    retrievability:     Number(r.retrievability ?? 0),
    lifecycleState:     String(r.lifecycle_state ?? 'locked') as LifecycleState,
    lastReviewedAt:     (r.last_reviewed_at as string) ?? null,
    nextReviewAt:       (r.next_review_at as string) ?? null,
    dormantReviewDates: parseJson<string[]>(r.dormant_review_dates, []),
    totalReviews:       Number(r.total_reviews ?? 0),
    correctResponses:   Number(r.correct_responses ?? 0),
    averageResponseMs:  Number(r.average_response_ms ?? 0),
    createdAt:          (r.created_at as string) ?? null,
  };
}

// ─── Construction queries ─────────────────────────────────────────────────────

export function getConstruction(id: string): AcqConstruction | null {
  const r = getAcqDb().getFirstSync('SELECT * FROM acq_constructions WHERE id = ?', [id]) as Row | null;
  return r ? mapConstruction(r) : null;
}

export function getAllConstructions(): AcqConstruction[] {
  const rows = getAcqDb().getAllSync(
    'SELECT * FROM acq_constructions ORDER BY discourse_marker_priority DESC, frequency_rank ASC',
  ) as Row[];
  return rows.map(mapConstruction);
}

export function countConstructions(): number {
  const r = getAcqDb().getFirstSync('SELECT COUNT(*) AS n FROM acq_constructions') as { n: number } | null;
  return Number(r?.n ?? 0);
}

export function getExamples(constructionId: string): AcqExample[] {
  const rows = getAcqDb().getAllSync(
    'SELECT * FROM acq_examples WHERE construction_id = ? ORDER BY position ASC', [constructionId],
  ) as Row[];
  return rows.map(r => ({
    id:              String(r.id),
    constructionId:  String(r.construction_id),
    spanish:         String(r.spanish),
    english:         String(r.english),
    cefr:            String(r.cefr),
    targetHighlight: (r.target_highlight as string) ?? null,
    position:        Number(r.position ?? 0),
  }));
}

// ─── Memory component queries ─────────────────────────────────────────────────

/** All existing components for a construction, keyed by type. Absent types are missing. */
export function getComponentStates(constructionId: string): Partial<Record<ComponentType, AcqComponent>> {
  const rows = getAcqDb().getAllSync(
    'SELECT * FROM acq_memory_components WHERE construction_id = ?', [constructionId],
  ) as Row[];
  const out: Partial<Record<ComponentType, AcqComponent>> = {};
  for (const r of rows) {
    const c = mapComponent(r);
    out[c.componentType] = c;
  }
  return out;
}

export function getComponent(constructionId: string, componentType: ComponentType): AcqComponent | null {
  const r = getAcqDb().getFirstSync(
    'SELECT * FROM acq_memory_components WHERE construction_id = ? AND component_type = ?',
    [constructionId, componentType],
  ) as Row | null;
  return r ? mapComponent(r) : null;
}

export function getAllComponents(): AcqComponent[] {
  return (getAcqDb().getAllSync('SELECT * FROM acq_memory_components') as Row[]).map(mapComponent);
}

/**
 * Creates a component seeded from FSRS_DEFAULTS.
 *
 * `INSERT OR IGNORE` on the (construction, type) unique key: unlock checks run after
 * every review, and a component must never be re-seeded once it has real state.
 */
export function createComponent(
  constructionId: string,
  componentType: ComponentType,
  lifecycleState: LifecycleState = 'learning',
): void {
  const d = FSRS_DEFAULTS[componentType];
  getAcqDb().runSync(
    `INSERT OR IGNORE INTO acq_memory_components
       (construction_id, component_type, difficulty, stability, retrievability,
        lifecycle_state, next_review_at, total_reviews, correct_responses, average_response_ms)
     VALUES (?,?,?,?,?,?,datetime('now'),0,0,0)`,
    [constructionId, componentType, d.difficulty, d.stability, d.retrievability, lifecycleState],
  );
}

export function updateComponentState(
  constructionId: string,
  componentType: ComponentType,
  patch: Partial<Pick<AcqComponent,
    'difficulty' | 'stability' | 'retrievability' | 'lifecycleState' |
    'lastReviewedAt' | 'nextReviewAt' | 'dormantReviewDates' |
    'totalReviews' | 'correctResponses' | 'averageResponseMs'>>,
): void {
  const columns: Record<string, string> = {
    difficulty: 'difficulty', stability: 'stability', retrievability: 'retrievability',
    lifecycleState: 'lifecycle_state', lastReviewedAt: 'last_reviewed_at',
    nextReviewAt: 'next_review_at', dormantReviewDates: 'dormant_review_dates',
    totalReviews: 'total_reviews', correctResponses: 'correct_responses',
    averageResponseMs: 'average_response_ms',
  };

  const sets: string[] = [];
  const args: unknown[] = [];
  for (const [key, value] of Object.entries(patch)) {
    const col = columns[key];
    if (!col) continue;
    sets.push(`${col} = ?`);
    args.push(key === 'dormantReviewDates' ? JSON.stringify(value) : value as never);
  }
  if (sets.length === 0) return;

  args.push(constructionId, componentType);
  getAcqDb().runSync(
    `UPDATE acq_memory_components SET ${sets.join(', ')} WHERE construction_id = ? AND component_type = ?`,
    args as never[],
  );
}

// ─── Chunk components ─────────────────────────────────────────────────────────

export interface AcqChunkComponent {
  chunkId: string;
  componentId: string;
  position: number;
  resolved: boolean;
}

export function getChunkComponents(chunkId: string): AcqChunkComponent[] {
  const rows = getAcqDb().getAllSync(
    'SELECT * FROM acq_chunk_components WHERE chunk_id = ? ORDER BY position ASC', [chunkId],
  ) as Row[];
  return rows.map(r => ({
    chunkId:     String(r.chunk_id),
    componentId: String(r.component_id),
    position:    Number(r.position ?? 0),
    resolved:    Number(r.resolved ?? 0) !== 0,
  }));
}

export function countUnresolvedChunkRefs(): number {
  const r = getAcqDb().getFirstSync(
    'SELECT COUNT(*) AS n FROM acq_chunk_components WHERE resolved = 0',
  ) as { n: number } | null;
  return Number(r?.n ?? 0);
}

// ─── Session log ──────────────────────────────────────────────────────────────

export interface LogEntry {
  /** Groups responses into one sitting, so trends can be reported per session. */
  sessionId?: string | null;
  constructionId: string;
  componentType: string;
  taskType: string;
  response: string | null;
  correct: boolean;
  responseMs: number;
  orthographicErrorRate?: number;
  phonologicalErrorRate?: number;
}

export function logResponse(e: LogEntry): void {
  getAcqDb().runSync(
    `INSERT INTO acq_session_log
       (session_id, construction_id, component_type, task_type, response, correct, response_ms,
        orthographic_error_rate, phonological_error_rate)
     VALUES (?,?,?,?,?,?,?,?,?)`,
    [
      e.sessionId ?? null,
      e.constructionId, e.componentType, e.taskType, e.response,
      e.correct ? 1 : 0, Math.round(e.responseMs),
      e.orthographicErrorRate ?? null, e.phonologicalErrorRate ?? null,
    ],
  );
}
