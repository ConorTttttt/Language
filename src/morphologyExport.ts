import { File, Paths } from 'expo-file-system';
import { getMorphDb, getSessionTemplate } from './morphologyDb';
import type { ExportMode } from './exportFormat';

/**
 * Verb morphology export / import.
 *
 * The exported file is an array of the same `object_type` documents the build-time
 * importer already consumes, so a file exported here re-imports through exactly the
 * same code path — no separate format, no separate parser.
 *
 * Full additionally carries `morphology_learner_state`, which the importer restores.
 * Unlike the vocabulary export, verb progress therefore survives a round trip.
 */

type Row = Record<string, unknown>;

const raw = (r: Row) => JSON.parse(String(r.raw_json)) as Row;

export function buildMorphologyExport(mode: ExportMode): unknown[] {
  const db = getMorphDb();
  const docs: unknown[] = [];

  // Features — one document each, exactly as authored.
  const features = db.getAllSync('SELECT raw_json FROM morphology_features ORDER BY feature_id') as Row[];
  for (const f of features) docs.push({ ...raw(f), object_type: 'linguistic_feature' });

  // Exemplars — grouped back into one exemplar_database per feature.
  for (const f of features) {
    const featureId = String(raw(f).feature_id);
    const rows = db.getAllSync(
      'SELECT raw_json FROM morphology_exemplars WHERE feature_id = ? ORDER BY exemplar_id', [featureId],
    ) as Row[];
    if (rows.length === 0) continue;
    docs.push({
      object_type: 'exemplar_database',
      feature_id: featureId,
      exemplars: rows.map(raw),
    });
  }

  // Discourse — likewise grouped per feature.
  for (const f of features) {
    const featureId = String(raw(f).feature_id);
    const rows = db.getAllSync(
      'SELECT raw_json FROM morphology_discourse WHERE feature_id = ? ORDER BY discourse_id', [featureId],
    ) as Row[];
    if (rows.length === 0) continue;
    docs.push({
      object_type: 'discourse_database',
      feature_id: featureId,
      items: rows.map(raw),
    });
  }

  const tasks = db.getAllSync('SELECT raw_json FROM morphology_task_templates ORDER BY task_id') as Row[];
  if (tasks.length > 0) docs.push({ object_type: 'task_templates', tasks: tasks.map(raw) });

  const lessons = db.getAllSync('SELECT raw_json FROM morphology_lesson_architecture ORDER BY feature_id') as Row[];
  for (const l of lessons) docs.push({ ...raw(l), object_type: 'lesson_architecture' });

  const errors = db.getAllSync('SELECT raw_json FROM morphology_error_definitions ORDER BY error_id') as Row[];
  if (errors.length > 0) docs.push({ object_type: 'processing_error_database', errors: errors.map(raw) });

  docs.push({ object_type: 'session_template', ...getSessionTemplate() });

  if (mode === 'full') {
    const states = db.getAllSync('SELECT * FROM morphology_learner_state') as Row[];
    if (states.length > 0) {
      docs.push({
        object_type: 'morphology_learner_state',
        states: states.map(s => ({
          user_id: s.user_id, feature_id: s.feature_id,
          structured_input_accuracy: s.structured_input_accuracy,
          discourse_accuracy: s.discourse_accuracy,
          audio_accuracy: s.audio_accuracy,
          reconstruction_accuracy: s.reconstruction_accuracy,
          average_response_ms: s.average_response_ms,
          confusion_map: JSON.parse(String(s.confusion_map ?? '{}')),
          status: s.status, sessions_completed: s.sessions_completed,
          last_session_at: s.last_session_at, next_review_at: s.next_review_at,
        })),
      });
    }
  }

  return docs;
}

export interface MorphExportResult {
  uri: string; name: string;
  documents: number; features: number; exemplars: number;
}

export function writeMorphologyExport(mode: ExportMode): MorphExportResult {
  const docs = buildMorphologyExport(mode);
  const json = JSON.stringify(docs, null, 2);

  const stamp = new Date().toISOString().slice(0, 10);
  const name  = `vocabengine-verbs-${mode}-${stamp}.json`;

  const file = new File(Paths.cache, name);
  file.create({ overwrite: true });
  file.write(json);

  const count = (type: string, key: string): number =>
    docs.filter(d => (d as Row).object_type === type)
        .reduce<number>((sum, d) => sum + (((d as Row)[key] as unknown[])?.length ?? 1), 0);

  return {
    uri: file.uri, name,
    documents: docs.length,
    features:  docs.filter(d => (d as Row).object_type === 'linguistic_feature').length,
    exemplars: count('exemplar_database', 'exemplars'),
  };
}
