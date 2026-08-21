import { Tabs } from 'expo-router';
import { Animated } from 'react-native';
import { BottomTabBar } from '@react-navigation/bottom-tabs';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Ionicons from '@expo/vector-icons/Ionicons';
import { TAB_BAR_HEIGHT, TabBarChromeProvider, useTabBarChrome } from '../../src/components/TabBarChrome';
import { spacing, useTheme } from '../../src/theme';

/**
 * Tab bar.
 *
 * The bar floats over the screens on a 90%-opaque background, and slides out of the way
 * when you scroll down into content — see `TabBarChrome`, which owns both the animation
 * and the padding the screens need in exchange.
 *
 * The active tab is marked by the icon itself lighting up in the accent colour and
 * filling in from its outline form. Two signals, neither of which is a block of colour
 * behind the tab: at this size a filled pill is most of the bar's height, which reads as
 * chrome competing with the content rather than as a quiet marker of where you are.
 *
 * Icons are vector rather than emoji for the same reason they are tinted at all: emoji
 * cannot take a colour, so they could not light up.
 */
export default function TabLayout() {
  return (
    <TabBarChromeProvider>
      <FloatingTabs />
    </TabBarChromeProvider>
  );
}

function FloatingTabs() {
  const t = useTheme();
  const insets = useSafeAreaInsets();
  const chrome = useTabBarChrome()!;

  const translateY = chrome.progress.interpolate({
    inputRange:  [0, 1],
    // A hairline past the full height, so no edge of the bar survives at the bottom of
    // the screen once it is away.
    outputRange: [0, chrome.height + 1],
  });

  return (
    <Tabs
      // Taking the bar out of the flex flow is what puts the screens underneath it
      // rather than above it, which is what the translucency needs to be worth having.
      tabBar={props => (
        <Animated.View
          style={{ position: 'absolute', left: 0, right: 0, bottom: 0, transform: [{ translateY }] }}
        >
          <BottomTabBar {...props} />
        </Animated.View>
      )}
      screenOptions={{
        headerShown: false,
        tabBarStyle: {
          backgroundColor:   t.surfaceGlass,
          borderTopColor:    t.border,
          // Must agree with the height `TabBarChrome` reserves at the end of every
          // screen; React Navigation reads this number back out of the style.
          height:            TAB_BAR_HEIGHT + insets.bottom,
          paddingBottom:     insets.bottom + 2,
          paddingTop:        2,
          paddingHorizontal: spacing.xs,
        },
        tabBarItemStyle:         { paddingVertical: 0 },
        tabBarActiveTintColor:   t.accent,
        tabBarInactiveTintColor: t.muted,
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
      {/* Listen sits next to Talk because they are the same skill from opposite ends —
          one produces Spanish, the other only receives it. */}
      <Tabs.Screen
        name="listening"
        options={{ title: 'Listen', tabBarIcon: p => <TabIcon name="headset" {...p} /> }}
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
  // you are on, and the one that still works for anyone who cannot see the accent.
  const glyph = (focused ? name : `${name}-outline`) as keyof typeof Ionicons.glyphMap;
  return <Ionicons name={glyph in Ionicons.glyphMap ? glyph : name} size={23} color={color} />;
}
