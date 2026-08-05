import { View, Text, TouchableOpacity } from 'react-native';
import { useRouter, useLocalSearchParams } from 'expo-router';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useTheme, spacing, fontSize, radius } from '../src/theme';

export default function ConversationScreen() {
  const t      = useTheme();
  const router = useRouter();
  const { id } = useLocalSearchParams<{ id: string }>();

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: t.bg, justifyContent: 'center', alignItems: 'center', padding: spacing.xl }}>
      <Text style={{ fontSize: 56, marginBottom: spacing.lg }}>💬</Text>
      <Text style={{ color: t.text, fontSize: fontSize.xl, fontWeight: '900', textAlign: 'center', marginBottom: spacing.sm }}>
        {id?.replace(/_/g, ' ').replace(/\b\w/g, l => l.toUpperCase())}
      </Text>
      <Text style={{ color: t.muted, fontSize: fontSize.md, textAlign: 'center', marginBottom: spacing.xxl }}>
        Conversation mode is coming in the next update. Practice vocabulary sessions work now!
      </Text>
      <TouchableOpacity
        style={{ backgroundColor: t.accent, borderRadius: radius.lg, padding: spacing.lg, paddingHorizontal: spacing.xxl }}
        onPress={() => router.back()}
      >
        <Text style={{ color: '#fff', fontWeight: '800', fontSize: fontSize.md }}>Go Back</Text>
      </TouchableOpacity>
    </SafeAreaView>
  );
}
