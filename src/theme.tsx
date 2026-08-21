import { createContext, useContext, useMemo, useState, type ReactNode } from 'react';
import { useColorScheme } from 'react-native';
import { getAppSetting, setAppSetting } from './db';

export const dark = {
  bg:           '#0d0d12',
  bg2:          '#111118',
  surface:      '#17171f',
  surface2:     '#1e1e28',
  surface3:     '#252532',
  border:       '#2c2c3d',
  border2:      '#363648',
  /**
   * Warm amber, lifted a little from the light theme's value.
   *
   * The same hex on a near-black background reads muddier than it does on white, so the
   * dark theme takes a brighter, slightly more saturated version to hold the same
   * apparent weight.
   */
  accent:       '#f0913f',
  accentSoft:   '#3b2513',
  /**
   * `surface` at 90% alpha, for the floating tab bar.
   *
   * The bar sits over the screen rather than beside it, so whatever is scrolling past
   * shows through faintly and the bar reads as a layer above the content instead of a
   * strip cut out of it. Kept as its own token because it has to stay in step with
   * `surface` — a bar tinted from a different base would look like a mistake.
   */
  surfaceGlass: 'rgba(23, 23, 31, 0.9)',
  /** Deep panel used to set one card apart from the rest without another hue. */
  contrast:     '#1b1f2e',
  contrastText: '#f2f4fb',
  green:        '#22c55e',
  greenSoft:    '#052e16',
  red:          '#ef4444',
  redSoft:      '#2d0a0a',
  yellow:       '#f59e0b',
  yellowSoft:   '#1a1000',
  blue:         '#60a5fa',
  purple:       '#c084fc',
  text:         '#eeeef5',
  text2:        '#a0a0b8',
  muted:        '#6b6b88',
  muted2:       '#4a4a62',
};

export const light = {
  bg:           '#f5f5fa',
  bg2:          '#ededf5',
  surface:      '#ffffff',
  surface2:     '#f8f8fc',
  surface3:     '#f0f0f8',
  border:       '#e6e6ef',
  border2:      '#d4d4e8',
  accent:       '#d97528',
  accentSoft:   '#fdf1e5',
  surfaceGlass: 'rgba(255, 255, 255, 0.9)',
  contrast:     '#1b1f2e',
  contrastText: '#f2f4fb',
  green:        '#16a34a',
  greenSoft:    '#f0fdf4',
  red:          '#dc2626',
  redSoft:      '#fef2f2',
  yellow:       '#d97706',
  yellowSoft:   '#fffbeb',
  blue:         '#2563eb',
  purple:       '#7c3aed',
  text:         '#1a1a2e',
  text2:        '#4a4a6a',
  muted:        '#6b7280',
  muted2:       '#9ca3af',
};

export type Theme = typeof dark;

// ─── Light, dark, or whatever the phone says ──────────────────────────────────

/** What the user picked. `system` defers to the OS and keeps following it. */
export type ThemeMode = 'light' | 'dark' | 'system';

export const THEME_MODES: readonly ThemeMode[] = ['system', 'light', 'dark'];

interface ThemeState {
  mode: ThemeMode;
  /** What `mode` works out to right now, with the OS setting folded in. */
  scheme: 'light' | 'dark';
  theme: Theme;
  setMode(mode: ThemeMode): void;
}

const ThemeContext = createContext<ThemeState | null>(null);

/**
 * Reads the stored choice.
 *
 * SQLite is queried synchronously so the first paint is already in the right theme.
 * Going through an async read would show one frame of whatever the default was before
 * correcting itself, which is exactly the flash the setting exists to avoid.
 *
 * Reading here also makes the theme the first thing in the app to touch the database,
 * which is why both accesses are guarded. A database that will not open is a real
 * problem, but it is not this module's problem to report — losing the colour scheme
 * along with it would replace a broken screen with a blank app.
 */
function storedMode(): ThemeMode {
  try {
    const raw = getAppSetting('theme_mode');
    return raw === 'light' || raw === 'dark' || raw === 'system' ? raw : 'system';
  } catch {
    return 'system';
  }
}

function storeMode(mode: ThemeMode): void {
  try {
    setAppSetting('theme_mode', mode);
  } catch {
    // The choice still applies for this run; it just will not survive a restart.
  }
}

export function ThemeProvider({ children }: { children: ReactNode }) {
  const system = useColorScheme();
  const [mode, setModeState] = useState<ThemeMode>(storedMode);

  const value = useMemo<ThemeState>(() => {
    // `useColorScheme` returns null where the platform has no preference to report.
    // Dark is the app's own default, so that is what an absent answer falls back to.
    const scheme = mode === 'system' ? (system === 'light' ? 'light' : 'dark') : mode;
    return {
      mode,
      scheme,
      theme: scheme === 'light' ? light : dark,
      setMode: (next: ThemeMode) => { setModeState(next); storeMode(next); },
    };
  }, [mode, system]);

  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}

/** The palette to paint with. */
export function useTheme(): Theme {
  const state = useContext(ThemeContext);
  const system = useColorScheme();
  // Falling back rather than throwing keeps anything rendered outside the provider —
  // an error screen, a test harness — painting in something reasonable.
  return state ? state.theme : system === 'light' ? light : dark;
}

/** The choice itself, for the screen that sets it and the status bar that follows it. */
export function useThemeMode(): ThemeState {
  const state = useContext(ThemeContext);
  if (!state) throw new Error('useThemeMode must be used inside <ThemeProvider>');
  return state;
}

export const radius = {
  sm: 6, md: 10, lg: 14, xl: 20, xxl: 26, full: 999,
};

/**
 * Card elevation.
 *
 * Cards are separated by lift rather than by outline: a soft shadow on light, and on
 * dark a near-invisible one, since a shadow cast onto near-black is only visible as a
 * murky halo. Dark keeps its hairline border instead — that is what actually separates
 * surfaces there.
 *
 * `elevation` drives Android; the `shadow*` properties drive iOS. Both are needed.
 */
export const elevation = {
  card: {
    shadowColor:   '#0b1020',
    shadowOpacity: 0.07,
    shadowRadius:  12,
    shadowOffset:  { width: 0, height: 4 },
    elevation:     2,
  },
  /** For the one prominent card per screen, and for raised buttons. */
  raised: {
    shadowColor:   '#0b1020',
    shadowOpacity: 0.13,
    shadowRadius:  18,
    shadowOffset:  { width: 0, height: 8 },
    elevation:     5,
  },
} as const;

export const spacing = {
  xs: 4, sm: 8, md: 12, lg: 16, xl: 24, xxl: 32,
};

export const fontSize = {
  xs: 11, sm: 13, md: 15, lg: 17, xl: 20, xxl: 26, xxxl: 36,
};
