import { getAllEntries, updateSrs, addXp, logAnswer } from './vocab';
import { computeSrsUpdate, type VocabEntry } from './engine';
import { dbGetAllExemplars } from './morphologyDb';
import { normalise } from './acquisitionEvaluator';

/**
 * Verb meanings — what the infinitive means, before any conjugation is involved.
 *
 * The rest of the Verbs tab trains decoding: given `hablaba`, who acted and when. That
 * assumes the learner already knows `hablar` means "to speak", which is a separate piece
 * of knowledge and a common silent gap — a learner can pass every morphology task by
 * pattern-matching endings while having no idea what the verb refers to.
 *
 * Meanings come from the vocabulary database rather than the morphology data, because
 * that is where English glosses are authored. The morphology exemplars store a `lemma`
 * but no infinitive gloss; their `glosses.en` describes the inflected form ("I/he/she
 * used to speak"), which is not the answer to "what does hablar mean?".
 */

export interface VerbMeaningItem {
  entry: VocabEntry;
  /** The infinitive, as authored. */
  es: string;
  /** The English meaning, as authored. */
  en: string;
  /** English options, correct answer included, already shuffled. */
  options: string[];
  /** True when this verb also appears in the morphology exemplars. */
  inMorphology: boolean;
}

const OPTION_COUNT = 4;
const DEFAULT_LENGTH = 12;

/**
 * Verbs eligible for this mode.
 *
 * Two sources, unioned. A vocabulary entry tagged as a verb is the obvious one. The
 * second catches entries the importer typed as something else but which the morphology
 * module demonstrably treats as verbs — matching on lemma means `comer` counts whatever
 * its `part_of_speech` says, which matters because a mistyped import would otherwise
 * silently remove a verb from this mode with no visible cause.
 */
export function verbPool(): { entry: VocabEntry; inMorphology: boolean }[] {
  const morphLemmas = new Set(dbGetAllExemplars().map(ex => normalise(ex.lemma)).filter(Boolean));

  return getAllEntries()
    .map(entry => ({ entry, inMorphology: morphLemmas.has(normalise(entry.esLemma)) }))
    .filter(({ entry, inMorphology }) =>
      (inMorphology || entry.partOfSpeech === 'verb')
      && entry.esLemma.trim() !== ''
      && entry.enLemma.trim() !== '');
}

/**
 * Ordering for a round.
 *
 * Weakest recognition first, then least recently reviewed. This mode is a gap-filler —
 * its value is in surfacing verbs the learner cannot yet gloss — so leading with the
 * ones they already know would waste the round.
 */
function byNeed(a: VocabEntry, b: VocabEntry): number {
  if (a.recognitionStrength !== b.recognitionStrength) {
    return a.recognitionStrength - b.recognitionStrength;
  }
  const at = a.nextReviewAt ? Date.parse(a.nextReviewAt) : 0;
  const bt = b.nextReviewAt ? Date.parse(b.nextReviewAt) : 0;
  return at - bt;
}

export interface VerbMeaningSession {
  items: VerbMeaningItem[];
  /** How many verbs were eligible, for the empty and near-empty states. */
  poolSize: number;
}

/**
 * Build a round of meaning questions.
 *
 * Distractors are other verbs from the same pool, so every option is a plausible verb
 * meaning rather than an obviously wrong noun — a learner should have to know the verb,
 * not merely notice which option is a verb.
 */
export function buildVerbMeaningSession(length = DEFAULT_LENGTH): VerbMeaningSession {
  const pool = verbPool();
  if (pool.length < 2) return { items: [], poolSize: pool.length };

  const chosen = [...pool]
    .sort((a, b) => byNeed(a.entry, b.entry))
    // Take a wider band than needed, then shuffle, so a round is not identical every
    // time the learner opens it while still being drawn from the weakest verbs.
    .slice(0, Math.max(length * 2, length))
    .sort(() => Math.random() - 0.5)
    .slice(0, length);

  const meanings = [...new Set(pool.map(p => p.entry.enLemma.trim()))];

  const items = chosen.map(({ entry, inMorphology }) => {
    const correct = entry.enLemma.trim();

    const distractors = shuffle(meanings.filter(m => m !== correct)).slice(0, OPTION_COUNT - 1);

    return {
      entry,
      es: entry.esLemma.trim(),
      en: correct,
      options: shuffle([correct, ...distractors]),
      inMorphology,
    };
  });

  return { items, poolSize: pool.length };
}

function shuffle<T>(arr: T[]): T[] {
  const out = [...arr];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [out[i], out[j]] = [out[j]!, out[i]!];
  }
  return out;
}

/** Matches the XP a correct answer earns in a practice session. */
const XP_CORRECT = 20;

/**
 * Record one answer against the vocabulary scheduler.
 *
 * Scored as `MULTIPLE_CHOICE`, which moves recognition strength alone — picking a
 * meaning from four options demonstrates that the learner recognises the verb, and
 * nothing about whether they could produce or spell it. Crediting recall here would let
 * this mode, the easiest in the app, mature a word past exercises it has never passed.
 */
export function recordVerbMeaning(entry: VocabEntry, correct: boolean): number {
  const verdict = correct ? 'correct' : 'incorrect';
  const update = computeSrsUpdate(entry, verdict, 'MULTIPLE_CHOICE');
  updateSrs(entry.id, update);

  const xp = correct ? XP_CORRECT : 0;
  logAnswer(entry.id, verdict, 'MULTIPLE_CHOICE', xp);
  if (xp > 0) addXp(xp);

  return xp;
}
