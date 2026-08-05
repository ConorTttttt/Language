import { View, Text } from 'react-native';
import { useTheme, fontSize } from '../theme';

/**
 * The app mark — an "¡ !" pair, the same geometry `scripts/generate-icons.mjs` draws
 * into assets/icon.png.
 *
 * Built from views rather than shipping an image, so it takes the theme's accent colour
 * in both light and dark mode and stays crisp at any size. The proportions are kept in
 * step with the generator by hand; change one and change the other.
 */
export function LogoMark({ size = 24, color }: { size?: number; color?: string }) {
  const t    = useTheme();
  const tint = color ?? t.accent;

  const barW = size * 0.185;
  const dotR = barW * 0.60;
  const gap  = size * 0.095;
  const barH = size - dotR * 2 - gap;

  const dot = { width: dotR * 2, height: dotR * 2, borderRadius: dotR, backgroundColor: tint };
  const bar = { width: barW, height: barH, borderRadius: barW / 2, backgroundColor: tint };
  // The two children total `size - gap`, so space-between distributes exactly `gap`.
  const column = { height: size, alignItems: 'center' as const, justifyContent: 'space-between' as const };

  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: size * 0.16, height: size }}>
      <View style={column}>
        <View style={dot} />
        <View style={bar} />
      </View>
      <View style={column}>
        <View style={bar} />
        <View style={dot} />
      </View>
    </View>
  );
}

/** Mark plus wordmark, for screen headers. */
export function Logo({ size = 26 }: { size?: number }) {
  const t = useTheme();
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: size * 0.38 }}>
      <LogoMark size={size} />
      <Text style={{ color: t.accent, fontSize: fontSize.xxl, fontWeight: '900' }}>VocabEngine</Text>
    </View>
  );
}
