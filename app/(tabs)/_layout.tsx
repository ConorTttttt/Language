import { Tabs } from 'expo-router';
import { useColorScheme } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Ionicons from '@expo/vector-icons/Ionicons';
import { dark, light, radius, spacing } from '../../src/theme';

/**
 * Tab bar.
 *
 * The active tab is marked by a filled pill behind its icon and label rather than by
 * colour alone, which survives being glanced at and does not rely on the user
 * distinguishing two tints of the same hue.
 *
 * Icons are vector rather than emoji for exactly that reason: emoji cannot be tinted, so
 * they stay full-colour on top of the active pill and fight it. These take the active
 * tint like the label does.
 */
export default function TabLayout() {
  const scheme = useColorScheme();
  const t = scheme === 'light' ? light : dark;
  const insets = useSafeAreaInsets();

  return (
    <Tabs
      screenOptions={{
        headerShown: false,
        tabBarStyle: {
          backgroundColor:  t.surface,
          borderTopColor:   t.border,
          height:           64 + insets.bottom,
          paddingBottom:    insets.bottom + 6,
          paddingTop:       6,
          paddingHorizontal: spacing.xs,
        },
        // The pill. `tabBarItemStyle` is what the active background paints into, so the
        // radius has to live here rather than on the bar.
        tabBarItemStyle: {
          borderRadius:     radius.full,
          marginHorizontal: 3,
          paddingVertical:  4,
        },
        tabBarActiveBackgroundColor: t.accent,
        tabBarActiveTintColor:       '#ffffff',
        tabBarInactiveTintColor:     t.muted,
        tabBarLabelStyle: { fontSize: 11, fontWeight: '700', marginBottom: 2 },
      }}
    >
      {/* `index` is the learning session hub — both the landing route and the primary
          action, so there is no separate dashboard tab.

          Labels are kept to five characters so nothing truncates at large system font
          scales, and each icon says what the tab is for rather than what it is about:
          a book reads as "look something up", which is what the word browser is. */}
      <Tabs.Screen
        name="index"
        options={{ title: 'Learn', tabBarIcon: p => <TabIcon name="school" {...p} /> }}
      />
      <Tabs.Screen
        name="acquisition-vocab"
        options={{ title: 'Words', tabBarIcon: p => <TabIcon name="book" {...p} /> }}
      />
      <Tabs.Screen
        name="verbs"
        options={{ title: 'Verbs', tabBarIcon: p => <TabIcon name="swap-horizontal" {...p} /> }}
      />
      <Tabs.Screen
        name="conversations"
        options={{ title: 'Talk', tabBarIcon: p => <TabIcon name="chatbubbles" {...p} /> }}
      />
      <Tabs.Screen
        name="settings"
        options={{ title: 'Settings', tabBarIcon: p => <TabIcon name="settings-sharp" {...p} /> }}
      />
    </Tabs>
  );
}

function TabIcon({ name, color, focused }: {
  name: keyof typeof Ionicons.glyphMap; color: string; focused: boolean;
}) {
  // Outline when idle, solid when active — a second, non-colour signal for which tab
  // you are on, which matters on the pill where the label is already white.
  const glyph = (focused ? name : `${name}-outline`) as keyof typeof Ionicons.glyphMap;
  return <Ionicons name={glyph in Ionicons.glyphMap ? glyph : name} size={21} color={color} />;
}
