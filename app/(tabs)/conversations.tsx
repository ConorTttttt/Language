import { useEffect, useState } from 'react';
import { View, Text, ScrollView, TouchableOpacity, StyleSheet } from 'react-native';
import { useRouter } from 'expo-router';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useTheme, spacing, fontSize, radius } from '../../src/theme';

interface ConvMeta {
  id: string; title: string; description: string; cefr: string;
  difficulty?: string; tags: string[]; isBranching: boolean;
  totalTurns: number; setting_en: string;
}

const CEFR_COLORS: Record<string, string> = {
  A1: '#22c55e', A2: '#60a5fa', B1: '#f59e0b', B2: '#c084fc',
};

// Bundled conversations — in production these would be in assets
const BUNDLED_CONVERSATIONS: ConvMeta[] = [
  {
    id: 'cafe_simple',
    title: 'Ordering at a Café',
    description: 'Order a drink and pay the bill.',
    setting_en: 'A busy café in Spain.',
    cefr: 'A1',
    difficulty: 'Beginner',
    tags: ['cafe', 'ordering', 'survival'],
    isBranching: false,
    totalTurns: 6,
  },
];

export default function ConversationsScreen() {
  const t      = useTheme();
  const router = useRouter();
  const [conversations, setConversations] = useState<ConvMeta[]>(BUNDLED_CONVERSATIONS);

  const styles = makeStyles(t);

  const launch = (conv: ConvMeta) => {
    if (conv.isBranching) {
      router.push({ pathname: '/branching', params: { id: conv.id } } as never);
    } else {
      router.push({ pathname: '/conversation', params: { id: conv.id } } as never);
    }
  };

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: t.bg }}>
      <ScrollView contentContainerStyle={{ padding: spacing.lg, gap: spacing.md }}>
        <Text style={{ color: t.text, fontSize: fontSize.xl, fontWeight: '900' }}>💬 Conversations</Text>
        <Text style={{ color: t.muted, fontSize: fontSize.sm, marginTop: -8 }}>Real-world speaking practice</Text>

        {conversations.map(conv => (
          <TouchableOpacity key={conv.id} style={styles.card} onPress={() => launch(conv)} activeOpacity={0.8}>
            <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: spacing.sm }}>
              <Text style={{ color: t.text, fontWeight: '800', fontSize: fontSize.md, flex: 1 }}>
                {conv.isBranching ? '🔀' : '💬'} {conv.title}
              </Text>
              <View style={{ flexDirection: 'row', gap: spacing.xs, marginLeft: spacing.sm }}>
                {conv.difficulty && (
                  <View style={{ backgroundColor: t.yellowSoft, borderRadius: radius.sm, paddingHorizontal: 6, paddingVertical: 2, borderWidth: 1, borderColor: t.yellow }}>
                    <Text style={{ color: t.yellow, fontSize: fontSize.xs, fontWeight: '700' }}>{conv.difficulty}</Text>
                  </View>
                )}
                <View style={{
                  backgroundColor: `${CEFR_COLORS[conv.cefr] ?? t.muted}22`,
                  borderRadius: radius.sm, paddingHorizontal: 6, paddingVertical: 2,
                  borderWidth: 1, borderColor: `${CEFR_COLORS[conv.cefr] ?? t.muted}55`,
                }}>
                  <Text style={{ color: CEFR_COLORS[conv.cefr] ?? t.muted, fontSize: fontSize.xs, fontWeight: '700' }}>{conv.cefr}</Text>
                </View>
              </View>
            </View>

            <Text style={{ color: t.muted, fontSize: fontSize.sm, marginBottom: spacing.sm }}>{conv.setting_en}</Text>

            <View style={{ flexDirection: 'row', gap: spacing.sm, flexWrap: 'wrap' }}>
              <Text style={{ color: t.muted, fontSize: fontSize.xs }}>{conv.totalTurns} turns</Text>
              {conv.tags.slice(0, 3).map(tag => (
                <View key={tag} style={{ backgroundColor: t.surface2, borderRadius: radius.full, paddingHorizontal: 8, paddingVertical: 2 }}>
                  <Text style={{ color: t.muted, fontSize: fontSize.xs }}>{tag}</Text>
                </View>
              ))}
            </View>
          </TouchableOpacity>
        ))}
      </ScrollView>
    </SafeAreaView>
  );
}

function makeStyles(t: ReturnType<typeof useTheme>) {
  return StyleSheet.create({
    card: {
      backgroundColor: t.surface,
      borderRadius:    radius.lg,
      padding:         spacing.lg,
      borderWidth:     1,
      borderColor:     t.border,
    },
  });
}
