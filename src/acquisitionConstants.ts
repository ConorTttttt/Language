/**
 * Vocabulary Acquisition module — constants and shared types.
 *
 * A second acquisition system running alongside the existing SM-2 vocabulary engine.
 * Nothing here is shared with `src/engine.ts` or `src/vocab.ts`: this module schedules
 * with FSRS over six independent memory components per lexical construction.
 */

export const COMPONENT_TYPES = [
  'semantic',
  'orthographic',
  'receptive_phonological',
  'productive_phonological',
  'morphological',
  'usage',
] as const;

export type ComponentType = typeof COMPONENT_TYPES[number];

export const CONSTRUCTION_TYPES = [
  'single_word',
  'chunk',
  'discourse_marker',
  'true_cognate',
  'near_cognate',
  'false_friend',
  'transfer_trap',
] as const;

export type ConstructionType = typeof CONSTRUCTION_TYPES[number];

export const TASK_TYPES = [
  'meaning_recall',
  'reverse_translation',
  'sentence_completion',
  'audio_transcription',
  'chunk_completion',
  'conjugation_retrieval',
  'agreement_retrieval',
  'collocation_retrieval',
  'listening_comprehension',
  'sentence_production',
] as const;

export type TaskType = typeof TASK_TYPES[number];

export type LifecycleState = 'locked' | 'learning' | 'review' | 'dormant';

export const MASTERY_THRESHOLDS: Record<ComponentType, number> = {
  semantic:                0.90,
  orthographic:            0.90,
  receptive_phonological:  0.85,
  productive_phonological: 0.85,
  morphological:           0.85,
  usage:                   0.80,
};

export const FSRS_DEFAULTS: Record<ComponentType, {
  difficulty: number;
  stability: number;
  retrievability: number;
}> = {
  semantic:                { difficulty: 5.0, stability: 0.30, retrievability: 1.0 },
  orthographic:            { difficulty: 6.0, stability: 0.20, retrievability: 1.0 },
  receptive_phonological:  { difficulty: 6.5, stability: 0.20, retrievability: 1.0 },
  productive_phonological: { difficulty: 7.0, stability: 0.15, retrievability: 1.0 },
  morphological:           { difficulty: 7.0, stability: 0.15, retrievability: 1.0 },
  usage:                   { difficulty: 8.0, stability: 0.10, retrievability: 1.0 },
};

export const UNLOCK_THRESHOLDS = {
  receptive_phonological:  { semantic: 0.80 },
  productive_phonological: { receptive_phonological: 0.80 },
  orthographic:            { semantic: 0.90 },
  morphological:           { semantic: 0.90 },
  usage: {
    semantic:               0.90,
    morphological:          0.85,
    receptive_phonological: 0.80,
  },
  sentence_production: {
    orthographic:            0.85,
    productive_phonological: 0.85,
  },
} as const;

export const DORMANCY_TRIGGER = {
  stability_days_min: 365,
  retrievability_min: 0.95,
};

export const REACTIVATION_THRESHOLD = 0.75;

export const DORMANT_REVIEW_MONTHS = [12, 24, 48];

export const BAYESIAN_TRANSFER = {
  chunk_stability_days_trigger:   180,
  semantic_difficulty_multiplier: 0.95,
  semantic_stability_multiplier:  1.03,
};

export const CONCRETENESS_THRESHOLDS = {
  image_first:            4.0,
  image_plus_translation: 2.0,
};

export const SESSION_DEFAULTS = {
  new_items_per_session:      5,
  review_items_per_session:   20,
  warm_up_from_recent_errors: 3,
};

/** Response time above which a correct answer grades 'good' rather than 'easy'. */
export const DEFAULT_TARGET_MS = 3000;

// ─── Display labels ───────────────────────────────────────────────────────────

export const COMPONENT_LABEL: Record<ComponentType, string> = {
  semantic:                'Semantic',
  orthographic:            'Orthographic',
  receptive_phonological:  'Listening',
  productive_phonological: 'Speaking',
  morphological:           'Morphology',
  usage:                   'Usage',
};

export const TASK_LABEL: Record<TaskType, string> = {
  meaning_recall:          'Meaning',
  reverse_translation:     'Reverse translation',
  sentence_completion:     'Sentence completion',
  audio_transcription:     'Transcription',
  chunk_completion:        'Chunk completion',
  conjugation_retrieval:   'Conjugation',
  agreement_retrieval:     'Agreement',
  collocation_retrieval:   'Collocation',
  listening_comprehension: 'Listening',
  sentence_production:     'Speaking',
};

export const CONSTRUCTION_LABEL: Record<ConstructionType, string> = {
  single_word:      'Word',
  chunk:            'Chunk',
  discourse_marker: 'Marker',
  true_cognate:     'Cognate',
  near_cognate:     'Near cognate',
  false_friend:     'False friend',
  transfer_trap:    'Transfer trap',
};

/** Construction types with no inflectional paradigm to drill. */
export const NON_INFLECTING: ConstructionType[] = ['chunk', 'discourse_marker'];

// ─── Presentation ─────────────────────────────────────────────────────────────

export type PresentationMode =
  | 'listening_only'
  | 'image_first'
  | 'image_plus_translation'
  | 'translation_first';

/**
 * How a construction is introduced the first time it is seen.
 *
 * Concreteness drives the choice: a concrete word is best anchored to an image, an
 * abstract one has no image to anchor to and needs the translation. `listening_first`
 * overrides everything — those items withhold the written form entirely until receptive
 * phonological training begins.
 */
export function getPresentationMode(
  concreteness: number,
  listeningFirst: boolean,
): PresentationMode {
  if (listeningFirst) return 'listening_only';
  if (concreteness >= CONCRETENESS_THRESHOLDS.image_first) return 'image_first';
  if (concreteness >= CONCRETENESS_THRESHOLDS.image_plus_translation) return 'image_plus_translation';
  return 'translation_first';
}
