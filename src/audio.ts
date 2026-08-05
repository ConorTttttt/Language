import * as Speech from 'expo-speech';

// Spanish voice. Falls back to the device default if no es-ES voice is installed.
const SPANISH = 'es-ES';

// Slightly under normal speed — learners need the extra beat to catch word boundaries.
const LEARNER_RATE = 0.85;

/**
 * Speak a Spanish word or phrase aloud. Any in-flight speech is cancelled first so
 * rapid replay taps never overlap.
 *
 * `onDone` fires on completion, interruption, and error alike, so callers can always
 * rely on it to clear a "speaking" indicator.
 */
export function speakSpanish(text: string, onDone?: () => void): void {
  Speech.stop();
  Speech.speak(text, {
    language: SPANISH,
    rate:     LEARNER_RATE,
    pitch:    1.0,
    onDone,
    onStopped: onDone,
    onError:   onDone,
  });
}

/** Stop any in-flight speech. Safe to call when nothing is speaking. */
export function stopSpeaking(): void {
  Speech.stop();
}
