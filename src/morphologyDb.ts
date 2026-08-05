import * as SQLite from 'expo-sqlite';
import type {
  MorphologyFeature, MorphologyExemplar, MorphologyDiscourse, MorphologyTaskTemplate,
  LessonArchitecture, MorphologyError, SessionTemplate,
} from './morphologyTypes';
import { DEFAULT_SESSION_TEMPLATE } from './morphologyTypes';

/**
 * Verb Morphology database — a separate `morphology.db`, deliberately not shared with
 * `vocab.db`, so nothing in this module can affect vocabulary data.
 */

let _db: SQLite.SQLiteDatabase | null = null;
let _imported = false;
let _sessionTemplate: SessionTemplate = DEFAULT_SESSION_TEMPLATE;

export function getMorphDb(): SQLite.SQLiteDatabase {
  if (!_db) {
    _db = SQLite.openDatabaseSync('morphology.db');
    initMorphSchema(_db);
    importBundledJson(_db);
  }
  return _db;
}

function initMorphSchema(db: SQLite.SQLiteDatabase) {
  db.execSync(`
    CREATE TABLE IF NOT EXISTS morphology_features (
      feature_id        TEXT PRIMARY KEY,
      display_name      TEXT NOT NULL,
      acquisition_goal  TEXT NOT NULL,
      developmental_stage INTEGER NOT NULL,
      prerequisites     TEXT DEFAULT '[]',
      unlocks           TEXT DEFAULT '[]',
      target_forms      TEXT DEFAULT '[]',
      meaning_features  TEXT DEFAULT '{}',
      contrast_network  TEXT DEFAULT '[]',
      error_references  TEXT DEFAULT '[]',
      raw_json          TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS morphology_exemplars (
      exemplar_id       TEXT PRIMARY KEY,
      feature_id        TEXT NOT NULL,
      lemma             TEXT NOT NULL,
      surface_form      TEXT NOT NULL,
      frequency_rank    INTEGER,
      audio_file        TEXT,
      audio_stress      TEXT,
      morphology        TEXT DEFAULT '{}',
      contrasts         TEXT DEFAULT '[]',
      subject_task_eligible INTEGER DEFAULT 1,
      raw_json          TEXT NOT NULL,
      FOREIGN KEY (feature_id) REFERENCES morphology_features(feature_id)
    );

    CREATE TABLE IF NOT EXISTS morphology_discourse (
      discourse_id      TEXT PRIMARY KEY,
      feature_id        TEXT NOT NULL,
      level             TEXT DEFAULT 'beginner',
      sentences         TEXT NOT NULL,
      questions         TEXT NOT NULL,
      raw_json          TEXT NOT NULL,
      FOREIGN KEY (feature_id) REFERENCES morphology_features(feature_id)
    );

    CREATE TABLE IF NOT EXISTS morphology_task_templates (
      task_id           TEXT PRIMARY KEY,
      task_type         TEXT NOT NULL,
      purpose           TEXT NOT NULL,
      input_mode        TEXT DEFAULT 'text',
      response_type     TEXT NOT NULL,
      raw_json          TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS morphology_lesson_architecture (
      feature_id        TEXT PRIMARY KEY,
      lesson_type       TEXT NOT NULL,
      phases            TEXT NOT NULL,
      raw_json          TEXT NOT NULL,
      FOREIGN KEY (feature_id) REFERENCES morphology_features(feature_id)
    );

    CREATE TABLE IF NOT EXISTS morphology_error_definitions (
      error_id          TEXT PRIMARY KEY,
      name              TEXT NOT NULL,
      symptom           TEXT NOT NULL,
      interventions     TEXT DEFAULT '[]',
      raw_json          TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS morphology_learner_state (
      user_id           TEXT NOT NULL DEFAULT 'default',
      feature_id        TEXT NOT NULL,
      structured_input_accuracy  REAL DEFAULT 0,
      discourse_accuracy         REAL DEFAULT 0,
      audio_accuracy             REAL DEFAULT 0,
      reconstruction_accuracy    REAL DEFAULT 0,
      average_response_ms        REAL DEFAULT 0,
      confusion_map              TEXT DEFAULT '{}',
      status                     TEXT DEFAULT 'locked',
      sessions_completed         INTEGER DEFAULT 0,
      last_session_at            TEXT,
      next_review_at             TEXT,
      PRIMARY KEY (user_id, feature_id),
      FOREIGN KEY (feature_id) REFERENCES morphology_features(feature_id)
    );

    CREATE TABLE IF NOT EXISTS morphology_session_log (
      id                INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id           TEXT NOT NULL DEFAULT 'default',
      feature_id        TEXT NOT NULL,
      task_type         TEXT NOT NULL,
      exemplar_id       TEXT,
      discourse_id      TEXT,
      response          TEXT,
      correct           INTEGER NOT NULL,
      response_ms       INTEGER NOT NULL,
      created_at        TEXT DEFAULT (datetime('now'))
    );
  `);

  // Columns added after first release. CREATE TABLE IF NOT EXISTS leaves an existing
  // table untouched, so each one needs an ALTER that tolerates already being applied.
  for (const alter of [
    'ALTER TABLE morphology_exemplars ADD COLUMN subject_task_eligible INTEGER DEFAULT 1',
  ]) {
    try { db.execSync(alter); } catch { /* column already present */ }
  }
}

// ─── JSON import ──────────────────────────────────────────────────────────────

/**
 * Loads every JSON file under /morphology.
 *
 * React Native cannot scan a directory at runtime, so this relies on Metro's
 * `require.context` — the same mechanism expo-router uses to discover routes. Files
 * are bundled at build time; adding a new JSON file requires a reload, not a rebuild.
 */
function readBundledJson(): unknown[] {
  const out: unknown[] = [];
  try {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const ctx = (require as any).context('../morphology', true, /\.json$/);
    for (const key of ctx.keys()) {
      try { out.push(ctx(key)); } catch { /* skip unreadable file */ }
    }
  } catch {
    // require.context unavailable — module simply has no content yet.
  }
  return out;
}

/**
 * Aspect labels retired in favour of the authoring enum (AUTHORING_SPEC.md §2.3).
 *
 * Normalising on import means content authored before the enum grades correctly under
 * the (tense, aspect) pair without a hand-written data migration, and re-exports carry
 * the canonical label.
 */
const ASPECT_ALIASES: Record<string, string> = {
  ongoing_or_habitual: 'habitual',
  background_state:    'background',
  ongoing_state:       'stative',
  planned_event:       'prospective',
  completed_past:      'completed',
  past_completed:      'completed',
  finished_past:       'completed',
  perfective:          'completed',
  imperfective:        'ongoing',
};

/** Rewrites an exemplar's morphology block onto the canonical aspect vocabulary. */
function normaliseMorphology(m: unknown): Record<string, unknown> {
  const o = { ...((m as Record<string, unknown>) ?? {}) };
  const aspect = o.aspect;
  if (typeof aspect === 'string' && ASPECT_ALIASES[aspect]) o.aspect = ASPECT_ALIASES[aspect];
  return o;
}

/** Normalises a feature's developmental_stage, which may be an object or a bare number. */
function readStage(raw: Record<string, unknown>): { stage: number; prerequisites: string[]; unlocks: string[] } {
  const ds = raw.developmental_stage;
  if (ds && typeof ds === 'object') {
    const o = ds as Record<string, unknown>;
    return {
      stage:         Number(o.stage ?? 1),
      prerequisites: (o.prerequisites as string[]) ?? (raw.prerequisites as string[]) ?? [],
      unlocks:       (o.unlocks as string[]) ?? (raw.unlocks as string[]) ?? [],
    };
  }
  return {
    stage:         Number(ds ?? 1),
    prerequisites: (raw.prerequisites as string[]) ?? [],
    unlocks:       (raw.unlocks as string[]) ?? [],
  };
}

/**
 * Idempotent: every write is INSERT OR REPLACE keyed on the object's own id, so
 * re-running on each launch refreshes content without duplicating rows.
 */
function importBundledJson(db: SQLite.SQLiteDatabase) {
  if (_imported) return;
  _imported = true;
  const docs = readBundledJson();
  importMorphologyDocs(docs, db);
  pruneToBundle(docs, db);
}

/**
 * Drops rows the bundle no longer contains.
 *
 * Import is INSERT OR REPLACE, so an exemplar deleted from a source JSON file would
 * otherwise survive forever in an installed database — editing the file would appear to
 * do nothing, and stale forms would keep appearing in sessions. The bundle is
 * authoritative for the features it ships.
 *
 * Only the build-time import calls this. The in-app file import stays purely additive,
 * so importing a file never deletes anything.
 */
function pruneToBundle(docs: unknown[], db: SQLite.SQLiteDatabase) {
  const prune = (docType: string, table: string, idColumn: string, keys: string[]) => {
    for (const doc of docs) {
      const o = doc as Record<string, unknown>;
      if (!o || o.object_type !== docType) continue;
      const featureId = String(o.feature_id ?? '');
      if (!featureId) continue;

      const list = keys.map(k => o[k]).find(Array.isArray) as Record<string, unknown>[] | undefined;
      const ids  = (list ?? []).map(r => String(r[idColumn])).filter(id => id !== 'undefined');

      // A bundled document that lists nothing clears the feature; that is the only way to
      // retire a feature's content, and it is what an empty array means.
      const marks = ids.map(() => '?').join(',');
      db.runSync(
        `DELETE FROM ${table} WHERE feature_id = ?${ids.length ? ` AND ${idColumn} NOT IN (${marks})` : ''}`,
        [featureId, ...ids],
      );
    }
  };

  try {
    prune('exemplar_database',  'morphology_exemplars', 'exemplar_id',  ['exemplars']);
    prune('discourse_database', 'morphology_discourse', 'discourse_id', ['items', 'discourse_items']);
  } catch {
    // Pruning is housekeeping — never let it block startup.
  }
}

export interface MorphImportCounts {
  features: number; exemplars: number; discourse: number;
  tasks: number; lessons: number; errors: number; states: number;
  skipped: number;
}

/**
 * Imports morphology documents into the database.
 *
 * Shared by the build-time bundled import and the in-app file import, so a file
 * exported from the app can be re-imported through exactly the same code path.
 * Idempotent — every write is INSERT OR REPLACE keyed on the object's own id.
 */
export function importMorphologyDocs(
  docs: unknown[],
  database?: SQLite.SQLiteDatabase,
): MorphImportCounts {
  const db = database ?? getMorphDb();
  const n: MorphImportCounts = {
    features: 0, exemplars: 0, discourse: 0, tasks: 0,
    lessons: 0, errors: 0, states: 0, skipped: 0,
  };

  // Features must land first: exemplars, discourse and lessons all carry a foreign key
  // to morphology_features, and file discovery is alphabetical — "discourse" sorts
  // before "features", so a naive single pass violates the constraint.
  const ordered = [
    ...docs.filter(d => (d as Record<string, unknown>)?.object_type === 'linguistic_feature'),
    ...docs.filter(d => (d as Record<string, unknown>)?.object_type !== 'linguistic_feature'),
  ];

  for (const doc of ordered) {
    if (!doc || typeof doc !== 'object') continue;
    const o = doc as Record<string, unknown>;
    const type = o.object_type as string | undefined;

    try {
      if (type === 'linguistic_feature') {
        const st = readStage(o);
        db.runSync(
          `INSERT OR REPLACE INTO morphology_features
             (feature_id, display_name, acquisition_goal, developmental_stage, prerequisites,
              unlocks, target_forms, meaning_features, contrast_network, error_references, raw_json)
           VALUES (?,?,?,?,?,?,?,?,?,?,?)`,
          [
            String(o.feature_id), String(o.display_name ?? o.feature_id),
            String(o.acquisition_goal ?? ''), st.stage,
            JSON.stringify(st.prerequisites), JSON.stringify(st.unlocks),
            JSON.stringify(o.target_forms ?? []), JSON.stringify(o.meaning_features ?? {}),
            JSON.stringify(o.contrast_network ?? []), JSON.stringify(o.error_references ?? []),
            JSON.stringify(o),
          ],
        );
        n.features++;
      } else if (type === 'exemplar_database') {
        const featureId = String(o.feature_id ?? '');
        for (const raw of (o.exemplars as Record<string, unknown>[]) ?? []) {
          // Normalise before storing raw_json too, so an export carries canonical labels.
          const ex: Record<string, unknown> = { ...raw, morphology: normaliseMorphology(raw.morphology) };
          db.runSync(
            `INSERT OR REPLACE INTO morphology_exemplars
               (exemplar_id, feature_id, lemma, surface_form, frequency_rank, audio_file,
                audio_stress, morphology, contrasts, subject_task_eligible, raw_json)
             VALUES (?,?,?,?,?,?,?,?,?,?,?)`,
            [
              String(ex.exemplar_id), String(ex.feature_id ?? featureId),
              String(ex.lemma ?? ''), String(ex.surface_form ?? ''),
              ex.frequency_rank == null ? null : Number(ex.frequency_rank),
              (ex.audio_file as string) ?? null, (ex.audio_stress as string) ?? null,
              JSON.stringify(ex.morphology), JSON.stringify(ex.contrasts ?? []),
              ex.subject_task_eligible === false ? 0 : 1,
              JSON.stringify(ex),
            ],
          );
          n.exemplars++;
        }
      } else if (type === 'discourse_database') {
        const featureId = String(o.feature_id ?? '');
        for (const d of (o.items as Record<string, unknown>[]) ?? (o.discourse_items as Record<string, unknown>[]) ?? []) {
          db.runSync(
            `INSERT OR REPLACE INTO morphology_discourse
               (discourse_id, feature_id, level, sentences, questions, raw_json)
             VALUES (?,?,?,?,?,?)`,
            [
              String(d.discourse_id), String(d.feature_id ?? featureId),
              String(d.level ?? 'beginner'),
              JSON.stringify(d.sentences ?? []), JSON.stringify(d.questions ?? []),
              JSON.stringify(d),
            ],
          );
          n.discourse++;
        }
      } else if (type === 'task_templates') {
        for (const tk of (o.tasks as Record<string, unknown>[]) ?? []) {
          db.runSync(
            `INSERT OR REPLACE INTO morphology_task_templates
               (task_id, task_type, purpose, input_mode, response_type, raw_json)
             VALUES (?,?,?,?,?,?)`,
            [
              String(tk.task_id), String(tk.task_type ?? tk.task_id),
              String(tk.purpose ?? ''), String(tk.input_mode ?? 'text'),
              String(tk.response_type ?? 'forced_choice'), JSON.stringify(tk),
            ],
          );
          n.tasks++;
        }
      } else if (type === 'lesson_architecture') {
        db.runSync(
          `INSERT OR REPLACE INTO morphology_lesson_architecture
             (feature_id, lesson_type, phases, raw_json) VALUES (?,?,?,?)`,
          [
            String(o.feature_id), String(o.lesson_type ?? 'standard'),
            JSON.stringify(o.phases ?? []), JSON.stringify(o),
          ],
        );
        n.lessons++;
      } else if (type === 'processing_error_database') {
        for (const err of (o.errors as Record<string, unknown>[]) ?? []) {
          db.runSync(
            `INSERT OR REPLACE INTO morphology_error_definitions
               (error_id, name, symptom, interventions, raw_json) VALUES (?,?,?,?,?)`,
            [
              String(err.error_id), String(err.name ?? err.error_id),
              String(err.symptom ?? ''), JSON.stringify(err.interventions ?? []),
              JSON.stringify(err),
            ],
          );
          n.errors++;
        }
      } else if (type === 'morphology_learner_state') {
        // Only present in a Full export — restores progress on a new device.
        for (const s of (o.states as Record<string, unknown>[]) ?? []) {
          db.runSync(
            `INSERT OR REPLACE INTO morphology_learner_state
               (user_id, feature_id, structured_input_accuracy, discourse_accuracy, audio_accuracy,
                reconstruction_accuracy, average_response_ms, confusion_map, status,
                sessions_completed, last_session_at, next_review_at)
             VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`,
            [
              String(s.user_id ?? 'default'), String(s.feature_id),
              Number(s.structured_input_accuracy ?? 0), Number(s.discourse_accuracy ?? 0),
              Number(s.audio_accuracy ?? 0), Number(s.reconstruction_accuracy ?? 0),
              Number(s.average_response_ms ?? 0),
              JSON.stringify(s.confusion_map ?? {}), String(s.status ?? 'locked'),
              Number(s.sessions_completed ?? 0),
              (s.last_session_at as string) ?? null, (s.next_review_at as string) ?? null,
            ],
          );
          n.states++;
        }
      } else if (type === 'session_template') {
        // Held in memory per the spec — never written to the database.
        _sessionTemplate = {
          total_new_items: Number(o.total_new_items ?? DEFAULT_SESSION_TEMPLATE.total_new_items),
          warm_up_items:   Number(o.warm_up_items ?? DEFAULT_SESSION_TEMPLATE.warm_up_items),
          phase_items: {
            ...DEFAULT_SESSION_TEMPLATE.phase_items,
            ...(o.phase_items as object ?? {}),
          },
        };
      }
    } catch {
      // One malformed document must not abort the whole import.
      n.skipped++;
    }
  }

  return n;
}

export function getSessionTemplate(): SessionTemplate {
  getMorphDb();
  return _sessionTemplate;
}

// ─── Queries ──────────────────────────────────────────────────────────────────

export function dbGetFeatures(): MorphologyFeature[] {
  const rows = getMorphDb().getAllSync(
    'SELECT raw_json, developmental_stage, prerequisites, unlocks FROM morphology_features ORDER BY developmental_stage ASC, feature_id ASC',
  ) as Record<string, string>[];
  return rows.map(r => {
    const raw = JSON.parse(r.raw_json!) as Record<string, unknown>;
    return {
      feature_id:       String(raw.feature_id),
      display_name:     String(raw.display_name ?? raw.feature_id),
      acquisition_goal: String(raw.acquisition_goal ?? ''),
      developmental_stage: {
        stage:         Number(r.developmental_stage),
        prerequisites: JSON.parse(r.prerequisites ?? '[]'),
        unlocks:       JSON.parse(r.unlocks ?? '[]'),
      },
      target_forms:     (raw.target_forms as string[]) ?? [],
      meaning_features: (raw.meaning_features as Record<string, unknown>) ?? {},
      contrast_network: (raw.contrast_network as string[]) ?? [],
      error_references: (raw.error_references as string[]) ?? [],
      mastery_model:    raw.mastery_model as MorphologyFeature['mastery_model'],
      structured_input_mix: raw.structured_input_mix as MorphologyFeature['structured_input_mix'],
    };
  });
}

export function dbGetFeature(featureId: string): MorphologyFeature | null {
  return dbGetFeatures().find(f => f.feature_id === featureId) ?? null;
}

export function dbGetExemplars(featureId: string): MorphologyExemplar[] {
  const rows = getMorphDb().getAllSync(
    'SELECT * FROM morphology_exemplars WHERE feature_id = ?', [featureId],
  ) as Record<string, unknown>[];
  return rows.map(r => ({
    exemplar_id:    String(r.exemplar_id),
    feature_id:     String(r.feature_id),
    lemma:          String(r.lemma),
    surface_form:   String(r.surface_form),
    frequency_rank: r.frequency_rank == null ? undefined : Number(r.frequency_rank),
    audio_file:     (r.audio_file as string) ?? null,
    audio_stress:   (r.audio_stress as string) ?? null,
    morphology:     JSON.parse((r.morphology as string) ?? '{}'),
    contrasts:      JSON.parse((r.contrasts as string) ?? '[]'),
    subject_task_eligible: Number(r.subject_task_eligible ?? 1) !== 0,
  }));
}

/** Every exemplar across all features, for the inventory screen. */
export function dbGetAllExemplars(): MorphologyExemplar[] {
  const rows = getMorphDb().getAllSync(
    'SELECT * FROM morphology_exemplars ORDER BY lemma ASC, frequency_rank ASC',
  ) as Record<string, unknown>[];
  return rows.map(r => ({
    exemplar_id:    String(r.exemplar_id),
    feature_id:     String(r.feature_id),
    lemma:          String(r.lemma),
    surface_form:   String(r.surface_form),
    frequency_rank: r.frequency_rank == null ? undefined : Number(r.frequency_rank),
    audio_file:     (r.audio_file as string) ?? null,
    audio_stress:   (r.audio_stress as string) ?? null,
    morphology:     JSON.parse((r.morphology as string) ?? '{}'),
    contrasts:      JSON.parse((r.contrasts as string) ?? '[]'),
    subject_task_eligible: Number(r.subject_task_eligible ?? 1) !== 0,
  }));
}

export function dbGetDiscourse(featureId: string): MorphologyDiscourse[] {
  const rows = getMorphDb().getAllSync(
    'SELECT * FROM morphology_discourse WHERE feature_id = ?', [featureId],
  ) as Record<string, unknown>[];
  return rows.map(r => ({
    discourse_id: String(r.discourse_id),
    feature_id:   String(r.feature_id),
    level:        String(r.level ?? 'beginner'),
    sentences:    JSON.parse((r.sentences as string) ?? '[]'),
    questions:    JSON.parse((r.questions as string) ?? '[]'),
  }));
}

export function dbGetLesson(featureId: string): LessonArchitecture | null {
  const r = getMorphDb().getFirstSync(
    'SELECT * FROM morphology_lesson_architecture WHERE feature_id = ?', [featureId],
  ) as Record<string, unknown> | null;
  if (!r) return null;
  return {
    feature_id:  String(r.feature_id),
    lesson_type: String(r.lesson_type),
    phases:      JSON.parse((r.phases as string) ?? '[]'),
  };
}

export function dbGetErrors(errorIds: string[]): MorphologyError[] {
  if (errorIds.length === 0) return [];
  const marks = errorIds.map(() => '?').join(',');
  const rows = getMorphDb().getAllSync(
    `SELECT * FROM morphology_error_definitions WHERE error_id IN (${marks})`, errorIds,
  ) as Record<string, unknown>[];
  return rows.map(r => ({
    error_id:      String(r.error_id),
    name:          String(r.name),
    symptom:       String(r.symptom),
    interventions: JSON.parse((r.interventions as string) ?? '[]'),
  }));
}

export function dbGetTaskTemplates(): MorphologyTaskTemplate[] {
  const rows = getMorphDb().getAllSync('SELECT * FROM morphology_task_templates') as Record<string, unknown>[];
  return rows.map(r => ({
    task_id:       String(r.task_id),
    task_type:     String(r.task_type),
    purpose:       String(r.purpose),
    input_mode:    String(r.input_mode),
    response_type: String(r.response_type),
  }));
}
