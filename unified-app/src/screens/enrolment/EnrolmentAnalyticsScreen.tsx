import { useCallback, useState } from "react";
import { ActivityIndicator, Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from "react-native";
import { useFocusEffect } from "@react-navigation/native";
import { useAuth } from "../../context/AuthContext";
import { useTheme } from "../../theme/ThemeContext";
import { Screen } from "../../components/Screen";
import { TypewriterText } from "../../components/TypewriterText";
import { Reports, ReportsView } from "../../components/reports/ReportsView";
import { usePipelineStages } from "../../hooks/usePipelineStages";
import { useTabBarScrollHandler } from "../../navigation/TabBarScrollContext";
import { useTabBarClearance } from "../../navigation/useTabBarClearance";
import { api } from "../../api/client";
import { describeError } from "../../utils/errorMessage";

async function fetchReports(token: string): Promise<Reports> {
  const [funnel, bySource, team, trend, velocity, lost, tasks, grades, yearly] = await Promise.all([
    api.getEnrolmentFunnel(token),
    api.getEnrolmentBySource(token),
    api.getEnrolmentCounsellorPerformance(token),
    api.getEnrolmentTrend(token, 6),
    api.getEnrolmentStageVelocity(token),
    api.getEnrolmentLostReasons(token),
    api.getEnrolmentTaskOutcomes(token),
    api.getEnrolmentGradeDemand(token),
    api.getEnrolmentYearlyTrend(token),
  ]);
  return { funnel, bySource, team, trend, velocity, lost, tasks, grades, yearly };
}

export function EnrolmentAnalyticsScreen() {
  const { accessToken } = useAuth();
  const { colors, pressedOpacity } = useTheme();
  const tabBarClearance = useTabBarClearance(8);
  const handleTabBarScroll = useTabBarScrollHandler();

  const [data, setData] = useState<Reports | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const { stages } = usePipelineStages();

  const load = useCallback(async () => {
    if (!accessToken) return;
    setIsLoading(true);
    setError(null);
    try {
      setData(await fetchReports(accessToken));
    } catch (err) {
      setError(describeError(err, "Couldn't load reports"));
    } finally {
      setIsLoading(false);
    }
  }, [accessToken]);

  useFocusEffect(
    useCallback(() => {
      load();
    }, [load])
  );

  return (
    <Screen>
      <ScrollView
        contentContainerStyle={[styles.container, { paddingBottom: tabBarClearance }]}
        showsVerticalScrollIndicator={false}
        refreshControl={<RefreshControl refreshing={isLoading && !!data} onRefresh={load} tintColor={colors.accent} />}
        onScroll={handleTabBarScroll}
        scrollEventThrottle={16}
      >
        <View style={styles.header}>
          <TypewriterText text="Analytics" style={[styles.title, { color: colors.textPrimary }]} cursorColor={colors.primaryBrand} />
          <Text style={[styles.subtitle, { color: colors.textMuted }]}>How your admissions are doing.</Text>
        </View>

        {/* A failed refresh keeps the last numbers on screen and says so. */}
        {data && error ? <Text style={[styles.stateText, { color: colors.danger }]}>{error}. Pull down to try again.</Text> : null}

        {!data ? (
          error ? (
            <View style={styles.state}>
              <Text style={[styles.stateText, { color: colors.danger }]}>{error}</Text>
              <Pressable
                onPress={load}
                accessibilityRole="button"
                style={({ pressed }) => [styles.retry, { borderColor: colors.accent }, pressed && { opacity: pressedOpacity }]}
              >
                <Text style={[styles.retryText, { color: colors.accent }]}>Try again</Text>
              </Pressable>
            </View>
          ) : (
            <ActivityIndicator color={colors.accent} style={{ marginTop: 48 }} />
          )
        ) : (
          <ReportsView data={data} stages={stages} />
        )}
      </ScrollView>
    </Screen>
  );
}

const styles = StyleSheet.create({
  container: { paddingHorizontal: 18, paddingTop: 14, gap: 16 },
  header: { gap: 6 },
  title: { fontSize: 28, fontWeight: "800", letterSpacing: -0.6 },
  subtitle: { fontSize: 13, lineHeight: 19, fontWeight: "500" },
  state: { alignItems: "center", marginTop: 48, gap: 10 },
  stateText: { fontSize: 13, textAlign: "center" },
  retry: { borderWidth: 1.5, borderRadius: 20, paddingHorizontal: 18, paddingVertical: 8 },
  retryText: { fontWeight: "700" },
});
