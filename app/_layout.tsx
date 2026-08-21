import { Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { ScrollView, Text, View } from 'react-native';
import { ThemeProvider, useThemeMode } from '../src/theme';

export default function RootLayout() {
  return (
    <ThemeProvider>
      <AppShell />
    </ThemeProvider>
  );
}

/**
 * Everything below the theme provider.
 *
 * Split out because the status bar has to follow the *resolved* scheme — the user's
 * choice once the system setting has been folded in — and that is only readable from
 * inside the provider it is declared next to.
 */
function AppShell() {
  const { scheme } = useThemeMode();

  return (
    <>
      <StatusBar style={scheme === 'light' ? 'dark' : 'light'} />
      <Stack screenOptions={{ headerShown: false }}>
        <Stack.Screen name="(tabs)" />
        <Stack.Screen name="session" />
        <Stack.Screen name="results" />
        <Stack.Screen name="conversation" />
        <Stack.Screen name="listening-session" />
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

/**
 * Expo Router renders this in place of a route that throws while rendering.
 *
 * Without it, a render error takes the app down with nothing on screen to say why —
 * which is all a standalone build can show, since it has no dev overlay to fall back
 * on. Colours are hardcoded and nothing is imported from the app's own modules, so the
 * boundary cannot fail for the same reason the screen underneath it did.
 */
export function ErrorBoundary({ error, retry }: { error: Error; retry: () => Promise<void> }) {
  return (
    <View style={{ flex: 1, backgroundColor: '#0d0d12', padding: 20, paddingTop: 64 }}>
      <Text style={{ color: '#f87171', fontSize: 20, fontWeight: '900', marginBottom: 10 }}>
        Startup error
      </Text>
      <Text selectable style={{ color: '#eeeef5', fontSize: 15, fontWeight: '700', marginBottom: 14 }}>
        {String(error?.name ?? 'Error')}: {String(error?.message ?? 'no message')}
      </Text>
      <ScrollView style={{ flex: 1 }} contentContainerStyle={{ paddingBottom: 20 }}>
        <Text selectable style={{ color: '#9a9ab0', fontSize: 11, fontFamily: 'monospace', lineHeight: 16 }}>
          {String(error?.stack ?? 'no stack available')}
        </Text>
      </ScrollView>
      <Text
        onPress={retry}
        style={{ color: '#7c6cfc', fontSize: 16, fontWeight: '800', paddingVertical: 14, textAlign: 'center' }}
      >
        Tap to retry
      </Text>
    </View>
  );
}
