import { View, Text, TouchableOpacity, StyleSheet } from 'react-native';
import { useRouter } from 'expo-router';
import { SafeAreaView } from 'react-native-safe-area-context';
import { TabScrollView } from '../../src/components/TabBarChrome';
import { useTheme, spacing, fontSize, radius, elevation } from '../../src/theme';
import { listScenarios, type Scenario } from '../../src/conversationPrompt';

const CEFR_COLORS: Record<string, string> = {
  A1: '#22c55e', A2: '#60a5fa', B1: '#f59e0b', B2: '#c084fc',
};

export default function ConversationsScreen() {
  const t      = useTheme();
  const router = useRouter();

  /**
   * Cards come from the scenario definitions rather than a parallel list, so adding a
   * conversation is a single edit and a card can never point at a scenario that does not
   * exist.
   */
  const conversations = listScenarios();

  const styles = makeStyles(t);

  const launch = (conv: Scenario) => {
    router.push({ pathname: '/conversation', params: { id: conv.id } } as never);
  };

  return (
    <SafeAreaView edges={['top', 'left', 'right']} style={{ flex: 1, backgroundColor: t.bg }}>
      <TabScrollView contentContainerStyle={{ padding: spacing.lg, gap: spacing.md }}>
        <Text style={{ color: t.text, fontSize: fontSize.xxl, fontWeight: '900', letterSpacing: -0.5 }}>Talk</Text>
        <Text style={{ color: t.muted, fontSize: fontSize.sm, marginTop: -8 }}>Real-world speaking practice</Text>

        {conversations.map(conv => (
          <TouchableOpacity key={conv.id} style={styles.card} onPress={() => launch(conv)} activeOpacity={0.8}>
            <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: spacing.sm }}>
              <Text style={{ color: t.text, fontWeight: '800', fontSize: fontSize.md, flex: 1 }}>
                💬 {conv.title}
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

            <Text style={{ color: t.text2, fontSize: fontSize.sm }}>{conv.description}</Text>
            <Text style={{ color: t.muted, fontSize: fontSize.sm, marginBottom: spacing.sm }}>{conv.settingEn}</Text>

            <View style={{ flexDirection: 'row', gap: spacing.sm, flexWrap: 'wrap', alignItems: 'center' }}>
              {/* Open-ended rather than a turn count: the scene runs until the goal is met. */}
              <Text style={{ color: t.muted, fontSize: fontSize.xs }}>open-ended</Text>
              {conv.tags.slice(0, 3).map(tag => (
                <View key={tag} style={{ backgroundColor: t.surface2, borderRadius: radius.full, paddingHorizontal: 8, paddingVertical: 2 }}>
                  <Text style={{ color: t.muted, fontSize: fontSize.xs }}>{tag}</Text>
                </View>
              ))}
            </View>
          </TouchableOpacity>
        ))}
      </TabScrollView>
    </SafeAreaView>
  );
}

function makeStyles(t: ReturnType<typeof useTheme>) {
  return StyleSheet.create({
    card: {
      backgroundColor: t.surface,
      borderRadius:    radius.xl,
      padding:         spacing.lg,
      borderWidth:     1,
      borderColor:     t.border,
      ...elevation.card,
    },
  });
}
