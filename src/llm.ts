/**
 * Guarded access to llama.rn — on-device text generation.
 *
 * Follows the same shape as `speech.ts`: llama.rn resolves native code at import time
 * and throws inside Expo Go, so it is required lazily behind a try/catch and everything
 * else in the app talks to this wrapper. Conversation mode needs a development build
 * that was compiled *after* llama.rn was added to package.json — a dev client built
 * before then has no llama.cpp inside it and will report the model as unavailable.
 *
 * Exactly one model is held at a time. The weights are multiple gigabytes of resident
 * memory, which is most of what a phone can spare; a second context would be killed by
 * the OS long before it finished loading.
 */

import type { LlamaContext, TokenData } from 'llama.rn';

interface LlamaModule {
  initLlama(
    params: { model: string; n_ctx?: number; n_batch?: number; n_threads?: number; n_gpu_layers?: number },
    onProgress?: (progress: number) => void,
  ): Promise<LlamaContext>;
  releaseAllLlama(): Promise<void>;
}

let native: LlamaModule | null = null;

try {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  native = require('llama.rn') as LlamaModule;
} catch {
  native = null;
}

/** False inside Expo Go, or in a development build made before llama.rn was added. */
export const llmAvailable = native !== null;

export const LLM_UNAVAILABLE_MESSAGE =
  'On-device conversation needs a development build that includes llama.rn. Rebuild the dev client with "eas build --profile development --platform android" and reinstall it.';

// ─── Tuning ───────────────────────────────────────────────────────────────────

/**
 * Context window, in tokens.
 *
 * Every token of context costs KV-cache memory on top of the weights, so this is
 * deliberately small. A café exchange is a handful of short turns; 2048 holds the
 * system prompt and roughly twenty turns before `conversationPrompt` starts trimming.
 */
const N_CTX = 2048;

/**
 * Zero GPU layers.
 *
 * llama.rn only honours `n_gpu_layers` on iOS, and on Android the OpenCL/Hexagon
 * backends enabled by the config plugin are selected natively rather than through this
 * number. Leaving it at 0 keeps the Android path on the well-tested CPU backend for the
 * spike; raising it is a per-device experiment, not a safe default.
 */
const N_GPU_LAYERS = 0;

// ─── Metrics ──────────────────────────────────────────────────────────────────

/** What the debug HUD shows. These are the numbers that decide whether this ships. */
export interface GenerationMetrics {
  /** Milliseconds from request to the first visible token — the perceived latency. */
  timeToFirstTokenMs: number;
  /** Decode throughput. Below roughly 5 tok/s the conversation stops feeling live. */
  tokensPerSecond: number;
  promptTokens: number;
  predictedTokens: number;
  /** Wall-clock for the whole turn. */
  totalMs: number;
}

let _context: LlamaContext | null = null;
let _loadMs = 0;

/** How long the last successful model load took. Usually the worst number in the app. */
export function lastLoadMs(): number {
  return _loadMs;
}

export function isModelLoaded(): boolean {
  return _context !== null;
}

// ─── Lifecycle ────────────────────────────────────────────────────────────────

/**
 * Convert a stored `file:///…` URI into a plain filesystem path.
 *
 * expo-file-system hands back URIs, but llama.cpp opens the file with the C library and
 * needs a real path — passing the URI through unchanged fails inside native code with a
 * bare "unable to load model".
 */
function toNativePath(uri: string): string {
  return uri.startsWith('file://') ? decodeURIComponent(uri.replace(/^file:\/\//, '')) : uri;
}

/**
 * Load the model into memory.
 *
 * Slow — expect seconds, not milliseconds, and expect it to get slower as the file gets
 * larger. `onProgress` receives 0–100 so the caller can show something honest rather
 * than a spinner that looks like a hang.
 *
 * Safe to call repeatedly; an already-loaded context is returned as-is.
 */
export async function loadModel(
  modelUri: string,
  onProgress?: (percent: number) => void,
): Promise<LlamaContext> {
  if (!native) throw new Error(LLM_UNAVAILABLE_MESSAGE);
  if (_context) return _context;

  const started = Date.now();
  _context = await native.initLlama(
    {
      model:         toNativePath(modelUri),
      n_ctx:         N_CTX,
      n_gpu_layers:  N_GPU_LAYERS,
    },
    p => onProgress?.(Math.round(p)),
  );
  _loadMs = Date.now() - started;

  return _context;
}

/**
 * Release the model and its memory.
 *
 * Worth doing whenever the learner leaves conversation mode. Android reclaims memory
 * from backgrounded apps by killing them outright, and an app holding three spare
 * gigabytes is first in line — which the learner experiences as "the app restarts
 * whenever I check a message".
 */
export async function unloadModel(): Promise<void> {
  if (!native || !_context) return;
  try {
    await _context.release();
  } catch {
    /* already gone — nothing to reclaim */
  }
  _context = null;
}

// ─── Generation ───────────────────────────────────────────────────────────────

export interface ChatMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

export interface ChatResult {
  text: string;
  metrics: GenerationMetrics;
  /** True when generation was cut short by `stopGeneration`. */
  stopped: boolean;
}

/**
 * Generate one assistant turn, streaming tokens as they arrive.
 *
 * Streaming is not a nicety here. A full turn takes seconds even on a fast phone, and
 * showing tokens as they land makes that feel like someone typing rather than like the
 * app having frozen.
 */
export async function chat(
  messages: ChatMessage[],
  onToken: (partial: string) => void,
  options: {
    maxTokens?: number;
    temperature?: number;
    stop?: string[];
    /** JSON schema the reply must satisfy. Enforced by grammar, not by instruction. */
    schema?: object;
  } = {},
): Promise<ChatResult> {
  if (!native || !_context) throw new Error('Model is not loaded.');

  const { maxTokens = 96, temperature = 0.7, stop = [], schema } = options;

  const started = Date.now();
  let firstTokenAt = 0;
  let text = '';

  const result = await _context.completion(
    {
      messages,
      n_predict:   maxTokens,
      temperature,

      /**
       * Jinja is mandatory: Gemma's template is not one llama.cpp can format natively,
       * and turning it off fails the call outright with "this custom template is not
       * supported". So the thinking has to be stopped from inside the jinja path.
       *
       * `enable_thinking` alone is not enough. llama.rn lets the chat template overwrite
       * `thinking_forced_open` *after* our value is set, so a template that opens a
       * reasoning block does so regardless of what we asked for — and the block is
       * emitted before any grammar applies, which is how deliberation ends up on screen
       * looking like dialogue.
       *
       * `thinking_budget_tokens` is the lever that survives. It is never overwritten by
       * the template, and the native side pairs it with the `thinking_end_tag` the
       * template itself supplies — so a budget of zero force-closes the reasoning block
       * immediately, using the correct end tag for whichever GGUF is loaded, without us
       * having to know that tag in advance.
       */
      jinja:                   true,
      enable_thinking:         false,
      chat_template_kwargs:    { enable_thinking: false },
      thinking_budget_tokens:  0,
      reasoning_format:        'auto',

      /**
       * Structure enforced by grammar rather than instruction.
       *
       * A stop sequence can only react once the model has already written something
       * wrong. Constrained sampling makes the wrong token unavailable in the first
       * place, so the model cannot open with "Sure! Here's a reply:", narrate stage
       * directions, or continue into the learner's next line — the failure modes a 2B
       * model returns to no matter how firmly the prompt forbids them.
       */
      ...(schema ? { response_format: { type: 'json_schema' as const, json_schema: { schema, strict: true } } } : {}),

      // Backstop for templates that slip through the grammar.
      stop: ['</s>', '<end_of_turn>', '<|im_end|>', 'Tú:', 'You:', ...stop],
    },
    (data: TokenData) => {
      // Deliberation is not dialogue. With `reasoning_format: 'auto'` it arrives on its
      // own field, so dropping those deltas keeps it off screen even when a template
      // ignores every flag above.
      if (data.reasoning_content) return;

      const piece = data.content ?? data.token;
      if (!piece) return;

      // Measured from the first *visible* token, so the HUD reports what the learner
      // waits for rather than when the model started thinking to itself.
      if (!firstTokenAt) firstTokenAt = Date.now();
      text += piece;
      onToken(text);
    },
  );

  const totalMs = Date.now() - started;
  const timings = result.timings;

  return {
    // `content` is the text with any reasoning/tool-call scaffolding already stripped;
    // `text` is the raw completion. Falling back through both, then to the streamed
    // accumulation, keeps this correct whichever chat template the GGUF carries.
    text: (result.content || result.text || text).trim(),
    stopped: result.interrupted,
    metrics: {
      timeToFirstTokenMs: firstTokenAt ? firstTokenAt - started : totalMs,
      // Prefer llama.cpp's own decode timing; it excludes prompt processing, which is
      // what makes a naive tokens/total-time figure look far worse than the model is.
      tokensPerSecond: timings?.predicted_per_second
        ?? (result.tokens_predicted ? (result.tokens_predicted / totalMs) * 1000 : 0),
      promptTokens:    timings?.prompt_n ?? result.tokens_evaluated ?? 0,
      predictedTokens: timings?.predicted_n ?? result.tokens_predicted ?? 0,
      totalMs,
    },
  };
}

/** Interrupt generation in progress. Resolves once the native side has stopped. */
export async function stopGeneration(): Promise<void> {
  if (!_context) return;
  try {
    await _context.stopCompletion();
  } catch {
    /* nothing in flight */
  }
}
