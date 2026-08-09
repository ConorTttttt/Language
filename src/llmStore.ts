import * as DocumentPicker from 'expo-document-picker';
import { Directory, File, Paths } from 'expo-file-system';
import * as SQLite from 'expo-sqlite';

/**
 * Where the on-device language model lives, and how it got there.
 *
 * The weights are a multi-gigabyte GGUF file that we deliberately do *not* bundle into
 * the APK — a 3 GB binary would make the app unshippable and most users will never turn
 * conversation mode on. Instead the learner downloads a GGUF themselves and hands it to
 * us once via the system file picker; we copy it into app storage and remember the path.
 *
 * The copy is not optional. A picked document URI is a temporary grant on Android
 * (`content://…`) that stops resolving as soon as the picker session ends, so llama.cpp
 * — which wants a real filesystem path it can mmap months from now — needs its own copy
 * inside our sandbox.
 */

// ─── Storage ──────────────────────────────────────────────────────────────────

/**
 * A dedicated database rather than a key in `acquisition.db`.
 *
 * `acq_settings` documents itself as belonging to the acquisition module alone, and this
 * feature is a spike that may be deleted wholesale. Keeping its state in its own file
 * means removing the feature is `rm` on two files, with nothing to unpick from a table
 * the rest of the app depends on.
 */
let _db: SQLite.SQLiteDatabase | null = null;

function getLlmDb(): SQLite.SQLiteDatabase {
  if (!_db) {
    _db = SQLite.openDatabaseSync('llm.db');
    _db.execSync(`
      CREATE TABLE IF NOT EXISTS llm_settings (
        key   TEXT PRIMARY KEY,
        value TEXT NOT NULL
      );
    `);
  }
  return _db;
}

export type LlmSettingKey =
  | 'model_path'      // absolute path to the GGUF inside our sandbox
  | 'model_label'     // original filename, for display
  | 'model_bytes'     // size at import time, for display
  | 'enabled';        // feature flag — conversation mode uses the model only when '1'

export function getLlmSetting(key: LlmSettingKey): string | null {
  const r = getLlmDb().getFirstSync(
    'SELECT value FROM llm_settings WHERE key = ?', [key],
  ) as { value: string } | null;
  return r?.value ?? null;
}

export function setLlmSetting(key: LlmSettingKey, value: string): void {
  getLlmDb().runSync(
    'INSERT OR REPLACE INTO llm_settings (key, value) VALUES (?,?)', [key, value],
  );
}

function clearLlmSetting(key: LlmSettingKey): void {
  getLlmDb().runSync('DELETE FROM llm_settings WHERE key = ?', [key]);
}

// ─── Feature flag ─────────────────────────────────────────────────────────────

/**
 * Whether conversation mode should attempt to use the model.
 *
 * Off by default. A learner who never visits the setup screen gets exactly the app they
 * had before, and a device that turns out to be too slow can be walked back with a
 * toggle rather than a reinstall.
 */
export function llmEnabled(): boolean {
  return getLlmSetting('enabled') === '1';
}

export function setLlmEnabled(enabled: boolean): void {
  setLlmSetting('enabled', enabled ? '1' : '0');
}

// ─── Installed model ──────────────────────────────────────────────────────────

export interface InstalledModel {
  /** Absolute filesystem path, ready to hand to llama.rn. */
  path: string;
  /** Original filename as the learner saw it in their Downloads folder. */
  label: string;
  bytes: number;
}

/** Where copied weights live. Outside `cache/`, which the OS may evict at any time. */
function modelsDir(): Directory {
  return new Directory(Paths.document, 'models');
}

/**
 * The installed model, or `null` if there isn't a usable one.
 *
 * Verifies the file is still on disk rather than trusting the stored path. A restore to
 * a new phone, or a learner clearing app storage, leaves the row pointing at nothing —
 * returning `null` sends them back to the setup screen instead of failing later inside
 * native code with a far less obvious error.
 */
export function getInstalledModel(): InstalledModel | null {
  const path = getLlmSetting('model_path');
  if (!path) return null;

  const file = new File(path);
  if (!file.exists) {
    clearLlmSetting('model_path');
    return null;
  }

  return {
    path,
    label: getLlmSetting('model_label') ?? 'model.gguf',
    bytes: Number(getLlmSetting('model_bytes') ?? 0),
  };
}

export type InstallResult =
  | { status: 'installed'; model: InstalledModel }
  | { status: 'cancelled' }
  | { status: 'error'; message: string };

/**
 * Let the learner pick a GGUF and place it in app storage.
 *
 * Two hops, and the split is forced by Android rather than chosen. The picker hands back
 * a `content://` URI owned by the Downloads provider, and expo-file-system refuses
 * `copy`/`move` on those outright — both resolve an underlying java.io.File, which a
 * content URI does not have. Only the picker's own native code can read through the
 * content resolver, so `copyToCacheDirectory` is what actually gets the bytes out.
 *
 * From cache we then *move* rather than copy. Cache and documents both live on the app's
 * internal volume, so the move is a rename: instant, and it avoids holding two copies of
 * a multi-gigabyte file at once.
 */
export async function installModelFromPicker(): Promise<InstallResult> {
  let picked;
  try {
    picked = await DocumentPicker.getDocumentAsync({
      // GGUF has no registered MIME type; the picker must show everything or the file
      // the learner just downloaded will be greyed out and unselectable.
      type: '*/*',
      copyToCacheDirectory: true,
    });
  } catch (e) {
    return { status: 'error', message: describe(e) };
  }

  if (picked.canceled) return { status: 'cancelled' };

  const asset = picked.assets[0];
  if (!asset) return { status: 'cancelled' };

  const label = asset.name ?? 'model.gguf';
  if (!label.toLowerCase().endsWith('.gguf')) {
    return {
      status: 'error',
      message: `“${label}” is not a .gguf file. llama.cpp reads GGUF weights — a .task or .litertlm file from the AI Edge Gallery will not load here.`,
    };
  }

  const source = new File(asset.uri);

  // The picker has already staged the file in our cache, so this is the real size on
  // disk rather than the provider's claim about it. A short file here means the copy out
  // of Downloads was truncated — better to say so now than to let llama.cpp fail later
  // with nothing more useful than "unable to load model".
  const bytes = source.size ?? asset.size ?? 0;
  if (bytes > 0 && bytes < 100 * 1024 * 1024) {
    source.delete();
    return {
      status: 'error',
      message: `“${label}” is only ${formatBytes(bytes)}. That is too small to be model weights — if it came from Hugging Face, the download may have saved the pointer file instead of the real file.`,
    };
  }

  try {
    const dir = modelsDir();
    if (!dir.exists) dir.create({ intermediates: true });

    // One model at a time. Two 3 GB files is more storage than this feature is worth,
    // and replacing is the only reason anyone picks a second one.
    for (const existing of dir.list()) existing.delete();

    const target = new File(dir, sanitise(label));

    // A rename when cache and documents share a volume, which on Android they do. The
    // fallback covers any device that splits them, at the cost of needing room for a
    // second copy.
    try {
      source.move(target);
    } catch {
      source.copy(target);
      try { source.delete(); } catch { /* cache is the OS's to reclaim */ }
    }

    const installed = new File(dir, sanitise(label));
    if (!installed.exists) {
      return { status: 'error', message: 'The model file did not survive the move into app storage.' };
    }

    const model: InstalledModel = {
      path:  installed.uri,
      label,
      bytes: installed.size ?? bytes,
    };

    setLlmSetting('model_path',  model.path);
    setLlmSetting('model_label', model.label);
    setLlmSetting('model_bytes', String(model.bytes));

    return { status: 'installed', model };
  } catch (e) {
    return { status: 'error', message: describe(e) };
  }
}

/** Delete the copied weights and forget them. Reclaims several gigabytes. */
export function removeInstalledModel(): void {
  const dir = modelsDir();
  if (dir.exists) {
    try { dir.delete(); } catch { /* already gone */ }
  }
  clearLlmSetting('model_path');
  clearLlmSetting('model_label');
  clearLlmSetting('model_bytes');
}

// ─── Helpers ──────────────────────────────────────────────────────────────────

/** Strips anything that could surprise a native path parser. */
function sanitise(filename: string): string {
  return filename.replace(/[^A-Za-z0-9._-]/g, '_');
}

export function formatBytes(bytes: number): string {
  if (bytes <= 0) return '—';
  const gb = bytes / 1024 ** 3;
  if (gb >= 1) return `${gb.toFixed(1)} GB`;
  return `${Math.round(bytes / 1024 ** 2)} MB`;
}

function describe(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}
