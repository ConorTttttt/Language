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
  /** Who the model is playing. */
  role: string;
  /** Where the scene takes place, in one line. */
  setting: string;
  /** What the learner is trying to achieve — gives the model something to steer toward. */
  goal: string;
  cefr: 'A1' | 'A2' | 'B1' | 'B2';
  /** The model's first line, so the scene opens without a round trip. */
  opener: string;
}

/**
 * Scenarios keyed by the `id` that `conversations.tsx` routes with.
 *
 * `cafe_simple` matches the existing bundled conversation, so the same card opens either
 * the scripted flow or this one depending on the feature flag.
 */
export const SCENARIOS: Record<string, Scenario> = {
  cafe_simple: {
    id:      'cafe_simple',
    role:    'a friendly waiter in a busy café in Madrid',
    setting: 'The learner has just sat down at a table.',
    goal:    'order a drink, maybe something to eat, and ask for the bill',
    cefr:    'A1',
    opener:  '¡Hola! Buenos días. ¿Qué le pongo?',
  },
};

export function getScenario(id: string | undefined): Scenario | null {
  if (!id) return null;
  return SCENARIOS[id] ?? null;
}

/** Vocabulary ceiling per level, stated as a rule the model can follow. */
const CEFR_GUIDANCE: Record<Scenario['cefr'], string> = {
  A1: 'Use only the simplest present-tense Spanish. Very short sentences. Common everyday words only.',
  A2: 'Use simple Spanish, mostly present and near future. Short sentences.',
  B1: 'Use everyday Spanish at a natural pace. You may use past tenses.',
  B2: 'Use natural, fluent Spanish including idioms and complex tenses.',
};

export function buildSystemPrompt(scenario: Scenario): string {
  return [
    `You are ${scenario.role}. ${scenario.setting}`,
    `You are talking with someone learning Spanish who wants to ${scenario.goal}.`,
    '',
    'Rules:',
    '- Reply ONLY in Spanish. Never translate. Never write English.',
    '- Write ONLY your own reply. Never write the learner\'s lines.',
    '- Stay in character. You are not an assistant and never mention being an AI.',
    '- Keep replies to one or two short sentences.',
    `- ${CEFR_GUIDANCE[scenario.cefr]}`,
    '- If the learner makes a mistake, respond naturally to what they meant. Do not correct them.',
    '- Keep the conversation moving by asking a simple question when it stalls.',
  ].join('\n');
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
export function buildMessages(scenario: Scenario, turns: Turn[]): ChatMessage[] {
  const recent = turns.slice(-MAX_HISTORY_TURNS);
  return [
    { role: 'system', content: buildSystemPrompt(scenario) },
    ...recent.map(t => ({ role: t.role, content: t.content })),
  ];
}

/**
 * Clean up a raw completion before it reaches the screen.
 *
 * Even with stop sequences, small models leak scaffolding: a speaker label on the front,
 * or the learner's next line tacked onto the back. Both are cheap to strip here and
 * expensive to explain to a beginner who assumes the Spanish is correct.
 */
export function cleanReply(raw: string): string {
  let text = raw.trim();

  // Leading speaker label — "Camarero:", "Waiter:", "Asistente:".
  text = text.replace(/^[A-Za-zÁÉÍÓÚÑáéíóúñ ]{2,20}:\s*/, '');

  // Anything after the model starts writing the learner's turn.
  const handoff = text.search(/\n\s*(Tú|Tu|You|Cliente|Learner|Usuario)\s*:/i);
  if (handoff !== -1) text = text.slice(0, handoff);

  // Collapse the blank lines a truncated turn tends to leave behind.
  return text.replace(/\n{2,}/g, '\n').trim();
}
