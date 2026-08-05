import { useEffect, useRef } from 'react';

/**
 * Guarded access to expo-speech-recognition.
 *
 * The library resolves its native module at import time (`requireNativeModule`),
 * which throws inside Expo Go — that binary only ships Expo SDK modules, and this
 * is a third-party one with its own Android/iOS source and config plugin. Importing
 * it directly therefore takes down the whole screen rather than just the speech
 * exercise, so everything goes through this wrapper instead.
 *
 * Speech recognition needs a development build: `npx expo run:android`.
 */

type SpeechEvent = 'start' | 'result' | 'end' | 'error' | 'nomatch' | 'speechstart' | 'speechend';

interface StartOptions {
  lang?: string;
  interimResults?: boolean;
  continuous?: boolean;
}

interface NativeSpeechModule {
  start(options: StartOptions): void;
  stop(): void;
  abort(): void;
  requestPermissionsAsync(): Promise<{ granted: boolean }>;
  addListener(event: string, listener: (payload: unknown) => void): { remove(): void };
}

let nativeModule: NativeSpeechModule | null = null;

try {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  nativeModule = require('expo-speech-recognition').ExpoSpeechRecognitionModule as NativeSpeechModule;
} catch {
  nativeModule = null;
}

/** False inside Expo Go, true in a development build that bundled the native module. */
export const speechRecognitionAvailable = nativeModule !== null;

export const SPEECH_UNAVAILABLE_MESSAGE =
  'Speech recognition needs a development build — it is not part of Expo Go. Run "npx expo run:android" to enable it.';

/**
 * Subscribes to a native recognition event. Hooks are called unconditionally so the
 * hook order stays stable whether or not the native module resolved; the listener is
 * simply never attached when it is missing.
 */
export function useSpeechEvent<T = unknown>(event: SpeechEvent, listener: (payload: T) => void): void {
  const listenerRef = useRef(listener);
  useEffect(() => { listenerRef.current = listener; });

  useEffect(() => {
    if (!nativeModule) return;
    const sub = nativeModule.addListener(event, (payload) => listenerRef.current(payload as T));
    return () => sub.remove();
  }, [event]);
}

/** Begins Spanish recognition. No-ops when the native module is unavailable. */
export function startSpanishRecognition(): void {
  nativeModule?.start({ lang: 'es-ES', interimResults: true, continuous: false });
}

export function stopRecognition(): void {
  try { nativeModule?.stop(); } catch { /* already stopped */ }
}

export function abortRecognition(): void {
  try { nativeModule?.abort(); } catch { /* not running */ }
}

/** Returns false when unavailable or denied, so callers can show one message for both. */
export async function requestMicPermission(): Promise<boolean> {
  if (!nativeModule) return false;
  try {
    const { granted } = await nativeModule.requestPermissionsAsync();
    return granted;
  } catch {
    return false;
  }
}
