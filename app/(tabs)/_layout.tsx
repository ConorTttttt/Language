import { Tabs } from 'expo-router';
import { useColorScheme } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { dark, light } from '../../src/theme';

export default function TabLayout() {
  const scheme = useColorScheme();
  const t = scheme === 'light' ? light : dark;
  const insets = useSafeAreaInsets();

  return (
    <Tabs
      screenOptions={{
        headerShown:          false,
        tabBarStyle:          { backgroundColor: t.surface, borderTopColor: t.border, height: 60 + insets.bottom, paddingBottom: insets.bottom },
        tabBarActiveTintColor:   t.accent,
        tabBarInactiveTintColor: t.muted,
        tabBarLabelStyle:     { fontSize: 11, fontWeight: '600', marginBottom: 6 },
      }}
    >
      {/* `index` is the learning session hub — both the landing route and the primary
          action, so there is no separate dashboard tab.

          Labels are kept to five characters so nothing truncates at large system font
          scales, and each icon says what the tab is for rather than what it is about:
          📖 reads as "look something up", which is what the word browser is. */}
      <Tabs.Screen name="index"             options={{ title: 'Learn',    tabBarIcon: ({ color }) => <TabIcon emoji="🧠" color={color} /> }} />
      <Tabs.Screen name="acquisition-vocab" options={{ title: 'Words',    tabBarIcon: ({ color }) => <TabIcon emoji="📖" color={color} /> }} />
      <Tabs.Screen name="verbs"             options={{ title: 'Verbs',    tabBarIcon: ({ color }) => <TabIcon emoji="🔤" color={color} /> }} />
      <Tabs.Screen name="conversations"     options={{ title: 'Talk',     tabBarIcon: ({ color }) => <TabIcon emoji="💬" color={color} /> }} />
      <Tabs.Screen name="settings"          options={{ title: 'Settings', tabBarIcon: ({ color }) => <TabIcon emoji="⚙️" color={color} /> }} />
    </Tabs>
  );
}

function TabIcon({ emoji, color }: { emoji: string; color: string }) {
  const { Text } = require('react-native');
  return <Text style={{ fontSize: 20 }}>{emoji}</Text>;
}
