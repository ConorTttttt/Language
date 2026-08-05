import { Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { useColorScheme } from 'react-native';

export default function RootLayout() {
  const scheme = useColorScheme();

  return (
    <>
      <StatusBar style={scheme === 'light' ? 'dark' : 'light'} />
      <Stack screenOptions={{ headerShown: false }}>
        <Stack.Screen name="(tabs)" />
        <Stack.Screen name="session" />
        <Stack.Screen name="results" />
        <Stack.Screen name="conversation" />
        <Stack.Screen name="branching" />
        <Stack.Screen name="morphology-session" />
        <Stack.Screen name="morphology-progress" />
        <Stack.Screen name="morphology-inventory" />
        <Stack.Screen name="morphology-sandbox" />
        <Stack.Screen name="acquisition-session" />
        <Stack.Screen name="acquisition-results" />
        <Stack.Screen name="acquisition-import" />
      </Stack>
    </>
  );
}
