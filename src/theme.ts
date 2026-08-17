import { useColorScheme } from 'react-native';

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

export function useTheme(): Theme {
  const scheme = useColorScheme();
  return scheme === 'light' ? light : dark;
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
