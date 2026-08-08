import {
  getAcqDb, getConstruction, getComponentStates, getComponent, getAllComponents,
  createComponent, updateComponentState, getExamples, getChunkComponents, logResponse,
  getBoolSetting,
  type AcqComponent, type AcqConstruction, type AcqExample,
} from './acquisitionDb';
import {
  BAYESIAN_TRANSFER, COMPONENT_TYPES, DORMANCY_TRIGGER, DORMANT_REVIEW_MONTHS,
  NON_INFLECTING, REACTIVATION_THRESHOLD, SESSION_DEFAULTS, UNLOCK_THRESHOLDS,
  type ComponentType, type LifecycleState, type TaskType,
} from './acquisitionConstants';
import { computeNextState, computeRetrievability, gradeFromVerdict, intervalFromStability } from './fsrs';
import type { Verdict } from './acquisitionEvaluator';

/**
 * Vocabulary Acquisition scheduler.
 *
 * Each construction carries up to six memory components, every one with its own FSRS
 * state and its own review date. Components are not rows-that-exist-but-are-locked: a
 * component is absent until its prerequisites are met, and `checkUnlocks` creates it.
 * That distinction matters throughout — "absent" is the locked state.
 */

// ─── Date helpers ─────────────────────────────────────────────────────────────

const isoNow = () => new Date().toISOString();

function addDays(from: Date, days: number): Date {
  const d = new Date(from);
  d.setTime(d.getTime() + days * 86_400_000);
  return d;
}

function addMonths(from: Date, months: number): Date {
  const d = new Date(from);
  d.setMonth(d.getMonth() + months);
  return d;
}

function daysBetween(fromIso: string, toIso: string): number {
  const ms = new Date(toIso).getTime() - new Date(fromIso).getTime();
  return Math.max(0, ms / 86_400_000);
}

// ─── Retrievability sweep ─────────────────────────────────────────────────────

/**
 * Recomputes retrievability for every active component, then applies dormancy and
 * reactivation. Run once when the Learn tab mounts, before building a session.
 *
 * Retrievability is stored rather than derived on read because the unlock thresholds
 * compare against it, and a stale value would gate a component on how long ago the app
 * was last opened.
 */
export function computeRetrievabilityForAll(): void {
  const now = isoNow();
  const components = getAllComponents();

  for (const c of components) {
    if (c.lifecycleState !== 'learning' && c.lifecycleState !== 'review') continue;

    const since = c.lastReviewedAt ?? c.createdAt ?? now;
    const r = computeRetrievability(c.stability, daysBetween(since, now));

    // Dormancy: a memory this stable and this fresh does not need active scheduling.
    if (c.stability >= DORMANCY_TRIGGER.stability_days_min && r >= DORMANCY_TRIGGER.retrievability_min) {
      const base = new Date();
      updateComponentState(c.constructionId, c.componentType, {
        retrievability: r,
        lifecycleState: 'dormant',
        dormantReviewDates: DORMANT_REVIEW_MONTHS.map(m => addMonths(base, m).toISOString()),
        nextReviewAt: addMonths(base, DORMANT_REVIEW_MONTHS[0]!).toISOString(),
      });
      continue;
    }

    updateComponentState(c.constructionId, c.componentType, { retrievability: r });
  }

  applyReactivation();
}

/**
 * Wakes dormant components when a sibling component of the same construction weakens.
 *
 * The six components describe one word. If its usage or morphology has decayed, the
 * semantic memory that was parked as dormant is no longer safe to leave unscheduled —
 * the construction as a whole is slipping.
 */
function applyReactivation(): void {
  const byConstruction = new Map<string, AcqComponent[]>();
  for (const c of getAllComponents()) {
    const list = byConstruction.get(c.constructionId) ?? [];
    list.push(c);
    byConstruction.set(c.constructionId, list);
  }

  for (const [constructionId, components] of byConstruction) {
    const dormant = components.filter(c => c.lifecycleState === 'dormant');
    if (dormant.length === 0) continue;

    const weakSibling = components.some(
      c => c.lifecycleState !== 'dormant' && c.retrievability < REACTIVATION_THRESHOLD,
    );
    if (!weakSibling) continue;

    for (const c of dormant) {
      updateComponentState(constructionId, c.componentType, {
        lifecycleState: 'review',
        nextReviewAt: isoNow(),
      });
    }
  }
}

// ─── Unlocks ──────────────────────────────────────────────────────────────────

/**
 * Retrievability that counts as *evidence* for an unlock gate.
 *
 * A component seeded by the importer starts at retrievability 1.0 — that is FSRS's
 * "just presented", not a demonstrated recall. Gating on the raw value would unlock
 * receptive, orthographic and morphological for every construction the moment it is
 * imported, collapsing the whole progressive-unlock design into a single step. A
 * prerequisite must have been reviewed at least once before it can open anything.
 */
const demonstratedRetrievability = (
  components: Partial<Record<ComponentType, AcqComponent>>,
  type: ComponentType,
): number => {
  const c = components[type];
  if (!c || c.totalReviews === 0) return 0;
  return c.retrievability;
};

/**
 * Creates any component whose prerequisites are now met.
 *
 * Called after every review and after every import batch — the latter because a batch
 * may add a word whose prerequisites were already satisfied by an earlier import.
 */
export function checkUnlocks(constructionId: string): ComponentType[] {
  const construction = getConstruction(constructionId);
  if (!construction) return [];

  const components = getComponentStates(constructionId);
  const overrides  = construction.unlockOverrides ?? {};
  const unlocked: ComponentType[] = [];

  const isAbsent = (type: ComponentType) => !components[type];
  const threshold = (key: string, fallback: number) => overrides[key] ?? fallback;

  const unlock = (type: ComponentType) => {
    createComponent(constructionId, type, 'learning');
    unlocked.push(type);
  };

  if (isAbsent('receptive_phonological') &&
      demonstratedRetrievability(components, 'semantic') >=
        threshold('receptive_phonological', UNLOCK_THRESHOLDS.receptive_phonological.semantic)) {
    unlock('receptive_phonological');
  }

  if (isAbsent('productive_phonological') &&
      demonstratedRetrievability(components, 'receptive_phonological') >=
        threshold('productive_phonological', UNLOCK_THRESHOLDS.productive_phonological.receptive_phonological)) {
    unlock('productive_phonological');
  }

  if (isAbsent('orthographic') &&
      demonstratedRetrievability(components, 'semantic') >=
        threshold('orthographic', UNLOCK_THRESHOLDS.orthographic.semantic)) {
    unlock('orthographic');
  }

  // Chunks and discourse markers have no paradigm to inflect, so morphology never opens.
  if (isAbsent('morphological') &&
      !NON_INFLECTING.includes(construction.constructionType) &&
      demonstratedRetrievability(components, 'semantic') >=
        threshold('morphological', UNLOCK_THRESHOLDS.morphological.semantic)) {
    unlock('morphological');
  }

  if (isAbsent('usage') &&
      demonstratedRetrievability(components, 'semantic') >= threshold('usage', UNLOCK_THRESHOLDS.usage.semantic) &&
      demonstratedRetrievability(components, 'morphological') >= UNLOCK_THRESHOLDS.usage.morphological &&
      demonstratedRetrievability(components, 'receptive_phonological') >= UNLOCK_THRESHOLDS.usage.receptive_phonological) {
    unlock('usage');
  }

  return unlocked;
}

// ─── Task selection ───────────────────────────────────────────────────────────

const PRIMARY_TASK: Record<ComponentType, TaskType> = {
  semantic:                'meaning_recall',
  receptive_phonological:  'listening_comprehension',
  orthographic:            'audio_transcription',
  productive_phonological: 'sentence_production',
  morphological:           'conjugation_retrieval',
  usage:                   'sentence_completion',
};

/** Fallbacks tried in order when the primary task is excluded for this construction. */
const TASK_FALLBACKS: Record<ComponentType, TaskType[]> = {
  semantic:                ['meaning_recall', 'reverse_translation', 'listening_comprehension'],
  receptive_phonological:  ['listening_comprehension', 'audio_transcription', 'meaning_recall'],
  orthographic:            ['audio_transcription', 'reverse_translation', 'sentence_completion'],
  productive_phonological: ['sentence_production', 'audio_transcription', 'listening_comprehension'],
  morphological:           ['conjugation_retrieval', 'agreement_retrieval', 'sentence_completion'],
  usage:                   ['sentence_completion', 'collocation_retrieval', 'chunk_completion', 'reverse_translation'],
};

/**
 * Picks the exercise for one component of one construction.
 *
 * Three filters, narrowest last: the construction's own `retrieval_types` allowlist, the
 * structural rules for its type, and finally the component's ordered preferences.
 */
export function selectTaskType(construction: AcqConstruction, componentType: ComponentType): TaskType {
  const allowed = new Set<TaskType>(
    construction.retrievalTypes.length > 0 ? construction.retrievalTypes : [],
  );
  const hasAllowlist = allowed.size > 0;

  const structurallyValid = (task: TaskType): boolean => {
    const type = construction.constructionType;

    // Nothing to inflect.
    if (NON_INFLECTING.includes(type) && (task === 'conjugation_retrieval' || task === 'agreement_retrieval')) {
      return false;
    }
    // A true cognate is already known by sight; only its sound and spelling need work.
    if (type === 'true_cognate' && !['listening_comprehension', 'audio_transcription', 'meaning_recall'].includes(task)) {
      return false;
    }
    // Tasks that need content the entry may not carry.
    if (task === 'collocation_retrieval' && construction.collocations.length === 0) return false;
    if ((task === 'conjugation_retrieval' || task === 'agreement_retrieval') &&
        Object.keys(construction.morphologicalForms).length === 0) return false;

    return true;
  };

  const usable = (task: TaskType) => (!hasAllowlist || allowed.has(task)) && structurallyValid(task);

  // Chunks and markers express usage by completing the fixed sequence.
  if (componentType === 'usage' && NON_INFLECTING.includes(construction.constructionType)) {
    if (usable('chunk_completion')) return 'chunk_completion';
  }

  const primary = PRIMARY_TASK[componentType];
  if (usable(primary)) return primary;

  for (const fallback of TASK_FALLBACKS[componentType]) {
    if (usable(fallback)) return fallback;
  }

  // Everything was excluded — meaning_recall always has a translation to work with.
  return 'meaning_recall';
}

// ─── Session builder ──────────────────────────────────────────────────────────

export interface SessionItem {
  /** Stable key for the renderer; a construction can appear more than once. */
  itemId: string;
  constructionId: string;
  componentType: ComponentType;
  taskType: TaskType;
  isNew: boolean;
  isWarmUp: boolean;
  /** True the first time this construction is ever shown — drives presentation mode. */
  isFirstPresentation: boolean;
  /**
   * A forced two-way choice between the real meaning and the false-friend trap meaning,
   * spliced in by the session screen after a false friend is missed. This is what
   * `mandatory_contrastive_retrieval` asks for: reading the warning is not enough, the
   * distinction has to be retrieved.
   */
  isContrastive?: boolean;
  construction: AcqConstruction;
  examples: AcqExample[];
  /**
   * Index into `examples` of the sentence this item should show. Assigned here rather
   * than at render time so the choice is made once, with the review history in hand,
   * and so repeat appearances within one session can be spread deliberately.
   */
  exampleIndex: number;
}

let _seq = 0;
const nextItemId = () => `acq-${Date.now()}-${_seq++}`;

/**
 * The examples a construction can legitimately be drilled on: those that actually
 * contain the target, falling back to the whole list when none do.
 *
 * The fallback matters. A construction whose sentences only ever use an inflected form —
 * `ser` appearing as *es* or *soy* — matches nothing literally, and without it every
 * such entry would be pinned to its first example no matter which index was chosen.
 */
export function examplePool(construction: AcqConstruction, examples: AcqExample[]): AcqExample[] {
  const needle = construction.lemma ?? construction.surfaceForm;
  const matching = examples.filter(e => findWholeWord(e.spanish, needle) >= 0);
  return matching.length > 0 ? matching : examples;
}

/**
 * True for letters and digits, including every accented character Spanish uses.
 *
 * JavaScript's `\b` is defined over `[A-Za-z0-9_]` alone, so it reports a word boundary
 * in the middle of "está" and treats "ñ" as a separator — useless for deciding where a
 * Spanish word ends. The explicit Latin-1 range covers á é í ó ú ñ ü in both cases, and
 * avoids Unicode property escapes and lookbehind, neither of which is dependable on
 * Hermes.
 */
const isWordChar = (ch: string | undefined): boolean =>
  ch !== undefined && /[0-9A-Za-zÀ-ÖØ-öø-ÿ]/.test(ch);

/**
 * Index of the first standalone occurrence of `target` in `sentence`, or -1.
 *
 * Standalone means not buried inside a longer word: looking for "la" in
 * "Ella cerró la ventana" finds the article, not the "la" inside "Ella". Multi-word
 * targets such as "tener que" work unchanged, since the whole phrase is matched at once.
 */
export function findWholeWord(sentence: string, target: string): number {
  const needle = target.trim().toLowerCase();
  if (!needle) return -1;

  const hay = sentence.toLowerCase();
  let from = 0;
  for (;;) {
    const i = hay.indexOf(needle, from);
    if (i < 0) return -1;
    if (!isWordChar(sentence[i - 1]) && !isWordChar(sentence[i + needle.length])) return i;
    from = i + 1;
  }
}

/**
 * Replaces the first standalone occurrence of `target` with `blank`.
 *
 * Returns null when the target does not appear as its own word, so callers can choose a
 * different prompt rather than present a sentence with nothing blanked out — which would
 * silently hand the learner the answer.
 */
export function blankWholeWord(sentence: string, target: string, blank = '______'): string | null {
  const t = target.trim();
  const i = findWholeWord(sentence, t);
  if (i < 0) return null;
  return sentence.slice(0, i) + blank + sentence.slice(i + t.length);
}

/**
 * Spreads the example across repeat appearances of one construction in a session.
 *
 * Two components of the same construction cycle on their own review counts, which often
 * land on the same sentence; nudging each later appearance along the pool means a
 * learner who meets "hay" three times in a session meets three different sentences.
 */
function spreadExamplesWithinSession(items: SessionItem[]): void {
  const seen = new Map<string, number>();
  for (const item of items) {
    const n = seen.get(item.constructionId) ?? 0;
    seen.set(item.constructionId, n + 1);
    if (n === 0) continue;

    const pool = examplePool(item.construction, item.examples);
    if (pool.length < 2) continue;

    const current = item.examples[item.exampleIndex];
    const at      = current ? Math.max(0, pool.indexOf(current)) : 0;
    const next    = pool[(at + n) % pool.length]!;
    item.exampleIndex = item.examples.indexOf(next);
  }
}

/** The only task that requires the microphone. */
export const isSpeechTask = (taskType: TaskType): boolean => taskType === 'sentence_production';

function toSessionItem(
  constructionId: string,
  componentType: ComponentType,
  flags: { isNew?: boolean; isWarmUp?: boolean; isFirstPresentation?: boolean; skipSpeech?: boolean } = {},
): SessionItem | null {
  const construction = getConstruction(constructionId);
  if (!construction) return null;

  const taskType = selectTaskType(construction, componentType);

  // With speaking turned off, the item is dropped rather than swapped for a typed task:
  // productive phonology is what this component measures, and substituting a keyboard
  // exercise would record spelling evidence against a pronunciation memory.
  if (flags.skipSpeech && isSpeechTask(taskType)) return null;

  // Cycle the example on the component's own review count, so repeat exposures walk the
  // whole authored set instead of pinning to the first. A never-reviewed component lands
  // on index 0 — the sentence the author chose to put first.
  const examples = getExamples(constructionId);
  const pool     = examplePool(construction, examples);
  const reviews  = getComponent(constructionId, componentType)?.totalReviews ?? 0;
  const chosen   = pool.length > 0 ? pool[reviews % pool.length] : undefined;

  return {
    itemId: nextItemId(),
    constructionId,
    componentType,
    taskType,
    isNew: flags.isNew ?? false,
    isWarmUp: flags.isWarmUp ?? false,
    isFirstPresentation: flags.isFirstPresentation ?? false,
    construction,
    examples,
    exampleIndex: chosen ? examples.indexOf(chosen) : 0,
  };
}

/**
 * Components that cannot be scheduled while speaking is turned off.
 *
 * Surfaced on the dashboard so a parked component reads as a deliberate choice rather
 * than progress mysteriously stalling.
 */
export function speechParkedCount(): number {
  if (!getBoolSetting('skip_speech_tasks')) return 0;
  const r = getAcqDb().getFirstSync(
    `SELECT COUNT(*) AS n FROM acq_memory_components
      WHERE component_type = 'productive_phonological'
        AND lifecycle_state IN ('learning','review')`,
  ) as { n: number } | null;
  return Number(r?.n ?? 0);
}

/**
 * Assembles a session: recent errors first, then what is due, then what is new.
 *
 * Warm-up leads because re-meeting a just-failed item while the failure is still recent
 * is where the correction lands. New items come last so a session never front-loads
 * unfamiliar material before the learner has warmed up.
 */
export function buildSession(): SessionItem[] {
  const db = getAcqDb();
  const skipSpeech = getBoolSetting('skip_speech_tasks');
  const items: SessionItem[] = [];
  const claimed = new Set<string>();
  const claim = (constructionId: string, componentType: ComponentType) => {
    const key = `${constructionId}:${componentType}`;
    if (claimed.has(key)) return false;
    claimed.add(key);
    return true;
  };

  // 1. Warm-up — the most recent incorrect responses across all constructions.
  const warmRows = db.getAllSync(
    `SELECT construction_id, component_type FROM acq_session_log
      WHERE correct = 0
      ORDER BY id DESC LIMIT ?`,
    [SESSION_DEFAULTS.warm_up_from_recent_errors * 4],
  ) as { construction_id: string; component_type: string }[];

  for (const row of warmRows) {
    if (items.length >= SESSION_DEFAULTS.warm_up_from_recent_errors) break;
    const componentType = row.component_type as ComponentType;
    if (!COMPONENT_TYPES.includes(componentType)) continue;
    // The component may have gone dormant, or the construction may have been removed.
    if (!getComponent(row.construction_id, componentType)) continue;
    if (!claim(row.construction_id, componentType)) continue;

    const item = toSessionItem(row.construction_id, componentType, { isWarmUp: true, skipSpeech });
    if (item) items.push(item);
  }

  // 2. Due reviews — soonest overdue first.
  //
  // Dormant components are included. They are not inactive, they are on the long
  // 12/24/48 month schedule, and excluding them here would mean those dates were written
  // at dormancy and then never acted on.
  const dueRows = db.getAllSync(
    `SELECT construction_id, component_type FROM acq_memory_components
      WHERE lifecycle_state IN ('learning','review','dormant')
        AND next_review_at IS NOT NULL
        AND next_review_at <= datetime('now')
        AND total_reviews > 0
      ORDER BY next_review_at ASC
      LIMIT ?`,
    [SESSION_DEFAULTS.review_items_per_session * 2],
  ) as { construction_id: string; component_type: string }[];

  let reviewCount = 0;
  for (const row of dueRows) {
    if (reviewCount >= SESSION_DEFAULTS.review_items_per_session) break;
    const componentType = row.component_type as ComponentType;
    if (!claim(row.construction_id, componentType)) continue;

    const item = toSessionItem(row.construction_id, componentType, { skipSpeech });
    if (item) { items.push(item); reviewCount++; }
  }

  // 3. New items — mandatory discourse markers first, then by corpus frequency.
  const newRows = db.getAllSync(
    `SELECT m.construction_id, m.component_type
       FROM acq_memory_components m
       JOIN acq_constructions c ON c.id = m.construction_id
      WHERE m.lifecycle_state = 'learning' AND m.total_reviews = 0
      ORDER BY c.discourse_marker_priority DESC, c.frequency_rank ASC
      LIMIT ?`,
    [SESSION_DEFAULTS.new_items_per_session * 3],
  ) as { construction_id: string; component_type: string }[];

  let newCount = 0;
  for (const row of newRows) {
    if (newCount >= SESSION_DEFAULTS.new_items_per_session) break;
    const componentType = row.component_type as ComponentType;
    if (!claim(row.construction_id, componentType)) continue;

    // First presentation only when nothing about this construction has been reviewed.
    const states = getComponentStates(row.construction_id);
    const everReviewed = Object.values(states).some(c => c.totalReviews > 0);

    const item = toSessionItem(row.construction_id, componentType, {
      isNew: true,
      isFirstPresentation: !everReviewed,
      skipSpeech,
    });
    if (item) { items.push(item); newCount++; }
  }

  spreadExamplesWithinSession(items);
  return items;
}

// ─── Bayesian transfer ────────────────────────────────────────────────────────

/**
 * Credits a chunk's component words when the chunk itself becomes durable.
 *
 * Knowing "tener que" as a unit is evidence about "tener" and "que" individually, so
 * their semantic memories get a small difficulty reduction and stability boost rather
 * than being scheduled as though the chunk had taught nothing.
 */
export function applyBayesianTransfer(chunkId: string): string[] {
  const touched: string[] = [];

  for (const link of getChunkComponents(chunkId)) {
    if (!link.resolved) continue;
    const semantic = getComponent(link.componentId, 'semantic');
    if (!semantic) continue;

    updateComponentState(link.componentId, 'semantic', {
      difficulty: Math.max(1, semantic.difficulty * BAYESIAN_TRANSFER.semantic_difficulty_multiplier),
      stability:  semantic.stability * BAYESIAN_TRANSFER.semantic_stability_multiplier,
    });

    logResponse({
      constructionId: link.componentId,
      componentType:  'semantic',
      taskType:       'bayesian_transfer',
      response:       chunkId,
      correct:        true,
      responseMs:     0,
    });
    touched.push(link.componentId);
  }

  return touched;
}

// ─── Review update ────────────────────────────────────────────────────────────

export interface ReviewOutcome {
  newlyUnlocked: ComponentType[];
  /** Set when a false friend was missed — the session inserts a contrastive item next. */
  contrastiveRequired: boolean;
  /** True cognate jumped straight to a long interval on its first correct recall. */
  cognateAccelerated: boolean;
  bayesianTransferTo: string[];
  nextReviewAt: string;
  stability: number;
}

/**
 * Records one answer and reschedules the component.
 *
 * Order matters: FSRS state is written before unlocks are checked, because an unlock
 * threshold reads the retrievability this review just produced.
 */
export function updateAfterReview(
  constructionId: string,
  componentType: ComponentType,
  verdict: Verdict,
  responseMs: number,
  taskType: TaskType,
  extra: {
    response?: string;
    orthographicErrorRate?: number;
    phonologicalErrorRate?: number;
    sessionId?: string;
  } = {},
): ReviewOutcome {
  const construction = getConstruction(constructionId);
  const current = getComponent(constructionId, componentType);

  if (!construction || !current) {
    return {
      newlyUnlocked: [], contrastiveRequired: false, cognateAccelerated: false,
      bayesianTransferTo: [], nextReviewAt: isoNow(), stability: 0,
    };
  }

  const wasFirstReview = current.totalReviews === 0;
  const grade = gradeFromVerdict(verdict, responseMs);
  const nextState = computeNextState(
    { difficulty: current.difficulty, stability: current.stability, retrievability: current.retrievability },
    grade,
    { isFirstReview: wasFirstReview },
  );

  let stability = nextState.stability;
  let cognateAccelerated = false;

  // A true cognate is already known through English; the initial short intervals would
  // be spent re-teaching something the learner can already recognise.
  if (construction.constructionType === 'true_cognate' &&
      componentType === 'semantic' && verdict === 'correct' && wasFirstReview) {
    stability = Math.max(stability, 7.0);
    cognateAccelerated = true;
  }

  const totalReviews = current.totalReviews + 1;
  const correctResponses = current.correctResponses + (verdict === 'incorrect' ? 0 : 1);
  const averageResponseMs = current.totalReviews === 0
    ? responseMs
    : (current.averageResponseMs * current.totalReviews + responseMs) / totalReviews;

  // Always derive the interval from the final stability, so cognate acceleration is
  // reflected in the schedule rather than only in the stored state.
  const now = new Date();
  const nextReviewAt = addDays(now, Math.max(0.02, intervalFromStability(stability))).toISOString();

  /**
   * A dormant component that is still being recalled stays dormant and simply steps to
   * the next rung of the 12/24/48 month ladder. A lapse drops it back into active review:
   * the memory is evidently no longer durable enough to be left unscheduled.
   */
  let lifecycleState: LifecycleState = totalReviews >= 1 ? 'review' : 'learning';
  let scheduledAt = nextReviewAt;
  let dormantDates = current.dormantReviewDates;

  if (current.lifecycleState === 'dormant') {
    if (verdict === 'incorrect') {
      lifecycleState = 'review';
      dormantDates = [];
    } else {
      lifecycleState = 'dormant';
      const upcoming = current.dormantReviewDates.find(d => new Date(d) > now);
      // Past the 48-month rung the ladder is exhausted; re-base from today so the
      // component keeps returning instead of falling out of the schedule for good.
      scheduledAt = upcoming
        ?? addMonths(now, DORMANT_REVIEW_MONTHS[DORMANT_REVIEW_MONTHS.length - 1]!).toISOString();
    }
  }

  updateComponentState(constructionId, componentType, {
    difficulty: nextState.difficulty,
    stability,
    retrievability: nextState.retrievability,
    lifecycleState,
    lastReviewedAt: now.toISOString(),
    nextReviewAt: scheduledAt,
    dormantReviewDates: dormantDates,
    totalReviews,
    correctResponses,
    averageResponseMs,
  });

  logResponse({
    sessionId: extra.sessionId ?? null,
    constructionId,
    componentType,
    taskType,
    response: extra.response ?? null,
    correct: verdict !== 'incorrect',
    responseMs,
    orthographicErrorRate: extra.orthographicErrorRate,
    phonologicalErrorRate: extra.phonologicalErrorRate,
  });

  const newlyUnlocked = checkUnlocks(constructionId);

  let bayesianTransferTo: string[] = [];
  if (construction.constructionType === 'chunk' && componentType === 'semantic' &&
      stability >= BAYESIAN_TRANSFER.chunk_stability_days_trigger) {
    bayesianTransferTo = applyBayesianTransfer(constructionId);
  }

  const contrastiveRequired =
    construction.constructionType === 'false_friend' &&
    componentType === 'semantic' &&
    verdict === 'incorrect';

  return {
    newlyUnlocked, contrastiveRequired, cognateAccelerated,
    bayesianTransferTo, nextReviewAt, stability,
  };
}

// ─── Dashboard aggregates ─────────────────────────────────────────────────────

export interface LifecycleBreakdown {
  learning: number; review: number; dormant: number; locked: number;
}

/**
 * Component counts by lifecycle state, split into words and chunks.
 *
 * `locked` counts components that do not exist yet — six per construction minus those
 * created — because absence is what locked means in this schema.
 */
export function lifecycleBreakdown(): { words: LifecycleBreakdown; chunks: LifecycleBreakdown } {
  const blank = (): LifecycleBreakdown => ({ learning: 0, review: 0, dormant: 0, locked: 0 });
  const words = blank();
  const chunks = blank();

  const rows = getAcqDb().getAllSync(
    `SELECT c.construction_type AS ctype, m.lifecycle_state AS state, COUNT(*) AS n
       FROM acq_memory_components m
       JOIN acq_constructions c ON c.id = m.construction_id
      GROUP BY c.construction_type, m.lifecycle_state`,
  ) as { ctype: string; state: string; n: number }[];

  for (const r of rows) {
    const bucket = NON_INFLECTING.includes(r.ctype as never) ? chunks : words;
    const state = r.state as keyof LifecycleBreakdown;
    if (state in bucket) bucket[state] += Number(r.n);
  }

  // Components that were never created are the locked ones.
  const totals = getAcqDb().getAllSync(
    `SELECT construction_type AS ctype, COUNT(*) AS n FROM acq_constructions GROUP BY construction_type`,
  ) as { ctype: string; n: number }[];

  for (const r of totals) {
    const bucket = NON_INFLECTING.includes(r.ctype as never) ? chunks : words;
    const possible = Number(r.n) * COMPONENT_TYPES.length;
    const created = bucket.learning + bucket.review + bucket.dormant;
    bucket.locked = Math.max(0, possible - created);
  }

  return { words, chunks };
}

/** Stability buckets for everything currently in review, in days. */
export function stabilityDistribution(): { label: string; count: number }[] {
  const buckets = [
    { label: '< 1d',    min: 0,   max: 1 },
    { label: '1–7d',    min: 1,   max: 7 },
    { label: '7–30d',   min: 7,   max: 30 },
    { label: '30–90d',  min: 30,  max: 90 },
    { label: '90–365d', min: 90,  max: 365 },
    { label: '> 365d',  min: 365, max: Infinity },
  ];
  const rows = getAcqDb().getAllSync(
    `SELECT stability FROM acq_memory_components WHERE lifecycle_state = 'review'`,
  ) as { stability: number }[];

  return buckets.map(b => ({
    label: b.label,
    count: rows.filter(r => Number(r.stability) >= b.min && Number(r.stability) < b.max).length,
  }));
}

/**
 * Rolling mean response time per component over the most recent sessions.
 *
 * Scoped by session rather than by a flat row count so a single long sitting cannot
 * dominate the average. Rows predating session tracking have a null session_id and are
 * excluded rather than lumped together as one enormous session.
 */
export function latencyByComponent(sessions = 7): { componentType: string; ms: number; n: number }[] {
  const rows = getAcqDb().getAllSync(
    `SELECT component_type, AVG(response_ms) AS ms, COUNT(*) AS n
       FROM acq_session_log
      WHERE task_type != 'bayesian_transfer'
        AND session_id IS NOT NULL
        AND session_id IN (
          SELECT session_id FROM acq_session_log
           WHERE session_id IS NOT NULL
           GROUP BY session_id ORDER BY MAX(id) DESC LIMIT ?
        )
      GROUP BY component_type`,
    [sessions],
  ) as { component_type: string; ms: number; n: number }[];
  return rows.map(r => ({ componentType: r.component_type, ms: Number(r.ms ?? 0), n: Number(r.n ?? 0) }));
}

/** Constructions with the worst pronunciation accuracy on spoken tasks. */
export function phonologicalHotspots(limit = 5): { surfaceForm: string; rate: number; n: number }[] {
  const rows = getAcqDb().getAllSync(
    `SELECT c.surface_form AS surface_form,
            AVG(l.phonological_error_rate) AS rate,
            COUNT(*) AS n
       FROM acq_session_log l
       JOIN acq_constructions c ON c.id = l.construction_id
      WHERE l.phonological_error_rate IS NOT NULL
      GROUP BY l.construction_id
      ORDER BY rate DESC
      LIMIT ?`,
    [limit],
  ) as { surface_form: string; rate: number; n: number }[];
  return rows.map(r => ({ surfaceForm: r.surface_form, rate: Number(r.rate ?? 0), n: Number(r.n ?? 0) }));
}

/** Listening accuracy over the last N sessions, oldest first. */
export function listeningTrend(sessions = 7): { label: string; accuracy: number; n: number }[] {
  const rows = getAcqDb().getAllSync(
    `SELECT session_id,
            MIN(date(created_at)) AS day,
            AVG(correct) AS accuracy,
            COUNT(*) AS n,
            MAX(id) AS last_id
       FROM acq_session_log
      WHERE task_type = 'listening_comprehension' AND session_id IS NOT NULL
      GROUP BY session_id
      ORDER BY last_id DESC
      LIMIT ?`,
    [sessions],
  ) as { session_id: string; day: string; accuracy: number; n: number }[];

  return rows
    .map(r => ({ label: String(r.day ?? '').slice(5), accuracy: Number(r.accuracy ?? 0), n: Number(r.n ?? 0) }))
    .reverse();
}

export function dueCount(): number {
  const r = getAcqDb().getFirstSync(
    `SELECT COUNT(*) AS n FROM acq_memory_components
      WHERE lifecycle_state IN ('learning','review')
        AND next_review_at IS NOT NULL AND next_review_at <= datetime('now')
        AND total_reviews > 0`,
  ) as { n: number } | null;
  return Number(r?.n ?? 0);
}
