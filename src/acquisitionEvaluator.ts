import { gradeFromVerdict, type Grade } from './fsrs';
import { DEFAULT_TARGET_MS, type TaskType } from './acquisitionConstants';
import type { AcqConstruction } from './acquisitionDb';

/**
 * Response scoring for every acquisition task type.
 *
 * All comparison happens on normalised strings. Accent and punctuation differences are
 * not what these exercises test — a learner who types "esta embarazada" has retrieved
 * the word, and marking that wrong teaches typing, not Spanish. Genuine orthographic
 * accuracy is captured separately as `orthographicErrorRate` rather than by failing
 * the item.
 */

export type Verdict = 'correct' | 'typo' | 'incorrect';

export interface EvalResult {
  verdict: Verdict;
  grade: Grade;
  responseMs: number;
  normalisedResponse: string;
  /** Typed responses only — edit distance as a fraction of the longer string. */
  orthographicErrorRate?: number;
  /** Speech responses only — 1 − text similarity, a proxy for pronunciation accuracy. */
  phonologicalErrorRate?: number;
}

// ─── Normalisation ────────────────────────────────────────────────────────────

/** Strips accents, punctuation, case and repeated whitespace. */
export function normalise(text: string): string {
  return text
    .trim()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[¿¡.,!?;:…"'()]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

// ─── Similarity ───────────────────────────────────────────────────────────────

/** Levenshtein edit distance, iterative with a single row of state. */
export function levenshtein(a: string, b: string): number {
  if (a === b) return 0;
  if (a.length === 0) return b.length;
  if (b.length === 0) return a.length;

  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const curr = [i];
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      curr[j] = Math.min(curr[j - 1]! + 1, prev[j]! + 1, prev[j - 1]! + cost);
    }
    prev = curr;
  }
  return prev[b.length]!;
}

/** 1 = identical, 0 = nothing in common. */
export function similarity(a: string, b: string): number {
  const longest = Math.max(a.length, b.length);
  if (longest === 0) return 1;
  return 1 - levenshtein(a, b) / longest;
}

function errorRate(a: string, b: string): number {
  const longest = Math.max(a.length, b.length);
  return longest === 0 ? 0 : levenshtein(a, b) / longest;
}

// ─── Thresholds ───────────────────────────────────────────────────────────────

/**
 * Similarity at or above which a wrong answer counts as a typo rather than a failure,
 * per task family.
 *
 * Morphology is stricter than general typing: the whole point of a conjugation item is
 * the ending, so a near-miss there is usually a real morphological error. Speech is
 * looser in both directions because the transcript is an approximation of what was said.
 */
const TYPO_THRESHOLD: Partial<Record<TaskType, number>> = {
  reverse_translation:   0.78,
  audio_transcription:   0.78,
  sentence_completion:   0.78,
  chunk_completion:      0.78,
  collocation_retrieval: 0.78,
  conjugation_retrieval: 0.80,
  agreement_retrieval:   0.80,
};

const SPEECH_CORRECT = 0.75;
const SPEECH_TYPO    = 0.55;

// ─── Target resolution ────────────────────────────────────────────────────────

/** Every acceptable answer for a task, already normalised. */
export function acceptableAnswers(
  taskType: TaskType,
  construction: AcqConstruction,
  context?: { targetForm?: string; expectedCompletion?: string; exampleSpanish?: string },
): string[] {
  const out: string[] = [];

  switch (taskType) {
    case 'meaning_recall':
    case 'listening_comprehension':
      if (construction.translationPrimary) out.push(construction.translationPrimary);
      out.push(...construction.translationAlternatives);
      break;

    case 'reverse_translation':
    case 'audio_transcription':
      out.push(construction.surfaceForm);
      if (construction.lemma) out.push(construction.lemma);
      break;

    case 'sentence_completion':
      // Scored against the target word alone, never the whole sentence.
      out.push(context?.targetForm ?? construction.surfaceForm);
      break;

    case 'chunk_completion':
    case 'collocation_retrieval':
      if (context?.expectedCompletion) out.push(context.expectedCompletion);
      break;

    case 'conjugation_retrieval':
    case 'agreement_retrieval':
      if (context?.targetForm) out.push(context.targetForm);
      break;

    case 'sentence_production':
      if (context?.exampleSpanish) out.push(context.exampleSpanish);
      break;
  }

  return out.filter(Boolean).map(normalise);
}

// ─── Evaluation ───────────────────────────────────────────────────────────────

export interface EvaluateInput {
  taskType: TaskType;
  construction: AcqConstruction;
  /** What the learner typed, selected, or said. */
  response: string;
  responseMs: number;
  /** Multiple choice tasks pass the chosen option; scoring is exact against the key. */
  isMultipleChoice?: boolean;
  targetForm?: string;
  expectedCompletion?: string;
  exampleSpanish?: string;
  targetMs?: number;
}

/**
 * Scores one response.
 *
 * Multiple-choice tasks are all-or-nothing — there is no partial credit for tapping the
 * wrong tile. Typed and spoken tasks fall back to edit distance, and record an error
 * rate alongside the verdict so the dashboard can surface which items are drifting
 * orthographically or phonologically even while still being marked correct.
 */
export function evaluateResponse(input: EvaluateInput): EvalResult {
  const {
    taskType, construction, response, responseMs,
    isMultipleChoice, targetForm, expectedCompletion, exampleSpanish,
    targetMs = DEFAULT_TARGET_MS,
  } = input;

  const normalisedResponse = normalise(response);
  const targets = acceptableAnswers(taskType, construction, {
    targetForm, expectedCompletion, exampleSpanish,
  });

  const finish = (verdict: Verdict, extra: Partial<EvalResult> = {}): EvalResult => ({
    verdict,
    grade: gradeFromVerdict(verdict, responseMs, targetMs),
    responseMs,
    normalisedResponse,
    ...extra,
  });

  // Nothing to compare against — an authoring gap, not a learner failure. Grade it as a
  // lapse so the item resurfaces rather than silently passing.
  if (targets.length === 0) return finish('incorrect');

  if (isMultipleChoice) {
    return finish(targets.includes(normalisedResponse) ? 'correct' : 'incorrect');
  }

  // Best match across all acceptable answers.
  let best = targets[0]!;
  let bestSimilarity = -1;
  for (const target of targets) {
    const s = similarity(normalisedResponse, target);
    if (s > bestSimilarity) { bestSimilarity = s; best = target; }
  }

  if (taskType === 'sentence_production') {
    const rate = 1 - bestSimilarity;
    const verdict: Verdict =
      bestSimilarity >= SPEECH_CORRECT ? 'correct'
      : bestSimilarity >= SPEECH_TYPO  ? 'typo'
      : 'incorrect';
    return finish(verdict, { phonologicalErrorRate: rate });
  }

  const orthographicErrorRate = errorRate(normalisedResponse, best);
  const threshold = TYPO_THRESHOLD[taskType] ?? 0.78;

  const verdict: Verdict =
    normalisedResponse === best   ? 'correct'
    : bestSimilarity >= threshold ? 'typo'
    : 'incorrect';

  return finish(verdict, { orthographicErrorRate });
}

// ─── Distractors ──────────────────────────────────────────────────────────────

/**
 * Builds options for a multiple-choice task.
 *
 * Distractors come from other constructions' translations so they are plausible rather
 * than absurd; a learner who can eliminate three nonsense options has demonstrated
 * nothing.
 */
export function buildChoices(
  correct: string,
  distractorPool: string[],
  count = 4,
): string[] {
  const seen = new Set([normalise(correct)]);
  const picked: string[] = [];

  for (const candidate of shuffleArray(distractorPool)) {
    if (picked.length >= count - 1) break;
    const key = normalise(candidate);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    picked.push(candidate);
  }

  return shuffleArray([correct, ...picked]);
}

function shuffleArray<T>(arr: T[]): T[] {
  const out = [...arr];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [out[i], out[j]] = [out[j]!, out[i]!];
  }
  return out;
}

/** Strips bracketed notes so TTS does not read them aloud. */
export function cleanForSpeech(text: string): string {
  return text
    .replace(/\(.*?\)/g, '')
    .replace(/\[.*?\]/g, '')
    .replace(/\s{2,}/g, ' ')
    .trim();
}
