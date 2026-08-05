/**
 * FSRS-5 — Free Spaced Repetition Scheduler.
 *
 * Deliberately independent of `src/engine.ts`, which implements SM-2 for the original
 * vocabulary system. There are no ease factors and no fixed interval ladder here. FSRS
 * tracks three state variables per memory and derives the interval from a forgetting
 * curve:
 *
 *   difficulty     (D) 1–10, intrinsic resistance to retention
 *   stability      (S) days until retrievability decays to 0.9
 *   retrievability (R) current probability of recall, 0–1
 *
 * The weights below are the published FSRS-5 defaults. They are fixed constants, not
 * configuration — changing one silently rescales every interval in the database.
 */

/** Published FSRS-5 default parameters, w0 … w18. */
const W = [
  0.40255, 1.18385, 3.173, 15.69105,
  7.1949, 0.5345, 1.4604, 0.0046,
  1.54575, 0.1192, 1.01925, 1.9395,
  0.11, 0.29605, 2.2698, 0.2315,
  2.9898, 0.51655, 0.6621,
] as const;

export const DECAY = -0.5;
export const FACTOR = 19 / 81;

/** Target recall probability at the moment a review comes due. */
export const REQUEST_RETENTION = 0.9;

const MIN_STABILITY = 0.01;
const MAX_STABILITY = 36500; // 100 years — keeps intervals finite
const clampD = (d: number) => Math.min(10, Math.max(1, d));
const clampS = (s: number) => Math.min(MAX_STABILITY, Math.max(MIN_STABILITY, s));

/** 1 = again, 2 = hard, 3 = good, 4 = easy. */
export type Grade = 1 | 2 | 3 | 4;

export interface FsrsState {
  difficulty: number;
  stability: number;
  retrievability: number;
}

/**
 * Probability of recall after `daysSinceReview` days at the given stability.
 *
 *   R(t, S) = (1 + FACTOR · t / S) ^ DECAY
 */
export function computeRetrievability(stability: number, daysSinceReview: number): number {
  const s = clampS(stability);
  const t = Math.max(0, daysSinceReview);
  return Math.pow(1 + (FACTOR * t) / s, DECAY);
}

/** Days until retrievability decays from 1 to REQUEST_RETENTION. */
export function intervalFromStability(stability: number, requestRetention = REQUEST_RETENTION): number {
  const s = clampS(stability);
  return (s / FACTOR) * (Math.pow(requestRetention, 1 / DECAY) - 1);
}

/** Initial stability for a first review graded G — simply w[G-1]. */
function initialStability(grade: Grade): number {
  return clampS(W[grade - 1]!);
}

/** Initial difficulty for a first review graded G. */
function initialDifficulty(grade: Grade): number {
  return clampD(W[4]! - Math.exp(W[5]! * (grade - 1)) + 1);
}

/**
 * Difficulty after a review, with mean reversion toward the difficulty an "easy" first
 * review would have produced. Without the reversion term, difficulty ratchets upward and
 * never recovers from a bad run.
 */
function nextDifficulty(difficulty: number, grade: Grade): number {
  const delta   = -W[6]! * (grade - 3);
  const damped  = difficulty + delta * ((10 - difficulty) / 9);
  const reverted = W[7]! * initialDifficulty(4) + (1 - W[7]!) * damped;
  return clampD(reverted);
}

/** Stability after a successful review (grade ≥ 2). */
function stabilityAfterRecall(difficulty: number, stability: number, retrievability: number, grade: Grade): number {
  const hardPenalty  = grade === 2 ? W[15]! : 1;
  const easyBonus    = grade === 4 ? W[16]! : 1;
  const growth =
    Math.exp(W[8]!) *
    (11 - difficulty) *
    Math.pow(stability, -W[9]!) *
    (Math.exp(W[10]! * (1 - retrievability)) - 1) *
    hardPenalty *
    easyBonus;
  return clampS(stability * (1 + growth));
}

/**
 * Stability after a lapse (grade 1).
 *
 * FSRS-5 caps this at the pre-lapse stability: forgetting an item must never be
 * rewarded with a longer interval than remembering it would have earned.
 */
function stabilityAfterLapse(difficulty: number, stability: number, retrievability: number): number {
  const postLapse =
    W[11]! *
    Math.pow(difficulty, -W[12]!) *
    (Math.pow(stability + 1, W[13]!) - 1) *
    Math.exp(W[14]! * (1 - retrievability));
  return clampS(Math.min(postLapse, stability));
}

/**
 * Advances one memory component by a single review.
 *
 * A component whose stability is still at its seeded value and has never been reviewed
 * is treated as a first review, so the FSRS initial-stability curve applies rather than
 * the growth curve.
 */
export function computeNextState(
  current: FsrsState,
  grade: Grade,
  opts: { isFirstReview?: boolean } = {},
): { difficulty: number; stability: number; retrievability: number; nextReviewDays: number } {
  const first = opts.isFirstReview === true;

  const difficulty = first
    ? initialDifficulty(grade)
    : nextDifficulty(current.difficulty, grade);

  const stability = first
    ? initialStability(grade)
    : grade === 1
      ? stabilityAfterLapse(current.difficulty, current.stability, current.retrievability)
      : stabilityAfterRecall(current.difficulty, current.stability, current.retrievability, grade);

  return {
    difficulty,
    stability,
    // A review resets recall probability to 1; it decays from here.
    retrievability: 1,
    nextReviewDays: Math.max(0.02, intervalFromStability(stability)),
  };
}

/**
 * Maps an evaluated response onto an FSRS grade.
 *
 * Speed only separates 'easy' from 'good'. A slow correct answer is still correct — it
 * just earns a shorter interval, which is exactly what a struggling retrieval deserves.
 */
export function gradeFromVerdict(
  verdict: 'correct' | 'typo' | 'incorrect',
  responseMs: number,
  targetMs = 3000,
): Grade {
  if (verdict === 'incorrect') return 1;
  if (verdict === 'typo') return 2;
  return responseMs <= targetMs ? 4 : 3;
}
