import {
  getMorphDb, getSessionTemplate, dbGetFeatures, dbGetFeature, dbGetExemplars,
  dbGetDiscourse, dbGetLesson, dbGetErrors,
} from './morphologyDb';
import {
  DEFAULT_MASTERY, type ExemplarMorphology, type FeatureQueueRow, type FeatureStatus,
  type LearnerState, type MasteryThresholds, type MorphologyDiscourse,
  type MorphologyExemplar, type MorphologyFeature, type MorphSession, type MorphTaskType,
  type ScoredResponse, type SessionItem,
} from './morphologyTypes';

/**
 * Verb Morphology engine.
 *
 * Every exercise is built so morphology is the only usable cue: input text is the bare
 * inflected form, with no subject pronoun and no temporal adverb. A learner cannot pass
 * by reading vocabulary or word order.
 */

const USER = 'default';

// ─── Form → meaning mappings (spec's task-to-exemplar table) ──────────────────

/**
 * The tile is labelled "You (tú)" rather than "You" deliberately. `usted` takes
 * third-person morphology, so a bare "You" would make every 3sg form ambiguous —
 * `habla` is both "he/she speaks" and "you (usted) speak". Naming tú explicitly keeps
 * the -s ending as the only thing that selects this answer.
 */
const PERSON_OPTIONS = ['I', 'You (tú)', 'He / she', 'We', 'They'] as const;
const PERSON_ANSWER: Record<string, string> = {
  first_person_singular:  'I',
  second_person_singular: 'You (tú)',
  third_person_singular:  'He / she',
  first_person_plural:    'We',
  third_person_plural:    'They',
};

const TIME_OPTIONS = ['Now', 'Earlier', 'Later', 'Usually', 'Was ongoing'] as const;

/** Tenses whose answer is fixed regardless of aspect. */
const TENSE_ANSWER: Record<string, string> = {
  present:             'Now',
  preterite:           'Earlier',
  periphrastic_future: 'Later',
  future:              'Later',
};

/**
 * The imperfect is the one tense whose answer depends on aspect. It marks habitual past
 * ("we used to speak") and ongoing or background past ("they were") with the same
 * morphology, and grading both as 'Usually' marks the learner wrong on every state.
 */
const IMPERFECT_ASPECT_ANSWER: Record<string, string> = {
  habitual:   'Usually',
  ongoing:    'Was ongoing',
  background: 'Was ongoing',
  stative:    'Was ongoing',
};

/**
 * Temporal answer for an exemplar, keyed on the (tense, aspect) pair.
 *
 * Returns null when the pair cannot be graded — an unknown tense, or an imperfect
 * carrying an aspect that makes no sense for it. Callers route such exemplars away from
 * the temporal task rather than guessing.
 */
function timeAnswerFor(m: ExemplarMorphology): string | null {
  const tense = String(m.tense ?? '');
  if (tense === 'imperfect') {
    // An imperfect with no aspect predates the (tense, aspect) pair; 'habitual'
    // reproduces the previous unconditional answer rather than dropping the item.
    return IMPERFECT_ASPECT_ANSWER[String(m.aspect ?? 'habitual')] ?? null;
  }
  return TENSE_ANSWER[tense] ?? null;
}

/**
 * Person values that name two readings at once. The imperfect marks 1sg and 3sg
 * identically, so `hablaba` is both "I spoke" and "he spoke". These are excluded from
 * the subject task automatically — an author cannot forget the flag.
 */
const AMBIGUOUS_PERSON = new Set(['first_or_third_singular']);

/** A syncretic form cannot be keyed to one person, so it never enters the subject task. */
const subjectEligible = (ex: MorphologyExemplar): boolean =>
  ex.subject_task_eligible !== false && !AMBIGUOUS_PERSON.has(String(ex.morphology.person));

const PERSON_GLOSS: Record<string, string> = {
  first_person_singular: 'I',  second_person_singular: 'you',
  third_person_singular: 'he/she',
  first_person_plural:   'we', third_person_plural:   'they',
  // Named honestly rather than picking a side: the shared form is the point being taught.
  first_or_third_singular: 'I/he/she',
};
const TENSE_GLOSS: Record<string, string> = {
  present:             'ongoing present event',
  preterite:           'completed past event',
  periphrastic_future: 'planned or intended future event',
  future:              'future event',
};
const IMPERFECT_ASPECT_GLOSS: Record<string, string> = {
  habitual:   'habitual past event',
  ongoing:    'past event in progress',
  background: 'background past situation',
  stative:    'ongoing past state',
};

function tenseGlossOf(m: ExemplarMorphology): string {
  const tense = String(m.tense ?? '');
  if (tense === 'imperfect') {
    return IMPERFECT_ASPECT_GLOSS[String(m.aspect ?? 'habitual')] ?? 'past event';
  }
  return TENSE_GLOSS[tense] ?? '';
}

function meaningOf(ex: MorphologyExemplar): string {
  const person = PERSON_GLOSS[String(ex.morphology.person)] ?? '?';
  const tense  = tenseGlossOf(ex.morphology);
  return `${ex.surface_form} = ${person} ${ex.lemma}${tense ? ` (${tense})` : ''}`;
}

function shuffle<T>(arr: T[]): T[] {
  const out = [...arr];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [out[i], out[j]] = [out[j]!, out[i]!];
  }
  return out;
}

/** Draws from the pool without ever repeating the previous exemplar consecutively. */
function pickNonConsecutive(pool: MorphologyExemplar[], count: number): MorphologyExemplar[] {
  if (pool.length === 0) return [];
  const out: MorphologyExemplar[] = [];
  let bag: MorphologyExemplar[] = [];
  while (out.length < count) {
    if (bag.length === 0) bag = shuffle(pool);
    const next = bag.shift()!;
    // With more than one exemplar available, never show the same one twice in a row.
    if (pool.length > 1 && out.length > 0 && out[out.length - 1]!.exemplar_id === next.exemplar_id) {
      if (bag.length === 0) bag = shuffle(pool);
      bag.push(next);
      continue;
    }
    out.push(next);
  }
  return out;
}

function thresholdsFor(feature: MorphologyFeature): MasteryThresholds {
  return { ...DEFAULT_MASTERY, ...(feature.mastery_model ?? {}) };
}

// ─── Learner state ────────────────────────────────────────────────────────────

function blankState(featureId: string): LearnerState {
  return {
    user_id: USER, feature_id: featureId,
    structured_input_accuracy: 0, discourse_accuracy: 0,
    audio_accuracy: 0, reconstruction_accuracy: 0,
    average_response_ms: 0, confusion_map: {},
    status: 'locked', sessions_completed: 0,
    last_session_at: null, next_review_at: null,
  };
}

export function getLearnerState(featureId: string, userId = USER): LearnerState {
  const r = getMorphDb().getFirstSync(
    'SELECT * FROM morphology_learner_state WHERE user_id = ? AND feature_id = ?',
    [userId, featureId],
  ) as Record<string, unknown> | null;
  if (!r) return blankState(featureId);
  return {
    user_id: String(r.user_id), feature_id: String(r.feature_id),
    structured_input_accuracy: Number(r.structured_input_accuracy ?? 0),
    discourse_accuracy:        Number(r.discourse_accuracy ?? 0),
    audio_accuracy:            Number(r.audio_accuracy ?? 0),
    reconstruction_accuracy:   Number(r.reconstruction_accuracy ?? 0),
    average_response_ms:       Number(r.average_response_ms ?? 0),
    confusion_map:             JSON.parse((r.confusion_map as string) ?? '{}'),
    status:                    (String(r.status ?? 'locked') as FeatureStatus),
    sessions_completed:        Number(r.sessions_completed ?? 0),
    last_session_at:           (r.last_session_at as string) ?? null,
    next_review_at:            (r.next_review_at as string) ?? null,
  };
}

function saveLearnerState(s: LearnerState): void {
  getMorphDb().runSync(
    `INSERT OR REPLACE INTO morphology_learner_state
       (user_id, feature_id, structured_input_accuracy, discourse_accuracy, audio_accuracy,
        reconstruction_accuracy, average_response_ms, confusion_map, status,
        sessions_completed, last_session_at, next_review_at)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`,
    [
      s.user_id, s.feature_id, s.structured_input_accuracy, s.discourse_accuracy,
      s.audio_accuracy, s.reconstruction_accuracy, s.average_response_ms,
      JSON.stringify(s.confusion_map), s.status, s.sessions_completed,
      s.last_session_at, s.next_review_at,
    ],
  );
}

// ─── loadFeature ──────────────────────────────────────────────────────────────

export interface LoadedFeature {
  feature: MorphologyFeature;
  exemplars: MorphologyExemplar[];
  discourse: MorphologyDiscourse[];
  lesson: ReturnType<typeof dbGetLesson>;
  errors: ReturnType<typeof dbGetErrors>;
}

/** Assembles a feature with everything a session needs. */
export function loadFeature(featureId: string): LoadedFeature | null {
  const feature = dbGetFeature(featureId);
  if (!feature) return null;
  return {
    feature,
    exemplars: dbGetExemplars(featureId),
    discourse: dbGetDiscourse(featureId),
    lesson:    dbGetLesson(featureId),
    errors:    dbGetErrors(feature.error_references),
  };
}

// ─── Item builders ────────────────────────────────────────────────────────────

let _seq = 0;
const nextId = () => `mi-${Date.now()}-${_seq++}`;

function subjectItem(f: string, ex: MorphologyExemplar, phase: SessionItem['phase'], displayMs?: number): SessionItem {
  return {
    itemId: nextId(), featureId: f, phase,
    taskType: displayMs ? 'task_processing_speed' : 'task_structured_input_subject',
    inputText: ex.surface_form,
    question: 'Who performed the action?',
    options: [...PERSON_OPTIONS],
    correctAnswer: PERSON_ANSWER[String(ex.morphology.person)] ?? 'He / she',
    meaning: meaningOf(ex),
    exemplarId: ex.exemplar_id,
    ...(displayMs ? { displayMs } : {}),
  };
}

/**
 * Temporal decoding.
 *
 * Returns null when the (tense, aspect) pair cannot be graded. A fallback answer would
 * mark the learner wrong on a form this module cannot grade, and that error would flow
 * into structured_input_accuracy — the gate on every later phase.
 *
 * The question is deliberately tense-neutral: "When did this happen?" states the answer
 * in the question, which defeats the rule that morphology is the only usable cue.
 */
function timeItem(f: string, ex: MorphologyExemplar, phase: SessionItem['phase'] = 'structured_input'): SessionItem | null {
  const answer = timeAnswerFor(ex.morphology);
  if (!answer) return null;
  return {
    itemId: nextId(), featureId: f, phase,
    taskType: 'task_structured_input_time',
    inputText: ex.surface_form,
    question: 'When does this take place?',
    options: [...TIME_OPTIONS],
    correctAnswer: answer,
    meaning: meaningOf(ex),
    exemplarId: ex.exemplar_id,
  };
}

function discourseItem(f: string, d: MorphologyDiscourse): SessionItem | null {
  const q = d.questions[0];
  if (!q) return null;
  return {
    itemId: nextId(), featureId: f, phase: 'discourse_interpretation',
    taskType: 'task_discourse',
    inputText: '',
    question: q.question,
    options: q.options,
    correctAnswer: q.answer,
    meaning: d.sentences.join(' '),
    discourseId: d.discourse_id,
    sentences: d.sentences,
  };
}

/**
 * Two-option minimal-pair discrimination. This is the only task that feeds
 * `audio_accuracy`, which mastery gates on — without it a feature can never be
 * mastered, and its `unlocks` never fire.
 */
function audioContrastItem(f: string, ex: MorphologyExemplar): SessionItem {
  const distractor = ex.contrasts[0]!;
  return {
    itemId: nextId(), featureId: f, phase: 'controlled_retrieval',
    taskType: 'task_audio_contrast',
    inputText: ex.surface_form,
    question: 'Which form did you hear?',
    options: shuffle([ex.surface_form, distractor]),
    correctAnswer: ex.surface_form,
    meaning: meaningOf(ex),
    exemplarId: ex.exemplar_id,
    audioFile: ex.audio_file ?? null,
  };
}

function reconstructionItem(f: string, ex: MorphologyExemplar): SessionItem {
  return {
    itemId: nextId(), featureId: f, phase: 'controlled_retrieval',
    taskType: 'task_reconstruction',
    inputText: ex.surface_form,
    question: 'Which form did you hear?',
    options: shuffle([ex.surface_form, ...ex.contrasts]),
    correctAnswer: ex.surface_form,
    meaning: meaningOf(ex),
    exemplarId: ex.exemplar_id,
    audioFile: ex.audio_file ?? null,
  };
}

// ─── buildSession ─────────────────────────────────────────────────────────────

/**
 * Builds a session for a feature.
 *
 * Phase unlocking is evaluated against the learner's *stored* accuracy: discourse
 * requires structured-input ≥ 0.90, retrieval requires discourse ≥ 0.90, and speed
 * requires reconstruction ≥ 0.90. Locked phases have their items substituted with
 * additional structured input, so the session always reaches its full item count.
 */
export function buildSession(featureId: string, userId = USER): MorphSession | null {
  const loaded = loadFeature(featureId);
  if (!loaded || loaded.exemplars.length === 0) return null;

  const { feature, exemplars, discourse } = loaded;
  const tpl   = getSessionTemplate();
  const state = getLearnerState(featureId, userId);
  const th    = thresholdsFor(feature);

  const discourseUnlocked = state.structured_input_accuracy >= th.discourse_accuracy;
  const retrievalUnlocked = discourseUnlocked && state.discourse_accuracy >= 0.90;
  const speedUnlocked     = retrievalUnlocked && state.reconstruction_accuracy >= 0.90;

  const want = tpl.phase_items;
  let structuredCount = want.structured_input;
  let discourseCount  = discourseUnlocked ? want.discourse_interpretation : 0;
  let retrievalCount  = retrievalUnlocked ? want.controlled_retrieval : 0;
  let speedCount      = speedUnlocked ? want.processing_speed : 0;

  // No discourse content authored yet — fall back rather than emit empty items.
  if (discourse.length === 0) discourseCount = 0;

  // Substitute locked/unavailable phase items with structured input.
  structuredCount += (want.discourse_interpretation - discourseCount)
                   + (want.controlled_retrieval - retrievalCount)
                   + (want.processing_speed - speedCount);

  const items: SessionItem[] = [];

  // Task-eligible pools. A syncretic form (imperfect 1sg/3sg) declares
  // subject_task_eligible: false and is routed to the temporal task only; a form whose
  // (tense, aspect) pair cannot be graded is routed to the subject task only. An
  // exemplar in neither pool is unusable for structured input and is simply not drawn.
  const subjectPool = exemplars.filter(subjectEligible);
  const timePool    = exemplars.filter(ex => timeAnswerFor(ex.morphology) !== null);

  // Warm-up: the learner's most recent incorrect responses, across all features.
  const warmRows = getMorphDb().getAllSync(
    `SELECT exemplar_id FROM morphology_session_log
      WHERE user_id = ? AND correct = 0 AND exemplar_id IS NOT NULL
      ORDER BY id DESC LIMIT ?`,
    [userId, tpl.warm_up_items],
  ) as { exemplar_id: string }[];

  for (const row of warmRows) {
    const ex = exemplars.find(e => e.exemplar_id === row.exemplar_id);
    if (!ex) continue;
    const warm = subjectEligible(ex)
      ? subjectItem(featureId, ex, 'warm_up')
      : timeItem(featureId, ex, 'warm_up');
    if (warm) items.push(warm);
  }

  // Structured input: subject / temporal decoding over non-repeating exemplars.
  //
  // The task for each slot is decided first, then the exemplar is drawn from that task's
  // pool — the reverse of picking an exemplar and hoping it can carry the task. The
  // default 0.5 share reproduces strict alternation; a feature with syncretic person
  // marking declares a higher share so most items test the axis that actually
  // distinguishes it. The accumulator spreads the two tasks evenly rather than letting a
  // run of one kind clump at the start.
  const timeShare = Math.max(0, Math.min(1, feature.structured_input_mix?.time ?? 0.5));
  let timeAcc = 0;
  const slots: ('time' | 'subject')[] = [];
  for (let i = 0; i < structuredCount; i++) {
    timeAcc += timeShare;
    if (timeAcc >= 1) { timeAcc -= 1; slots.push('time'); } else slots.push('subject');
  }

  // An empty pool hands its slots to the other task, so the session still reaches its
  // full item count rather than emitting a mis-keyed question.
  let wantTime    = slots.filter(s => s === 'time').length;
  let wantSubject = slots.length - wantTime;
  if (timePool.length === 0)    { wantSubject += wantTime; wantTime = 0; }
  if (subjectPool.length === 0) { wantTime += wantSubject; wantSubject = 0; }

  const timeItems = pickNonConsecutive(timePool, wantTime)
    .map(ex => timeItem(featureId, ex))
    .filter((it): it is SessionItem => it !== null);
  const subjectItems = pickNonConsecutive(subjectPool, wantSubject)
    .map(ex => subjectItem(featureId, ex, 'structured_input'));

  for (const slot of slots) {
    const it = slot === 'time'
      ? (timeItems.shift() ?? subjectItems.shift())
      : (subjectItems.shift() ?? timeItems.shift());
    if (it) items.push(it);
  }

  for (const d of shuffle(discourse).slice(0, discourseCount)) {
    const it = discourseItem(featureId, d);
    if (it) items.push(it);
  }

  // Retrieval needs at least one contrast to build a tile set from. The phase alternates
  // the two audio templates so both audio_accuracy (mastery gate) and
  // reconstruction_accuracy (phase gate) receive data.
  const contrastable = exemplars.filter(e => e.contrasts.length > 0);
  pickNonConsecutive(contrastable, Math.min(retrievalCount, contrastable.length * 2))
    .slice(0, retrievalCount)
    .forEach((ex, i) => {
      items.push(i % 2 === 0 ? audioContrastItem(featureId, ex) : reconstructionItem(featureId, ex));
    });

  // Speed is a subject task, so it draws from the subject pool for the same reason.
  for (const ex of pickNonConsecutive(subjectPool, speedCount)) {
    items.push(subjectItem(featureId, ex, 'processing_speed', 1500));
  }

  return {
    sessionId: `ms-${Date.now()}`,
    featureId,
    featureName: feature.display_name,
    items,
    template: tpl,
  };
}

// ─── Mixed session ────────────────────────────────────────────────────────────

/**
 * Sentinel feature id for a session that spans several features.
 *
 * Never written to `morphology_learner_state`. Results are attributed to the feature
 * each individual item came from, so a mixed session moves the same accuracy bars a
 * focused session would.
 */
export const MIXED_FEATURE_ID = '__mixed__';

/**
 * A session that interleaves every unlocked feature instead of drilling one.
 *
 * Practising a tense in isolation lets the learner answer without decoding anything: if
 * every item in the session is imperfect, "past habitual" is correct without reading the
 * form. That inflates accuracy against the one cue this module exists to train. Mixing
 * features removes the prediction, so each item has to be identified on its morphology
 * alone — harder, and a truer measure.
 *
 * Each feature's slice still comes from `buildSession`, so per-feature phase gates,
 * warm-up items and task eligibility all behave exactly as they do in a focused run.
 *
 * Returns null when fewer than two features are unlocked, since there is nothing to mix.
 */
export function buildMixedSession(userId = USER): MorphSession | null {
  const unlocked = getFeatureQueue(userId)
    .filter(row => row.state.status !== 'locked' && row.prerequisitesMet);
  if (unlocked.length < 2) return null;

  const sessions = unlocked
    .map(row => buildSession(row.feature.feature_id, userId))
    .filter((s): s is MorphSession => s !== null && s.items.length > 0);
  if (sessions.length < 2) return null;

  const tpl = getSessionTemplate();
  const want = tpl.phase_items;
  const target = tpl.warm_up_items + want.structured_input + want.discourse_interpretation
               + want.controlled_retrieval + want.processing_speed;

  /**
   * An even split, with a floor.
   *
   * Below two items a feature contributes too little to be worth the context switch, and
   * the session stops feeling mixed and starts feeling like a focused run with strangers
   * in it.
   */
  const perFeature = Math.max(2, Math.round(target / sessions.length));

  const pools = sessions.map(s => s.items.slice(0, perFeature));
  const items = interleaveByFeature(pools).slice(0, Math.max(target, perFeature * 2));

  return {
    sessionId: `ms-mixed-${Date.now()}`,
    featureId: MIXED_FEATURE_ID,
    featureName: `Mixed — ${sessions.length} tenses`,
    items,
    template: tpl,
  };
}

/**
 * Spread every pool evenly across the run rather than alternating strictly.
 *
 * Each item is given a fractional position across the whole session — item `j` of a pool
 * of `n` sits at `(j + 0.5) / n` — and the result is read off in position order. Equal
 * pools then alternate exactly, and a small pool distributes through a large one instead
 * of being spent in the first few items.
 *
 * The obvious alternative, greedily taking from the largest pool while avoiding a
 * repeat, looks correct and is not: given eight items of one feature and two of another
 * it alternates for four items and then emits the remaining six in a block. A tail that
 * is all one tense is exactly the predictability this mode exists to remove.
 *
 * Pools are shuffled first so equal-sized ones do not settle into a fixed rotation the
 * learner could follow instead of reading the form. Order *within* a pool is preserved,
 * which keeps each feature's warm-up items ahead of its later phases.
 */
function interleaveByFeature(pools: SessionItem[][]): SessionItem[] {
  const total = pools.reduce((n, pool) => n + pool.length, 0);
  if (total === 0) return [];

  return shuffle(pools.filter(pool => pool.length > 0))
    .flatMap(pool => pool.map((item, j) => ({ item, at: ((j + 0.5) * total) / pool.length })))
    .sort((a, b) => a.at - b.at)
    .map(placed => placed.item);
}

// ─── Sandbox preview ──────────────────────────────────────────────────────────

/**
 * Manual verification support.
 *
 * `buildPreview` produces a session of one task type with every phase gate ignored, so a
 * task can be exercised before the learner has earned it. The sandbox caller disables
 * logging and never updates learner state, so nothing here can move a real accuracy bar.
 */

/** Task types the sandbox can exercise, in the order a real session meets them. */
export const PREVIEW_TASKS: MorphTaskType[] = [
  'task_structured_input_subject',
  'task_structured_input_time',
  'task_discourse',
  'task_audio_contrast',
  'task_reconstruction',
  'task_processing_speed',
];

export const PREVIEW_TASK_LABEL: Record<MorphTaskType, string> = {
  task_structured_input_subject: 'Person',
  task_structured_input_time:    'Time',
  task_discourse:                'Discourse',
  task_audio_contrast:           'Audio contrast',
  task_reconstruction:           'Reconstruction',
  task_processing_speed:         'Speed',
};

/** The exemplars each task can actually draw from, given eligibility and gradeability. */
function previewPool(taskType: MorphTaskType, exemplars: MorphologyExemplar[]): MorphologyExemplar[] {
  switch (taskType) {
    case 'task_structured_input_time': return exemplars.filter(e => timeAnswerFor(e.morphology) !== null);
    case 'task_audio_contrast':
    case 'task_reconstruction':        return exemplars.filter(e => e.contrasts.length > 0);
    default:                           return exemplars.filter(subjectEligible);
  }
}

/** How many items each task type can build for a feature. Zero means the task is unusable. */
export function previewAvailability(featureId: string): Record<MorphTaskType, number> {
  const loaded = loadFeature(featureId);
  const counts = Object.fromEntries(PREVIEW_TASKS.map(t => [t, 0])) as Record<MorphTaskType, number>;
  if (!loaded) return counts;

  for (const task of PREVIEW_TASKS) {
    counts[task] = task === 'task_discourse'
      ? loaded.discourse.filter(d => d.questions.length > 0).length
      : previewPool(task, loaded.exemplars).length;
  }
  return counts;
}

/**
 * Builds a single-task session. `count` defaults to the whole pool, so every distinct
 * item appears exactly once — which is what verifying answer keys needs.
 */
export function buildPreview(
  featureId: string,
  taskType: MorphTaskType,
  count?: number,
): MorphSession | null {
  const loaded = loadFeature(featureId);
  if (!loaded) return null;
  const { feature, exemplars, discourse } = loaded;

  let items: SessionItem[];

  if (taskType === 'task_discourse') {
    const pool = discourse.filter(d => d.questions.length > 0);
    items = shuffle(pool)
      .slice(0, count ?? pool.length)
      .map(d => discourseItem(featureId, d))
      .filter((it): it is SessionItem => it !== null);
  } else {
    const build: Partial<Record<MorphTaskType, (ex: MorphologyExemplar) => SessionItem | null>> = {
      task_structured_input_subject: ex => subjectItem(featureId, ex, 'structured_input'),
      task_structured_input_time:    ex => timeItem(featureId, ex),
      task_audio_contrast:           ex => audioContrastItem(featureId, ex),
      task_reconstruction:           ex => reconstructionItem(featureId, ex),
      task_processing_speed:         ex => subjectItem(featureId, ex, 'processing_speed', 1500),
    };
    const make = build[taskType];
    if (!make) return null;

    const pool = previewPool(taskType, exemplars);
    items = pickNonConsecutive(pool, count ?? pool.length)
      .map(make)
      .filter((it): it is SessionItem => it !== null);
  }

  if (items.length === 0) return null;
  return {
    sessionId: `preview-${Date.now()}`,
    featureId,
    featureName: feature.display_name,
    items,
    template: getSessionTemplate(),
  };
}

/** One exemplar's computed answer keys, for eyeballing a feature without playing it. */
export interface AnswerKeyRow {
  exemplarId: string;
  surfaceForm: string;
  lemma: string;
  /** Null when the form is excluded from the subject task. */
  personAnswer: string | null;
  /** True when `person` was unrecognised and silently fell back — an authoring error. */
  personFallback: boolean;
  /** Null when the (tense, aspect) pair cannot be graded. */
  timeAnswer: string | null;
  meaning: string;
  contrasts: string[];
}

export function previewAnswerKeys(featureId: string): AnswerKeyRow[] {
  const loaded = loadFeature(featureId);
  if (!loaded) return [];

  return loaded.exemplars.map(ex => {
    const eligible = subjectEligible(ex);
    const keyed    = PERSON_ANSWER[String(ex.morphology.person)];
    return {
      exemplarId:     ex.exemplar_id,
      surfaceForm:    ex.surface_form,
      lemma:          ex.lemma,
      personAnswer:   eligible ? (keyed ?? 'He / she') : null,
      personFallback: eligible && !keyed,
      timeAnswer:     timeAnswerFor(ex.morphology),
      meaning:        meaningOf(ex),
      contrasts:      ex.contrasts,
    };
  });
}

// ─── scoreResponse ────────────────────────────────────────────────────────────

/**
 * Scores one response, logs it, and diagnoses processing errors.
 *
 * Diagnosis is data-driven: it walks the feature's `error_references` and matches the
 * error's `symptom` against the task type, so no linguistic knowledge is hardcoded.
 */
export interface ScoreOptions {
  userId?: string;
  /**
   * False in the sandbox. Nothing is written to the session log, so a response there
   * cannot become warm-up material or count toward a phase's first-data seeding.
   */
  log?: boolean;
}

export function scoreResponse(
  item: SessionItem,
  response: string,
  responseMs: number,
  opts: ScoreOptions = {},
): ScoredResponse {
  const { userId = USER, log = true } = opts;
  const correct = response === item.correctAnswer;

  if (log) {
    getMorphDb().runSync(
      `INSERT INTO morphology_session_log
         (user_id, feature_id, task_type, exemplar_id, discourse_id, response, correct, response_ms)
       VALUES (?,?,?,?,?,?,?,?)`,
      [userId, item.featureId, item.taskType, item.exemplarId ?? null,
       item.discourseId ?? null, response, correct ? 1 : 0, Math.round(responseMs)],
    );
  }

  if (correct) return { correct, correctAnswer: item.correctAnswer, meaning: item.meaning, errors: [], interventions: [] };

  const feature = dbGetFeature(item.featureId);
  const defs    = dbGetErrors(feature?.error_references ?? []);

  // Which error kinds a given task can evidence.
  const relevant: Record<string, string[]> = {
    task_structured_input_subject: ['pronoun', 'subject', 'person'],
    task_processing_speed:         ['pronoun', 'subject', 'person'],
    task_structured_input_time:    ['lexical', 'time', 'tense', 'adverb'],
    task_audio_contrast:           ['stress', 'audio', 'phon'],
    task_reconstruction:           ['stress', 'audio', 'phon'],
    task_discourse:                ['discourse', 'lexical', 'time'],
  };
  const keys = relevant[item.taskType] ?? [];

  const errors: string[] = [];
  const interventions: string[] = [];
  for (const def of defs) {
    const haystack = `${def.error_id} ${def.name} ${def.symptom}`.toLowerCase();
    if (keys.some(k => haystack.includes(k))) {
      errors.push(def.error_id);
      interventions.push(...def.interventions);
    }
  }

  return {
    correct,
    correctAnswer: item.correctAnswer,
    meaning: item.meaning,
    errors,
    interventions: [...new Set(interventions)],
  };
}

// ─── updateLearnerState ───────────────────────────────────────────────────────

export interface SessionResults {
  /** Per-phase tallies gathered by the session screen. */
  structured: { correct: number; total: number };
  discourse:  { correct: number; total: number };
  audio:      { correct: number; total: number };
  reconstruction: { correct: number; total: number };
  averageResponseMs: number;
  /** featureId → times confused, for the confusion map. */
  confusions?: Record<string, number>;
}

const ratio = (c: number, t: number, fallback: number) => (t > 0 ? c / t : fallback);
/** 70% previous, 30% this session — but the first data a phase ever sees takes the raw value. */
const blend = (prev: number, next: number, hadPrior: boolean) => (hadPrior ? prev * 0.7 + next * 0.3 : next);

/** Task types whose responses accumulate into each phase accuracy. */
const PHASE_TASKS = {
  structured:     ['task_structured_input_subject', 'task_structured_input_time', 'task_processing_speed'],
  discourse:      ['task_discourse'],
  audio:          ['task_audio_contrast'],
  reconstruction: ['task_reconstruction'],
} as const;

/**
 * Whether a phase produced data before the session now being recorded.
 *
 * Seeding is per phase, not per feature. A phase gated behind an earlier one sees its
 * first data long after `sessions_completed` has passed zero, so blending it up from
 * zero costs seven flawless sessions to cross a 0.90 gate — which reads to the learner
 * as a phase that never unlocks, and is what kept audio and reconstruction pinned at 0.
 *
 * `scoreResponse` has already logged this session's responses by the time the state is
 * updated, so the current session's own count is subtracted rather than tracked
 * separately in the learner state.
 */
function phaseHadPrior(
  userId: string,
  featureId: string,
  phase: keyof typeof PHASE_TASKS,
  thisSession: number,
): boolean {
  const types = PHASE_TASKS[phase];
  const marks = types.map(() => '?').join(',');
  const row = getMorphDb().getFirstSync(
    `SELECT COUNT(*) AS n FROM morphology_session_log
      WHERE user_id = ? AND feature_id = ? AND task_type IN (${marks})`,
    [userId, featureId, ...types],
  ) as { n: number } | null;
  return Number(row?.n ?? 0) - thisSession > 0;
}

function reviewIntervalDays(accuracy: number, responseMs: number): number {
  if (accuracy >= 0.90) return responseMs <= 1500 ? 3 : 1;
  if (accuracy >= 0.70) return 1;
  return 0; // same day — needs immediate reinforcement
}

export function updateLearnerState(
  featureId: string,
  results: SessionResults,
  userId = USER,
): LearnerState {
  const prev    = getLearnerState(featureId, userId);
  const feature = dbGetFeature(featureId);
  const th      = feature ? thresholdsFor(feature) : DEFAULT_MASTERY;
  const hadPrior = prev.sessions_completed > 0;

  const seen = (phase: keyof typeof PHASE_TASKS, thisSession: number) =>
    phaseHadPrior(userId, featureId, phase, thisSession);

  const next: LearnerState = {
    ...prev,
    structured_input_accuracy: blend(prev.structured_input_accuracy, ratio(results.structured.correct, results.structured.total, prev.structured_input_accuracy), seen('structured', results.structured.total)),
    discourse_accuracy:        blend(prev.discourse_accuracy,        ratio(results.discourse.correct, results.discourse.total, prev.discourse_accuracy), seen('discourse', results.discourse.total)),
    audio_accuracy:            blend(prev.audio_accuracy,            ratio(results.audio.correct, results.audio.total, prev.audio_accuracy), seen('audio', results.audio.total)),
    reconstruction_accuracy:   blend(prev.reconstruction_accuracy,   ratio(results.reconstruction.correct, results.reconstruction.total, prev.reconstruction_accuracy), seen('reconstruction', results.reconstruction.total)),
    average_response_ms:       blend(prev.average_response_ms,       results.averageResponseMs, hadPrior),
    confusion_map:             { ...prev.confusion_map, ...(results.confusions ?? {}) },
    sessions_completed:        prev.sessions_completed + 1,
    last_session_at:           new Date().toISOString(),
  };

  // available → developing on first completed session.
  if (next.status === 'locked' || next.status === 'available') next.status = 'developing';

  const mastered = next.structured_input_accuracy >= th.structured_input_accuracy
                && next.audio_accuracy            >= th.audio_accuracy
                && next.average_response_ms       <= th.average_response_ms;
  if (mastered) next.status = 'mastered';

  const days = reviewIntervalDays(next.structured_input_accuracy, next.average_response_ms);
  const due  = new Date();
  due.setDate(due.getDate() + days);
  next.next_review_at = due.toISOString();

  saveLearnerState(next);

  // Mastery opens every downstream feature.
  if (mastered && feature) {
    for (const id of feature.developmental_stage.unlocks) {
      const s = getLearnerState(id, userId);
      if (s.status === 'locked') saveLearnerState({ ...s, status: 'available' });
    }
  }

  return next;
}

// ─── getFeatureQueue ──────────────────────────────────────────────────────────

/**
 * All features by developmental stage, with soft-gate advice. Features with unmet
 * prerequisites are never excluded — they carry a `recommended_first` list instead.
 */
export function getFeatureQueue(userId = USER): FeatureQueueRow[] {
  const features = dbGetFeatures();
  const byId = new Map(features.map(f => [f.feature_id, f]));
  const today = new Date().toISOString();

  return features.map(feature => {
    const state = getLearnerState(feature.feature_id, userId);
    const unmet = feature.developmental_stage.prerequisites.filter(pid => {
      const st = getLearnerState(pid, userId).status;
      return st === 'locked' || st === 'available';
    });

    // A stage-1 feature with no prerequisites is immediately available.
    if (state.status === 'locked' && unmet.length === 0) state.status = 'available';

    return {
      feature,
      state,
      prerequisitesMet: unmet.length === 0,
      recommended_first: unmet.map(pid => byId.get(pid)?.display_name ?? pid),
      dueForReview: !!state.next_review_at && state.next_review_at <= today
                    && state.sessions_completed > 0,
    };
  });
}
