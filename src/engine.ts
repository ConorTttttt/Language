// ─── Types ────────────────────────────────────────────────────────────────────

export interface VocabEntry {
  id: string;
  enLemma: string;
  esLemma: string;
  ipa?: string;
  interferenceWarning?: string;
  partOfSpeech: string;
  cefr: string;
  tags: string[];
  categories: string[];
  examples: { es: string; en: string }[];
  hints: { type: string; text: string }[];
  priority: number;
  recognitionStrength: number;
  recallStrength: number;
  spellingStrength: number;
  listeningStrength: number;
  easeFactor: number;
  interval: number;
  repetitions: number;
  nextReviewAt: string | null;
  state: 'new' | 'learning' | 'familiar' | 'mastered' | 'dormant';
}

export type ExerciseLayout =
  | 'MULTIPLE_CHOICE'
  | 'TEXT_INPUT'
  | 'AUDIO_PLAYER_INPUT'
  | 'AUDIO_TEXT_INPUT'
  | 'TOKEN_ORDERING'
  | 'SPEECH_INPUT';

/** Which language the learner types during dictation. The audio is Spanish either way. */
export type DictationAnswer = 'es' | 'en';

export type PracticeMode =
  | 'all' | 'mc_only' | 'text_only' | 'listening_only' | 'dictation_only' | 'speech_only'
  | 'wordPhrase';

// 'wordPhrase' is absent: it alternates two layouts rather than forcing one, and is
// built by planWordPhraseSession() instead of going through the layout override.
const MODE_LAYOUT: Record<Exclude<PracticeMode, 'all' | 'wordPhrase'>, ExerciseLayout> = {
  mc_only:        'MULTIPLE_CHOICE',
  text_only:      'TEXT_INPUT',
  listening_only: 'AUDIO_PLAYER_INPUT',
  dictation_only: 'AUDIO_TEXT_INPUT',
  speech_only:    'SPEECH_INPUT',
};

export interface Exercise {
  exerciseId: string;
  entryId: string;
  layout: ExerciseLayout;
  phase: 'WARM_UP' | 'WEAKNESS_DRILL' | 'SPEED_CHALLENGE';
  prompt: string;
  targetAnswer: string;
  options?: string[];
  correctOptionIndex?: number;
  tokens?: string[];
  audioFilename?: string;
  /**
   * Text to speak aloud. Always Spanish, and kept separate from `targetAnswer`
   * because listening exercises are answered in English.
   */
  audioText?: string;
  /**
   * Set only by planWordPhraseSession(). Marks an exercise as the word half or the
   * in-context sentence half of a pair. Drives the "Now in context" banner and the
   * half-weight SRS scoring applied to phrase items.
   */
  pairRole?: 'word' | 'phrase';
}

export interface EvalResult {
  verdict: 'correct' | 'typo_adjusted' | 'incorrect';
  normalisedAnswer: string;
  expectedAnswer: string;
}

// ─── Normalise ────────────────────────────────────────────────────────────────

export function normalise(text: string): string {
  return text
    .trim()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/^[.,!?;:¿¡…]+/, '')
    .replace(/[.,!?;:¿¡…]+$/, '')
    .trim();
}

// ─── Levenshtein ──────────────────────────────────────────────────────────────

function levenshtein(a: string, b: string): number {
  if (a === b) return 0;
  const m = a.length, n = b.length;
  const dp: number[][] = Array.from({ length: m + 1 }, (_, i) =>
    Array.from({ length: n + 1 }, (_, j) => (i === 0 ? j : j === 0 ? i : 0))
  );
  for (let i = 1; i <= m; i++) {
    for (let j = 1; j <= n; j++) {
      dp[i]![j] = a[i - 1] === b[j - 1]
        ? dp[i - 1]![j - 1]!
        : 1 + Math.min(dp[i - 1]![j]!, dp[i]![j - 1]!, dp[i - 1]![j - 1]!);
    }
  }
  return dp[m]![n]!;
}

// ─── Similarity ───────────────────────────────────────────────────────────────

function similarity(a: string, b: string): number {
  const maxLen = Math.max(a.length, b.length);
  if (maxLen === 0) return 1;
  return 1 - levenshtein(a, b) / maxLen;
}

// ─── Evaluate ─────────────────────────────────────────────────────────────────

export function evaluate(
  rawAnswer: string,
  expectedAnswers: string[],
  isPhrase: boolean,
  lenient: boolean
): EvalResult {
  const norm     = normalise(rawAnswer);
  const expected = expectedAnswers.map(normalise);
  const threshold = isPhrase && lenient ? 0.62 : 0.78;
  const typoThreshold = isPhrase && lenient ? 0.42 : 0.55;

  // Exact match
  if (expected.includes(norm)) {
    return { verdict: 'correct', normalisedAnswer: norm, expectedAnswer: expected[0]! };
  }

  // Similarity match
  let bestSim = 0;
  let bestExpected = expected[0]!;
  for (const exp of expected) {
    const sim = similarity(norm, exp);
    if (sim > bestSim) { bestSim = sim; bestExpected = exp; }
  }

  if (bestSim >= threshold) {
    return { verdict: 'correct', normalisedAnswer: norm, expectedAnswer: bestExpected };
  }
  if (bestSim >= typoThreshold) {
    return { verdict: 'typo_adjusted', normalisedAnswer: norm, expectedAnswer: bestExpected };
  }
  return { verdict: 'incorrect', normalisedAnswer: norm, expectedAnswer: bestExpected };
}

// ─── SRS update ───────────────────────────────────────────────────────────────

export interface SrsUpdate {
  recognitionStrength: number;
  recallStrength: number;
  spellingStrength: number;
  listeningStrength: number;
  easeFactor: number;
  interval: number;
  repetitions: number;
  nextReviewAt: string;
  state: VocabEntry['state'];
}

export function computeSrsUpdate(
  entry: VocabEntry,
  verdict: EvalResult['verdict'],
  layout: ExerciseLayout,
  dictationAnswer: DictationAnswer = 'es',
  /** 'phrase' scores at half weight on the recognition axis only. */
  pairRole?: 'word' | 'phrase'
): SrsUpdate {
  const passing = verdict !== 'incorrect';
  const grade = verdict === 'correct' ? 5 : verdict === 'typo_adjusted' ? 3 : 1;

  // Update relevant axis
  const delta = passing ? 0.15 : -0.2;
  let { recognitionStrength, recallStrength, spellingStrength, listeningStrength } = entry;

  if (pairRole === 'phrase') {
    // In-context sentence practice reinforces the word rather than drilling it
    // directly, so it moves recognition only, at half weight.
    recognitionStrength = Math.max(0, Math.min(1, recognitionStrength + delta * 0.5));
  } else if (layout === 'AUDIO_PLAYER_INPUT') {
    // Audio comprehension: recognising meaning from sound.
    recognitionStrength = Math.max(0, Math.min(1, recognitionStrength + delta));
    listeningStrength   = Math.max(0, Math.min(1, listeningStrength + delta));
  } else if (layout === 'AUDIO_TEXT_INPUT') {
    listeningStrength = Math.max(0, Math.min(1, listeningStrength + delta));
    if (dictationAnswer === 'en') {
      // Writing the meaning tests comprehension, not Spanish spelling.
      recognitionStrength = Math.max(0, Math.min(1, recognitionStrength + delta));
    } else {
      spellingStrength = Math.max(0, Math.min(1, spellingStrength + delta));
    }
  } else if (layout === 'MULTIPLE_CHOICE') {
    recognitionStrength = Math.max(0, Math.min(1, recognitionStrength + delta));
  } else if (layout === 'TEXT_INPUT' || layout === 'TOKEN_ORDERING') {
    recallStrength    = Math.max(0, Math.min(1, recallStrength + delta));
    spellingStrength  = Math.max(0, Math.min(1, spellingStrength + delta));
  } else if (layout === 'SPEECH_INPUT') {
    recognitionStrength = Math.max(0, Math.min(1, recognitionStrength + delta));
    listeningStrength   = Math.max(0, Math.min(1, listeningStrength + delta));
  }

  // SM-2
  let ef = Math.max(1.3, entry.easeFactor + 0.1 - (5 - grade) * (0.08 + (5 - grade) * 0.02));
  let reps = passing ? entry.repetitions + 1 : 0;
  let interval = reps === 0 ? 1 : reps === 1 ? 1 : reps === 2 ? 6 : Math.round(entry.interval * ef);

  const nextReview = new Date();
  nextReview.setDate(nextReview.getDate() + interval);

  const avgStrength = (recognitionStrength + recallStrength + spellingStrength + listeningStrength) / 4;
  const state: VocabEntry['state'] =
    reps >= 6 ? 'mastered' :
    reps >= 3 ? 'familiar' :
    reps >= 1 ? 'learning' : 'new';

  return {
    recognitionStrength, recallStrength, spellingStrength, listeningStrength,
    easeFactor: ef, interval, repetitions: reps,
    nextReviewAt: nextReview.toISOString(),
    state,
  };
}

// ─── Session planner ──────────────────────────────────────────────────────────

const PRIORITY_MULT: Record<number, number> = { 5: 3.0, 4: 1.8, 3: 1.0, 2: 0.55, 1: 0.33 };

export function planSession(
  entries: VocabEntry[],
  totalItems: number,
  contentFilter: 'words' | 'short_phrases' | 'sentences' | 'everything'
): VocabEntry[] {
  let pool = entries;

  if (contentFilter !== 'everything') {
    pool = entries.filter(e => {
      const wc = e.esLemma.split(' ').length;
      const isPhrase = e.partOfSpeech === 'phrase';
      const type = isPhrase ? (wc <= 4 ? 'short_phrases' : 'sentences') : 'words';
      return type === contentFilter;
    });
    if (pool.length === 0) pool = entries;
  }

  // Score each entry by weakness
  const scored = pool.map(e => {
    const avg = (e.recognitionStrength + e.recallStrength + e.spellingStrength + e.listeningStrength) / 4;
    const weakness = 1 - avg;
    const newBonus = e.state === 'new' ? 0.5 : 0;
    const mult = PRIORITY_MULT[e.priority] ?? 1.0;
    // Multiply, don't divide: this score measures *weakness* and is sorted descending,
    // so a higher priority multiplier must raise it. Dividing (as the web planner does
    // against its inverted strength score) pushed starred words to the back instead.
    return { entry: e, score: (weakness + newBonus) * mult };
  });

  scored.sort((a, b) => b.score - a.score);
  return scored.slice(0, totalItems).map(s => s.entry);
}

/**
 * Word + Phrase planner.
 *
 * Each selected entry yields a pair: a MULTIPLE_CHOICE drill on the word, then a
 * TOKEN_ORDERING drill on the sentence featuring it. Entries with no usable example
 * sentence are skipped, since there'd be nothing to build the phrase half from.
 *
 * `totalPairs` counts pairs, not exercises — 10 pairs yields up to 20 exercises.
 * Mirrors the web planWordPhraseSession(); planSession() is left untouched.
 */
export function planWordPhraseSession(
  entries: VocabEntry[],
  totalPairs: number,
): [Exercise, Exercise][] {
  /** Indices of every example that actually carries a Spanish sentence. */
  const usableExampleIndices = (e: VocabEntry): number[] =>
    e.examples.reduce<number[]>((acc, ex, i) => {
      if ((ex.es ?? '').trim().length > 0) acc.push(i);
      return acc;
    }, []);

  const usable = entries.filter(e => usableExampleIndices(e).length > 0);

  // Same weakness/priority scoring as planSession().
  const scored = usable.map(e => {
    const avg      = (e.recognitionStrength + e.recallStrength + e.spellingStrength + e.listeningStrength) / 4;
    const weakness = 1 - avg;
    const newBonus = e.state === 'new' ? 0.5 : 0;
    const mult     = PRIORITY_MULT[e.priority] ?? 1.0;
    // Multiply, don't divide: this score measures *weakness* and is sorted descending,
    // so a higher priority multiplier must raise it. Dividing (as the web planner does
    // against its inverted strength score) pushed starred words to the back instead.
    return { entry: e, score: (weakness + newBonus) * mult };
  });
  scored.sort((a, b) => b.score - a.score);

  return scored.slice(0, totalPairs).map(({ entry }, i): [Exercise, Exercise] => {
    // Reuse the standard generator for the word half so distractor logic stays shared.
    const word: Exercise = {
      ...generateExercise(entry, entries, 'WEAKNESS_DRILL', false, i * 2, 'mc_only'),
      pairRole: 'word',
    };

    // Rotate through the entry's examples so repeat sessions aren't identical.
    const choices      = usableExampleIndices(entry);
    const exampleIndex = choices[Math.floor(Math.random() * choices.length)]!;
    const example      = entry.examples[exampleIndex]!;

    const sentence = example.es.trim();
    const tokens   = shuffle(sentence.split(/\s+/).filter(Boolean));

    const phrase: Exercise = {
      exerciseId:   `${entry.id}-wp-${Date.now()}-${i}`,
      entryId:      entry.id,
      layout:       'TOKEN_ORDERING',
      phase:        'WEAKNESS_DRILL',
      prompt:       example.en ?? '',
      targetAnswer: sentence,
      tokens,
      pairRole:     'phrase',
    };

    return [word, phrase];
  });
}

function shuffle<T>(arr: T[]): T[] {
  const out = [...arr];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [out[i], out[j]] = [out[j]!, out[i]!];
  }
  return out;
}

// ─── Exercise generator ───────────────────────────────────────────────────────

export function generateExercise(
  entry: VocabEntry,
  allEntries: VocabEntry[],
  phase: Exercise['phase'],
  phrasesPreferMC: boolean,
  index: number,
  mode: PracticeMode = 'all',
  dictationAnswer: DictationAnswer = 'es'
): Exercise {
  const isPhrase = entry.partOfSpeech === 'phrase' || entry.esLemma.split(' ').length > 3;

  // Choose layout
  let layout: ExerciseLayout;
  const weakest = getWeakestAxis(entry);

  if (mode !== 'all' && mode !== 'wordPhrase') {
    // An explicitly chosen practice mode always wins — otherwise picking "Listening"
    // has no effect, since new entries are pinned to multiple choice below.
    layout = MODE_LAYOUT[mode];
  } else if (phase === 'WARM_UP' || entry.state === 'new') {
    layout = 'MULTIPLE_CHOICE';
  } else if (phrasesPreferMC && isPhrase) {
    layout = 'MULTIPLE_CHOICE';
  } else if (weakest === 'listening' && entry.state !== 'new') {
    layout = 'AUDIO_PLAYER_INPUT';
  } else if (weakest === 'recall' || weakest === 'spelling') {
    layout = 'TEXT_INPUT';
  } else {
    layout = 'MULTIPLE_CHOICE';
  }

  const exerciseId = `${entry.id}-${Date.now()}-${index}`;

  if (layout === 'MULTIPLE_CHOICE' || layout === 'AUDIO_PLAYER_INPUT') {
    // Listening runs in the opposite direction to written multiple choice: the learner
    // hears Spanish and picks the English meaning, so both the prompt and the options flip.
    const isListening = layout === 'AUDIO_PLAYER_INPUT';
    const optionText = (e: VocabEntry) => (isListening ? e.enLemma : e.esLemma);

    // Pick 3 distractors
    const distractors = allEntries
      .filter(e => e.id !== entry.id)
      .sort(() => Math.random() - 0.5)
      .slice(0, 3)
      .map(optionText);

    const answer  = optionText(entry);
    const options = [...distractors, answer].sort(() => Math.random() - 0.5);
    const correctOptionIndex = options.indexOf(answer);

    return {
      exerciseId, entryId: entry.id, layout, phase,
      // Listening shows no written prompt — the English word is the answer, so
      // displaying it would give the exercise away.
      prompt: isListening ? '' : entry.enLemma,
      targetAnswer: answer,
      audioText: entry.esLemma,
      options,
      correctOptionIndex,
      audioFilename: entry.esLemma.toLowerCase()
        .replace(/[¿¡.,!?;:…"'()[\]{}]/g, '')
        .replace(/\s+/g, '_') + '.mp3',
    };
  }

  if (layout === 'TOKEN_ORDERING') {
    const tokens = entry.esLemma.split(' ').sort(() => Math.random() - 0.5);
    return {
      exerciseId, entryId: entry.id, layout, phase,
      prompt: entry.enLemma,
      targetAnswer: entry.esLemma,
      tokens,
    };
  }

  if (layout === 'AUDIO_TEXT_INPUT') {
    // Dictation: hear the Spanish, then either spell it back or write its meaning.
    // No written prompt either way — any visible text would give the answer away.
    return {
      exerciseId, entryId: entry.id, layout, phase,
      prompt: '',
      targetAnswer: dictationAnswer === 'en' ? entry.enLemma : entry.esLemma,
      audioText: entry.esLemma,
    };
  }

  // TEXT_INPUT or SPEECH_INPUT
  return {
    exerciseId, entryId: entry.id, layout, phase,
    prompt: entry.enLemma,
    targetAnswer: entry.esLemma,
  };
}

function getWeakestAxis(entry: VocabEntry): 'recognition' | 'recall' | 'spelling' | 'listening' {
  const axes = {
    recognition: entry.recognitionStrength,
    recall:      entry.recallStrength,
    spelling:    entry.spellingStrength,
    listening:   entry.listeningStrength,
  };
  return Object.entries(axes).sort((a, b) => a[1] - b[1])[0]![0] as ReturnType<typeof getWeakestAxis>;
}
