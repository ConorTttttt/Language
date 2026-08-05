/**
 * Verb Morphology module — shared types.
 *
 * Purely additive: nothing here touches the vocabulary engine or its database.
 */

export type FeatureStatus = 'locked' | 'available' | 'developing' | 'mastered';

export type MorphTaskType =
  | 'task_structured_input_subject'
  | 'task_structured_input_time'
  | 'task_audio_contrast'
  | 'task_discourse'
  | 'task_reconstruction'
  | 'task_processing_speed';

export type MorphPhase =
  | 'structured_input'
  | 'discourse_interpretation'
  | 'controlled_retrieval'
  | 'processing_speed'
  | 'warm_up';

export interface DevelopmentalStage {
  stage: number;
  prerequisites: string[];
  unlocks: string[];
}

export interface MorphologyFeature {
  feature_id: string;
  display_name: string;
  acquisition_goal: string;
  developmental_stage: DevelopmentalStage;
  target_forms: string[];
  meaning_features: Record<string, unknown>;
  contrast_network: string[];
  error_references: string[];
  mastery_model?: Partial<MasteryThresholds>;
  /**
   * Share of structured-input items that use the temporal task rather than the subject
   * task, 0–1. Defaults to 0.5 (strict alternation). A feature whose person marking is
   * syncretic — the imperfect, where first and third person singular are identical —
   * raises this so the session drills the contrast that actually identifies it.
   */
  structured_input_mix?: { time: number };
}

/**
 * Canonical aspect values — the authoring enum documented in
 * `morphology/AUTHORING_SPEC.md` §2.3. Retired labels are normalised to these on import,
 * so a value outside the union can only reach the engine as an authoring error.
 */
export type MorphAspect =
  | 'completed' | 'habitual' | 'ongoing' | 'background'
  | 'stative'   | 'prospective' | 'neutral';

export interface ExemplarMorphology {
  person?: string;
  tense?: string;
  aspect?: MorphAspect | string;
  [key: string]: unknown;
}

export interface MorphologyExemplar {
  exemplar_id: string;
  feature_id: string;
  lemma: string;
  surface_form: string;
  frequency_rank?: number;
  audio_file?: string | null;
  audio_stress?: string | null;
  morphology: ExemplarMorphology;
  contrasts: string[];
  /**
   * False for a form whose person marking is syncretic — imperfect `hablaba` is both
   * "I spoke" and "he spoke", so the subject task cannot key it to one answer. Such an
   * exemplar is routed to the temporal task only. Defaults to true.
   */
  subject_task_eligible?: boolean;
}

export interface DiscourseQuestion {
  question: string;
  options: string[];
  answer: string;
}

export interface MorphologyDiscourse {
  discourse_id: string;
  feature_id: string;
  level: string;
  sentences: string[];
  questions: DiscourseQuestion[];
}

export interface MorphologyTaskTemplate {
  task_id: string;
  task_type: string;
  purpose: string;
  input_mode: string;
  response_type: string;
}

export interface LessonPhase {
  phase: MorphPhase;
  items?: number;
  unlock_accuracy?: number;
}

export interface LessonArchitecture {
  feature_id: string;
  lesson_type: string;
  phases: LessonPhase[];
}

export interface MorphologyError {
  error_id: string;
  name: string;
  symptom: string;
  interventions: string[];
}

export interface SessionTemplate {
  total_new_items: number;
  warm_up_items: number;
  phase_items: {
    structured_input: number;
    discourse_interpretation: number;
    controlled_retrieval: number;
    processing_speed: number;
  };
}

export interface MasteryThresholds {
  structured_input_accuracy: number;
  discourse_accuracy: number;
  audio_accuracy: number;
  reconstruction_accuracy: number;
  average_response_ms: number;
}

/** Defaults applied when a feature's mastery_model omits a value. */
export const DEFAULT_MASTERY: MasteryThresholds = {
  structured_input_accuracy: 0.90,
  discourse_accuracy:        0.90,
  audio_accuracy:            0.95,
  reconstruction_accuracy:   0.85,
  average_response_ms:       1500,
};

export const DEFAULT_SESSION_TEMPLATE: SessionTemplate = {
  total_new_items: 20,
  warm_up_items:   5,
  phase_items: {
    structured_input:        12,
    discourse_interpretation: 4,
    controlled_retrieval:     3,
    processing_speed:         1,
  },
};

/** One generated exercise. `phase` drives progress display and accuracy accumulators. */
export interface SessionItem {
  itemId: string;
  featureId: string;
  phase: MorphPhase;
  taskType: MorphTaskType;
  /** Spanish form shown or spoken. Empty for discourse items. */
  inputText: string;
  question: string;
  options: string[];
  correctAnswer: string;
  /** Explanation shown after answering, e.g. "habló = he/she spoke (completed past event)". */
  meaning: string;
  exemplarId?: string;
  discourseId?: string;
  /** Discourse only — revealed one at a time. */
  sentences?: string[];
  /** Audio asset for retrieval/contrast tasks; falls back to TTS when absent. */
  audioFile?: string | null;
  /** Processing-speed only — ms the form stays visible. */
  displayMs?: number;
}

export interface MorphSession {
  sessionId: string;
  featureId: string;
  featureName: string;
  items: SessionItem[];
  template: SessionTemplate;
}

export interface LearnerState {
  user_id: string;
  feature_id: string;
  structured_input_accuracy: number;
  discourse_accuracy: number;
  audio_accuracy: number;
  reconstruction_accuracy: number;
  average_response_ms: number;
  confusion_map: Record<string, number>;
  status: FeatureStatus;
  sessions_completed: number;
  last_session_at: string | null;
  next_review_at: string | null;
}

export interface FeatureQueueRow {
  feature: MorphologyFeature;
  state: LearnerState;
  prerequisitesMet: boolean;
  /** Display names of prerequisites not yet at `developing` — drives the amber soft gate. */
  recommended_first: string[];
  dueForReview: boolean;
}

export interface ScoredResponse {
  correct: boolean;
  correctAnswer: string;
  meaning: string;
  /** Error ids diagnosed from this response. */
  errors: string[];
  /** Interventions to apply to later items in this session. */
  interventions: string[];
}
