import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import * as Speech from 'expo-speech';
import type { DialogueSpeaker } from './dialogues';

/**
 * Playing a dialogue through the phone's text-to-speech engine.
 *
 * `audio.ts` speaks one word or phrase and forgets about it, which is all the flashcard
 * screens need. A dialogue is a sequence: it has a position, a speed, a voice per
 * character, and it has to survive being interrupted halfway through by a learner who
 * wants to hear line four again. That state does not belong in a screen, so it lives
 * here.
 *
 * Two platform facts shape everything below.
 *
 * `Speech.pause()` and `Speech.resume()` do not exist on Android, which is the platform
 * this app is built for. Pause is therefore implemented as stop-and-remember: playback
 * halts immediately and resumes from the *start* of the line it was cut off in. For a
 * dialogue that is not a compromise so much as the right behaviour — half a sentence is
 * not a useful place to resume listening from.
 *
 * And `Speech.speak()` queues rather than replaces, so every interruption has to stop
 * the engine first. That makes stale callbacks the central hazard: an utterance that was
 * cancelled still reports back, and a naive implementation lets that report advance the
 * sequence a second time, producing two overlapping playheads. Every scheduled step is
 * therefore stamped with an epoch and discarded if the epoch has moved on.
 */

/** Fallback language tag, used only when the device offers no Spanish voice at all. */
const SPANISH = 'es-ES';

/**
 * The speeds on offer.
 *
 * Three rather than a slider. The useful range is narrow — below about 0.5 the engine
 * distorts vowels badly enough to teach the wrong sounds, and above 1.0 it is no longer
 * how anyone speaks — so a slider would be mostly dead travel.
 */
export const RATE_OPTIONS = [
  { value: 0.6,  label: 'Slow'   },
  { value: 0.85, label: 'Steady' },
  { value: 1.0,  label: 'Native' },
] as const;

export const DEFAULT_RATE = 0.85;

/**
 * Silence between lines, at normal speed, in milliseconds.
 *
 * Divided by the rate when used, so slowing the voice down also lengthens the gaps. A
 * learner who needs the words slower needs the beat between them longer too, and a slow
 * reading with native-speed turn-taking is oddly harder to follow than either extreme.
 */
const GAP_MS = 520;

/**
 * A beat between stopping the engine and giving it the next utterance.
 *
 * Android's TTS silently drops an utterance queued in the same tick as the `stop()` that
 * cleared the queue — the symptom is a dialogue that skips its first line roughly one
 * time in five, and only on a real device.
 */
const RESTART_DELAY_MS = 90;

/**
 * Pitches used when speakers have to share a voice.
 *
 * Alternating around 1.0 rather than dropping one speaker below it: a voice pitched down
 * hard reads as an effect rather than as a different person, and the point is only that
 * the learner can tell who is talking without reading the names.
 */
const SHARED_VOICE_PITCHES = [1.06, 0.88, 1.16, 0.96];

/** A Spanish voice the device actually has, described in terms a person can choose from. */
export interface SpanishVoice {
  identifier: string;
  /** What to call it: "Female 1", or a real name like "Mónica" where the platform gives one. */
  label: string;
  /** "Spain", "Mexico", "Argentina"… */
  region: string;
  /** The BCP 47 tag, spoken alongside the identifier so the engine picks the right accent. */
  language: string;
  /**
   * Only where the platform says so, which in practice means Android — its identifiers
   * carry `#female_1`. iOS gives names and no gender, so this is null there and the
   * automatic casting falls back to spreading across regions alone.
   */
  gender: 'female' | 'male' | null;
  enhanced: boolean;
}

export interface VoiceStyle {
  /** Device voice identifier. Undefined falls back to the default voice for `language`. */
  voice?: string;
  language: string;
  pitch: number;
}

export interface VoiceAssignment {
  /** Keyed by `DialogueSpeaker.id`. */
  styles: Record<string, VoiceStyle>;
  /** How many Spanish voices the device offered. Zero means it may not speak Spanish. */
  voiceCount: number;
  /** True when every speaker got a voice of their own rather than a pitch shift. */
  distinct: boolean;
}

/** Voice overrides, keyed by `DialogueSpeaker.id`, holding a device voice identifier. */
export type VoiceOverrides = Record<string, string>;

const REGION_LABELS: Record<string, string> = {
  'es-es':  'Spain',
  'es-mx':  'Mexico',
  'es-us':  'US',
  'es-ar':  'Argentina',
  'es-cl':  'Chile',
  'es-co':  'Colombia',
  'es-pe':  'Peru',
  'es-ve':  'Venezuela',
  'es-uy':  'Uruguay',
  'es-419': 'Latin America',
  'es':     'Spanish',
};

/**
 * Turn a platform voice into something choosable.
 *
 * The two platforms describe voices completely differently. iOS gives real names —
 * "Mónica", "Paulina" — while Android gives identifiers like
 * `es-es-x-eef#female_1-local`, which is machine-readable and useless on a button. The
 * gender and index are dug out of the Android form where they exist, and anything that
 * fits neither shape falls back to its position in the list, so every voice is at least
 * distinguishable from its neighbours.
 */
function describeVoice(voice: Speech.Voice, index: number): SpanishVoice {
  const language = (voice.language ?? 'es').replace(/_/g, '-');
  const region   = REGION_LABELS[language.toLowerCase()] ?? language.toUpperCase();

  const gendered = /(female|male)[_\-#]?(\d*)/i.exec(`${voice.identifier ?? ''} ${voice.name ?? ''}`);
  const gender   = gendered
    ? (gendered[1]!.toLowerCase() === 'female' ? 'female' as const : 'male' as const)
    : null;

  // Rejects Android's identifier-shaped names, which are never worth showing to anyone.
  const humanName = voice.name && !/#|-x-|language/i.test(voice.name) ? voice.name : null;

  const label = gendered
    ? `${gender === 'female' ? 'Female' : 'Male'}${gendered[2] ? ` ${gendered[2]}` : ''}`
    : humanName ?? `Voice ${index + 1}`;

  return {
    identifier: voice.identifier,
    label,
    region,
    language,
    gender,
    // Compared as a string rather than against the `VoiceQuality` enum, so this keeps
    // working if the enum moves or a platform reports a value outside it.
    enhanced: String(voice.quality) === 'Enhanced',
  };
}

/**
 * The device's Spanish voices, best first.
 *
 * Cached for the lifetime of the process: the list only changes when the user installs a
 * voice in system settings, which they cannot do without leaving the app, and the call
 * is slow enough to be visible if it runs every time a dialogue opens.
 *
 * Every Spanish-speaking region is kept, not just Castilian. Hearing the same sentence
 * from a Madrid voice and a Mexico City one is exposure rather than noise — the regions
 * differ in ways a learner has to meet eventually, and meeting them inside a dialogue
 * they already understand is the cheapest possible introduction.
 */
let voiceCache: Speech.Voice[] | null = null;

export async function listSpanishVoices(): Promise<SpanishVoice[]> {
  if (voiceCache === null) {
    try {
      voiceCache = await Speech.getAvailableVoicesAsync();
    } catch {
      // Some Android engines throw here rather than returning an empty list. Speaking
      // with a language and no voice identifier still works, so this is not fatal.
      voiceCache = [];
    }
  }

  return voiceCache
    .filter(v => /^es/i.test(v.language ?? ''))
    .map(describeVoice)
    // Better voices first, then grouped by region so the picker reads as a tidy list.
    .sort((a, b) =>
      Number(b.enhanced) - Number(a.enhanced)
      || a.region.localeCompare(b.region)
      || a.label.localeCompare(b.label));
}

/**
 * Cast `count` voices that are as easy as possible to tell apart.
 *
 * Each speaker takes the best remaining voice that differs most from those already cast,
 * region counting for more than gender. Two accents are distinguishable from the first
 * syllable, whereas two voices of the same accent and gender differ only in timbre —
 * the hardest cue for a learner to use, and the one that fails first over a phone
 * speaker. Along the way a café scene quietly teaches that Spanish is not one sound.
 *
 * Ties go to the earlier voice, and the pool arrives quality-sorted, so the better voice
 * wins whenever the difference is a wash.
 */
function pickSpread(pool: SpanishVoice[], count: number): SpanishVoice[] {
  const chosen: SpanishVoice[] = [];
  if (pool.length === 0) return chosen;

  for (let i = 0; i < count; i++) {
    const remaining = pool.filter(v => !chosen.includes(v));

    /**
     * Fewer voices than speakers: cycle rather than run out.
     *
     * Leaving a speaker with no identifier would hand them the device's *default* voice,
     * which on a phone whose default is English reads the Spanish as English — much
     * worse than sharing a Spanish voice with someone else and being separated by pitch.
     */
    if (remaining.length === 0) { chosen.push(pool[i % pool.length]!); continue; }

    let best = remaining[0]!;
    let bestScore = -1;
    for (const voice of remaining) {
      const score = (chosen.every(c => c.language !== voice.language) ? 2 : 0)
        + (voice.gender && chosen.every(c => c.gender !== voice.gender) ? 1 : 0);
      if (score > bestScore) { bestScore = score; best = voice; }
    }
    chosen.push(best);
  }

  return chosen;
}

/**
 * Work out who sounds like what.
 *
 * Pure, and separate from fetching the voice list, so a screen holding that list can
 * compute the result of a choice the instant it is tapped — which is what makes the
 * picker able to play a sample without waiting on anything.
 */
export function resolveStyles(
  speakers: DialogueSpeaker[],
  voices: SpanishVoice[],
  overrides: VoiceOverrides = {},
): VoiceAssignment {
  const defaults = pickSpread(voices, speakers.length);

  const chosen = speakers.map((speaker, i) => {
    const wanted = overrides[speaker.id];
    return (wanted ? voices.find(v => v.identifier === wanted) : undefined) ?? defaults[i];
  });

  // Two passes, because the pitch fallback depends on whether *every* speaker ended up
  // with a voice of their own — including after the learner has overridden some of them.
  const identifiers = chosen.map(v => v?.identifier).filter(Boolean) as string[];
  const distinct = identifiers.length === speakers.length
    && new Set(identifiers).size === speakers.length;

  const styles: Record<string, VoiceStyle> = {};
  speakers.forEach((speaker, i) => {
    styles[speaker.id] = {
      voice:    chosen[i]?.identifier,
      language: chosen[i]?.language ?? SPANISH,
      pitch:    speaker.pitch
        ?? (distinct ? 1.0 : SHARED_VOICE_PITCHES[i % SHARED_VOICE_PITCHES.length]!),
    };
  });

  return { styles, voiceCount: voices.length, distinct };
}

/** Give each speaker a voice, falling back to pitch when the device has too few. */
export async function assignVoices(
  speakers: DialogueSpeaker[],
  overrides: VoiceOverrides = {},
): Promise<VoiceAssignment> {
  return resolveStyles(speakers, await listSpanishVoices(), overrides);
}

/**
 * Speak a sample in one specific voice.
 *
 * For the picker, so a choice can be heard before it is lived with. Stops whatever is
 * speaking and takes the same beat as the sequencer does before starting, for the same
 * Android reason — callers should stop playback properly first, since this deliberately
 * knows nothing about the sequence's epoch.
 */
let previewTimer: ReturnType<typeof setTimeout> | null = null;

export function previewVoice(style: VoiceStyle | undefined, text: string): void {
  if (previewTimer) { clearTimeout(previewTimer); previewTimer = null; }
  void Speech.stop();

  previewTimer = setTimeout(() => {
    previewTimer = null;
    Speech.speak(text, {
      language: style?.language ?? SPANISH,
      rate:     DEFAULT_RATE,
      pitch:    style?.pitch ?? 1.0,
      voice:    style?.voice,
    });
  }, RESTART_DELAY_MS);
}

export interface DialoguePlayback {
  /** Line being spoken, or last spoken. `-1` before playback has started. */
  index: number;
  playing: boolean;
  /** True once the last line has finished, until playback starts again. */
  finished: boolean;
  rate: number;
  /** Null until the voice list resolves; the transport stays disabled until then. */
  voices: VoiceAssignment | null;
  /** A limitation worth telling the learner about, or null when there is none. */
  warning: string | null;
  error: string | null;

  /** Start, or resume from the beginning of the line playback stopped in. */
  play: (from?: number) => void;
  pause: () => void;
  restart: () => void;
  /** Move by whole lines and keep playing. */
  step: (delta: number) => void;
  /** Speak one line on its own, leaving the sequence stopped there. */
  replayLine: (index: number) => void;
  changeRate: (rate: number) => void;
}

export function useDialoguePlayer(
  lines: { speaker: string; es: string }[],
  speakers: DialogueSpeaker[],
  initialRate: number = DEFAULT_RATE,
  overrides: VoiceOverrides = {},
): DialoguePlayback {
  const [index,    setIndexState]    = useState(-1);
  const [playing,  setPlayingState]  = useState(false);
  const [finished, setFinishedState] = useState(false);
  const [rate,     setRateState]     = useState(initialRate);
  const [voices,   setVoices]        = useState<VoiceAssignment | null>(null);
  const [error,    setError]         = useState<string | null>(null);

  /**
   * Every value the sequence reads lives in a ref as well as in state.
   *
   * The step function is scheduled through timers and TTS callbacks, so by the time it
   * runs it is looking at a closure from an arbitrarily old render. Refs are the
   * authoritative copy; the state exists only so React re-renders the screen.
   */
  const indexRef    = useRef(-1);
  const playingRef  = useRef(false);
  const finishedRef = useRef(false);
  const rateRef     = useRef(initialRate);
  const voicesRef   = useRef<VoiceAssignment | null>(null);
  const linesRef    = useRef(lines);
  linesRef.current  = lines;

  /** Discriminates the current playthrough from cancelled ones. See the file header. */
  const epoch = useRef(0);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const alive = useRef(true);

  const setLine = useCallback((i: number) => { indexRef.current = i; setIndexState(i); }, []);
  const setRunning = useCallback((v: boolean) => { playingRef.current = v; setPlayingState(v); }, []);
  const setDone = useCallback((v: boolean) => { finishedRef.current = v; setFinishedState(v); }, []);

  /** Cancel anything scheduled or speaking, and invalidate callbacks already in flight. */
  const halt = useCallback(() => {
    epoch.current += 1;
    if (timer.current) { clearTimeout(timer.current); timer.current = null; }
    void Speech.stop();
  }, []);

  /**
   * Component lifetime, kept strictly separate from the voice effect below.
   *
   * `alive` gates every scheduled step, so it must flip only on mount and unmount. Tying
   * it to anything that re-runs — which the voice effect now does, whenever the learner
   * changes a character's voice — would silently kill playback mid-dialogue.
   *
   * Leaving the screen must also silence the phone, or the dialogue carries on talking
   * over whatever the learner opened next.
   */
  useEffect(() => {
    alive.current = true;
    return () => { alive.current = false; halt(); };
  }, [halt]);

  // ─── Voices ─────────────────────────────────────────────────────────────────

  // Identities and choices, not the objects holding them: the caller rebuilds both on
  // every render, and re-resolving on each one would reassign voices mid-playback.
  const speakerKey  = speakers.map(s => s.id).join('|');
  const overrideKey = Object.entries(overrides).map(([k, v]) => `${k}=${v}`).sort().join('&');

  useEffect(() => {
    let current = true;
    void (async () => {
      const assignment = await assignVoices(speakers, overrides);
      if (!current || !alive.current) return;
      // The running sequence reads this on its next line, so a voice changed mid-dialogue
      // takes effect at the next thing that character says rather than interrupting.
      voicesRef.current = assignment;
      setVoices(assignment);
    })();
    return () => { current = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [speakerKey, overrideKey]);

  // ─── Speaking ───────────────────────────────────────────────────────────────

  /**
   * Speak one line.
   *
   * `onDone` and `onStopped` can both fire for a single utterance, so completion is
   * latched: only the first report counts, and a report caused by an interruption never
   * calls back into the sequence.
   */
  const utter = useCallback((i: number, onComplete?: () => void) => {
    const line = linesRef.current[i];
    if (!line) return;

    const style = voicesRef.current?.styles[line.speaker];
    let settled = false;

    Speech.speak(line.es, {
      // The voice's own tag rather than a fixed one: now that regions are mixed, telling
      // a Mexican voice it is reading `es-ES` is how you get an accent applied twice.
      language: style?.language ?? SPANISH,
      rate:     rateRef.current,
      pitch:    style?.pitch ?? 1.0,
      voice:    style?.voice,
      onDone:   () => { if (settled) return; settled = true; onComplete?.(); },
      onStopped: () => { settled = true; },
      onError: (e: Error) => {
        if (settled) return;
        settled = true;
        if (!alive.current) return;
        // Stop rather than skip on. If the engine cannot speak this line it almost
        // certainly cannot speak the next one either, and racing silently through a
        // whole dialogue looks like the app is broken in a way the learner cannot name.
        epoch.current += 1;
        setRunning(false);
        setError(e?.message
          ? `The phone's speech engine failed: ${e.message}`
          : "The phone's speech engine could not read this line.");
      },
    });
  }, [setRunning]);

  /** Play the sequence from `start` to the end. */
  const runFrom = useCallback((start: number) => {
    const total = linesRef.current.length;
    if (total === 0) return;

    halt();
    const mine = epoch.current;
    setError(null);
    setDone(false);
    setRunning(true);

    const step = (i: number) => {
      if (mine !== epoch.current || !alive.current) return;

      if (i >= linesRef.current.length) {
        setRunning(false);
        setDone(true);
        return;
      }

      setLine(i);
      utter(i, () => {
        if (mine !== epoch.current) return;
        timer.current = setTimeout(
          () => { if (mine === epoch.current) step(i + 1); },
          Math.round(GAP_MS / rateRef.current),
        );
      });
    };

    timer.current = setTimeout(() => {
      if (mine === epoch.current) step(Math.max(0, Math.min(start, total - 1)));
    }, RESTART_DELAY_MS);
  }, [halt, setDone, setLine, setRunning, utter]);

  // ─── Transport ──────────────────────────────────────────────────────────────

  const play = useCallback((from?: number) => {
    if (from !== undefined) { runFrom(from); return; }
    // Replaying a finished dialogue starts it over; otherwise pick up at the line that
    // was interrupted, since only part of it was heard.
    runFrom(finishedRef.current ? 0 : Math.max(0, indexRef.current));
  }, [runFrom]);

  const pause = useCallback(() => { halt(); setRunning(false); }, [halt, setRunning]);

  const restart = useCallback(() => { runFrom(0); }, [runFrom]);

  const step = useCallback((delta: number) => {
    const total = linesRef.current.length;
    if (total === 0) return;
    runFrom(Math.max(0, Math.min(indexRef.current + delta, total - 1)));
  }, [runFrom]);

  /**
   * Hear one line again without losing your place in a way that matters.
   *
   * Leaves the sequence stopped on that line, so pressing play afterwards continues from
   * there — which is what someone who just re-listened to line four wants next.
   */
  const replayLine = useCallback((i: number) => {
    halt();
    setRunning(false);
    setDone(false);
    setLine(i);
    setError(null);

    const mine = epoch.current;
    timer.current = setTimeout(() => { if (mine === epoch.current) utter(i); }, RESTART_DELAY_MS);
  }, [halt, setDone, setLine, setRunning, utter]);

  /**
   * Change speed, and prove it immediately.
   *
   * An utterance already in the engine cannot be re-rated, so a change during playback
   * restarts the current line. Hearing the difference at once is worth losing a second
   * of a line the learner is about to hear again anyway.
   */
  const changeRate = useCallback((next: number) => {
    rateRef.current = next;
    setRateState(next);
    if (playingRef.current) runFrom(Math.max(0, indexRef.current));
  }, [runFrom]);

  const warning = useMemo(() => {
    if (!voices) return null;
    if (voices.voiceCount === 0) {
      return 'No Spanish voice was found on this phone. Playback will use the default '
        + 'voice, which may read the Spanish as if it were English. Install a Spanish '
        + 'voice under the system text-to-speech settings.';
    }
    if (!voices.distinct) {
      return 'Two characters are sharing a voice, so they are told apart by pitch. Tap a '
        + 'character below to pick a different voice, or install another Spanish voice '
        + 'in the system text-to-speech settings.';
    }
    return null;
  }, [voices]);

  return {
    index, playing, finished, rate, voices, warning, error,
    play, pause, restart, step, replayLine, changeRate,
  };
}
