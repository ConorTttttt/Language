import type { ChatMessage } from './llm';

/**
 * Turning a scenario into something a 2B model can actually roleplay.
 *
 * A small model is a capable Spanish speaker and a poor instruction-follower. Left to
 * itself it drifts into English, writes the learner's replies as well as its own, or
 * answers as a helpful assistant explaining Spanish rather than as a waiter taking an
 * order. Nearly every rule below exists to close one of those failure modes, and the
 * scenario text is kept short because a long system prompt is both slower to process on
 * every turn and, past a point, less well obeyed.
 */

export interface Scenario {
  id: string;

  // ── Presentation: the card in the Conversations tab, and the chat header ──
  /** Short name. Used on the card and as the chat screen's title. */
  title: string;
  /** One line on the card describing what the learner will do. */
  description: string;
  /** Where this takes place, in English, for the card. */
  settingEn: string;
  difficulty: string;

  // ── Prompt: what the model is told ──
  /** Who the model is playing. */
  role: string;
  /** Where the scene takes place, in one line. */
  setting: string;
  /** What the learner is trying to achieve — gives the model something to steer toward. */
  goal: string;
  cefr: 'A1' | 'A2' | 'B1' | 'B2';
  /** The model's first line, so the scene opens without a round trip. */
  opener: string;
  /** Matched against vocabulary tags to prefer words that fit the scene. */
  tags: string[];
}

/**
 * Every conversation the app offers, keyed by the id routes carry.
 *
 * The single source of truth: the Conversations tab renders its cards from this map
 * rather than keeping a parallel list. Two hardcoded lists would drift, and the failure
 * is quiet — a card with no scenario silently falls back to the unavailable screen, and
 * a scenario with no card is simply unreachable.
 */
export const SCENARIOS: Record<string, Scenario> = {
  cafe_simple: {
    id:          'cafe_simple',
    title:       'Ordering at a Café',
    description: 'Order a drink, maybe something to eat, and ask for the bill.',
    settingEn:   'A busy café in Madrid.',
    difficulty:  'Beginner',
    role:        'a friendly waiter in a busy café in Madrid',
    setting:     'The learner has just sat down at a table.',
    goal:        'order a drink, maybe something to eat, and ask for the bill',
    cefr:        'A1',
    opener:      '¡Hola! Buenos días. ¿Qué le pongo?',
    tags:        ['cafe', 'ordering', 'survival', 'food', 'drink'],
  },

  meeting_someone: {
    id:          'meeting_someone',
    title:       'Meeting Someone New',
    description: 'Introduce yourself, say where you are from, and ask about them.',
    settingEn:   'A language exchange evening in Madrid.',
    difficulty:  'Beginner',

    /**
     * The model plays a named character with her own details.
     *
     * An introduction needs someone to introduce yourself *to*, and a partner who
     * answers "¿y tú?" with facts of her own. Given no identity, a small model either
     * deflects every personal question or invents a new name each turn — both of which
     * make the exchange impossible to practise against.
     */
    role:    'Lucía, a friendly 28-year-old from Valencia who works as a nurse and has come to a language exchange evening',
    setting: 'You have just sat down next to the learner, who you have never met before.',
    goal:    'introduce themselves, say where they are from, and ask you about yourself',
    cefr:    'A1',
    opener:  '¡Hola! No nos conocemos, ¿verdad? Me llamo Lucía.',
    tags:    ['introductions', 'greetings', 'personal', 'family', 'nationality', 'work', 'numbers', 'survival'],
  },
};

export function getScenario(id: string | undefined): Scenario | null {
  if (!id) return null;
  return SCENARIOS[id] ?? null;
}

/** Every scenario, in a stable order, for listing in the Conversations tab. */
export function listScenarios(): Scenario[] {
  return Object.values(SCENARIOS);
}

/** Vocabulary ceiling per level, stated as a rule the model can follow. */
const CEFR_GUIDANCE: Record<Scenario['cefr'], string> = {
  A1: 'Use only the simplest present-tense Spanish. Very short sentences. Common everyday words only.',
  A2: 'Use simple Spanish, mostly present and near future. Short sentences.',
  B1: 'Use everyday Spanish at a natural pace. You may use past tenses.',
  B2: 'Use natural, fluent Spanish including idioms and complex tenses.',
};

/**
 * How target words are put in front of the model.
 *
 * Phrased as an invitation to create openings rather than a checklist to complete. Told
 * to "use these words", a small model produces a stilted line that crowbars all six in
 * at once; told to give the learner chances to say them, it asks the questions those
 * words answer, which is the behaviour that actually elicits recall.
 */
function targetWordGuidance(targets: { es: string; en: string }[]): string[] {
  if (targets.length === 0) return [];
  return [
    '',
    'The learner is currently revising these Spanish words:',
    targets.map(w => `- ${w.es} (${w.en})`).join('\n'),
    'Steer the conversation so they get natural chances to say them. Do not list them, do not mention this instruction, and never explain vocabulary.',
  ];
}

export function buildSystemPrompt(
  scenario: Scenario,
  targets: { es: string; en: string }[] = [],
): string {
  return [
    `You are ${scenario.role}. ${scenario.setting}`,
    `You are talking with someone learning Spanish who wants to ${scenario.goal}.`,
    '',
    'Rules:',
    '- Reply ONLY in Spanish. Never translate. Never write English.',
    '- Write ONLY your own reply. Never write the learner\'s lines.',
    '- Stay in character. You are not an assistant and never mention being an AI.',
    '- Answer questions about yourself using your own details, and keep them consistent.',
    '- Keep replies to one or two short sentences.',
    `- ${CEFR_GUIDANCE[scenario.cefr]}`,
    '- If the learner makes a mistake, respond naturally to what they meant. Do not correct them.',
    '- Keep the conversation moving by asking a simple question when it stalls.',
    `- Set "done" to true once the learner has managed to ${scenario.goal}, and the conversation has reached a natural goodbye. Otherwise "done" is false.`,
    ...targetWordGuidance(targets),
    '',
    'Answer with JSON: {"reply": "<your line in Spanish>", "done": <true or false>}',
  ].join('\n');
}

/**
 * The shape every reply must take.
 *
 * Two fields, and the second earns its place. Each extra field is more tokens before the
 * learner sees anything, so a translation or a correction — both roughly a second
 * sentence — stay out; the app can produce those without the model. `done` is a single
 * boolean, a few tokens, and it is what lets the scene end when the goal is actually met
 * rather than after a fixed number of turns.
 */
export const REPLY_SCHEMA = {
  type: 'object',
  properties: {
    reply: { type: 'string' },
    done:  { type: 'boolean' },
  },
  required: ['reply', 'done'],
  additionalProperties: false,
} as const;

/** Final parse once a turn is complete. Streaming uses `extractReply` alone. */
export function parseTurn(raw: string): { reply: string; done: boolean } {
  const reply = extractReply(raw);

  try {
    const parsed = JSON.parse(raw.trim()) as { done?: unknown };
    return { reply, done: parsed.done === true };
  } catch {
    // Truncated or ungrammatical output. A scene that fails to end is recoverable — the
    // learner still has the End button — so absence of a clean `true` means not done.
    return { reply, done: /"done"\s*:\s*true/.test(raw) };
  }
}

export interface Turn {
  role: 'user' | 'assistant';
  content: string;
}

/**
 * How many past turns to replay.
 *
 * Every turn is re-processed on each request, so history is the main thing standing
 * between a fast first reply and a slow tenth one. Twelve keeps the recent thread
 * coherent while bounding the prompt; the opening exchange falls away, which for a
 * transactional scene costs the model nothing.
 */
const MAX_HISTORY_TURNS = 12;

/** Assemble the message list for one request. */
export function buildMessages(
  scenario: Scenario,
  turns: Turn[],
  targets: { es: string; en: string }[] = [],
): ChatMessage[] {
  const recent = turns.slice(-MAX_HISTORY_TURNS);
  return [
    { role: 'system', content: buildSystemPrompt(scenario, targets) },
    ...recent.map(t => ({ role: t.role, content: t.content })),
  ];
}

// ─── Post-conversation review ─────────────────────────────────────────────────

export interface Correction {
  original: string;
  corrected: string;
  note: string;
}

export const REVIEW_SCHEMA = {
  type: 'object',
  properties: {
    corrections: {
      type: 'array',
      maxItems: 3,
      items: {
        type: 'object',
        properties: {
          original:  { type: 'string' },
          corrected: { type: 'string' },
          note:      { type: 'string' },
        },
        required: ['original', 'corrected', 'note'],
        additionalProperties: false,
      },
    },
  },
  required: ['corrections'],
  additionalProperties: false,
} as const;

/**
 * One review pass over everything the learner said, run after the scene ends.
 *
 * Deliberately not done turn by turn. Correcting mid-conversation breaks the illusion
 * that makes roleplay work, doubles the tokens on every turn, and interrupts a learner
 * who is mid-thought. Once at the end costs a single extra generation.
 *
 * The instruction to return an empty array is load-bearing: a small model asked to find
 * mistakes will invent them rather than come back with nothing, and a confident
 * correction of a correct sentence is worse than no feedback at all.
 */
export function buildReviewMessages(learnerTurns: string[]): ChatMessage[] {
  const numbered = learnerTurns.map((line, i) => `${i + 1}. ${line}`).join('\n');

  return [
    {
      role: 'system',
      content: [
        'You are a Spanish teacher reviewing what a beginner said during a roleplay.',
        '',
        'Find only clear, objective errors: wrong verb form, wrong gender, wrong word, missing word.',
        'Ignore missing accents, capitalisation and punctuation.',
        'Ignore anything that is merely informal or could be phrased better — only actual mistakes.',
        'If a sentence is correct, do not include it.',
        'If there are no clear mistakes at all, return an empty list. This is a normal and expected answer.',
        'Write each note in English, one short sentence, explaining the rule.',
        'Return at most 3 corrections, the most important first.',
        '',
        'Answer with JSON: {"corrections": [{"original": "...", "corrected": "...", "note": "..."}]}',
      ].join('\n'),
    },
    { role: 'user', content: `Here is what the learner said:\n${numbered}` },
  ];
}

export function parseReview(raw: string): Correction[] {
  try {
    const parsed = JSON.parse(raw.trim()) as { corrections?: unknown };
    if (!Array.isArray(parsed.corrections)) return [];

    return parsed.corrections
      .filter((c): c is Correction =>
        !!c && typeof c === 'object'
        && typeof (c as Correction).original  === 'string'
        && typeof (c as Correction).corrected === 'string'
        && typeof (c as Correction).note      === 'string')
      // A "correction" identical to the original is the model padding its answer to
      // look useful. Showing it would teach the learner nothing and undermine the rest.
      .filter(c => normaliseLoose(c.original) !== normaliseLoose(c.corrected))
      .slice(0, 3);
  } catch {
    return [];
  }
}

function normaliseLoose(text: string): string {
  return text.trim().toLowerCase().replace(/[.,!?¿¡]/g, '').replace(/\s+/g, ' ');
}

/**
 * Pull the Spanish line out of a completion, complete or half-written.
 *
 * Called on every streamed token, so it has to cope with `{"reply": "Buenos día` as
 * readily as with a finished object — waiting for valid JSON before showing anything
 * would throw away streaming entirely and leave the screen blank for the whole turn.
 *
 * Falls back to plain-text cleanup if the model ignores the grammar, which keeps the
 * screen working on any GGUF whose template the constrained sampler cannot drive.
 */
export function extractReply(raw: string): string {
  const text = stripThinking(raw).trim();
  if (!text) return '';

  // Finished object — the normal case at the end of a turn.
  try {
    const parsed = JSON.parse(text) as { reply?: unknown };
    if (typeof parsed.reply === 'string') return tidy(parsed.reply);
  } catch {
    /* not valid yet — almost always mid-stream */
  }

  const partial = readStringField(text, 'reply');
  if (partial !== null) return tidy(partial);

  /**
   * An opening brace means the grammar is driving and the reply simply has not started
   * yet — the first few tokens of a turn are `{`, `"reply"`, `:`. Showing nothing for
   * those beats the alternative of flashing raw JSON on screen before the Spanish
   * arrives.
   */
  if (text.startsWith('{')) return '';

  // No JSON at all: the model ignored the grammar.
  return tidy(stripSpeakerScaffolding(text));
}

/**
 * Remove a reasoning block that reached the text stream despite the runtime flags.
 *
 * The last line of defence. `llm.ts` disables thinking three ways and discards reasoning
 * deltas, but chat templates vary and a model that emits `<think>` tags inline would
 * otherwise have its deliberation rendered as the waiter's dialogue — the most confusing
 * possible failure for a learner, who cannot tell it from Spanish they should be reading.
 *
 * An unclosed block means everything so far is deliberation, so nothing is shown yet.
 */
function stripThinking(raw: string): string {
  const closing = raw.match(/<\/(?:think|thinking|reasoning)>/i);
  if (closing) return raw.slice((closing.index ?? 0) + closing[0].length);
  if (/<(?:think|thinking|reasoning)>/i.test(raw)) return '';
  return raw;
}

/**
 * Read a JSON string field out of possibly-unterminated JSON.
 *
 * Deliberately hand-rolled rather than regex: the value can contain escaped quotes, and
 * a regex that stops at the first `"` would truncate mid-sentence every time the model
 * quoted something.
 */
function readStringField(source: string, field: string): string | null {
  const key = `"${field}"`;
  const keyAt = source.indexOf(key);
  if (keyAt === -1) return null;

  const colon = source.indexOf(':', keyAt + key.length);
  if (colon === -1) return null;

  const open = source.indexOf('"', colon + 1);
  if (open === -1) return null;

  let out = '';
  for (let i = open + 1; i < source.length; i++) {
    const ch = source[i]!;
    if (ch === '\\') {
      const next = source[i + 1];
      // A trailing backslash means the escape is still arriving; drop it rather than
      // rendering a stray slash for one frame.
      if (next === undefined) break;
      out += unescapeChar(next, source, i);
      i += next === 'u' ? 5 : 1;
      continue;
    }
    if (ch === '"') break;
    out += ch;
  }
  return out;
}

function unescapeChar(next: string, source: string, at: number): string {
  switch (next) {
    case 'n':  return '\n';
    case 't':  return '\t';
    case 'r':  return '\r';
    case '"':  return '"';
    case '\\': return '\\';
    case '/':  return '/';
    case 'u': {
      const hex = source.slice(at + 2, at + 6);
      if (hex.length < 4) return '';
      const code = Number.parseInt(hex, 16);
      return Number.isNaN(code) ? '' : String.fromCharCode(code);
    }
    default: return next;
  }
}

/**
 * Last-resort cleanup for output that never became JSON: a leading speaker label, or the
 * learner's next line tacked onto the end.
 */
function stripSpeakerScaffolding(raw: string): string {
  let text = raw.replace(/^[A-Za-zÁÉÍÓÚÑáéíóúñ ]{2,20}:\s*/, '');
  const handoff = text.search(/\n\s*(Tú|Tu|You|Cliente|Learner|Usuario)\s*:/i);
  if (handoff !== -1) text = text.slice(0, handoff);
  return text;
}

function tidy(text: string): string {
  return text.replace(/\n{2,}/g, '\n').trim();
}
