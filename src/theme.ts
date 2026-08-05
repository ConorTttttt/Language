import { useColorScheme } from 'react-native';

export const dark = {
  bg:           '#0d0d12',
  bg2:          '#111118',
  surface:      '#17171f',
  surface2:     '#1e1e28',
  surface3:     '#252532',
  border:       '#2c2c3d',
  border2:      '#363648',
  accent:       '#7c6cfc',
  accentSoft:   '#2a2460',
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
  border:       '#e2e2ee',
  border2:      '#d4d4e8',
  accent:       '#6c5ce7',
  accentSoft:   '#ede9ff',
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
  sm: 6, md: 10, lg: 14, xl: 20, full: 999,
};

export const spacing = {
  xs: 4, sm: 8, md: 12, lg: 16, xl: 24, xxl: 32,
};

export const fontSize = {
  xs: 11, sm: 13, md: 15, lg: 17, xl: 20, xxl: 26, xxxl: 36,
};
