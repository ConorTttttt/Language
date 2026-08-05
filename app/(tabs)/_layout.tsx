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
      <Tabs.Screen name="index"         options={{ title: 'Home',          tabBarIcon: ({ color }) => <TabIcon emoji="🏠" color={color} /> }} />
      <Tabs.Screen name="practice"      options={{ title: 'Practice',      tabBarIcon: ({ color }) => <TabIcon emoji="🎯" color={color} /> }} />
      <Tabs.Screen name="conversations" options={{ title: 'Conversations', tabBarIcon: ({ color }) => <TabIcon emoji="💬" color={color} /> }} />
      <Tabs.Screen name="vocabulary"    options={{ title: 'Vocabulary',    tabBarIcon: ({ color }) => <TabIcon emoji="📖" color={color} /> }} />
      <Tabs.Screen name="verbs"         options={{ title: 'Verbs',         tabBarIcon: ({ color }) => <TabIcon emoji="🔤" color={color} /> }} />
      <Tabs.Screen name="settings"      options={{ title: 'Settings',      tabBarIcon: ({ color }) => <TabIcon emoji="⚙️" color={color} /> }} />
      <Tabs.Screen name="learn"             options={{ title: 'Learn',         tabBarIcon: ({ color }) => <TabIcon emoji="🧠" color={color} /> }} />
      <Tabs.Screen name="acquisition-vocab" options={{ title: 'Constructions', tabBarIcon: ({ color }) => <TabIcon emoji="🔬" color={color} /> }} />
    </Tabs>
  );
}

function TabIcon({ emoji, color }: { emoji: string; color: string }) {
  const { Text } = require('react-native');
  return <Text style={{ fontSize: 20 }}>{emoji}</Text>;
}
