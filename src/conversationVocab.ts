import { getAllEntries, updateSrs, addXp, logAnswer } from './vocab';
import { computeSrsUpdate, type VocabEntry } from './engine';
import { normalise } from './acquisitionEvaluator';

/**
 * Steering a conversation toward words the learner actually needs to review.
 *
 * Without this, conversation mode is a chatbot that happens to speak Spanish — pleasant,
 * but disconnected from the scheduler that decides what this learner should be seeing
 * today. Naming a handful of due words in the system prompt costs a few prompt tokens
 * and no extra generation, and turns the scene into targeted review.
 *
 * The reverse direction matters more. A learner who produces a word unprompted in
 * conversation has performed free recall with no cue on screen — stronger evidence of
 * retention than picking it out of four options. That deserves to move the SRS, and it
 * is why using a word here is scored the same way a typed answer is.
 */

/** How many words to put in front of the model. */
const TARGET_COUNT = 6;

/** Mirrors the session planner's weighting so both agree on what "urgent" means. */
const PRIORITY_MULT: Record<number, number> = { 5: 3.0, 4: 1.8, 3: 1.0, 2: 0.55, 1: 0.33 };

export interface TargetWord {
  entry: VocabEntry;
  es: string;
  en: string;
}

/**
 * Pick the words this conversation should try to elicit.
 *
 * Scored on three things: how overdue the word is, how weak recall is, and the learner's
 * own priority star. Words tagged for the scenario are preferred — a café scene that
 * keeps steering toward `el ordenador` is worse than one that quietly drops it — but the
 * tag match is a bonus rather than a filter, since most learners will not have enough
 * tagged vocabulary to fill a scene.
 */
export function selectTargetWords(scenarioTags: string[] = [], limit = TARGET_COUNT): TargetWord[] {
  const now = Date.now();
  const tags = scenarioTags.map(t => t.toLowerCase());

  const scored = getAllEntries()
    // Brand-new words have never been taught. Asking a learner to produce one in
    // conversation tests nothing and just leaves them stuck.
    .filter(e => e.state !== 'new')
    .map(entry => {
      const due = entry.nextReviewAt ? (now - Date.parse(entry.nextReviewAt)) / 86_400_000 : 0;
      const overdue = Math.max(0, due);
      const weakness = 1 - entry.recallStrength;
      const priority = PRIORITY_MULT[entry.priority] ?? 1;

      const relevant = [...entry.tags, ...entry.categories]
        .some(tag => tags.includes(String(tag).toLowerCase()));

      return {
        entry,
        score: (overdue + weakness * 2 + 0.5) * priority * (relevant ? 2 : 1),
      };
    })
    .sort((a, b) => b.score - a.score)
    .slice(0, limit);

  return scored.map(({ entry }) => ({ entry, es: entry.esLemma, en: entry.enLemma }));
}

/**
 * Which target words appear in a stretch of learner Spanish.
 *
 * Matching is on accent- and case-stripped text, consistent with how every other
 * exercise in the app scores: a learner who typed "la cuenta" without the accent has
 * retrieved the word, and this is not the place to test their keyboard.
 *
 * Whole-word only. Substring matching would credit `una` for every `una vez`, and worse,
 * credit short words like `es` against half the sentences in the language.
 */
export function detectUsedWords(text: string, targets: TargetWord[]): TargetWord[] {
  const haystack = normalise(text);
  if (!haystack) return [];

  return targets.filter(target => {
    const needle = normalise(target.es);
    if (!needle) return false;
    return containsWholeWord(haystack, needle);
  });
}

/**
 * Whole-word containment on already-normalised strings.
 *
 * Hand-rolled rather than a `RegExp` because the needle is learner data — a lemma
 * containing `(`, `?` or `.` would either throw or silently match the wrong thing once
 * interpolated into a pattern.
 */
function containsWholeWord(haystack: string, needle: string): boolean {
  let from = 0;
  for (;;) {
    const at = haystack.indexOf(needle, from);
    if (at === -1) return false;

    const before = at === 0 ? ' ' : haystack[at - 1]!;
    const afterAt = at + needle.length;
    const after = afterAt >= haystack.length ? ' ' : haystack[afterAt]!;

    if (!isWordChar(before) && !isWordChar(after)) return true;
    from = at + 1;
  }
}

function isWordChar(ch: string): boolean {
  return /[a-z0-9]/.test(ch);
}

/** Matches the XP a correct answer earns in a practice session. */
const XP_PER_WORD = 20;

export interface ConversationCredit {
  used: TargetWord[];
  missed: TargetWord[];
  xp: number;
}

/**
 * Move the SRS for every target word the learner produced, once, at the end.
 *
 * Scored as `TEXT_INPUT` because that is the layout whose axes match what happened:
 * recall and spelling, the two things free production actually demonstrates. Credit is
 * applied per word rather than per use — saying `la cuenta` five times in one scene is
 * one retrieval event as far as the scheduler is concerned, and rewarding repetition
 * would let a learner farm XP by repeating themselves.
 */
export function creditConversation(targets: TargetWord[], usedIds: Set<string>): ConversationCredit {
  const used: TargetWord[] = [];
  const missed: TargetWord[] = [];

  for (const target of targets) {
    if (!usedIds.has(target.entry.id)) {
      missed.push(target);
      continue;
    }

    const update = computeSrsUpdate(target.entry, 'correct', 'TEXT_INPUT');
    updateSrs(target.entry.id, update);
    logAnswer(target.entry.id, 'correct', 'TEXT_INPUT', XP_PER_WORD);
    used.push(target);
  }

  const xp = used.length * XP_PER_WORD;
  if (xp > 0) addXp(xp);

  return { used, missed, xp };
}
