import * as SQLite from 'expo-sqlite';

let _db: SQLite.SQLiteDatabase | null = null;

export function getDb(): SQLite.SQLiteDatabase {
  if (!_db) {
    _db = SQLite.openDatabaseSync('vocab.db');
    initSchema(_db);
  }
  return _db;
}

function initSchema(db: SQLite.SQLiteDatabase) {
  db.execSync(`
    CREATE TABLE IF NOT EXISTS vocab_entries (
      id TEXT PRIMARY KEY,
      en_lemma TEXT NOT NULL,
      es_lemma TEXT NOT NULL,
      ipa TEXT,
      interference_warning TEXT,
      part_of_speech TEXT DEFAULT 'noun',
      cefr TEXT DEFAULT 'A1',
      tags TEXT DEFAULT '[]',
      categories TEXT DEFAULT '[]',
      examples TEXT DEFAULT '[]',
      hints TEXT DEFAULT '[]',
      priority INTEGER DEFAULT 3,
      recognition_strength REAL DEFAULT 0,
      recall_strength REAL DEFAULT 0,
      spelling_strength REAL DEFAULT 0,
      listening_strength REAL DEFAULT 0,
      ease_factor REAL DEFAULT 2.5,
      interval INTEGER DEFAULT 0,
      repetitions INTEGER DEFAULT 0,
      next_review_at TEXT,
      state TEXT DEFAULT 'new',
      created_at TEXT DEFAULT (datetime('now')),
      updated_at TEXT DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS profile (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      current_xp INTEGER DEFAULT 0,
      level INTEGER DEFAULT 1,
      streak_days INTEGER DEFAULT 0,
      last_session_date TEXT,
      total_sessions INTEGER DEFAULT 0,
      momentum_score REAL DEFAULT 0
    );

    CREATE TABLE IF NOT EXISTS session_log (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      entry_id TEXT NOT NULL,
      verdict TEXT NOT NULL,
      layout TEXT NOT NULL,
      xp_awarded INTEGER DEFAULT 0,
      created_at TEXT DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS app_settings (
      key   TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );

    INSERT OR IGNORE INTO profile (id) VALUES (1);
  `);
}

// ─── App-wide preferences ─────────────────────────────────────────────────────

/**
 * Preferences that belong to the app rather than to one of its modules.
 *
 * The acquisition and conversation modules each keep their own settings table, so that
 * either can be removed without unpicking anything from the others. What lands here is
 * the remainder: choices that outlive any single feature and are read from everywhere.
 */
export type AppSettingKey =
  /** 'light' | 'dark' | 'system' — see `theme.tsx`. */
  | 'theme_mode'
  /** JSON-encoded `Record<string, Dialogue>` of imported listening exercises — see `dialogues.ts`. */
  | 'custom_dialogues';

export function getAppSetting(key: AppSettingKey): string | null {
  const r = getDb().getFirstSync(
    'SELECT value FROM app_settings WHERE key = ?', [key],
  ) as { value: string } | null;
  return r?.value ?? null;
}

export function setAppSetting(key: AppSettingKey, value: string): void {
  getDb().runSync(
    'INSERT OR REPLACE INTO app_settings (key, value) VALUES (?,?)', [key, value],
  );
}

export function resetDb() {
  _db = null;
}
